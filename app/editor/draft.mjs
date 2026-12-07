import { randomUUID } from "node:crypto";
import starterLooks from "../catalog.mjs";
import { FormError, isEmail } from "../validation.mjs";

export const storefrontFields = [
  { name: "brand", label: "Store name", max: 45 },
  { name: "season", label: "Season", max: 65 },
  { name: "collectionTitle", label: "Collection title", max: 90 },
  { name: "collectionDescription", label: "Collection introduction", max: 360, multiline: true },
  { name: "houseQuote", label: "House quote", max: 240, multiline: true },
  { name: "houseDescription", label: "About the house", max: 500, multiline: true },
  { name: "houseClosing", label: "About the house, second paragraph", max: 500, multiline: true },
  { name: "contactEmail", label: "Contact email", max: 254, type: "email" },
];

export const lookFields = [
  { name: "title", label: "Look title", max: 65 },
  { name: "word", label: "Runway word", max: 24 },
  { name: "gender", label: "Collection filter", choices: ["Men", "Women"] },
  { name: "category", label: "Category", max: 50 },
  { name: "description", label: "Look description", max: 280, multiline: true },
];

export const imageFields = [
  { name: "modelImage", label: "Model image", hint: "Use a cutout with a transparent background." },
  { name: "worldImage", label: "Backdrop" },
];

export const imageLimit = 6 * 1024 * 1024;
export const maxLookScenes = 5;
const addLookIntent = "add-look";
const deleteLookIntent = "delete-look";
const addProductIntent = "add-product";
const deleteProductIntent = "delete-product";
const addSceneIntent = "add-scene";
const deleteSceneIntent = "delete-scene";
const earlierSceneIntent = "earlier-scene";
const laterSceneIntent = "later-scene";

export function selectPanel(draft, selected) {
  if (selected === "settings" || draft.looks.some((look) => look.id === selected)) return selected;
  return draft.looks[0].id;
}

function updateText(target, fields, form) {
  for (const field of fields) {
    const value = form.get(field.name);
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) throw new FormError(`Enter a value for ${field.label.toLowerCase()}.`, field.name);
    if (field.max && text.length > field.max) {
      throw new FormError(`Use at most ${field.max} characters.`, field.name);
    }
    if (field.choices && !field.choices.includes(text)) {
      throw new FormError("Choose one of the available options.", field.name);
    }
    if (field.type === "email" && !isEmail(text)) {
      throw new FormError("Enter a valid contact email address.", field.name);
    }
    target[field.name] = text;
  }
}

function updateWordColor(look, form) {
  const color = form.get("wordColor");
  const opacity = form.get("wordOpacity");
  if (color === null && opacity === null) return;
  if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) {
    throw new FormError("Choose a valid runway word color.", "wordColor");
  }
  if (typeof opacity !== "string" || !/^(?:0|[1-9]\d?|100)$/.test(opacity)) {
    throw new FormError("Choose a blend level between 0 and 100.", "wordOpacity");
  }

  const channels = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  look.word_c = `rgba(${channels.join(", ")}, ${Number(opacity) / 100})`;
}

function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
  if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function lookScenes(look) {
  if (Array.isArray(look.scenes) && look.scenes.length) {
    return look.scenes.map(({ modelImage = null, worldImage = null }) => ({ modelImage, worldImage }));
  }
  return [{ modelImage: look.modelImage ?? null, worldImage: look.worldImage ?? null }];
}

async function updateSceneImage(scene, field, index, form) {
  const fieldName = `scene-${index}-${field.name}`;
  const submittedFile = form.get(fieldName);
  const legacyFile = index === 0 ? form.get(field.name) : null;
  const file = submittedFile instanceof File ? submittedFile : legacyFile;
  if (file instanceof File && file.size) {
    if (file.size > imageLimit) throw new FormError("Choose an image smaller than 6 MB.", fieldName);
    const bytes = Buffer.from(await file.arrayBuffer());
    const type = imageType(bytes);
    if (!type) throw new FormError("Choose a JPEG, PNG, or WebP image.", fieldName);
    const id = randomUUID();
    scene[field.name] = id;
    return { id, type, bytes };
  }
  if (form.get(`reset-${fieldName}`) === "yes"
    || (index === 0 && form.get(`reset-${field.name}`) === "yes")) {
    scene[field.name] = null;
  }
  return null;
}

