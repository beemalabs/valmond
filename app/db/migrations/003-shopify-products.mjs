export const version = 3;

export function up(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shopify_products (
      site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
      product_id TEXT NOT NULL,
      title TEXT NOT NULL,
      handle TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      image_url TEXT,
      variants TEXT NOT NULL,
      variants_truncated INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (site_slug, product_id)
    );
    CREATE INDEX IF NOT EXISTS shopify_products_title ON shopify_products(site_slug, title);
  `);
}
