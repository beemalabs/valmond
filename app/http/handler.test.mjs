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
  assert.equal(store.provision("valmond", "merchant@example.com", await hashPassword(password)), true);

  const server = createServer(createRequestHandler({
    publicRoot: new URL("../../public/", import.meta.url),
    clientRoot: new URL("../../client/dist/", import.meta.url),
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
});
