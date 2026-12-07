import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrations.mjs";

test("migrations preserve an existing database and apply only once", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "valmond-migration-"));
  const db = new DatabaseSync(join(directory, "legacy.sqlite"));
  context.after(() => {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  });
  db.exec(`
    CREATE TABLE sites (
      slug TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      password_hash TEXT,
      draft TEXT NOT NULL,
      draft_version INTEGER NOT NULL DEFAULT 1,
      published TEXT,
      published_version INTEGER
    );
    INSERT INTO sites (slug, draft, published) VALUES ('existing-shop', '{}', '{}');
  `);

  migrate(db);
  migrate(db);

  assert.equal(db.prepare("SELECT draft FROM sites WHERE slug = ?").get("existing-shop").draft, "{}");
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shopify_connections'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shopify_products'").get());
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get().count, 3);
});
