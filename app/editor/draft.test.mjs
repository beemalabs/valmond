import assert from "node:assert/strict";
import test from "node:test";
import { starter } from "../storefront/content.mjs";
import { editDraft, lookFields, maxLookScenes, storefrontFields } from "./draft.mjs";
import { FormError } from "../validation.mjs";

function lookForm(look) {
  const form = new FormData();
  for (const field of lookFields) form.set(field.name, look[field.name]);
  form.set("wordColor", "#e8dac6");
  form.set("wordOpacity", "79");
  for (const [index, piece] of look.pieces.entries()) {
    form.set(`product-${index}-name`, piece.name);
    form.set(`product-${index}-material`, piece.material);
    form.set(`product-${index}-price`, String(piece.price));
    form.set(`product-${index}-id`, piece.shopifyProductId ?? "");
    form.set(`product-${index}-sizes`, piece.sizes?.join(", ") ?? (piece.position === "feet" ? "EU 36, EU 37" : "XS, S, M, L, XL"));
    for (const variantId of piece.shopifyVariantIds ?? []) form.append(`product-${index}-variants`, variantId);
  }
  return form;
}

test("every starter product has shopper-selectable sizes", () => {
  const products = starter.looks.flatMap((look) => look.pieces);
  assert.ok(products.length > 0);
  assert.ok(products.every((piece) => Array.isArray(piece.sizes) && piece.sizes.length > 0));
});

test("merchants can add empty runway looks from settings or a look panel", async () => {
  const draft = structuredClone(starter);
  const settingsForm = new FormData();
  for (const field of storefrontFields) settingsForm.set(field.name, draft[field.name]);
  const form = lookForm(draft.looks[0]);
  const originalCount = draft.looks.length;

  await editDraft(draft, "settings", settingsForm, "add-look");
  await editDraft(draft, draft.looks[0].id, form, "add-look");

  assert.equal(draft.looks.length, originalCount + 2);
  assert.equal(draft.looks.at(-2).title, `New Look ${originalCount + 1}`);
  assert.equal(draft.looks.at(-1).title, `New Look ${originalCount + 2}`);
  assert.notEqual(draft.looks.at(-2).id, draft.looks.at(-1).id);
  assert.deepEqual(draft.looks.at(-1).pieces, []);
  assert.equal(draft.looks.at(-1).modelImage, null);
  assert.equal(draft.looks.at(-1).worldImage, null);
  assert.equal(starter.looks.length, originalCount);
});

test("merchants can upload and organize paired model and backdrop scenes", async () => {
  const draft = structuredClone(starter);
  const look = draft.looks[0];
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const firstScene = lookForm(look);
  firstScene.set("scene-count", "1");
  firstScene.set("scene-0-modelImage", new File([png], "model-one.png", { type: "image/png" }));
  firstScene.set("scene-0-worldImage", new File([png], "backdrop-one.png", { type: "image/png" }));
  await editDraft(draft, look.id, firstScene, "save");

  const addScene = lookForm(look);
  addScene.set("scene-count", "1");
  await editDraft(draft, look.id, addScene, "add-scene");
  assert.equal(look.scenes.length, 2);

  const secondScene = lookForm(look);
  secondScene.set("scene-count", "2");
  secondScene.set("scene-1-modelImage", new File([png], "model-two.png", { type: "image/png" }));
  secondScene.set("scene-1-worldImage", new File([png], "backdrop-two.png", { type: "image/png" }));
  await editDraft(draft, look.id, secondScene, "save");
  assert.notEqual(look.scenes[0].modelImage, look.scenes[1].modelImage);
  assert.notEqual(look.scenes[0].worldImage, look.scenes[1].worldImage);
  const secondModelImage = look.scenes[1].modelImage;
  const secondWorldImage = look.scenes[1].worldImage;

  const reorder = lookForm(look);
  reorder.set("scene-count", "2");
  reorder.set("scene-index", "0");
  await editDraft(draft, look.id, reorder, "later-scene");
  assert.equal(look.scenes[0].modelImage, secondModelImage);
  assert.equal(look.scenes[0].worldImage, secondWorldImage);
  assert.equal(look.modelImage, look.scenes[0].modelImage);
  assert.equal(look.worldImage, look.scenes[0].worldImage);

  const removeScene = lookForm(look);
  removeScene.set("scene-count", "2");
  removeScene.set("scene-index", "1");
  await editDraft(draft, look.id, removeScene, "delete-scene");
  assert.equal(look.scenes.length, 1);
  assert.equal(look.modelImage, secondModelImage);
  assert.equal(look.worldImage, secondWorldImage);

  const deleteLastScene = lookForm(look);
  deleteLastScene.set("scene-count", "1");
  deleteLastScene.set("scene-index", "0");
  await assert.rejects(
    editDraft(draft, look.id, deleteLastScene, "delete-scene"),
    (error) => error instanceof FormError && error.message === "At least one image scene must remain.",
  );

  while (look.scenes.length < maxLookScenes) {
    const addAnotherScene = lookForm(look);
    addAnotherScene.set("scene-count", String(look.scenes.length));
    await editDraft(draft, look.id, addAnotherScene, "add-scene");
  }
  const tooManyScenes = lookForm(look);
  tooManyScenes.set("scene-count", String(maxLookScenes));
  await assert.rejects(
    editDraft(draft, look.id, tooManyScenes, "add-scene"),
    (error) => error instanceof FormError && error.message === `A look can have up to ${maxLookScenes} image scenes.`,
  );
});

