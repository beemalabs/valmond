import { FormError } from "../validation.mjs";

const maxCartLines = 250;
const maxQuantity = 99;
const variantBatchSize = 100;
const variantsQuery = `
  query ValmondVariants($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        title
        availableForSale
        price { amount currencyCode }
        product { id }
      }
    }
  }
`;
const cartCreateMutation = `
  mutation ValmondCheckout($lines: [CartLineInput!]!, $lineCount: Int!) {
    cartCreate(input: { lines: $lines }) {
      cart {
        checkoutUrl
        lines(first: $lineCount) {
          nodes {
            quantity
            merchandise {
              ... on ProductVariant { id availableForSale product { id } }
            }
          }
          pageInfo { hasNextPage }
        }
      }
      userErrors { message }
      warnings { code }
    }
  }
`;

export function linkedShopifyVariants(content) {
  const links = new Map();
  for (const look of content.looks) {
    for (const { shopifyProductId, shopifyVariantIds } of look.pieces) {
      if (!shopifyProductId || !Array.isArray(shopifyVariantIds)) continue;
      for (const id of shopifyVariantIds) {
        if (!links.has(id)) links.set(id, new Set());
        links.get(id).add(shopifyProductId);
      }
    }
  }
  return links;
}

function checkoutLines(body, links) {
  if (!Array.isArray(body?.lines) || !body.lines.length || body.lines.length > maxCartLines) {
    throw new FormError(`Choose between 1 and ${maxCartLines} bag lines for checkout.`, null, 400);
  }

  const quantities = new Map();
  for (const line of body.lines) {
    if (typeof line?.variantId !== "string" || !Number.isInteger(line.quantity) || line.quantity < 1) {
      throw new FormError("Choose a product variant and a valid quantity for each bag line.", null, 400);
    }
    if (!links.has(line.variantId)) {
      throw new FormError("A variant in your bag is no longer offered here. Review your bag and try again.", null, 409);
    }
    const quantity = (quantities.get(line.variantId) ?? 0) + line.quantity;
    if (quantity > maxQuantity) {
      throw new FormError(`Choose up to ${maxQuantity} per variant.`, null, 400);
    }
    quantities.set(line.variantId, quantity);
  }
  return quantities;
}

export function createShopifyStorefront(shopifyFetch, apiVersion) {
  async function graphql(domain, query, variables) {
    try {
      const response = await shopifyFetch(`https://${domain}/api/${apiVersion}/graphql.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query, variables }),
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      if (response.ok) {
        const payload = await response.json();
        if (payload.data && !payload.errors?.length) return payload.data;
      }
      console.error(`Shopify Storefront GraphQL returned an unsuccessful response (HTTP ${response.status}).`);
    } catch (error) {
      console.error("Shopify Storefront GraphQL request failed.", error);
    }
    throw new FormError("Shopify is temporarily unavailable. Try again.", null, 502);
  }

  return {
    async variants(domain, links) {
      const variants = {};
      const ids = [...links.keys()];
      for (let index = 0; index < ids.length; index += variantBatchSize) {
        const data = await graphql(domain, variantsQuery, { ids: ids.slice(index, index + variantBatchSize) });
        if (!Array.isArray(data.nodes)) {
          throw new FormError("Shopify returned an unreadable variant catalog. Try again.", null, 502);
        }
        for (const variant of data.nodes) {
          const productId = variant?.product?.id;
          if (!links.get(variant?.id)?.has(productId)) continue;
          const { id, title, availableForSale, price } = variant;
          variants[id] = { id, productId, title, availableForSale, price };
        }
      }
      return variants;
    },

    async checkout(domain, links, body) {
      const quantities = checkoutLines(body, links);
      const lines = [...quantities].map(([merchandiseId, quantity]) => ({ merchandiseId, quantity }));
      const { cartCreate } = await graphql(domain, cartCreateMutation, { lines, lineCount: lines.length });
      const userError = cartCreate?.userErrors?.[0];
      if (userError) {
        throw new FormError(userError.message || "Shopify could not add these items to checkout.", null, 409);
      }

      const cart = cartCreate?.cart;
      const checkoutUrl = typeof cart?.checkoutUrl === "string" ? URL.parse(cart.checkoutUrl) : null;
      if (checkoutUrl?.protocol !== "https:" || checkoutUrl.username || checkoutUrl.password
        || !Array.isArray(cart.lines?.nodes)) {
        throw new FormError("Shopify could not open checkout. Try again.", null, 502);
      }

      const stockWarning = cartCreate.warnings?.some(({ code }) =>
        code === "MERCHANDISE_NOT_ENOUGH_STOCK" || code === "MERCHANDISE_OUT_OF_STOCK"
      );
      for (const { merchandise, quantity } of cart.lines.nodes) {
        if (!merchandise?.availableForSale || !links.get(merchandise.id)?.has(merchandise.product?.id)
          || quantities.get(merchandise.id) !== quantity) {
          throw new FormError("Availability changed for an item or quantity in your bag. Review it and try again.", null, 409);
        }
        quantities.delete(merchandise.id);
      }
      if (stockWarning || quantities.size || cart.lines.pageInfo?.hasNextPage) {
        throw new FormError("Availability changed for an item or quantity in your bag. Review it and try again.", null, 409);
      }
      return { checkoutUrl: cart.checkoutUrl };
    },
  };
}
