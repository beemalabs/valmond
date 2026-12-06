export const version = 2;

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shopify_oauth_states (
      state_hash TEXT PRIMARY KEY,
      site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
      session_hash TEXT NOT NULL,
      shop_domain TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS shopify_connections (
      site_slug TEXT PRIMARY KEY REFERENCES sites(slug) ON DELETE CASCADE,
      shop_domain TEXT NOT NULL UNIQUE,
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      access_token_expires_at INTEGER NOT NULL,
      refresh_token_expires_at INTEGER NOT NULL,
      scope TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS shopify_oauth_expiry ON shopify_oauth_states(expires_at);
  `);
}
