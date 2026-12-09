import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { starter } from "../storefront/content.mjs";
import { sessionAge } from "./store.mjs";

const { Pool } = pg;
const hashToken = (token) => createHash("sha256").update(token).digest("hex");

const schema = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sites (
    slug TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    password_hash TEXT,
    draft JSONB NOT NULL,
    draft_version INTEGER NOT NULL DEFAULT 1,
    published JSONB,
    published_version INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
  );
  CREATE TABLE IF NOT EXISTS media (
    id UUID PRIMARY KEY,
    site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
    type TEXT NOT NULL,
    object_key TEXT NOT NULL UNIQUE,
    is_public BOOLEAN NOT NULL DEFAULT FALSE
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE INDEX IF NOT EXISTS media_site ON media(site_slug);
  CREATE TABLE IF NOT EXISTS shopify_oauth_states (
    state_hash TEXT PRIMARY KEY,
    site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
    session_hash TEXT NOT NULL,
    shop_domain TEXT NOT NULL,
    expires_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS shopify_connections (
    site_slug TEXT PRIMARY KEY REFERENCES sites(slug) ON DELETE CASCADE,
    shop_domain TEXT NOT NULL UNIQUE,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    access_token_expires_at BIGINT NOT NULL,
    refresh_token_expires_at BIGINT NOT NULL,
    scope TEXT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS shopify_products (
    site_slug TEXT NOT NULL REFERENCES sites(slug) ON DELETE CASCADE,
    product_id TEXT NOT NULL,
    title TEXT NOT NULL,
    handle TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL,
    image_url TEXT,
    variants JSONB NOT NULL,
    variants_truncated BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (site_slug, product_id)
  );
  CREATE INDEX IF NOT EXISTS shopify_products_title ON shopify_products(site_slug, title);
  CREATE INDEX IF NOT EXISTS shopify_oauth_expiry ON shopify_oauth_states(expires_at);
  INSERT INTO schema_migrations (version) VALUES (1) ON CONFLICT (version) DO NOTHING;
  INSERT INTO schema_migrations (version) VALUES (2) ON CONFLICT (version) DO NOTHING;
  INSERT INTO schema_migrations (version) VALUES (3) ON CONFLICT (version) DO NOTHING;
`;

function snapshot(row) {
  if (!row) return undefined;
  return {
    ...row,
    draft: JSON.stringify(row.draft),
    published: row.published === null ? null : JSON.stringify(row.published),
  };
}

function imageIds(draft) {
  return [...new Set(draft.looks.flatMap((look) => [
    look.modelImage,
    look.worldImage,
    ...(Array.isArray(look.scenes) ? look.scenes.flatMap((scene) => [scene.modelImage, scene.worldImage]) : []),
  ]).filter(Boolean))];
}

export async function openPostgresStore(connectionString) {
  if (!connectionString) throw new Error("DATABASE_URL is required for PostgreSQL.");
  const pool = new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || 10),
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    keepAlive: true,
  });

  try {
    await pool.query(schema);
    const initial = JSON.stringify(starter);
    await pool.query(
      `INSERT INTO sites (slug, draft, published, published_version)
       VALUES ('valmond', $1::jsonb, $1::jsonb, 1)
       ON CONFLICT (slug) DO NOTHING`,
      [initial],
    );
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {
    close: () => pool.end(),
    async site(slug) {
      const { rows } = await pool.query("SELECT * FROM sites WHERE slug = $1", [slug]);
      return snapshot(rows[0]);
    },
    async published(slug) {
      const { rows } = await pool.query("SELECT published::text FROM sites WHERE slug = $1", [slug]);
      return rows[0]?.published ?? null;
    },
    async merchant(email) {
      const { rows } = await pool.query("SELECT slug, password_hash FROM sites WHERE email = $1", [email]);
      return rows[0];
    },
    async hasMerchants() {
      const { rows } = await pool.query("SELECT EXISTS (SELECT 1 FROM sites WHERE email IS NOT NULL) AS value");
      return rows[0].value;
    },
    async provision(slug, email, passwordHash) {
      const initial = JSON.stringify(starter);
      const { rowCount } = await pool.query(
        `INSERT INTO sites (slug, email, password_hash, draft)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (slug) DO UPDATE SET email = EXCLUDED.email, password_hash = EXCLUDED.password_hash
         WHERE sites.email IS NULL`,
        [slug, email, passwordHash, initial],
      );
      return rowCount > 0;
    },
    async image(id, slug) {
      const { rows } = await pool.query(
        `SELECT id, type, object_key, is_public FROM media
         WHERE id = $1 AND (is_public = TRUE OR site_slug = $2)`,
        [id, slug ?? null],
      );
      return rows[0];
    },
    async createSession(slug) {
      const token = randomBytes(32).toString("hex");
      await pool.query("DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP");
      await pool.query(
        "INSERT INTO sessions (token_hash, site_slug, expires_at) VALUES ($1, $2, CURRENT_TIMESTAMP + ($3 * INTERVAL '1 second'))",
        [hashToken(token), slug, sessionAge],
      );
      return token;
    },
    async sessionSite(token) {
      if (!token) return undefined;
      const { rows } = await pool.query(
        "SELECT site_slug FROM sessions WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP",
        [hashToken(token)],
      );
      return rows[0]?.site_slug;
    },
    async deleteSession(token) {
      if (token) await pool.query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
    },
    async createShopifyOAuthState(stateHash, slug, sessionHash, shopDomain, expiresAt) {
      await pool.query("DELETE FROM shopify_oauth_states WHERE expires_at <= $1", [Date.now()]);
      await pool.query(
        `INSERT INTO shopify_oauth_states (state_hash, site_slug, session_hash, shop_domain, expires_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [stateHash, slug, sessionHash, shopDomain, expiresAt],
      );
    },
    async consumeShopifyOAuthState(stateHash, sessionHash) {
      const { rows } = await pool.query(
        `DELETE FROM shopify_oauth_states
         WHERE state_hash = $1 AND session_hash = $2 AND expires_at > $3
         RETURNING site_slug, shop_domain`,
        [stateHash, sessionHash, Date.now()],
      );
      return rows[0];
    },
    async shopifyConnection(slug) {
      const { rows } = await pool.query("SELECT * FROM shopify_connections WHERE site_slug = $1", [slug]);
      return rows[0];
    },
    async saveShopifyConnection(slug, connection) {
      await pool.query(
        `INSERT INTO shopify_connections (
           site_slug, shop_domain, access_token, refresh_token,
           access_token_expires_at, refresh_token_expires_at, scope, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (site_slug) DO UPDATE SET
           shop_domain = EXCLUDED.shop_domain,
           access_token = EXCLUDED.access_token,
           refresh_token = EXCLUDED.refresh_token,
           access_token_expires_at = EXCLUDED.access_token_expires_at,
           refresh_token_expires_at = EXCLUDED.refresh_token_expires_at,
           scope = EXCLUDED.scope,
           updated_at = EXCLUDED.updated_at`,
        [
          slug,
          connection.shopDomain,
          connection.accessToken,
          connection.refreshToken,
          connection.accessTokenExpiresAt,
          connection.refreshTokenExpiresAt,
          connection.scope,
          Date.now(),
        ],
      );
    },
    async rotateShopifyTokens(slug, expectedRefreshToken, connection) {
      const { rowCount } = await pool.query(
        `UPDATE shopify_connections SET
           access_token = $1, refresh_token = $2, access_token_expires_at = $3,
           refresh_token_expires_at = $4, scope = $5, updated_at = $6
         WHERE site_slug = $7 AND refresh_token = $8`,
        [
          connection.accessToken,
          connection.refreshToken,
          connection.accessTokenExpiresAt,
          connection.refreshTokenExpiresAt,
          connection.scope,
          Date.now(),
          slug,
          expectedRefreshToken,
        ],
      );
      return rowCount > 0;
    },
    async disconnectShopify(slug) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM shopify_oauth_states WHERE site_slug = $1", [slug]);
        await client.query("DELETE FROM shopify_products WHERE site_slug = $1", [slug]);
        await client.query("DELETE FROM shopify_connections WHERE site_slug = $1", [slug]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async shopifyProductImages(slug, productIds) {
      const { rows } = await pool.query(
        `SELECT product_id AS id, image_url AS "imageUrl" FROM shopify_products
         JOIN shopify_connections USING (site_slug)
         WHERE site_slug = $1 AND product_id = ANY($2::text[]) AND image_url IS NOT NULL`,
        [slug, productIds],
      );
      return rows;
    },
    async shopifyProducts(slug) {
      const { rows } = await pool.query(
        "SELECT product_id AS id, title, handle, description, status, image_url AS \"imageUrl\", variants, variants_truncated AS \"variantsTruncated\" FROM shopify_products WHERE site_slug = $1 ORDER BY title",
        [slug],
      );
      return rows;
    },
    async replaceShopifyProducts(slug, products) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM shopify_products WHERE site_slug = $1", [slug]);
        for (const product of products) {
          await client.query(
            `INSERT INTO shopify_products (
               site_slug, product_id, title, handle, description, status, image_url,
               variants, variants_truncated, updated_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
            [
              slug, product.id, product.title, product.handle, product.description,
              product.status, product.imageUrl, JSON.stringify(product.variants),
              product.variantsTruncated, Date.now(),
            ],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async save(slug, expectedVersion, draft, images, publish) {
      const client = await pool.connect();
      const content = JSON.stringify(draft);
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          "SELECT draft, draft_version, draft = $2::jsonb AS unchanged FROM sites WHERE slug = $1 FOR UPDATE",
          [slug, content],
        );
        const site = rows[0];
        if (!site || site.draft_version !== expectedVersion) {
          await client.query("ROLLBACK");
          return { saved: false, removedImages: [] };
        }

        for (const { id, type } of images) {
          await client.query(
            "INSERT INTO media (id, site_slug, type, object_key) VALUES ($1, $2, $3, $4)",
            [id, slug, type, `media/${id}`],
          );
        }

        const changed = !site.unchanged;
        await client.query(
          `UPDATE sites SET draft = $1::jsonb, draft_version = draft_version + $2,
             published = CASE WHEN $3 THEN $1::jsonb ELSE published END,
             published_version = CASE WHEN $3 THEN draft_version + $2 ELSE published_version END
           WHERE slug = $4`,
          [content, changed ? 1 : 0, publish, slug],
        );

        const ids = imageIds(draft);
        if (publish && ids.length) {
          await client.query("UPDATE media SET is_public = TRUE WHERE site_slug = $1 AND id = ANY($2::uuid[])", [slug, ids]);
        }
        const removed = changed
          ? await client.query(
            `DELETE FROM media WHERE site_slug = $1 AND is_public = FALSE
             AND NOT (id = ANY($2::uuid[])) RETURNING object_key`,
            [slug, ids],
          )
          : { rows: [] };
        await client.query("COMMIT");
        return { saved: true, removedImages: removed.rows.map(({ object_key }) => object_key) };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
