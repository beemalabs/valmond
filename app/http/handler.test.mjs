import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import test from "node:test";
import { starter } from "../storefront/content.mjs";
import { hashPassword, openStore } from "../db/store.mjs";
import { createRequestHandler } from "./handler.mjs";

test("editor JSON API authenticates, publishes drafts, and exposes published storefront data", async (context) => {
  const directory = mkdtempSync(join(tmpdir(), "valmond-http-"));
  const store = openStore(directory);
  const password = "test-password-long-enough";
  assert.equal(await store.provision("valmond", "merchant@example.com", await hashPassword(password)), true);

  const server = createServer(createRequestHandler({
    publicRoot: new URL("../../public/", import.meta.url),
    clientRoot: new URL("../../client/", import.meta.url),
    store,
  }));
  context.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, options = {}) => fetch(`${origin}${path}`, options);

  const editorPage = await request("/editor");
  assert.equal(editorPage.status, 200);
  assert.match(editorPage.headers.get("content-security-policy"), /img-src 'self' data: blob: https:\/\/cdn\.shopify\.com https:\/\/\*\.myshopify\.com\/cdn\/shop\/;/);

  const stylesheet = await request("/css/style.css?v=checkout-center-1");
  assert.equal(stylesheet.status, 200);
  assert.equal(stylesheet.headers.get("cache-control"), "public, no-cache");

  const anonymous = await request("/api/editor/session");
  assert.equal(anonymous.status, 401);

  const crossOrigin = await request("/api/editor/logout", {
    method: "POST",
    headers: { Origin: "https://example.invalid" },
  });
  assert.equal(crossOrigin.status, 403);

  const login = await request("/api/editor/login", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email: "merchant@example.com", password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];

  const session = await request("/api/editor/session", { headers: { Cookie: cookie } });
  assert.equal(session.status, 200);
  assert.equal((await session.json()).draft.brand, starter.brand);

  const form = new FormData();
  form.set("panel", "settings");
  form.set("version", "1");
  form.set("intent", "publish");
  for (const [name, value] of Object.entries(starter)) {
    if (typeof value === "string") form.set(name, value);
  }
  form.set("brand", "Updated Maison");
  const publish = await request("/api/editor/save", {
    method: "POST",
    headers: { Origin: origin, Cookie: cookie },
    body: form,
  });
  assert.equal(publish.status, 200);
  const result = await publish.json();
  assert.equal(result.notice, "publish");
  assert.equal(result.published, true);
  assert.equal(result.draft.brand, "Updated Maison");

  const storefront = await request("/api/storefront/valmond");
  assert.equal(storefront.status, 200);
  assert.equal((await storefront.json()).brand, "Updated Maison");

  const look = result.draft.looks[0];
  const imageForm = new FormData();
  imageForm.set("panel", look.id);
  imageForm.set("version", String(result.draft_version));
  imageForm.set("intent", "save");
  for (const field of ["title", "word", "gender", "category", "description"]) {
    imageForm.set(field, look[field]);
  }
  look.pieces.forEach((piece, index) => {
    imageForm.set(`product-${index}-name`, piece.name);
    imageForm.set(`product-${index}-material`, piece.material);
    imageForm.set(`product-${index}-price`, String(piece.price));
    imageForm.set(`product-${index}-id`, piece.shopifyProductId ?? "");
  });
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  imageForm.set("modelImage", new File([png], "model.png", { type: "image/png" }));
  imageForm.set("worldImage", new File([png], "world.png", { type: "image/png" }));
  const saveImages = await request("/api/editor/save", {
    method: "POST",
    headers: { Origin: origin, Cookie: cookie },
    body: imageForm,
  });
  assert.equal(saveImages.status, 200);
  const withImages = await saveImages.json();
  const modelImagePath = `/media/${withImages.draft.looks[0].modelImage}`;
  assert.equal((await request(modelImagePath)).status, 404);
  const privateImage = await request(modelImagePath, { headers: { Cookie: cookie } });
  assert.equal(privateImage.status, 200);
  assert.deepEqual(Buffer.from(await privateImage.arrayBuffer()), png);

  const publishImages = new FormData();
  for (const [key, value] of imageForm.entries()) {
    if (key !== "modelImage" && key !== "worldImage") publishImages.set(key, value);
  }
  publishImages.set("version", String(withImages.draft_version));
  publishImages.set("intent", "publish");
  const republish = await request("/api/editor/save", {
    method: "POST",
    headers: { Origin: origin, Cookie: cookie },
    body: publishImages,
  });
  assert.equal(republish.status, 200);
  assert.equal((await request(modelImagePath)).status, 200);
});
