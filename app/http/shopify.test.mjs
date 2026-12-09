import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import test from "node:test";
import { decryptShopifyToken } from "../shopify.mjs";
import { hashPassword, openStore } from "../db/store.mjs";
import { createRequestHandler } from "./handler.mjs";

test("Shopify OAuth refreshes expiring tokens and imports a paginated product catalog", async (context) => {
  const directory = mkdtempSync(join(tmpdir(), "valmond-shopify-"));
  const store = openStore(directory);
  const password = "test-password-long-enough";
  await store.provision("valmond", "merchant@example.com", await hashPassword(password));
  const clientSecret = "shopify-test-secret";
  const encryptionKey = randomBytes(32).toString("base64");
  let tokenRequest;
  const graphqlRequests = [];
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  server.on("request", createRequestHandler({
    publicRoot: new URL("../../public/", import.meta.url),
    clientRoot: new URL("../../client/dist/", import.meta.url),
    store,
    publicOrigin: origin,
    shopify: { clientId: "shopify-test-client", clientSecret, tokenEncryptionKey: encryptionKey },
    shopifyFetch: async (url, options) => {
      if (url.endsWith("/graphql.json")) {
        graphqlRequests.push({ url, options });
        const secondPage = JSON.parse(options.body).variables.after === "products-cursor";
        const product = secondPage ? {
          id: "gid://shopify/Product/789",
          title: "Cotton Trouser",
          handle: "cotton-trouser",
          description: "A straight-leg cotton trouser.",
          status: "ACTIVE",
          featuredImage: null,
          variants: {
            nodes: [{
              id: "gid://shopify/ProductVariant/987",
              title: "Default Title",
              availableForSale: false,
              price: "120.00",
              selectedOptions: [],
            }],
            pageInfo: { hasNextPage: false },
          },
        } : {
          id: "gid://shopify/Product/123",
          title: "Linen Shirt",
          handle: "linen-shirt",
          description: "A relaxed linen shirt.",
          status: "ACTIVE",
          featuredImage: { url: "https://cdn.shopify.com/shirt.webp", altText: "Linen shirt" },
          variants: {
            nodes: [{
              id: "gid://shopify/ProductVariant/456",
              title: "Small",
              availableForSale: true,
              price: "89.00",
              selectedOptions: [{ name: "Size", value: "S" }],
            }],
            pageInfo: { hasNextPage: false },
          },
        };
        return new Response(JSON.stringify({
          data: {
            shop: { currencyCode: "USD" },
            products: {
              nodes: [product],
              pageInfo: { hasNextPage: !secondPage, endCursor: secondPage ? null : "products-cursor" },
            },
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      tokenRequest = { url, options };
      const requestBody = new URLSearchParams(options.body);
      if (requestBody.get("grant_type") === "refresh_token") {
        return new Response(JSON.stringify({
          access_token: "shopify-refreshed-access-token",
          refresh_token: "shopify-rotated-refresh-token",
          expires_in: 3600,
          refresh_token_expires_in: 7776000,
          scope: "read_products",
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        access_token: "shopify-access-token",
        refresh_token: "shopify-refresh-token",
        expires_in: 3600,
        refresh_token_expires_in: 7776000,
        scope: "read_products",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  }));
  context.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const request = (path, options = {}) => fetch(`${origin}${path}`, options);
  const login = await request("/api/editor/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email: "merchant@example.com", password }),
  });
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const connect = await request("/api/editor/shopify/connect", {
    method: "POST",
    headers: { Origin: origin, Cookie: cookie, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ shop: "atelier.myshopify.com" }),
  });
  assert.equal(connect.status, 200);
  const connectResult = await connect.json();
  const authorization = new URL(connectResult.authorizationUrl);
  assert.equal(authorization.hostname, "atelier.myshopify.com");
  assert.equal(authorization.searchParams.get("scope"), "read_products");
  assert.equal(authorization.searchParams.get("redirect_uri"), `${origin}/api/shopify/callback`);

  const params = new URLSearchParams({
    code: "authorization-code",
    shop: "atelier.myshopify.com",
    state: authorization.searchParams.get("state"),
    timestamp: String(Math.floor(Date.now() / 1000)),
  });
  const message = [...params.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  params.set("hmac", createHmac("sha256", clientSecret).update(message).digest("hex"));
  const callback = await request(`/api/shopify/callback?${params}`, {
    redirect: "manual",
    headers: { Cookie: cookie },
  });

  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get("location"), "/editor?panel=settings&shopify=connected");
  assert.equal(tokenRequest.url, "https://atelier.myshopify.com/admin/oauth/access_token");
  assert.equal(tokenRequest.options.headers["Content-Type"], "application/x-www-form-urlencoded");
  assert.equal(new URLSearchParams(tokenRequest.options.body).get("expiring"), "1");
  const saved = store.shopifyConnection("valmond");
  assert.equal(saved.shop_domain, "atelier.myshopify.com");
  assert.equal(decryptShopifyToken(saved.access_token, encryptionKey), "shopify-access-token");
  assert.equal(decryptShopifyToken(saved.refresh_token, encryptionKey), "shopify-refresh-token");

  const replay = await request(`/api/shopify/callback?${params}`, {
    redirect: "manual",
    headers: { Cookie: cookie },
  });
  assert.equal(replay.status, 303);
  assert.equal(replay.headers.get("location"), "/editor?panel=settings&shopify=failed&reason=expired");

  const status = await request("/api/editor/shopify/status", { headers: { Cookie: cookie } });
  assert.deepEqual(await status.json(), {
    configured: true,
    connected: true,
    shopDomain: "atelier.myshopify.com",
    scopes: "read_products",
  });

  await store.saveShopifyConnection("valmond", {
    shopDomain: saved.shop_domain,
    accessToken: saved.access_token,
    refreshToken: saved.refresh_token,
    accessTokenExpiresAt: Date.now() - 1,
    refreshTokenExpiresAt: Date.now() + 7_000_000_000,
    scope: saved.scope,
  });
  const syncProducts = await request("/api/editor/shopify/products/sync", {
    method: "POST",
    headers: {
      Origin: origin,
      Cookie: cookie,
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(),
  });
  assert.equal(syncProducts.status, 200);
  const imported = await syncProducts.json();
  assert.equal(imported.truncated, false);
  assert.deepEqual(imported.products, [
    {
      id: "gid://shopify/Product/789",
      title: "Cotton Trouser",
      handle: "cotton-trouser",
      description: "A straight-leg cotton trouser.",
      status: "ACTIVE",
      imageUrl: null,
      variantsTruncated: false,
      variants: [{
        id: "gid://shopify/ProductVariant/987",
        title: "Default Title",
        price: "120.00",
        currencyCode: "USD",
        availableForSale: false,
        options: [],
      }],
    },
    {
      id: "gid://shopify/Product/123",
      title: "Linen Shirt",
      handle: "linen-shirt",
      description: "A relaxed linen shirt.",
      status: "ACTIVE",
      imageUrl: "https://cdn.shopify.com/shirt.webp",
      variantsTruncated: false,
      variants: [{
        id: "gid://shopify/ProductVariant/456",
        title: "Small",
        price: "89.00",
        currencyCode: "USD",
        availableForSale: true,
        options: [{ name: "Size", value: "S" }],
      }],
    },
  ]);
  assert.equal(new URLSearchParams(tokenRequest.options.body).get("grant_type"), "refresh_token");
  assert.equal(decryptShopifyToken(store.shopifyConnection("valmond").access_token, encryptionKey), "shopify-refreshed-access-token");
  assert.equal(decryptShopifyToken(store.shopifyConnection("valmond").refresh_token, encryptionKey), "shopify-rotated-refresh-token");
  assert.equal(graphqlRequests.length, 2);
  assert.equal(graphqlRequests[0].url, "https://atelier.myshopify.com/admin/api/2026-10/graphql.json");
  const firstProductQuery = JSON.parse(graphqlRequests[0].options.body).query;
  assert.match(firstProductQuery, /price\s*\n/);
  assert.doesNotMatch(firstProductQuery, /price\s*\{/);
  assert.equal(JSON.parse(graphqlRequests[1].options.body).variables.after, "products-cursor");
  assert.equal(graphqlRequests[0].options.headers["X-Shopify-Access-Token"], "shopify-refreshed-access-token");
  assert.deepEqual(store.shopifyProducts("valmond"), imported.products);

  const products = await request("/api/editor/shopify/products", { headers: { Cookie: cookie } });
  assert.deepEqual((await products.json()).products, imported.products);

  const site = store.site("valmond");
  const draft = JSON.parse(site.draft);
  const [trouser, shirt] = imported.products;
  draft.looks[0].pieces[0].shopifyProductId = shirt.id;
  draft.looks[0].pieces[1].shopifyProductId = trouser.id;
  store.save("valmond", site.draft_version, draft, [], false);

  const preview = await request("/api/editor/session", { headers: { Cookie: cookie } }).then((response) => response.json());
  assert.equal(preview.draft.looks[0].pieces[0].imageUrl, shirt.imageUrl);
  assert.equal(preview.draft.looks[0].pieces[1].imageUrl, null);
  const storefront = () => request("/api/storefront/valmond").then((response) => response.json());
  assert.equal((await storefront()).looks[0].pieces[0].imageUrl, undefined);
  store.save("valmond", store.site("valmond").draft_version, draft, [], true);
  assert.equal((await storefront()).looks[0].pieces[0].imageUrl, shirt.imageUrl);

  await store.createShopifyOAuthState(
    "pending-state-hash",
    "valmond",
    "session-hash",
    "atelier.myshopify.com",
    Date.now() + 60_000,
  );
  const disconnect = await request("/api/editor/shopify/disconnect", {
    method: "POST",
    redirect: "manual",
    headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(),
  });
  assert.equal(disconnect.status, 303);
  assert.equal(disconnect.headers.get("location"), "/editor?panel=settings&shopify=disconnected");
  assert.equal(store.shopifyConnection("valmond"), undefined);
  assert.deepEqual(store.shopifyProducts("valmond"), []);
  assert.equal((await storefront()).looks[0].pieces[0].imageUrl, null);
  assert.equal(await store.consumeShopifyOAuthState("pending-state-hash", "session-hash"), undefined);

  const disconnectedStatus = await request("/api/editor/shopify/status", { headers: { Cookie: cookie } });
  assert.deepEqual(await disconnectedStatus.json(), {
    configured: true,
    connected: false,
    shopDomain: null,
    scopes: "",
  });
});
