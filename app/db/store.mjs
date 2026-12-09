import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { starter } from "../storefront/content.mjs";
import { migrate } from "./migrations.mjs";

const deriveKey = promisify(scrypt);
const hashToken = (token) => createHash("sha256").update(token).digest("hex");
export const sessionAge = 7 * 24 * 60 * 60;

export async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const digest = await deriveKey(password, salt, 64);
  return `${salt}:${digest.toString("hex")}`;
}

export async function passwordMatches(password, hash) {
  const [salt, expected] = (hash ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
  const digest = await deriveKey(password, salt, 64);
  return timingSafeEqual(digest, Buffer.from(expected, "hex")) && Boolean(hash);
}

export function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(directory, "valmond.sqlite"));
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `);
  migrate(db);

  const initial = JSON.stringify(starter);
  db.prepare(`
    INSERT INTO sites (slug, draft, published, published_version)
    VALUES ('valmond', ?, ?, 1) ON CONFLICT (slug) DO NOTHING
  `).run(initial, initial);

  const findSite = db.prepare("SELECT * FROM sites WHERE slug = ?");
  const findPublic = db.prepare("SELECT published FROM sites WHERE slug = ?");
  const findMerchant = db.prepare("SELECT slug, password_hash FROM sites WHERE email = ?");
  const anyMerchants = db.prepare("SELECT 1 FROM sites WHERE email IS NOT NULL LIMIT 1");
  const provision = db.prepare(`
    INSERT INTO sites (slug, email, password_hash, draft) VALUES (?, ?, ?, ?)
    ON CONFLICT (slug) DO UPDATE SET email = excluded.email, password_hash = excluded.password_hash
    WHERE sites.email IS NULL
  `);
  const beginSession = db.prepare("INSERT INTO sessions (token_hash, site_slug, expires_at) VALUES (?, ?, ?)");
  const getSession = db.prepare("SELECT site_slug FROM sessions WHERE token_hash = ? AND expires_at > ?");
  const endSession = db.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const expireSessions = db.prepare("DELETE FROM sessions WHERE expires_at <= ?");
  const expireShopifyStates = db.prepare("DELETE FROM shopify_oauth_states WHERE expires_at <= ?");
  const insertShopifyState = db.prepare(`
    INSERT INTO shopify_oauth_states (state_hash, site_slug, session_hash, shop_domain, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const consumeShopifyState = db.prepare(`
    DELETE FROM shopify_oauth_states
    WHERE state_hash = ? AND session_hash = ? AND expires_at > ?
    RETURNING site_slug, shop_domain
  `);
  const findShopifyConnection = db.prepare("SELECT * FROM shopify_connections WHERE site_slug = ?");
  const deleteShopifyConnection = db.prepare("DELETE FROM shopify_connections WHERE site_slug = ?");
  const deleteShopifyStatesForSite = db.prepare("DELETE FROM shopify_oauth_states WHERE site_slug = ?");
  const listShopifyProducts = db.prepare("SELECT * FROM shopify_products WHERE site_slug = ? ORDER BY title COLLATE NOCASE");
  const findShopifyProductImages = db.prepare(`
    SELECT product_id AS id, image_url AS imageUrl FROM shopify_products
    JOIN shopify_connections USING (site_slug)
    WHERE site_slug = ? AND product_id IN (SELECT value FROM json_each(?)) AND image_url IS NOT NULL
  `);
  const deleteShopifyProducts = db.prepare("DELETE FROM shopify_products WHERE site_slug = ?");
  const insertShopifyProduct = db.prepare(`
    INSERT INTO shopify_products (
      site_slug, product_id, title, handle, description, status, image_url, variants, variants_truncated, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const saveShopifyConnection = db.prepare(`
    INSERT INTO shopify_connections (
      site_slug, shop_domain, access_token, refresh_token,
      access_token_expires_at, refresh_token_expires_at, scope, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (site_slug) DO UPDATE SET
      shop_domain = excluded.shop_domain,
      access_token = excluded.access_token,
      refresh_token = excluded.refresh_token,
      access_token_expires_at = excluded.access_token_expires_at,
      refresh_token_expires_at = excluded.refresh_token_expires_at,
      scope = excluded.scope,
      updated_at = excluded.updated_at
  `);
  const rotateShopifyTokens = db.prepare(`
    UPDATE shopify_connections SET
      access_token = ?, refresh_token = ?, access_token_expires_at = ?,
      refresh_token_expires_at = ?, scope = ?, updated_at = ?
    WHERE site_slug = ? AND refresh_token = ?
    RETURNING site_slug
  `);
  const saveDraft = db.prepare("UPDATE sites SET draft = ?, draft_version = ? WHERE slug = ?");
  const publishDraft = db.prepare(`
    UPDATE sites SET published = draft, published_version = draft_version
    WHERE slug = ? AND published_version IS NOT draft_version
  `);
  const insertImage = db.prepare("INSERT INTO media (id, site_slug, type, bytes) VALUES (?, ?, ?, ?)");
  const findPrunedImages = db.prepare(`
    SELECT id FROM media WHERE site_slug = ? AND is_public = 0 AND NOT EXISTS (
      SELECT 1 FROM json_each(?, '$.looks') AS look
      WHERE media.id IN (json_extract(look.value, '$.modelImage'), json_extract(look.value, '$.worldImage'))
        OR EXISTS (
          SELECT 1 FROM json_each(look.value, '$.scenes') AS scene
          WHERE media.id IN (json_extract(scene.value, '$.modelImage'), json_extract(scene.value, '$.worldImage'))
        )
    )
  `);
  const exposeImages = db.prepare(`
    UPDATE media SET is_public = 1
    WHERE site_slug = ? AND is_public = 0 AND EXISTS (
      SELECT 1 FROM json_each(?, '$.looks') AS look
      WHERE media.id IN (json_extract(look.value, '$.modelImage'), json_extract(look.value, '$.worldImage'))
        OR EXISTS (
          SELECT 1 FROM json_each(look.value, '$.scenes') AS scene
          WHERE media.id IN (json_extract(scene.value, '$.modelImage'), json_extract(scene.value, '$.worldImage'))
        )
    )
  `);
  const pruneImages = db.prepare(`
    DELETE FROM media WHERE site_slug = ? AND is_public = 0 AND NOT EXISTS (
      SELECT 1 FROM json_each(?, '$.looks') AS look
      WHERE media.id IN (json_extract(look.value, '$.modelImage'), json_extract(look.value, '$.worldImage'))
        OR EXISTS (
          SELECT 1 FROM json_each(look.value, '$.scenes') AS scene
          WHERE media.id IN (json_extract(scene.value, '$.modelImage'), json_extract(scene.value, '$.worldImage'))
        )
    )
  `);
  const findImage = db.prepare(`
    SELECT type, bytes, is_public FROM media WHERE id = ? AND (is_public = 1 OR site_slug = ?)
  `);

  return {
    close: () => db.close(),
    site: (slug) => findSite.get(slug),
    published: (slug) => findPublic.get(slug)?.published,
    merchant: (email) => findMerchant.get(email),
    hasMerchants: () => Boolean(anyMerchants.get()),
    provision: (slug, email, hash) => Boolean(provision.run(slug, email, hash, initial).changes),
    image: (id, slug) => findImage.get(id, slug ?? null),

    createSession(slug) {
      const token = randomBytes(32).toString("hex");
      const now = Date.now();
      expireSessions.run(now);
      beginSession.run(hashToken(token), slug, now + sessionAge * 1000);
      return token;
    },

    sessionSite(token) {
      return token ? getSession.get(hashToken(token), Date.now())?.site_slug : undefined;
    },

    deleteSession(token) {
      if (token) endSession.run(hashToken(token));
    },

    createShopifyOAuthState(stateHash, slug, sessionHash, shopDomain, expiresAt) {
      expireShopifyStates.run(Date.now());
      insertShopifyState.run(stateHash, slug, sessionHash, shopDomain, expiresAt);
    },

    consumeShopifyOAuthState(stateHash, sessionHash) {
      return consumeShopifyState.get(stateHash, sessionHash, Date.now());
    },

    shopifyConnection(slug) {
      return findShopifyConnection.get(slug);
    },

    saveShopifyConnection(slug, connection) {
      saveShopifyConnection.run(
        slug,
        connection.shopDomain,
        connection.accessToken,
        connection.refreshToken,
        connection.accessTokenExpiresAt,
        connection.refreshTokenExpiresAt,
        connection.scope,
        Date.now(),
      );
    },

    rotateShopifyTokens(slug, expectedRefreshToken, connection) {
      return Boolean(rotateShopifyTokens.get(
        connection.accessToken,
        connection.refreshToken,
        connection.accessTokenExpiresAt,
        connection.refreshTokenExpiresAt,
        connection.scope,
        Date.now(),
        slug,
        expectedRefreshToken,
      ));
    },

    disconnectShopify(slug) {
      db.exec("BEGIN IMMEDIATE");
      try {
        deleteShopifyStatesForSite.run(slug);
        deleteShopifyProducts.run(slug);
        deleteShopifyConnection.run(slug);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    shopifyProductImages(slug, productIds) {
      return findShopifyProductImages.all(slug, JSON.stringify(productIds));
    },

    shopifyProducts(slug) {
      return listShopifyProducts.all(slug).map((product) => ({
        id: product.product_id,
        title: product.title,
        handle: product.handle,
        description: product.description,
        status: product.status,
        imageUrl: product.image_url,
        variantsTruncated: Boolean(product.variants_truncated),
        variants: JSON.parse(product.variants),
      }));
    },

    replaceShopifyProducts(slug, products) {
      db.exec("BEGIN IMMEDIATE");
      try {
        deleteShopifyProducts.run(slug);
        for (const product of products) {
          insertShopifyProduct.run(
            slug,
            product.id,
            product.title,
            product.handle,
            product.description,
            product.status,
            product.imageUrl,
            JSON.stringify(product.variants),
            product.variantsTruncated ? 1 : 0,
            Date.now(),
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },

    save(slug, expectedVersion, draft, images, publish) {
      const content = JSON.stringify(draft);
      // Check the revision and write the snapshot together, including its uploaded artwork.
      db.exec("BEGIN IMMEDIATE");
      try {
        const site = findSite.get(slug);
        if (site.draft_version !== expectedVersion) {
          db.exec("ROLLBACK");
          return { saved: false, removedImages: [] };
        }
        for (const { id, type, bytes } of images) insertImage.run(id, slug, type, bytes);
        if (content !== site.draft) saveDraft.run(content, expectedVersion + 1, slug);
        if (publish) {
          exposeImages.run(slug, content);
          publishDraft.run(slug);
        }
        const removedImages = content !== site.draft ? findPrunedImages.all(slug, content).map(({ id }) => id) : [];
        if (content !== site.draft) pruneImages.run(slug, content);
        db.exec("COMMIT");
        return { saved: true, removedImages };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