function sceneActionIndex(form, scenes) {
  const rawIndex = form.get("scene-index");
  if (typeof rawIndex !== "string" || !/^(?:0|[1-9]\d*)$/.test(rawIndex)) {
    throw new FormError("Select an image scene.");
  }
  const index = Number(rawIndex);
  if (!Number.isSafeInteger(index) || index >= scenes.length) {
    throw new FormError("Select an image scene.");
  }
  return index;
}

async function updateScenes(look, form, intent) {
  const scenes = lookScenes(look);
  const submittedCount = form.get("scene-count");
  const count = submittedCount === null ? scenes.length : Number(submittedCount);
  if (!Number.isInteger(count) || count < 1 || count > maxLookScenes || count !== scenes.length) {
    throw new FormError("Reload the editor and try changing the image scenes again.", "scene-count");
  }

  const images = [];
  for (const [index, scene] of scenes.entries()) {
    for (const field of imageFields) {
      const image = await updateSceneImage(scene, field, index, form);
      if (image) images.push(image);
    }
  }

  if (intent === addSceneIntent) {
    if (scenes.length >= maxLookScenes) throw new FormError(`A look can have up to ${maxLookScenes} image scenes.`);
    scenes.push({ modelImage: null, worldImage: null });
  } else if (intent === deleteSceneIntent) {
    if (scenes.length <= 1) throw new FormError("At least one image scene must remain.");
    scenes.splice(sceneActionIndex(form, scenes), 1);
  } else if (intent === earlierSceneIntent || intent === laterSceneIntent) {
    const index = sceneActionIndex(form, scenes);
    const target = intent === earlierSceneIntent ? index - 1 : index + 1;
    if (target >= 0 && target < scenes.length) {
      [scenes[index], scenes[target]] = [scenes[target], scenes[index]];
    }
  }

  look.scenes = scenes;
  look.modelImage = scenes[0].modelImage;
  look.worldImage = scenes[0].worldImage;
  return images;
}

function normalizeShopifyProductId(value, field) {
  const productId = typeof value === "string" ? value.trim() : "";
  const match = /^(?:gid:\/\/shopify\/Product\/)?([1-9]\d{0,19})$/.exec(productId);
  if (!match) throw new FormError("Enter a Shopify product ID, such as 123456789.", field);
  return `gid://shopify/Product/${match[1]}`;
}

function normalizeShopifyVariantIds(values, field, required = false) {
  if (values.length > 25) throw new FormError("Choose no more than 25 Shopify variants.", field);
  const ids = values.map((value) => {
    const variantId = typeof value === "string" ? value.trim() : "";
    const match = /^(?:gid:\/\/shopify\/ProductVariant\/)?([1-9]\d{0,19})$/.exec(variantId);
    if (!match) throw new FormError("Choose valid Shopify product variants.", field);
    return `gid://shopify/ProductVariant/${match[1]}`;
  });
  const uniqueIds = [...new Set(ids)];
  if (required && !uniqueIds.length) throw new FormError("Choose at least one available Shopify variant.", field);
  return uniqueIds;
}

function productName(value, field) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) throw new FormError("Enter a product name.", field);
  if (name.length > 100) throw new FormError("Use at most 100 characters.", field);
  return name;
}

function productMaterial(value, field) {
  const material = typeof value === "string" ? value.trim() : "";
  if (material.length > 120) throw new FormError("Use at most 120 characters.", field);
  return material;
}

function productSizes(value, field) {
  const rawSizes = typeof value === "string" ? value.trim() : "";
  const sizes = rawSizes.split(",").map((size) => size.trim());
  if (!rawSizes || sizes.length > 24 || sizes.some((size) => !size || size.length > 24)) {
    throw new FormError("Enter between 1 and 24 sizes, separated by commas.", field);
  }
  if (new Set(sizes.map((size) => size.toLowerCase())).size !== sizes.length) {
    throw new FormError("Each size must be unique.", field);
  }
  return sizes;
}

function productPrice(value, field) {
  const price = typeof value === "string" ? value.trim() : "";
  if (!/^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(price)) {
    throw new FormError("Enter a price of up to 99,999,999.99.", field);
  }
  return Number(price);
}

