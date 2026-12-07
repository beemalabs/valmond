import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import { openPostgresStore } from "./postgres-store.mjs";
import { createS3MediaStorage } from "../media-storage.mjs";
import { starter } from "../storefront/content.mjs";

const { Pool } = pg;
const sourcePath = process.env.VALMOND_SQLITE_PATH || ".valmond-data/valmond.sqlite";
const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) throw new Error("Set DATABASE_URL to the destination PostgreSQL database.");

const store = await openPostgresStore(databaseUrl);
const pool = new Pool({ connectionString: databaseUrl, max: 2 });
const source = new DatabaseSync(sourcePath, { readOnly: true });

try {
  const starterJson = JSON.stringify(starter);
  const occupied = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM sites
       WHERE slug <> 'valmond' OR email IS NOT NULL
          OR draft IS DISTINCT FROM $1::jsonb
          OR published IS DISTINCT FROM $1::jsonb
          OR published_version IS DISTINCT FROM 1
     )
     OR EXISTS (SELECT 1 FROM shopify_connections)
     OR EXISTS (SELECT 1 FROM shopify_products) AS value`,
    [starterJson],
  );
  if (occupied.rows[0].value) {
    throw new Error("The destination database is not empty. Use a fresh PostgreSQL database before migrating.");
  }

  const mediaStorage = createS3MediaStorage({
    endpoint: process.env.R2_ENDPOINT,
    bucket: process.env.R2_BUCKET,
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  });
  const sites = source.prepare("SELECT * FROM sites ORDER BY slug").all();
  const sessions = source.prepare("SELECT * FROM sessions").all();
  const images = source.prepare("SELECT id, site_slug, type, bytes, is_public FROM media").all();
  const hasShopifyConnections = Boolean(source.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shopify_connections'",
  ).get());
  const shopifyConnections = hasShopifyConnections
    ? source.prepare("SELECT * FROM shopify_connections").all()
    : [];
  const hasShopifyProducts = Boolean(source.prepare(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'shopify_products'",
  ).get());
  const shopifyProducts = hasShopifyProducts
    ? source.prepare("SELECT * FROM shopify_products").all()
    : [];

  for (const image of images) {
    await mediaStorage.put({ ...image, bytes: Buffer.from(image.bytes) });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const site of sites) {
      await client.query(
        `INSERT INTO sites (slug, email, password_hash, draft, draft_version, published, published_version)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7)
         ON CONFLICT (slug) DO UPDATE SET email = EXCLUDED.email, password_hash = EXCLUDED.password_hash,
           draft = EXCLUDED.draft, draft_version = EXCLUDED.draft_version,
           published = EXCLUDED.published, published_version = EXCLUDED.published_version`,
        [site.slug, site.email, site.password_hash, site.draft, site.draft_version, site.published, site.published_version],
      );
    }
    for (const session of sessions) {
      await client.query(
        `INSERT INTO sessions (token_hash, site_slug, expires_at)
         VALUES ($1, $2, to_timestamp($3 / 1000.0)) ON CONFLICT (token_hash) DO NOTHING`,
        [session.token_hash, session.site_slug, session.expires_at],
      );
    }
    for (const connection of shopifyConnections) {
      await client.query(
        `INSERT INTO shopify_connections (
           site_slug, shop_domain, access_token, refresh_token,
           access_token_expires_at, refresh_token_expires_at, scope, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (site_slug) DO NOTHING`,
        [
          connection.site_slug,
          connection.shop_domain,
          connection.access_token,
          connection.refresh_token,
          connection.access_token_expires_at,
          connection.refresh_token_expires_at,
          connection.scope,
          connection.updated_at,
        ],
      );
    }
    for (const product of shopifyProducts) {
      await client.query(
        `INSERT INTO shopify_products (
           site_slug, product_id, title, handle, description, status, image_url,
           variants, variants_truncated, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
         ON CONFLICT (site_slug, product_id) DO NOTHING`,
        [
          product.site_slug,
          product.product_id,
          product.title,
          product.handle,
          product.description,
          product.status,
          product.image_url,
          product.variants,
          Boolean(product.variants_truncated),
          product.updated_at,
        ],
      );
    }
    for (const image of images) {
      await client.query(
        `INSERT INTO media (id, site_slug, type, object_key, is_public)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING`,
        [image.id, image.site_slug, image.type, `media/${image.id}`, Boolean(image.is_public)],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  console.log(`Migrated ${sites.length} stores, ${images.length} images, ${sessions.length} sessions, ${shopifyConnections.length} Shopify connections, and ${shopifyProducts.length} Shopify products.`);
} finally {
  source.close();
  await pool.end();
  await store.close();
}