test("merchants can delete a selected look but must keep one", async () => {
  const draft = structuredClone(starter);
  const selectedId = draft.looks[2].id;
  const originalCount = draft.looks.length;

  await editDraft(draft, selectedId, new FormData(), "delete-look");

  assert.equal(draft.looks.length, originalCount - 1);
  assert.equal(draft.looks.some((look) => look.id === selectedId), false);

  const lastLookDraft = { ...draft, looks: [draft.looks[0]] };
  await assert.rejects(
    editDraft(lastLookDraft, lastLookDraft.looks[0].id, new FormData(), "delete-look"),
    (error) => error instanceof FormError && error.message === "At least one runway look must remain.",
  );
});

test("merchants can add a product with selected Shopify variants to a look", async () => {
  const draft = structuredClone(starter);
  const look = { ...structuredClone(draft.looks[0]), id: "look-with-products", pieces: [] };
  draft.looks.push(look);
  const form = new FormData();
  for (const field of lookFields) form.set(field.name, look[field.name]);
  form.set("new-product-name", "Linen jacket");
  form.set("new-product-material", "European linen");
  form.set("new-product-price", "249.50");
  form.set("new-product-sizes", "XS, S, M, L, XL");
  form.set("new-product-id", "123456789");
  form.append("new-product-variants", "gid://shopify/ProductVariant/987654321");

  await editDraft(draft, look.id, form, "add-product");

  assert.deepEqual(look.pieces, [{
    name: "Linen jacket",
    material: "European linen",
    price: 249.5,
    sizes: ["XS", "S", "M", "L", "XL"],
    position: "mid",
    shopifyProductId: "gid://shopify/Product/123456789",
    shopifyVariantIds: ["gid://shopify/ProductVariant/987654321"],
  }]);
});

test("merchants must enter a valid Shopify ID when adding a product", async () => {
  const draft = structuredClone(starter);
  const look = { ...structuredClone(draft.looks[0]), id: "look-invalid-product", pieces: [] };
  draft.looks.push(look);
  const form = new FormData();
  for (const field of lookFields) form.set(field.name, look[field.name]);
  form.set("new-product-name", "Linen jacket");
  form.set("new-product-material", "");
  form.set("new-product-price", "249.50");
  form.set("new-product-sizes", "XS, S, M, L, XL");
  form.set("new-product-id", "not-a-shopify-id");

  await assert.rejects(
    editDraft(draft, look.id, form, "add-product"),
    (error) => error instanceof FormError && error.field === "new-product-id",
  );
  assert.deepEqual(look.pieces, []);
});

