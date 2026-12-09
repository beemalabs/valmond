import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { editDraft, imageLimit, maxLookScenes, selectPanel } from "../editor/draft.mjs";
import { createLocalMediaStorage } from "../media-storage.mjs";
import {
  decryptShopifyToken,
  encryptShopifyToken,
  hashShopifyState,
  normalizeShopifyDomain,
  validateShopifyTokenEncryptionKey,
  verifyShopifyHmac,
} from "../shopify.mjs";
import { createShopifyStorefront, linkedShopifyVariants, ShopifyOnlineStoreLockedError } from "../storefront/shopify.mjs";
import { FormError, isEmail, isSlug } from "../validation.mjs";
import { passwordMatches, sessionAge } from "../db/store.mjs";

const assetTypes = {
  ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
};
const assetRoute = /^\/(?:css\/(?:style|editor)\.css|assets\/(?:fonts|worlds|looks)\/[a-z0-9][a-z0-9._-]*\.(?:woff2|txt|jpg|png|webp))$/i;
const bundleRoute = /^\/bundle\/[a-z0-9][a-z0-9._-]*\.(?:js|css)$/i;
const mediaRoute = /^\/media\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const validIntents = new Set([
  "save", "preview", "publish", "earlier", "later", "add-look", "delete-look",
  "add-product", "delete-product", "add-scene", "delete-scene", "earlier-scene", "later-scene",
]);
const signInPeriod = 10 * 60 * 1000;
const shopifyApiVersion = "2026-10";
const shopifyProductPageSize = 20;
const shopifyVariantPageSize = 25;
const shopifyProductPageLimit = 50;
const shopifyProductsQuery = `
  query ValmondProducts($after: String) {
    shop { currencyCode }
    products(first: ${shopifyProductPageSize}, after: $after, query: "status:active", sortKey: TITLE) {
      nodes {
        id
        title
        handle
        description
        status
        featuredImage { url altText }
        variants(first: ${shopifyVariantPageSize}) {
          nodes {
            id
            title
            availableForSale
            price
            selectedOptions { name value }
          }
          pageInfo { hasNextPage }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

export function createRequestHandler({
  publicRoot,
  clientRoot,
  store,
  publicOrigin,
  mediaStorage = createLocalMediaStorage(),
  shopify = {},
  shopifyFetch = fetch,
}) {
  const signInAttempts = new Map();
  const shopifyTokenRefreshes = new Map();
  const shopping = createShopifyStorefront(shopifyFetch, shopifyApiVersion);
  const cookieSuffix = `Path=/; HttpOnly; SameSite=Lax${publicOrigin?.startsWith("https:") ? "; Secure" : ""}`;
  const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://cdn.shopify.com https://*.myshopify.com/cdn/shop/; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

  function sessionToken(req) {
    return /(?:^|;\s*)valmond_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie ?? "")?.[1];
  }

  function send(req, res, status, body, options = {}) {
    const {
      type = "text/html; charset=utf-8",
      cache = "private, no-store",
      headers = {},
    } = options;
    res.writeHead(status, {
      "Content-Type": type,
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "same-origin",
      ...(type.startsWith("text/html") ? { "Content-Security-Policy": csp } : {}),
      ...headers,
    });
    res.end(req.method === "HEAD" ? undefined : body);
  }

  function sendJson(req, res, status, value, options = {}) {
    return send(req, res, status, JSON.stringify(value), {
      type: "application/json; charset=utf-8",
      ...options,
    });
  }

  function redirect(res, location, status = 303) {
    res.writeHead(status, { Location: location, "Cache-Control": "no-store" });
    res.end();
  }

  function shopifyFeedback(res, result, reason = "") {
    const query = new URLSearchParams({ panel: "settings", shopify: result });
    if (reason) query.set("reason", reason);
    return redirect(res, `/editor?${query}`);
  }

  function shopifyCallbackError(res, reason) {
    return shopifyFeedback(res, "failed", reason);
  }

  function wantsJson(req) {
    return (req.headers.accept ?? "").includes("application/json");
  }

  function shopifyConnectError(req, res, status, message, reason) {
    if (wantsJson(req)) {
      return sendJson(req, res, status, { error: { message } });
    }
    return shopifyFeedback(res, "failed", reason);
  }

  function shopifyApiError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
  }

  async function getShopifyAccessToken(slug, forceRefresh = false) {
    const runningRefresh = shopifyTokenRefreshes.get(slug);
    if (runningRefresh) return runningRefresh;

    const connection = await store.shopifyConnection(slug);
    if (!connection) throw shopifyApiError(409, "Connect a Shopify store before importing products.");
    if (!forceRefresh && connection.access_token_expires_at > Date.now() + 60_000) {
      return decryptShopifyToken(connection.access_token, shopify.tokenEncryptionKey);
    }
    const pendingRefresh = shopifyTokenRefreshes.get(slug);
    if (pendingRefresh) return pendingRefresh;

    const refresh = (async () => {
      if (connection.refresh_token_expires_at <= Date.now()) {
        throw shopifyApiError(409, "Shopify authorization expired. Reconnect the store to continue.");
      }
      let response;
      try {
        response = await shopifyFetch(`https://${connection.shop_domain}/admin/oauth/access_token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body: new URLSearchParams({
            client_id: shopify.clientId,
            client_secret: shopify.clientSecret,
            grant_type: "refresh_token",
            refresh_token: decryptShopifyToken(connection.refresh_token, shopify.tokenEncryptionKey),
          }),
        });
      } catch (error) {
        console.error(`Shopify token refresh request failed for ${connection.shop_domain}.`, error);
        throw shopifyApiError(502, "Could not reach Shopify to refresh authorization. Try again.");
      }
      if (!response.ok) {
        console.error(`Shopify token refresh failed with HTTP ${response.status} for ${connection.shop_domain}.`);
        throw shopifyApiError(response.status === 400 || response.status === 401 ? 409 : 502,
          response.status === 400 || response.status === 401
            ? "Shopify authorization expired. Reconnect the store to continue."
            : "Shopify could not refresh authorization. Try again.");
      }

      let tokens;
      try {
        tokens = await response.json();
      } catch (error) {
        console.error(`Shopify returned an unreadable refresh response for ${connection.shop_domain}.`, error);
        throw shopifyApiError(502, "Shopify returned an unreadable authorization response.");
      }
      if (typeof tokens?.access_token !== "string" || typeof tokens?.refresh_token !== "string"
        || !Number.isFinite(tokens?.expires_in) || tokens.expires_in <= 0
        || !Number.isFinite(tokens?.refresh_token_expires_in) || tokens.refresh_token_expires_in <= 0) {
        console.error(`Shopify returned incomplete refreshed tokens for ${connection.shop_domain}.`);
        throw shopifyApiError(502, "Shopify returned incomplete authorization details.");
      }
      const scopes = typeof tokens.scope === "string"
        ? tokens.scope.split(",").map((scope) => scope.trim())
        : connection.scope.split(",").map((scope) => scope.trim());
      if (!scopes.includes("read_products")) {
        throw shopifyApiError(403, "Shopify no longer grants product access. Reconnect and approve product access.");
      }

      const rotated = await store.rotateShopifyTokens(slug, connection.refresh_token, {
        accessToken: encryptShopifyToken(tokens.access_token, shopify.tokenEncryptionKey),
        refreshToken: encryptShopifyToken(tokens.refresh_token, shopify.tokenEncryptionKey),
        accessTokenExpiresAt: Date.now() + tokens.expires_in * 1000,
        refreshTokenExpiresAt: Date.now() + tokens.refresh_token_expires_in * 1000,
        scope: scopes.join(","),
      });
      if (!rotated) {
        throw shopifyApiError(409, "The Shopify connection changed while refreshing. Reload the editor and try again.");
      }
      return tokens.access_token;
    })();

    shopifyTokenRefreshes.set(slug, refresh);
    try {
      return await refresh;
    } finally {
      if (shopifyTokenRefreshes.get(slug) === refresh) shopifyTokenRefreshes.delete(slug);
    }
  }

  async function shopifyGraphql(slug, query, variables) {
    const connection = await store.shopifyConnection(slug);
    if (!connection) throw shopifyApiError(409, "Connect a Shopify store before importing products.");
    let response;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const accessToken = await getShopifyAccessToken(slug, attempt > 0);
      try {
        response = await shopifyFetch(`https://${connection.shop_domain}/admin/api/${shopifyApiVersion}/graphql.json`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", "X-Shopify-Access-Token": accessToken },
          body: JSON.stringify({ query, variables }),
        });
      } catch (error) {
        console.error("Shopify Admin GraphQL request failed.", error);
        throw shopifyApiError(502, "Could not reach Shopify to retrieve products. Try again.");
      }
      if (response.status !== 401 || attempt > 0) break;
    }
    if (!response.ok) {
      console.error(`Shopify Admin GraphQL returned HTTP ${response.status}.`);
      throw shopifyApiError(response.status === 401 ? 409 : 502,
        response.status === 401
          ? "Shopify authorization expired. Reconnect the store to continue."
          : "Shopify could not return its products. Try again.");
    }
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      console.error("Shopify returned an unreadable Admin GraphQL response.", error);
      throw shopifyApiError(502, "Shopify returned an unreadable product response.");
    }
    if (Array.isArray(payload.errors) && payload.errors.length) {
      console.error("Shopify Admin GraphQL returned errors.", payload.errors);
      const denied = payload.errors.some((item) => item.extensions?.code === "ACCESS_DENIED");
      throw shopifyApiError(denied ? 403 : 502,
        denied ? "Shopify product access was denied. Reconnect the store and approve product access."
          : "Shopify could not return its products. Try again.");
    }
    return { data: payload.data, cost: payload.extensions?.cost };
  }

  async function waitForShopifyThrottle(cost) {
    const available = cost?.throttleStatus?.currentlyAvailable;
    const restoreRate = cost?.throttleStatus?.restoreRate;
    const requested = cost?.requestedQueryCost;
    if (!Number.isFinite(available) || !Number.isFinite(restoreRate) || restoreRate <= 0
      || !Number.isFinite(requested) || available >= requested) return;
    await new Promise((resolve) => setTimeout(resolve, Math.ceil(((requested - available) / restoreRate) * 1000)));
  }

  async function syncShopifyProducts(slug) {
    const connection = await store.shopifyConnection(slug);
    if (!connection) throw shopifyApiError(409, "Connect a Shopify store before importing products.");
    if (!connection.scope.split(",").map((scope) => scope.trim()).includes("read_products")) {
      throw shopifyApiError(403, "This Shopify connection does not have product access. Reconnect and approve product access.");
    }

    const products = [];
    let after = null;
    let hasMore = true;
    for (let page = 0; page < shopifyProductPageLimit && hasMore; page += 1) {
      const { data, cost } = await shopifyGraphql(slug, shopifyProductsQuery, { after });
      const result = data?.products;
      if (!Array.isArray(result?.nodes) || typeof result.pageInfo?.hasNextPage !== "boolean"
        || typeof data?.shop?.currencyCode !== "string") {
        throw shopifyApiError(502, "Shopify returned an unexpected product response.");
      }
      for (const product of result.nodes) {
        if (typeof product.id !== "string" || typeof product.title !== "string"
          || !Array.isArray(product.variants?.nodes)) {
          throw shopifyApiError(502, "Shopify returned incomplete product details.");
        }
        products.push({
          id: product.id,
          title: product.title,
          handle: typeof product.handle === "string" ? product.handle : "",
          description: typeof product.description === "string" ? product.description : "",
          status: typeof product.status === "string" ? product.status : "ACTIVE",
          imageUrl: typeof product.featuredImage?.url === "string" ? product.featuredImage.url : null,
          variantsTruncated: product.variants.pageInfo?.hasNextPage === true,
          variants: product.variants.nodes.filter((variant) => typeof variant.id === "string"
            && typeof variant.title === "string" && typeof variant.price === "string")
            .map((variant) => ({
              id: variant.id,
              title: variant.title,
              price: variant.price,
              currencyCode: data.shop.currencyCode,
              availableForSale: Boolean(variant.availableForSale),
              options: Array.isArray(variant.selectedOptions)
                ? variant.selectedOptions.map(({ name, value }) => ({ name, value }))
                : [],
            })),
        });
      }
      hasMore = result.pageInfo.hasNextPage;
      after = result.pageInfo.endCursor;
      if (hasMore && (typeof after !== "string" || !after)) {
        throw shopifyApiError(502, "Shopify returned an invalid product-page cursor.");
      }
      if (hasMore) await waitForShopifyThrottle(cost);
    }
    const currentConnection = await store.shopifyConnection(slug);
    if (!currentConnection || currentConnection.shop_domain !== connection.shop_domain) {
      throw shopifyApiError(409, "The Shopify connection changed during sync. Reload the editor and try again.");
    }
    await store.replaceShopifyProducts(slug, products);
    return { products: await store.shopifyProducts(slug), truncated: hasMore };
  }

  async function shopifyProductsRoute(req, res, sync) {
    if (sync) requireSameOrigin(req);
    if (sync) await readForm(req, 4096);
    const slug = await store.sessionSite(sessionToken(req));
    if (!slug) return sendJson(req, res, 401, { error: { message: "Sign in to continue." } });
    try {
      if (sync) return sendJson(req, res, 200, await syncShopifyProducts(slug));
      const connection = await store.shopifyConnection(slug);
      if (!connection) return sendJson(req, res, 409, { error: { message: "Connect a Shopify store before importing products." } });
      return sendJson(req, res, 200, { products: await store.shopifyProducts(slug) });
    } catch (error) {
      if (!(error instanceof Error) || !Number.isInteger(error.status)) {
        console.error("Could not retrieve Shopify products.", error);
        return sendJson(req, res, 500, { error: { message: "Could not retrieve Shopify products. Try again." } });
      }
      return sendJson(req, res, error.status, { error: { message: error.message } });
    }
  }

  function notFound(req, res) {
    send(req, res, 404, "<!doctype html><title>Page unavailable</title><h1>Page unavailable</h1><p>This storefront or page is unavailable.</p>");
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
    })[character]);
  }

  function requireSameOrigin(req, message = "Open the editor from its own address and submit again.") {
    const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "");
    const expected = publicOrigin ?? (localHost ? `http://${req.headers.host}` : null);
    if (!expected || req.headers.origin !== expected) {
      throw new FormError(message, null, 403);
    }
  }

  async function readBody(req, limit, sizeError) {
    if (Number(req.headers["content-length"]) > limit) throw sizeError;
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) throw sizeError;
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  }

  async function readForm(req, limit) {
    const type = req.headers["content-type"] ?? "";
    if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)(?:;|$)/i.test(type)) {
      throw new FormError("Submit this change through the editor form.", null, 415);
    }
    const sizeError = new FormError("This upload is too large. Choose images up to 6 MB each.", null, 413);
    const request = new Request("http://localhost/", {
      method: "POST",
      headers: { "Content-Type": type },
      body: await readBody(req, limit, sizeError),
    });
    try {
      return await request.formData();
    } catch {
      throw new FormError("The form could not be read. Reopen the editor and try again.", null, 400);
    }
  }

  function allowSignIn(key) {
    const now = Date.now();
    const current = signInAttempts.get(key);
    if (current?.expiresAt > now) {
      if (current.count >= 8) return false;
      current.count += 1;
      return true;
    }
    if (signInAttempts.size >= 4096) {
      for (const [entry, attempt] of signInAttempts) {
        if (attempt.expiresAt <= now) signInAttempts.delete(entry);
      }
      if (signInAttempts.size >= 4096) return false;
    }
    signInAttempts.set(key, { count: 1, expiresAt: now + signInPeriod });
    return true;
  }

  async function withProductImages(slug, content) {
    const pieces = content.looks.flatMap((look) => look.pieces.filter((piece) => piece.shopifyProductId));
    if (!pieces.length) return content;
    const ids = [...new Set(pieces.map((piece) => piece.shopifyProductId))];
    const rows = await store.shopifyProductImages(slug, ids);
    const images = new Map(rows.map(({ id, imageUrl }) => [id, imageUrl]));
    for (const piece of pieces) piece.imageUrl = images.get(piece.shopifyProductId) ?? null;
    return content;
  }

  async function editorSnapshot(site) {
    return {
      slug: site.slug,
      draft: await withProductImages(site.slug, JSON.parse(site.draft)),
      draft_version: site.draft_version,
      published: Boolean(site.published),
      published_version: site.published_version,
    };
  }

  async function apiLogin(req, res) {
    requireSameOrigin(req);
    const form = await readForm(req, 4096);
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const password = form.get("password");
    const invalid = () => sendJson(req, res, 401, {
      error: { message: "Check your email and password and try again." },
    });
    if (!isEmail(email) || typeof password !== "string" || password.length > 128) return invalid();

    const key = `${req.socket.remoteAddress}:${email}`;
    if (!allowSignIn(key)) {
      return sendJson(req, res, 429, {
        error: { message: "Too many sign-in attempts. Try again in a few minutes." },
      }, { headers: { "Retry-After": "600" } });
    }
    const merchant = await store.merchant(email);
    if (!await passwordMatches(password, merchant?.password_hash)) return invalid();

    signInAttempts.delete(key);
    await store.deleteSession(sessionToken(req));
    const token = await store.createSession(merchant.slug);
    return sendJson(req, res, 200, { ok: true }, {
      headers: { "Set-Cookie": `valmond_session=${token}; Max-Age=${sessionAge}; ${cookieSuffix}` },
    });
  }

  async function apiSave(req, res, slug) {
    const form = await readForm(req, 2 * maxLookScenes * imageLimit + 65536);
    const site = await store.site(slug);
    const draft = JSON.parse(site.draft);
    const panel = form.get("panel");
    const version = Number(form.get("version"));
    const intent = form.has("delete-product") ? "delete-product" : String(form.get("intent") ?? "save");
    const destination = intent.startsWith("open:") ? intent.slice("open:".length) : null;
    const deletedIndex = intent === "delete-look"
      ? draft.looks.findIndex((look) => look.id === panel) : -1;
    if (panel !== selectPanel(draft, panel) || (destination !== null
      ? destination !== selectPanel(draft, destination)
      : !validIntents.has(intent))) {
      return sendJson(req, res, 400, { error: { message: "Open a storefront section and try again." } });
    }
    if (site.draft_version !== version) {
      return sendJson(req, res, 409, {
        error: { message: "The draft changed. Reload the latest version and try again." },
      });
    }

    try {
      const images = await editDraft(draft, panel, form, intent);
      const uploaded = [];
      let result;
      try {
        if (mediaStorage.external) {
          for (const image of images) {
            await mediaStorage.put(image);
            uploaded.push(`media/${image.id}`);
          }
        }
        result = await store.save(slug, version, draft, images, intent === "publish");
      } catch (error) {
        for (const key of uploaded) {
          try {
            await mediaStorage.delete(key);
          } catch (cleanupError) {
            console.error(`Could not remove incomplete media upload ${key}.`, cleanupError);
          }
        }
        throw error;
      }
      if (!result.saved) {
        for (const key of uploaded) {
          try {
            await mediaStorage.delete(key);
          } catch (cleanupError) {
            console.error(`Could not remove conflicted media upload ${key}.`, cleanupError);
          }
        }
        return sendJson(req, res, 409, {
          error: { message: "The draft changed. Reload the latest version and try again." },
        });
      }
      if (mediaStorage.external) {
        for (const key of result.removedImages) {
          try {
            await mediaStorage.delete(key);
          } catch (cleanupError) {
            console.error(`Could not remove unused media object ${key}.`, cleanupError);
          }
        }
      }
    } catch (error) {
      if (!(error instanceof FormError)) throw error;
      return sendJson(req, res, error.status, { error: { message: error.message, field: error.field } });
    }

    const savedSite = await store.site(slug);
    let selectedPanel = panel;
    if (destination) selectedPanel = destination;
    else if (intent === "add-look") selectedPanel = draft.looks.at(-1).id;
    else if (intent === "delete-look") selectedPanel = draft.looks[Math.min(deletedIndex, draft.looks.length - 1)].id;
    return sendJson(req, res, 200, {
      ...await editorSnapshot(savedSite),
      selectedPanel,
      notice: intent,
    });
  }

  function shopifyReady() {
    return Boolean(shopify.clientId && shopify.clientSecret && shopify.tokenEncryptionKey && publicOrigin);
  }

  function shopifyEncryptionReady() {
    if (!shopifyReady()) return false;
    const origin = new URL(publicOrigin);
    const localOrigin = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(origin.hostname);
    if (origin.protocol !== "https:" && !localOrigin) return false;
    try {
      validateShopifyTokenEncryptionKey(shopify.tokenEncryptionKey);
      return true;
    } catch {
      return false;
    }
  }

  async function beginShopifyConnection(req, res) {
    requireSameOrigin(req);
    const form = await readForm(req, 4096);
    const shopDomain = normalizeShopifyDomain(form.get("shop"));
    if (!shopDomain) throw new FormError("Enter your Shopify myshopify.com domain, such as example.myshopify.com.", "shop");

    const session = sessionToken(req);
    const slug = await store.sessionSite(session);
    if (!slug) return shopifyConnectError(req, res, 401, "Your Valmond session expired. Sign in and try again.", "session");
    if (!shopifyEncryptionReady()) {
      return shopifyConnectError(req, res, 503, "Shopify connection settings are incomplete on the Valmond server.", "configuration");
    }
    const currentConnection = await store.shopifyConnection(slug);
    if (currentConnection && currentConnection.shop_domain !== shopDomain) {
      return shopifyConnectError(req, res, 409, "This Valmond storefront is already connected to a different Shopify store.", "already-connected");
    }

    const state = randomBytes(32).toString("hex");
    await store.createShopifyOAuthState(
      hashShopifyState(state),
      slug,
      createHash("sha256").update(session).digest("hex"),
      shopDomain,
      Date.now() + 10 * 60 * 1000,
    );
    const callback = new URL("/api/shopify/callback", publicOrigin);
    const authorization = new URL(`https://${shopDomain}/admin/oauth/authorize`);
    authorization.search = new URLSearchParams({
      client_id: shopify.clientId,
      scope: "read_products",
      redirect_uri: callback.toString(),
      state,
    }).toString();
    if (wantsJson(req)) {
      return sendJson(req, res, 200, { authorizationUrl: authorization.toString() });
    }
    return redirect(res, authorization.toString());
  }

  async function disconnectShopify(req, res) {
    requireSameOrigin(req);
    await readForm(req, 4096);
    const slug = await store.sessionSite(sessionToken(req));
    if (!slug) return shopifyFeedback(res, "failed", "session");
    await store.disconnectShopify(slug);
    return shopifyFeedback(res, "disconnected");
  }

  async function completeShopifyConnection(req, res, url) {
    const params = url.searchParams;
    if (!shopifyEncryptionReady()) return shopifyCallbackError(res, "configuration");
    if (params.has("error")) return shopifyCallbackError(res, "authorization");
    if (!verifyShopifyHmac(params, shopify.clientSecret)) {
      return shopifyCallbackError(res, "verification");
    }

    const shopDomain = normalizeShopifyDomain(params.get("shop"));
    const code = params.get("code");
    const state = params.get("state");
    const session = sessionToken(req);
    if (!shopDomain || !code || !state || !session) {
      return shopifyCallbackError(res, "verification");
    }
    const slug = await store.sessionSite(session);
    if (!slug) return shopifyCallbackError(res, "session");

    const pending = await store.consumeShopifyOAuthState(
      hashShopifyState(state),
      createHash("sha256").update(session).digest("hex"),
    );
    if (!pending || pending.site_slug !== slug || pending.shop_domain !== shopDomain) {
      return shopifyCallbackError(res, "expired");
    }

    let response;
    try {
      response = await shopifyFetch(`https://${shopDomain}/admin/oauth/access_token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          client_id: shopify.clientId,
          client_secret: shopify.clientSecret,
          code,
          expiring: "1",
        }),
      });
    } catch (error) {
      console.error(`Shopify token exchange request failed for ${shopDomain}.`, error);
      return shopifyCallbackError(res, "authorization");
    }
    if (!response.ok) {
      console.error(`Shopify token exchange failed with HTTP ${response.status} for ${shopDomain}.`);
      return shopifyCallbackError(res, "authorization");
    }

    let tokens;
    try {
      tokens = await response.json();
    } catch (error) {
      console.error(`Shopify returned an unreadable token response for ${shopDomain}.`, error);
      return shopifyCallbackError(res, "authorization");
    }
    const scopes = typeof tokens?.scope === "string" ? tokens.scope.split(",").map((scope) => scope.trim()) : [];
    if (typeof tokens?.access_token !== "string" || typeof tokens?.refresh_token !== "string"
      || !Number.isFinite(tokens?.expires_in) || tokens.expires_in <= 0
      || !Number.isFinite(tokens?.refresh_token_expires_in) || tokens.refresh_token_expires_in <= 0
      || !scopes.includes("read_products")) {
      console.error(`Shopify returned an incomplete token response for ${shopDomain}.`);
      return shopifyCallbackError(res, scopes.includes("read_products") ? "authorization" : "scope");
    }

    try {
      await store.saveShopifyConnection(slug, {
        shopDomain,
        accessToken: encryptShopifyToken(tokens.access_token, shopify.tokenEncryptionKey),
        refreshToken: encryptShopifyToken(tokens.refresh_token, shopify.tokenEncryptionKey),
        accessTokenExpiresAt: Date.now() + tokens.expires_in * 1000,
        refreshTokenExpiresAt: Date.now() + tokens.refresh_token_expires_in * 1000,
        scope: scopes.join(","),
      });
    } catch (error) {
      console.error(`Could not save the Shopify connection for ${shopDomain}.`, error);
      return shopifyCallbackError(res, "connection");
    }
    return redirect(res, "/editor?panel=settings&shopify=connected");
  }

  async function shopifyVariants(req, res, slug, content) {
    const links = linkedShopifyVariants(content);
    const connection = links.size ? await store.shopifyConnection(slug) : null;
    const domain = normalizeShopifyDomain(connection?.shop_domain);
    const variants = domain ? await shopping.variants(domain, links) : {};
    return sendJson(req, res, 200, { variants });
  }

  async function shopifyCheckout(req, res, slug, content) {
    requireSameOrigin(req, "Open the storefront to start checkout.");
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "")) {
      throw new FormError("Submit your bag from the storefront.", null, 415);
    }
    const bytes = await readBody(req, 32 * 1024, new FormError("Your bag request is too large.", null, 413));
    let body;
    try {
      body = JSON.parse(bytes.toString("utf8"));
    } catch {
      throw new FormError("Your bag could not be read. Try again.", null, 400);
    }

    const connection = await store.shopifyConnection(slug);
    const domain = normalizeShopifyDomain(connection?.shop_domain);
    if (!domain) throw new FormError("Online checkout is currently unavailable.", null, 409);
    return sendJson(req, res, 200, await shopping.checkout(domain, linkedShopifyVariants(content), body));
  }

  async function apiRoute(req, res, url) {
    const { pathname } = url;
    if (req.method === "GET" && pathname === "/api/shopify/callback") {
      return completeShopifyConnection(req, res, url);
    }
    const storefront = /^\/api\/storefront\/([a-z0-9-]+)(?:\/(variants|checkout))?\/?$/.exec(pathname);
    if (storefront) {
      const [, slug, action] = storefront;
      const checkout = req.method === "POST" && action === "checkout";
      if (checkout || (req.method === "GET" && action !== "checkout")) {
        const content = isSlug(slug) ? await store.published(slug) : null;
        if (!content) return sendJson(req, res, 404, { error: { message: "This storefront is unavailable." } });
        const snapshot = JSON.parse(content);
        if (checkout) return shopifyCheckout(req, res, slug, snapshot);
        if (action === "variants") return shopifyVariants(req, res, slug, snapshot);
        return sendJson(req, res, 200, await withProductImages(slug, snapshot), { cache: "public, no-cache" });
      }
    }
    if (req.method === "GET" && pathname === "/api/editor/session") {
      const slug = await store.sessionSite(sessionToken(req));
      if (!slug) return sendJson(req, res, 401, { error: { message: "Sign in to continue." } });
      const site = await store.site(slug);
      return sendJson(req, res, 200, await editorSnapshot(site));
    }
    if (req.method === "GET" && pathname === "/api/editor/preview/variants") {
      const slug = await store.sessionSite(sessionToken(req));
      if (!slug) return sendJson(req, res, 401, { error: { message: "Sign in to continue." } });
      const site = await store.site(slug);
      try {
        return await shopifyVariants(req, res, slug, JSON.parse(site.draft));
      } catch (error) {
        if (!(error instanceof ShopifyOnlineStoreLockedError)) throw error;
        return sendJson(req, res, error.status, { error: {
          message: "Shopify’s Online Store is password-protected. In Shopify, go to Online Store → Preferences and turn off password protection to enable live shopping.",
        } });
      }
    }
    if (req.method === "GET" && pathname === "/api/editor/shopify/status") {
      const slug = await store.sessionSite(sessionToken(req));
      if (!slug) return sendJson(req, res, 401, { error: { message: "Sign in to continue." } });
      const connection = await store.shopifyConnection(slug);
      return sendJson(req, res, 200, {
        configured: shopifyEncryptionReady(),
        connected: Boolean(connection),
        shopDomain: connection?.shop_domain ?? null,
        scopes: connection?.scope ?? "",
      });
    }
    if (req.method === "GET" && pathname === "/api/editor/shopify/products") {
      return shopifyProductsRoute(req, res, false);
    }
    if (req.method === "POST" && pathname === "/api/editor/shopify/products/sync") {
      return shopifyProductsRoute(req, res, true);
    }
    if (req.method === "POST" && pathname === "/api/editor/login") return apiLogin(req, res);
    if (req.method === "POST" && pathname === "/api/editor/shopify/connect") return beginShopifyConnection(req, res);
    if (req.method === "POST" && pathname === "/api/editor/shopify/disconnect") return disconnectShopify(req, res);
    if (req.method === "POST" && pathname === "/api/editor/logout") {
      requireSameOrigin(req);
      await store.deleteSession(sessionToken(req));
      return sendJson(req, res, 200, { ok: true }, {
        headers: { "Set-Cookie": `valmond_session=; Max-Age=0; ${cookieSuffix}` },
      });
    }
    if (req.method === "POST" && pathname === "/api/editor/save") {
      requireSameOrigin(req);
      const slug = await store.sessionSite(sessionToken(req));
      if (!slug) return sendJson(req, res, 401, { error: { message: "Your session expired. Sign in again." } });
      return apiSave(req, res, slug);
    }
    return sendJson(req, res, 404, { error: { message: "API route unavailable." } });
  }

  async function serveAsset(req, res, pathname) {
    try {
      const extension = extname(pathname).toLowerCase();
      const content = await readFile(new URL(pathname.slice(1), publicRoot));
      return send(req, res, 200, content, {
        type: assetTypes[extension],
        cache: extension === ".css" ? "public, no-cache" : "public, max-age=3600",
      });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return notFound(req, res);
    }
  }

  async function serveBundle(req, res, pathname) {
    try {
      const bundleRoot = new URL("bundle/", clientRoot);
      const content = await readFile(new URL(pathname.slice("/bundle/".length), bundleRoot));
      return send(req, res, 200, content, {
        type: assetTypes[extname(pathname).toLowerCase()] ?? "application/octet-stream",
        cache: "public, max-age=31536000, immutable",
      });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return notFound(req, res);
    }
  }

  async function serveClient(req, res, pathname) {
    const content = await readFile(new URL("index.html", clientRoot));
    const privatePage = pathname.startsWith("/editor");
    return send(req, res, 200, content, {
      cache: "private, no-cache",
      headers: privatePage ? { "X-Robots-Tag": "noindex" } : {},
    });
  }

  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    if (path.startsWith("/api/")) return apiRoute(req, res, url);

    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(req, res, 405, "Method not allowed.", {
        type: "text/plain; charset=utf-8", headers: { Allow: "GET, HEAD" },
      });
    }

    if (assetRoute.test(path)) return serveAsset(req, res, path);
    if (bundleRoute.test(path)) return serveBundle(req, res, path);
    const media = mediaRoute.exec(path);
    if (media) {
      const image = await store.image(media[1], await store.sessionSite(sessionToken(req)));
      if (!image) return notFound(req, res);
      const bytes = await mediaStorage.get(image);
      return send(req, res, 200, bytes, {
        type: image.type, cache: image.is_public ? "public, max-age=31536000, immutable" : "private, no-store",
      });
    }

    if (path === "/" || path === "/index.html" || /^\/editor(?:\/.*)?$/.test(path) || /^\/s\/[a-z0-9-]+\/?$/.test(path)) {
      return serveClient(req, res, path);
    }
    return notFound(req, res);
  }

  return function handleRequest(req, res) {
    route(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      req.resume();
      if (req.url?.startsWith("/api/shopify/callback")) {
        console.error("Shopify callback processing failed.", error);
        return shopifyFeedback(res, "failed", "server");
      }
      if (req.url?.startsWith("/api/editor/shopify/connect")) {
        if (!(error instanceof FormError)) console.error(error);
        if (wantsJson(req)) {
          return sendJson(req, res, error instanceof FormError ? error.status : 500, {
            error: { message: error instanceof FormError ? error.message : "Valmond could not start the Shopify connection. Try again." },
          });
        }
        return shopifyFeedback(res, "failed", error instanceof FormError ? "input" : "server");
      }
      if (req.url?.startsWith("/api/editor/shopify/disconnect")) {
        if (!(error instanceof FormError)) console.error("Could not disconnect the Shopify store.", error);
        return shopifyFeedback(res, "failed", "disconnect");
      }
      if (error instanceof FormError) {
        if (req.url?.startsWith("/api/")) {
          return sendJson(req, res, error.status, { error: { message: error.message, field: error.field } });
        }
        return send(req, res, error.status, `<!doctype html><title>Request unavailable</title><h1>Request unavailable</h1><p>${escapeHtml(error.message)}</p><a href="/editor">Back to editor</a>`);
      }
      console.error(error);
      if (req.url?.startsWith("/api/")) {
        return sendJson(req, res, 500, { error: { message: "Something went wrong. Try again." } });
      }
      return send(req, res, 500, "<!doctype html><title>Something went wrong</title><h1>Something went wrong</h1><p>Try opening the page again.</p>");
    });
  };
}
