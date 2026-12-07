import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createShopifyStorefront } from "../storefront/shopify.mjs";
import { createRequestHandler } from "./handler.mjs";

test("storefront uses live Shopify variants and only checks out the published selection", async (context) => {
  const product = { id: "gid://shopify/Product/123" };
  const blue = "gid://shopify/ProductVariant/456";
  const black = "gid://shopify/ProductVariant/457";
  const soldOut = "gid://shopify/ProductVariant/458";
  const removed = "gid://shopify/ProductVariant/459";
  const otherProduct = "gid://shopify/ProductVariant/460";
  const draftOnly = "gid://shopify/ProductVariant/461";
  const piece = {
    shopifyProductId: product.id,
    shopifyVariantIds: [blue, black, soldOut, removed, otherProduct],
    price: 1,
    sizes: ["Editor size"],
  };
  const published = JSON.stringify({ looks: [{ pieces: [piece, { shopifyProductId: "gid://shopify/Product/789" }] }] });
  const draft = JSON.stringify({ looks: [{ pieces: [{ ...piece, shopifyVariantIds: [draftOnly] }] }] });
  const sessionToken = "a".repeat(64);
  const checkoutUrl = "https://shop.atelier.example/checkouts/cn/example?key=checkout-key";
  const variants = new Map([
    [blue, {
      title: "Blue / S",
      availableForSale: true,
      price: { amount: "75.50", currencyCode: "EUR" },
      selectedOptions: [{ name: "Color", value: "Blue" }, { name: "Size", value: "S" }],
      product,
    }],
    [black, { title: "Black / Small", availableForSale: true, price: { amount: "82.00", currencyCode: "EUR" }, product }],
    [soldOut, { title: "White / Small", availableForSale: false, price: { amount: "80.00", currencyCode: "EUR" }, product }],
    [draftOnly, { title: "Grey / Small", availableForSale: true, price: { amount: "84.00", currencyCode: "EUR" }, product }],
    [otherProduct, { title: "Small", availableForSale: true, price: { amount: "32.00", currencyCode: "EUR" }, product: { id: "gid://shopify/Product/789" } }],
  ]);
  const requestedCarts = [];
  let limitStock = false;
  let locked = false;
  let connected = true;
  const server = createServer(createRequestHandler({
    store: {
      published: (slug) => slug === "atelier" ? published : null,
      site: () => ({ draft }),
      sessionSite: (token) => token === sessionToken ? "atelier" : null,
      shopifyConnection: (slug) => connected && slug === "atelier" ? { shop_domain: "atelier.myshopify.com" } : null,
    },
    shopifyFetch: async (url, options) => {
      assert.equal(url, "https://atelier.myshopify.com/api/2026-10/graphql.json");
      assert.equal(options.headers["X-Shopify-Access-Token"], undefined);
      const { operationName, query, variables } = JSON.parse(options.body);
      if (locked) return Response.json({
        errors: [{ message: "Online Store channel is locked.", extensions: { code: "BAD_REQUEST" } }],
      }, { status: 400 });
      if (operationName === "ValmondVariants") {
        assert.match(query, /query ValmondVariants/);
        assert.match(query, /selectedOptions\s*\{\s*name\s+value\s*\}/);
        return Response.json({ data: {
          nodes: variables.ids.map((id) => variants.has(id) ? { id, ...variants.get(id) } : null),
        } });
      }
      assert.equal(operationName, "ValmondCheckout");
      assert.match(query, /cartCreate/);
      assert.equal(variables.lineCount, variables.lines.length);
      requestedCarts.push(variables.lines);
      const nodes = variables.lines.map(({ merchandiseId, quantity }) => ({
        quantity: limitStock ? 1 : quantity,
        merchandise: { id: merchandiseId, ...variants.get(merchandiseId) },
      }));
      return Response.json({ data: { cartCreate: {
        cart: { checkoutUrl, lines: { nodes, pageInfo: { hasNextPage: false } } },
        userErrors: [],
        warnings: limitStock ? [{ code: "MERCHANDISE_NOT_ENOUGH_STOCK" }] : [],
      } } });
    },
  }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const shop = `${origin}/api/storefront/atelier`;
  const preview = `${origin}/api/editor/preview/variants`;
  const checkout = (lines, requestOrigin = origin) => fetch(`${shop}/checkout`, {
    method: "POST",
    headers: { Origin: requestOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ lines }),
  });

  const catalog = await fetch(`${shop}/variants`);
  assert.equal(catalog.status, 200);
  assert.match(catalog.headers.get("cache-control"), /no-store/);
  const live = (await catalog.json()).variants;
  assert.deepEqual(Object.keys(live), [blue, black, soldOut]);
  assert.deepEqual(live[blue], {
    id: blue,
    productId: product.id,
    title: "Blue / S",
    availableForSale: true,
    price: { amount: "75.50", currencyCode: "EUR" },
    options: [{ name: "Color", value: "Blue" }, { name: "Size", value: "S" }],
  });
  assert.equal(live[soldOut].availableForSale, false);
  variants.get(blue).price.amount = "76.50";
  const refreshed = await fetch(`${shop}/variants`).then((response) => response.json());
  assert.equal(refreshed.variants[blue].price.amount, "76.50");

  assert.equal((await fetch(preview)).status, 401);
  const previewCatalog = await fetch(preview, { headers: { Cookie: `valmond_session=${sessionToken}` } });
  assert.deepEqual(Object.keys((await previewCatalog.json()).variants), [draftOnly]);
  assert.equal((await checkout([{ variantId: draftOnly, quantity: 1 }])).status, 409);
  assert.equal((await checkout([{ variantId: blue, quantity: 100 }])).status, 400);
  assert.equal((await checkout([{ variantId: blue, quantity: 1 }], "https://different.example")).status, 403);
  assert.equal(requestedCarts.length, 0);

  const result = await checkout([{ variantId: blue, quantity: 2, price: 1 }, { variantId: black, quantity: 1 }, { variantId: blue, quantity: 1 }]);
  assert.equal(result.status, 200);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.deepEqual(await result.json(), { checkoutUrl });
  assert.deepEqual(requestedCarts[0], [{ merchandiseId: blue, quantity: 3 }, { merchandiseId: black, quantity: 1 }]);
  assert.equal((await checkout([{ variantId: soldOut, quantity: 1 }])).status, 409);
  assert.equal((await checkout([{ variantId: otherProduct, quantity: 1 }])).status, 409);

  limitStock = true;
  const limited = await checkout([{ variantId: blue, quantity: 3 }]);
  assert.equal(limited.status, 409);
  assert.equal((await limited.json()).checkoutUrl, undefined);

  locked = true;
  context.mock.method(console, "error", () => {});
  const lockedCatalog = await fetch(`${shop}/variants`);
  assert.equal(lockedCatalog.status, 503);
  assert.equal((await lockedCatalog.json()).error.message, "Online shopping is currently unavailable.");
  const lockedPreview = await fetch(preview, { headers: { Cookie: `valmond_session=${sessionToken}` } });
  assert.equal(lockedPreview.status, 503);
  assert.match((await lockedPreview.json()).error.message, /password-protected.*Online Store → Preferences/);
  const lockedCheckout = await checkout([{ variantId: blue, quantity: 1 }]);
  assert.equal(lockedCheckout.status, 503);
  assert.equal((await lockedCheckout.json()).error.message, "Online shopping is currently unavailable.");

  connected = false;
  assert.deepEqual(await fetch(`${shop}/variants`).then((response) => response.json()), { variants: {} });
  assert.equal((await checkout([{ variantId: blue, quantity: 1 }])).status, 409);
});

test("Shopify HTTP 400 logs the rejected operation and Shopify's error details", async (context) => {
  const log = context.mock.method(console, "error", () => {});
  const shopify = createShopifyStorefront(async () => Response.json({
    errors: [{
      message: "Checkout request rejected. See https://shop.example/cart/c/example?key=private-key",
      extensions: { code: "BAD_USER_INPUT" },
    }],
  }, {
    status: 400,
    headers: { "X-Request-ID": "shopify-request-id", "X-Shopify-API-Version": "2026-10" },
  }), "2026-10");
  const variantId = "gid://shopify/ProductVariant/456";
  const links = new Map([[variantId, new Set(["gid://shopify/Product/123"])]]);

  await assert.rejects(shopify.checkout("atelier.myshopify.com", links, { lines: [{ variantId, quantity: 1 }] }), {
    status: 502,
    message: "Shopify is temporarily unavailable. Try again.",
  });
  assert.equal(log.mock.callCount(), 1);
  const [message, details] = log.mock.calls[0].arguments;
  assert.match(message, /ValmondCheckout failed \(HTTP 400\)/);
  assert.deepEqual(JSON.parse(details), {
    shop: "atelier.myshopify.com",
    requestId: "shopify-request-id",
    apiVersion: "2026-10",
    responseType: "application/json",
    errors: [{ code: "BAD_USER_INPUT", message: "Checkout request rejected. See [redacted]" }],
  });
});