test("merchants can edit product details and Shopify IDs", async () => {
  const draft = structuredClone(starter);
  const look = draft.looks[0];
  const form = lookForm(look);
  form.set("product-0-name", "Reworked bomber");
  form.set("product-0-material", "Recycled nylon");
  form.set("product-0-price", "915.25");
  form.set("product-0-id", "gid://shopify/Product/987654321");
  form.set("product-0-variants", "gid://shopify/ProductVariant/987654321");
  form.set("product-0-sizes", "XS, S, M, L");

  await editDraft(draft, look.id, form, "save");

  assert.equal(look.pieces[0].name, "Reworked bomber");
  assert.equal(look.pieces[0].material, "Recycled nylon");
  assert.equal(look.pieces[0].price, 915.25);
  assert.deepEqual(look.pieces[0].sizes, ["XS", "S", "M", "L"]);
  assert.equal(look.pieces[0].shopifyProductId, "gid://shopify/Product/987654321");
  assert.deepEqual(look.pieces[0].shopifyVariantIds, ["gid://shopify/ProductVariant/987654321"]);
});

test("adding a product requires at least one valid Shopify variant", async () => {
  const draft = structuredClone(starter);
  const look = { ...structuredClone(draft.looks[0]), id: "look-without-variant", pieces: [] };
  draft.looks.push(look);
  const form = new FormData();
  for (const field of lookFields) form.set(field.name, look[field.name]);
  form.set("new-product-name", "Linen jacket");
  form.set("new-product-material", "");
  form.set("new-product-price", "249.50");
  form.set("new-product-sizes", "XS, S, M, L, XL");
  form.set("new-product-id", "123456789");
  form.set("new-product-variants", "not-a-shopify-variant");

  await assert.rejects(
    editDraft(draft, look.id, form, "add-product"),
    (error) => error instanceof FormError && error.field === "new-product-variants",
  );
  assert.deepEqual(look.pieces, []);
});

test("adding a product without selecting a variant is rejected", async () => {
  const draft = structuredClone(starter);
  const look = { ...structuredClone(draft.looks[0]), id: "look-with-no-selected-variant", pieces: [] };
  draft.looks.push(look);
  const form = new FormData();
  for (const field of lookFields) form.set(field.name, look[field.name]);
  form.set("new-product-name", "Linen jacket");
  form.set("new-product-material", "");
  form.set("new-product-price", "249.50");
  form.set("new-product-sizes", "XS, S, M, L, XL");
  form.set("new-product-id", "123456789");

  await assert.rejects(
    editDraft(draft, look.id, form, "add-product"),
    (error) => error instanceof FormError
      && error.field === "new-product-variants"
      && error.message === "Choose at least one available Shopify variant.",
  );
  assert.deepEqual(look.pieces, []);
});

test("product sizes must be present, unique, and within the supported limit", async () => {
  const invalidSizeLists = [
    "",
    "XS, S, xs",
    "S".repeat(25),
    Array.from({ length: 25 }, (_, index) => `Size ${index + 1}`).join(", "),
  ];

  for (const sizes of invalidSizeLists) {
    const draft = structuredClone(starter);
    const look = draft.looks[0];
    const form = lookForm(look);
    form.set("product-0-sizes", sizes);
    await assert.rejects(
      editDraft(draft, look.id, form, "save"),
      (error) => error instanceof FormError && error.field === "product-0-sizes",
    );
  }
});

test("merchants can change runway word color and blend level", async () => {
  const draft = structuredClone(starter);
  const look = draft.looks[0];
  const form = lookForm(look);
  form.set("wordColor", "#123456");
  form.set("wordOpacity", "42");

  await editDraft(draft, look.id, form, "save");

  assert.equal(look.word_c, "rgba(18, 52, 86, 0.42)");
});

test("runway word color rejects invalid color and opacity values", async () => {
  const draft = structuredClone(starter);
  const look = draft.looks[0];
  const form = lookForm(look);
  form.set("wordColor", "red; background:url(https://example.invalid)");
  await assert.rejects(
    editDraft(draft, look.id, form, "save"),
    (error) => error instanceof FormError && error.field === "wordColor",
  );

  const invalidOpacityForm = lookForm(look);
  invalidOpacityForm.set("wordOpacity", "101");
  await assert.rejects(
    editDraft(draft, look.id, invalidOpacityForm, "save"),
    (error) => error instanceof FormError && error.field === "wordOpacity",
  );
});

test("merchants can delete a product from a look", async () => {
  const draft = structuredClone(starter);
  const look = draft.looks[0];
  const removedName = look.pieces[1].name;
  const form = new FormData();
  form.set("delete-product", "1");

  await editDraft(draft, look.id, form, "delete-product");

  assert.equal(look.pieces.length, 3);
  assert.equal(look.pieces.some((piece) => piece.name === removedName), false);
});