function updateProducts(look, form) {
  for (const [index, piece] of look.pieces.entries()) {
    const nameField = `product-${index}-name`;
    const materialField = `product-${index}-material`;
    const priceField = `product-${index}-price`;
    const productIdField = `product-${index}-id`;
    const sizesField = `product-${index}-sizes`;
    piece.name = productName(form.get(nameField), nameField);
    piece.material = productMaterial(form.get(materialField), materialField);
    if (form.has(priceField)) piece.price = productPrice(form.get(priceField), priceField);
    if (form.has(sizesField)) piece.sizes = productSizes(form.get(sizesField), sizesField);
    const input = form.get(productIdField);
    const productId = typeof input === "string" ? input.trim() : "";
    if (!productId) {
      delete piece.shopifyProductId;
      delete piece.shopifyVariantIds;
      continue;
    }
    piece.shopifyProductId = normalizeShopifyProductId(productId, productIdField);
    const variantIdsField = `product-${index}-variants`;
    piece.shopifyVariantIds = normalizeShopifyVariantIds(form.getAll(variantIdsField), variantIdsField);
  }
}

function newProduct(form) {
  const nameField = "new-product-name";
  const name = productName(form.get(nameField), nameField);
  const materialField = "new-product-material";
  const material = productMaterial(form.get(materialField), materialField);
  const priceField = "new-product-price";
  const sizesField = "new-product-sizes";
  const productIdField = "new-product-id";
  const shopifyProductId = normalizeShopifyProductId(form.get(productIdField), productIdField);
  const variantIdsField = "new-product-variants";
  const shopifyVariantIds = normalizeShopifyVariantIds(form.getAll(variantIdsField), variantIdsField, true);
  return {
    name,
    material,
    ...(form.has(priceField) ? { price: productPrice(form.get(priceField), priceField) } : {}),
    ...(form.has(sizesField) ? { sizes: productSizes(form.get(sizesField), sizesField) } : {}),
    position: "mid",
    shopifyProductId,
    shopifyVariantIds,
  };
}

function deleteProduct(draft, panel, form) {
  const look = draft.looks.find((item) => item.id === panel);
  const rawIndex = form.get("delete-product");
  if (panel === "settings" || !look || typeof rawIndex !== "string" || !/^(?:0|[1-9]\d*)$/.test(rawIndex)) {
    throw new FormError("Select a product to delete.");
  }
  const index = Number(rawIndex);
  if (!Number.isSafeInteger(index) || index >= look.pieces.length) {
    throw new FormError("Select a product to delete.");
  }
  look.pieces.splice(index, 1);
}

function addLook(draft) {
  const number = draft.looks.length + 1;
  const art = ((number - 1) % starterLooks.length) + 1;
  const look = structuredClone(starterLooks[art - 1]);
  draft.looks.push({
    ...look,
    id: `look-${randomUUID()}`,
    art,
    word: `LOOK${number}`,
    title: `New Look ${number}`,
    category: "Collection",
    description: "Add a description for this look.",
    modelImage: null,
    worldImage: null,
    scenes: [{ modelImage: null, worldImage: null }],
    pieces: [],
  });
}

export async function editDraft(draft, panel, form, intent) {
  if (intent === deleteProductIntent) {
    deleteProduct(draft, panel, form);
    return [];
  }

  if (intent === deleteLookIntent) {
    const index = draft.looks.findIndex((look) => look.id === panel);
    if (index < 0) throw new FormError("Select a runway look to delete.");
    if (draft.looks.length <= 1) {
      throw new FormError("At least one runway look must remain.");
    }
    draft.looks.splice(index, 1);
    return [];
  }

  if (panel === "settings") {
    if ([addProductIntent, addSceneIntent, deleteSceneIntent, earlierSceneIntent, laterSceneIntent].includes(intent)) {
      throw new FormError("Select a runway look to update its products or images.");
    }
    updateText(draft, storefrontFields, form);
    if (intent === addLookIntent) addLook(draft);
    return [];
  }

  const index = draft.looks.findIndex((look) => look.id === panel);
  const look = draft.looks[index];
  updateText(look, lookFields, form);
  updateWordColor(look, form);
  updateProducts(look, form);
  const product = intent === addProductIntent ? newProduct(form) : null;
  const images = await updateScenes(look, form, intent);
  if (intent === "earlier" && index > 0) {
    [draft.looks[index - 1], draft.looks[index]] = [look, draft.looks[index - 1]];
  }
  if (intent === "later" && index < draft.looks.length - 1) {
    [draft.looks[index], draft.looks[index + 1]] = [draft.looks[index + 1], look];
  }
  if (intent === addLookIntent) addLook(draft);
  if (product) look.pieces.push(product);
  return images;
}
