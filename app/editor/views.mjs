import { escapeHtml as h } from "../http/html.mjs";
import { modelSource, publicPath, worldSource } from "../storefront/content.mjs";
import { imageFields, lookFields, selectPanel, storefrontFields } from "./draft.mjs";

const number = (index) => String(index + 1).padStart(2, "0");

export function editorPath(panel, notice) {
  const query = new URLSearchParams();
  if (panel) query.set("panel", panel);
  if (notice) query.set("notice", notice);
  return query.size ? `/editor?${query}` : "/editor";
}

function editorDocument(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${h(title)} | Valmond</title>
  <link rel="stylesheet" href="/css/editor.css">
  <script defer src="/js/editor.js"></script>
</head>
<body>
  ${body}
</body>
</html>`;
}

function bar(actions = "") {
  return `<header class="editor-bar">
    <div class="editor-width bar-inner">
      <a class="wordmark" href="/editor" aria-label="Valmond editor">VALMOND</a>
      <div class="bar-actions">${actions}</div>
    </div>
  </header>`;
}

function notice(message, isError = false) {
  if (!message) return "";
  return `<p class="notice${isError ? " notice-error" : ""}" role="${isError ? "alert" : "status"}">${h(message)}</p>`;
}

export function renderLogin({ setup = false, email = "", error = "" } = {}) {
  return editorDocument("Sign in", `
    ${bar('<a class="text-link" href="/">View storefront</a>')}
    <main class="editor-width login-layout">
      <div class="login-art" aria-hidden="true">
        <img class="login-world" src="/assets/worlds/world1.webp" alt="">
        <img class="login-model" src="/assets/looks/look1.webp" alt="">
      </div>
      <div class="login-content">
        <h1>Storefront editor</h1>
        ${setup ? "<p>Create the first merchant account on the server to sign in.</p>" : ""}
        ${notice(error, true)}
        <form method="post" action="/editor/login" class="login-form">
          <label class="field">
            <span>Email</span>
            <input type="email" name="email" value="${h(email)}" autocomplete="username" required maxlength="254">
          </label>
          <label class="field">
            <span>Password</span>
            <input type="password" name="password" autocomplete="current-password" required maxlength="128">
          </label>
          <button class="button primary" type="submit">Sign in</button>
        </form>
      </div>
    </main>`);
}

function artwork(look, className, word = false) {
  return `<span class="${className}" aria-hidden="true">
    <img class="art-world" src="${h(worldSource(look, true))}" alt="">
    ${word ? `<span class="art-word" style="--art-word:${look.word_c}">${h(look.word)}</span>` : ""}
    <img class="art-model" src="${h(modelSource(look))}" alt="">
  </span>`;
}

function rail(draft, panel) {
  return `<nav class="look-rail" aria-label="Storefront sections">
    <button type="submit" class="settings-link" name="intent" value="open:settings"${panel === "settings" ? ' aria-current="true"' : ""}>Store settings</button>
    <h2>Runway looks</h2>
    <ol class="look-list">
      ${draft.looks.map((look, index) => `<li>
        <button class="look-link" type="submit" name="intent" value="open:${look.id}"${panel === look.id ? ' aria-current="true"' : ""}>
          <span class="look-number">${number(index)}</span>
          ${artwork(look, "look-thumb")}
          <span class="look-name">${h(look.title)}</span>
        </button>
      </li>`).join("")}
    </ol>
    <button class="button quiet add-look" type="submit" name="intent" value="add-look">Add runway look</button>
  </nav>`;
}

function fieldMessage(field, error) {
  return error?.field === field ? `<span class="field-error" id="error-${field}">${h(error.message)}</span>` : "";
}

function fieldState(field, error) {
  return error?.field === field ? ` aria-invalid="true" aria-describedby="error-${field}" autofocus` : "";
}

function textField(field, currentValue, { values, error } = {}) {
  const { choices, label, max, multiline, name, type } = field;
  const value = values?.get(name) ?? currentValue;
  const attrs = `name="${name}" id="field-${name}" ${max ? `maxlength="${max}" ` : ""}required${fieldState(name, error)}`;
  let input;
  if (choices) {
    input = `<select ${attrs}>${choices.map((choice) => `<option${choice === value ? " selected" : ""}>${h(choice)}</option>`).join("")}</select>`;
  } else if (multiline) {
    input = `<textarea ${attrs} rows="3">${h(value)}</textarea>`;
  } else {
    input = `<input type="${type ?? "text"}" ${attrs} value="${h(value)}">`;
  }
  return `<div class="field${multiline ? " field-wide" : ""}">
    <label for="field-${name}">${h(label)}</label>
    ${input}
    ${fieldMessage(name, error)}
  </div>`;
}

function imageField(field, look, error) {
  const help = field.hint ? `${field.hint} ` : "";
  return `<div class="field">
    <label for="field-${field.name}">${field.label}</label>
    <input id="field-${field.name}" name="${field.name}" type="file" accept="image/jpeg,image/png,image/webp"${fieldState(field.name, error)}>
    ${fieldMessage(field.name, error)}
    <span class="field-hint">${help}JPEG, PNG or WebP, up to 6 MB.</span>
    ${look[field.name] ? `<label class="image-reset"><input type="checkbox" name="reset-${field.name}" value="yes"> Restore original image</label>` : ""}
  </div>`;
}

function productField(piece, index, { values, error }) {
  const name = `product-${index}-name`;
  const material = `product-${index}-material`;
  const price = `product-${index}-price`;
  const productId = `product-${index}-id`;
  return `<div class="product-entry" aria-labelledby="product-heading-${index}">
    <h3 id="product-heading-${index}">${h(piece.name)}</h3>
    <div class="field-grid">
      <div class="field">
        <label for="field-${name}">Product name</label>
        <input type="text" id="field-${name}" name="${name}" value="${h(values?.get(name) ?? piece.name)}" maxlength="100"${fieldState(name, error)}>
        ${fieldMessage(name, error)}
      </div>
      <div class="field">
        <label for="field-${price}">Price (USD)</label>
        <input type="text" id="field-${price}" name="${price}" value="${h(values?.get(price) ?? piece.price)}" inputmode="decimal"${fieldState(price, error)}>
        ${fieldMessage(price, error)}
      </div>
      <div class="field">
        <label for="field-${material}">Material or details <span class="field-hint">(optional)</span></label>
        <input type="text" id="field-${material}" name="${material}" value="${h(values?.get(material) ?? piece.material)}" maxlength="120"${fieldState(material, error)}>
        ${fieldMessage(material, error)}
      </div>
      <div class="field">
        <label for="field-${productId}">Shopify product ID <span class="field-hint">(optional)</span></label>
        <input type="text" id="field-${productId}" name="${productId}" value="${h(values?.get(productId) ?? piece.shopifyProductId)}" maxlength="45"${fieldState(productId, error)}>
        ${fieldMessage(productId, error)}
      </div>
    </div>
    <button class="button danger" type="submit" name="delete-product" value="${index}" data-confirm-delete="product" formnovalidate>Delete product</button>
  </div>`;
}

function addProductForm({ values, error }) {
  const name = "new-product-name";
  const material = "new-product-material";
  const price = "new-product-price";
  const productId = "new-product-id";
  return `<h3>Add a product</h3>
    <p class="field-hint">Product name, price, and Shopify product ID are required. Prices are in USD.</p>
    <div class="field-grid">
      <div class="field">
        <label for="field-${name}">Product name</label>
        <input type="text" id="field-${name}" name="${name}" value="${h(values?.get(name) ?? "")}" maxlength="100"${fieldState(name, error)}>
        ${fieldMessage(name, error)}
      </div>
      <div class="field">
        <label for="field-${price}">Price (USD)</label>
        <input type="text" id="field-${price}" name="${price}" value="${h(values?.get(price) ?? "")}" inputmode="decimal"${fieldState(price, error)}>
        ${fieldMessage(price, error)}
      </div>
      <div class="field">
        <label for="field-${material}">Material or details <span class="field-hint">(optional)</span></label>
        <input type="text" id="field-${material}" name="${material}" value="${h(values?.get(material) ?? "")}" maxlength="120"${fieldState(material, error)}>
        ${fieldMessage(material, error)}
      </div>
      <div class="field">
        <label for="field-${productId}">Shopify product ID</label>
        <input type="text" id="field-${productId}" name="${productId}" value="${h(values?.get(productId) ?? "")}" maxlength="45"${fieldState(productId, error)}>
        ${fieldMessage(productId, error)}
      </div>
    </div>
    <button class="button quiet" type="submit" name="intent" value="add-product">Add product</button>`;
}

function editLook(draft, panel, state) {
  const position = draft.looks.findIndex((look) => look.id === panel);
  const look = draft.looks[position];
  return `<section class="editor-panel" aria-labelledby="panel-title">
    <div class="panel-heading">
      <h2 id="panel-title">${h(look.title)}</h2>
      <div class="reorder" role="group" aria-label="Change look order">
        <button class="button quiet" type="submit" name="intent" value="earlier"${position === 0 ? " disabled" : ""}>Move earlier</button>
        <button class="button quiet" type="submit" name="intent" value="later"${position === draft.looks.length - 1 ? " disabled" : ""}>Move later</button>
        <button class="button danger" type="submit" name="intent" value="delete-look" data-confirm-delete="look" formnovalidate${draft.looks.length === 1 ? " disabled" : ""}>Delete look</button>
      </div>
    </div>
    ${draft.looks.length === 1 ? '<p class="field-hint">At least one runway look must remain.</p>' : ""}
    <div class="look-layout">
      <div class="field-grid">
        ${lookFields.map((field) => textField(field, look[field.name], state)).join("")}
      </div>
      ${artwork(look, "look-art", true)}
    </div>
    <div class="field-grid image-fields">
      ${imageFields.map((field) => imageField(field, look, state.error)).join("")}
    </div>
    <fieldset class="products">
      <legend>Shopify products</legend>
      <p class="field-hint">Enter a Shopify product ID for each piece you want to link.</p>
      <div class="field-grid">
        ${look.pieces.length
          ? look.pieces.map((piece, index) => productField(piece, index, state)).join("")
          : '<p class="field-hint">This look has no product pieces yet.</p>'}
      </div>
      ${addProductForm(state)}
    </fieldset>
  </section>`;
}

function editSettings(draft, state) {
  return `<section class="editor-panel" aria-labelledby="panel-title">
    <div class="panel-heading"><h2 id="panel-title">Store settings</h2></div>
    <div class="field-grid settings-fields">
      ${storefrontFields.map((field) => textField(field, draft[field.name], state)).join("")}
    </div>
  </section>`;
}

const notices = {
  saved: "Draft saved.",
  moved: "Look order saved.",
  published: "Storefront published.",
  added: "New runway look added.",
  deleted: "Runway look deleted from draft.",
  "product-added": "Product added to look.",
  "product-deleted": "Product deleted from look draft.",
};

export function renderEditor(site, state = {}) {
  const draft = JSON.parse(site.draft);
  const panel = selectPanel(draft, state.panel);
  const status = !site.published ? "Unpublished"
    : site.published_version === site.draft_version ? "Published" : "Unpublished changes";
  const publicLink = site.published
    ? `<a class="text-link" href="${publicPath(site.slug)}" target="_blank" rel="noopener">View storefront</a>` : "";
  const actions = `${publicLink}<form method="post" action="/editor/logout"><button class="text-link" type="submit">Sign out</button></form>`;
  const message = state.error ? "Check the highlighted field and try again."
    : Object.hasOwn(notices, state.notice) ? notices[state.notice] : "";
  return editorDocument("Storefront editor", `
    ${bar(actions)}
    <main class="editor-width editor-main">
      <div class="editor-heading">
        <div>
          <h1>Storefront editor</h1>
          <p class="store-status"><span>${h(draft.brand)}</span><span class="publication" data-live="${status === "Published"}">${status}</span></p>
        </div>
        <div class="editor-actions">
          <button class="button quiet" type="submit" form="editor-form" name="intent" value="save">Save draft</button>
          <button class="button quiet" type="submit" form="editor-form" name="intent" value="preview">Preview draft</button>
          <button class="button primary" type="submit" form="editor-form" name="intent" value="publish">Publish</button>
        </div>
      </div>
      ${notice(message, Boolean(state.error))}
      <form id="editor-form" method="post" action="/editor" enctype="multipart/form-data" class="editor-layout">
        <input type="hidden" name="panel" value="${panel}">
        <input type="hidden" name="version" value="${site.draft_version}">
        ${rail(draft, panel)}
        ${panel === "settings" ? editSettings(draft, state) : editLook(draft, panel, state)}
      </form>
    </main>`);
}

export function renderMessage(title, message, href = "/", label = "Back to storefront") {
  return editorDocument(title, `
    ${bar()}
    <main class="editor-width message-page">
      <h1>${h(title)}</h1>
      <p>${h(message)}</p>
      <a class="button quiet" href="${h(href)}">${h(label)}</a>
    </main>`);
}
