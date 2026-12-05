export const version = 1;

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sites (
      slug TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      password_hash TEXT,
      draft TEXT NOT NULL,
      draft_version INTEGER NOT NULL DEFAULT 1,
      published TEXT,
      published_version INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
      type TEXT NOT NULL,
      bytes BLOB NOT NULL,
      is_public INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS media_site ON media(site_slug);
  `);
}
