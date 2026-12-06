import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import test from "node:test";
import {
  decryptShopifyToken,
  encryptShopifyToken,
  normalizeShopifyDomain,
  verifyShopifyHmac,
} from "./shopify.mjs";

test("Shopify callback HMAC verification rejects altered or duplicated parameters", () => {
  const secret = "shopify-client-secret";
  const params = new URLSearchParams({
    code: "authorization-code",
    shop: "atelier.myshopify.com",
    state: "single-use-state",
    timestamp: "1796587200",
  });
  const message = [...params.entries()]
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  params.set("hmac", createHmac("sha256", secret).update(message).digest("hex"));

  assert.equal(verifyShopifyHmac(params, secret), true);
  params.set("shop", "attacker.myshopify.com");
  assert.equal(verifyShopifyHmac(params, secret), false);
  params.append("shop", "atelier.myshopify.com");
  assert.equal(verifyShopifyHmac(params, secret), false);
});

test("Shopify shop domains are restricted to myshopify.com", () => {
  assert.equal(normalizeShopifyDomain(" Atelier.myshopify.com "), "atelier.myshopify.com");
  assert.equal(normalizeShopifyDomain("atelier.myshopify.com.attacker.invalid"), null);
  assert.equal(normalizeShopifyDomain("https://atelier.myshopify.com"), null);
});

test("Shopify tokens encrypt and decrypt with an authenticated key", () => {
  const key = randomBytes(32).toString("base64");
  const encrypted = encryptShopifyToken("shpat-private-token", key);

  assert.notEqual(encrypted, "shpat-private-token");
  assert.equal(decryptShopifyToken(encrypted, key), "shpat-private-token");
  assert.throws(() => decryptShopifyToken(encrypted, randomBytes(32).toString("base64")));
});
