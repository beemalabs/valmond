import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export function normalizeShopifyDomain(value) {
  const domain = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain) ? domain : null;
}

export function hashShopifyState(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function verifyShopifyHmac(searchParams, secret) {
  const supplied = searchParams.get("hmac");
  if (searchParams.getAll("hmac").length !== 1 || !supplied || !/^[a-f0-9]{64}$/i.test(supplied) || !secret) return false;
  const entries = [...searchParams.entries()].filter(([key]) => key !== "hmac");
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return false;
  entries.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  const message = entries.map(([key, value]) => `${key}=${value}`).join("&");
  const expected = createHmac("sha256", secret).update(message).digest();
  const actual = Buffer.from(supplied, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function tokenEncryptionKey(encodedKey) {
  if (typeof encodedKey !== "string") throw new Error("SHOPIFY_TOKEN_ENCRYPTION_KEY is required to store Shopify tokens.");
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== encodedKey.replace(/=+$/, "")) {
    throw new Error("SHOPIFY_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }
  return key;
}

export function validateShopifyTokenEncryptionKey(encodedKey) {
  tokenEncryptionKey(encodedKey);
}

export function encryptShopifyToken(token, encodedKey) {
  const key = tokenEncryptionKey(encodedKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${ciphertext.toString("base64url")}`;
}

export function decryptShopifyToken(value, encodedKey) {
  const [version, ivValue, tagValue, ciphertextValue] = String(value ?? "").split(":");
  if (version !== "v1" || !ivValue || !tagValue || !ciphertextValue) throw new Error("Stored Shopify token has an unsupported format.");
  const decipher = createDecipheriv("aes-256-gcm", tokenEncryptionKey(encodedKey), Buffer.from(ivValue, "base64url"));
  decipher.setAuthTag(Buffer.from(tagValue, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
