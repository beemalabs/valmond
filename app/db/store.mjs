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
