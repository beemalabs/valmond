import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { editDraft, imageLimit, selectPanel } from "../editor/draft.mjs";
import { FormError, isEmail, isSlug } from "../validation.mjs";
import { passwordMatches, sessionAge } from "../db/store.mjs";
import { editorPath, renderEditor, renderLogin, renderMessage } from "../editor/views.mjs";
import { renderStorefront } from "../storefront/view.mjs";

const assetTypes = {
  ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
  ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
};
const assetRoute = /^\/(?:css\/(?:style|editor)\.css|js\/(?:main|editor)\.js|assets\/(?:fonts|worlds|looks)\/[a-z0-9][a-z0-9._-]*\.(?:woff2|txt|jpg|png|webp))$/i;
const mediaRoute = /^\/media\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
const validIntents = new Set(["save", "preview", "publish", "earlier", "later", "add-look", "delete-look", "add-product", "delete-product"]);
const signInPeriod = 10 * 60 * 1000;

export function createRequestHandler({ publicRoot, store, publicOrigin }) {
  const signInAttempts = new Map();
  const cookieSuffix = `Path=/; HttpOnly; SameSite=Lax${publicOrigin?.startsWith("https:") ? "; Secure" : ""}`;
  const inlineScriptHash = createHash("sha256").update("document.documentElement.classList.add('js');").digest("base64");
  const csp = `default-src 'self'; script-src 'self' 'sha256-${inlineScriptHash}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;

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

  function redirect(req, res, location, headers = {}) {
    send(req, res, 303, "", { headers: { Location: location, ...headers } });
  }

  function notFound(req, res) {
    send(req, res, 404, renderMessage("Page unavailable", "This storefront or page is unavailable."));
  }

  function requireSameOrigin(req) {
    const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host ?? "");
    const expected = publicOrigin ?? (localHost ? `http://${req.headers.host}` : null);
    if (!expected || req.headers.origin !== expected) {
      throw new FormError("Open the editor from its own address and submit again.", null, 403);
    }
  }

  async function readForm(req, limit) {
    const type = req.headers["content-type"] ?? "";
    if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)(?:;|$)/i.test(type)) {
      throw new FormError("Submit this change through the editor form.", null, 415);
    }
    const sizeError = new FormError("This upload is too large. Choose images up to 6 MB each.", null, 413);
    if (Number(req.headers["content-length"]) > limit) throw sizeError;
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) throw sizeError;
      chunks.push(chunk);
    }
    const request = new Request("http://localhost/", {
      method: "POST",
      headers: { "Content-Type": type },
      body: Buffer.concat(chunks, size),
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

  async function login(req, res) {
    const form = await readForm(req, 4096);
    const email = String(form.get("email") ?? "").trim().toLowerCase();
    const password = form.get("password");
    const invalid = () => send(req, res, 401, renderLogin({
      email, error: "Check your email and password and try again.",
    }));
    if (!isEmail(email) || typeof password !== "string" || password.length > 128) return invalid();

    const key = `${req.socket.remoteAddress}:${email}`;
    if (!allowSignIn(key)) {
      return send(req, res, 429, renderLogin({
        email, error: "Too many sign-in attempts. Try again in a few minutes.",
      }), { headers: { "Retry-After": "600" } });
    }
    const merchant = store.merchant(email);
    if (!await passwordMatches(password, merchant?.password_hash)) return invalid();

    signInAttempts.delete(key);
    store.deleteSession(sessionToken(req));
    const token = store.createSession(merchant.slug);
    return redirect(req, res, "/editor", {
      "Set-Cookie": `valmond_session=${token}; Max-Age=${sessionAge}; ${cookieSuffix}`,
    });
  }

  function conflict(req, res, panel) {
    return send(req, res, 409, renderMessage(
      "The draft changed", "Open the latest draft and apply your edits again.",
      editorPath(panel), "Open the latest draft",
    ));
  }

  async function save(req, res, slug) {
    const form = await readForm(req, 2 * imageLimit + 65536);
    const site = store.site(slug);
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
      throw new FormError("Open a storefront section and try again.", null, 400);
    }
    if (site.draft_version !== version) return conflict(req, res, panel);

    try {
      const images = await editDraft(draft, panel, form, intent);
      if (!store.save(slug, version, draft, images, intent === "publish")) return conflict(req, res, panel);
    } catch (error) {
      if (!(error instanceof FormError)) throw error;
      return send(req, res, error.status, renderEditor(site, { panel, values: form, error }));
    }
    if (intent === "preview") {
      return redirect(req, res, `/editor/preview?${new URLSearchParams({ panel, autoplay: "0" })}`);
    }
    if (destination) return redirect(req, res, editorPath(destination));
    if (intent === "delete-look") {
      const nextLook = draft.looks[Math.min(deletedIndex, draft.looks.length - 1)];
      return redirect(req, res, editorPath(nextLook.id, "deleted"));
    }
    if (intent === "add-look") return redirect(req, res, editorPath(draft.looks.at(-1).id, "added"));
    if (intent === "add-product") return redirect(req, res, editorPath(panel, "product-added"));
    if (intent === "delete-product") return redirect(req, res, editorPath(panel, "product-deleted"));
    const notice = { publish: "published", earlier: "moved", later: "moved" }[intent] ?? "saved";
    return redirect(req, res, editorPath(panel, notice));
  }

  async function serveAsset(req, res, pathname) {
    try {
      const content = await readFile(new URL(pathname.slice(1), publicRoot));
      return send(req, res, 200, content, {
        type: assetTypes[extname(pathname).toLowerCase()], cache: "public, max-age=3600",
      });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return notFound(req, res);
    }
  }

  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;
    const editor = ["/editor", "/editor/login", "/editor/logout", "/editor/preview"].includes(path);

    if (req.method === "POST" && editor) {
      requireSameOrigin(req);
      if (path === "/editor/login") return login(req, res);
      const token = sessionToken(req);
      if (path === "/editor/logout") {
        store.deleteSession(token);
        return redirect(req, res, "/editor", { "Set-Cookie": `valmond_session=; Max-Age=0; ${cookieSuffix}` });
      }
      if (path === "/editor") {
        const slug = store.sessionSite(token);
        return slug ? save(req, res, slug) : redirect(req, res, "/editor");
      }
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return send(req, res, 405, "Method not allowed.", {
        type: "text/plain; charset=utf-8", headers: { Allow: editor && path !== "/editor/preview" ? "GET, HEAD, POST" : "GET, HEAD" },
      });
    }

    if (assetRoute.test(path)) return serveAsset(req, res, path);
    const media = mediaRoute.exec(path);
    if (media) {
      const image = store.image(media[1], store.sessionSite(sessionToken(req)));
      if (!image) return notFound(req, res);
      return send(req, res, 200, image.bytes, {
        type: image.type, cache: image.is_public ? "public, max-age=31536000, immutable" : "private, no-store",
      });
    }

    if (path === "/editor" || path === "/editor/preview") {
      const slug = store.sessionSite(sessionToken(req));
      if (!slug) {
        if (path === "/editor/preview") return redirect(req, res, "/editor");
        return send(req, res, 200, renderLogin({ setup: !store.hasMerchants() }));
      }
      const site = store.site(slug);
      const panel = url.searchParams.get("panel");
      if (path === "/editor/preview") {
        const draft = JSON.parse(site.draft);
        return send(req, res, 200, renderStorefront(draft, editorPath(selectPanel(draft, panel))), {
          headers: { "X-Robots-Tag": "noindex" },
        });
      }
      return send(req, res, 200, renderEditor(site, { panel, notice: url.searchParams.get("notice") }));
    }

    const slug = path === "/" || path === "/index.html" ? "valmond" : /^\/s\/([a-z0-9-]+)\/?$/.exec(path)?.[1];
    if (isSlug(slug)) {
      const content = store.published(slug);
      if (content) return send(req, res, 200, renderStorefront(JSON.parse(content)), { cache: "public, no-cache" });
    }
    return notFound(req, res);
  }

  return function handleRequest(req, res) {
    route(req, res).catch((error) => {
      if (res.headersSent) return res.destroy();
      req.resume();
      if (error instanceof FormError) {
        return send(req, res, error.status, renderMessage("Request unavailable", error.message, "/editor", "Back to editor"));
      }
      console.error(error);
      return send(req, res, 500, renderMessage("Something went wrong", "Try opening the page again."));
    });
  };
}
