import * as initialSchema from "./migrations/001-initial-schema.mjs";
import * as shopifyIntegration from "./migrations/002-shopify-integration.mjs";
import * as shopifyProducts from "./migrations/003-shopify-products.mjs";

const migrations = [initialSchema, shopifyIntegration, shopifyProducts];

export function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const isApplied = db.prepare("SELECT 1 FROM schema_migrations WHERE version = ?");
  const recordMigration = db.prepare("INSERT INTO schema_migrations (version) VALUES (?)");

  for (const migration of migrations) {
    db.exec("BEGIN IMMEDIATE");
    try {
      if (isApplied.get(migration.version)) {
        db.exec("COMMIT");
        continue;
      }
      migration.up(db);
      recordMigration.run(migration.version);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}
