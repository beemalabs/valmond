import React from "react";
import { api, lookScenes, modelSource, worldSource } from "./api.js";

const settingsFields = [
  { name: "brand", label: "Store name", max: 45 },
  { name: "season", label: "Season", max: 65 },
  { name: "collectionTitle", label: "Collection title", max: 90 },
  { name: "collectionDescription", label: "Collection introduction", max: 360, multiline: true },
  { name: "houseQuote", label: "House quote", max: 240, multiline: true },
  { name: "houseDescription", label: "About the house", max: 500, multiline: true },
  { name: "houseClosing", label: "About the house, second paragraph", max: 500, multiline: true },
  { name: "contactEmail", label: "Contact email", max: 254, type: "email" },
];
const maxLookScenes = 5;
const shopifyFailureMessages = {
  configuration: "Shopify connection settings are incomplete on the Valmond server.",
  verification: "Valmond could not verify Shopify's response. Start the connection again.",
  session: "Your Valmond session expired. Sign in and try connecting again.",
  expired: "This Shopify connection attempt expired or is no longer valid. Start again.",
  authorization: "Shopify could not complete authorization. Check the app version and try again.",
  scope: "Shopify did not grant product access. Check that the app has the read_products scope.",
  connection: "Shopify authorized the store, but Valmond could not save the connection. Try again.",
  "already-connected": "This Valmond storefront is already connected to a different Shopify store.",
  input: "Enter the store domain as store-name.myshopify.com.",
  server: "Valmond could not start the Shopify connection. Try again.",
  disconnect: "Valmond could not disconnect the Shopify store. Try again.",
};
const sceneImageFields = [
  { name: "modelImage", label: "Model image", hint: "Use a cutout with a transparent background." },
  { name: "worldImage", label: "Backdrop", hint: "" },
];

const lookFields = [
  { name: "title", label: "Look title", max: 65 },
  { name: "word", label: "Runway word", max: 24 },
  { name: "gender", label: "Collection filter", choices: ["Men", "Women"] },
  { name: "category", label: "Category", max: 50 },
  { name: "description", label: "Look description", max: 280, multiline: true },
];

const defaultApparelSizes = ["XS", "S", "M", "L", "XL", "XXL"];
const defaultFootwearSizes = Array.from({ length: 11 }, (_, index) => `EU ${index + 36}`);

function wordColorControls(value) {
  const match = /^rgba\(\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3}),\s*((?:0?\.\d+)|0|1(?:\.0+)?)\s*\)$/i.exec(value ?? "");
  if (!match) return { color: "#ffffff", opacity: 100 };
  const channels = match.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return { color: "#ffffff", opacity: 100 };
  return {
    color: `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`,
    opacity: Math.round(Number(match[4]) * 100),
  };
}

function wordColorValue(color, opacity) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  return `rgba(${channels.join(", ")}, ${opacity / 100})`;
}

function Field({ field, value, error, required = true }) {
  const id = `field-${field.name}`;
  const invalid = error?.field === field.name;
  const props = {
    id,
    name: field.name,
    maxLength: field.max,
    defaultValue: value ?? "",
    required,
    "aria-invalid": invalid ? "true" : undefined,
    "aria-describedby": invalid ? `${id}-error` : undefined,
  };
  return <div className={`field${field.multiline ? " field-wide" : ""}`}>
    <label htmlFor={id}>{field.label}</label>
    {field.choices
      ? <select {...props}>{field.choices.map((choice) => <option key={choice}>{choice}</option>)}</select>
      : field.multiline
        ? <textarea {...props} rows="3" />
        : <input {...props} type={field.type ?? "text"} />}
    {invalid && <span className="field-error" id={`${id}-error`}>{error.message}</span>}
  </div>;
}

function applyImportedProduct(form, fieldNames, product, variantIds) {
  const selectedVariants = product.variants.filter((variant) => variantIds.includes(variant.id) && variant.availableForSale);
  const name = form.elements.namedItem(fieldNames.name);
  const price = form.elements.namedItem(fieldNames.price);
  const sizes = form.elements.namedItem(fieldNames.sizes);
  if (name instanceof HTMLInputElement) name.value = product.title.slice(0, 100);
  const usdVariant = selectedVariants.find((variant) => variant.currencyCode === "USD");
  if (price instanceof HTMLInputElement) price.value = usdVariant?.price ?? "";
  const availableSizes = selectedVariants
    .map((variant) => variant.options.find((option) => option.name.toLowerCase() === "size")?.value)
    .filter(Boolean);
  const uniqueSizes = [...new Set(availableSizes)].slice(0, 24).map((size) => size.slice(0, 24));
  if (sizes instanceof HTMLInputElement && uniqueSizes.length) sizes.value = uniqueSizes.join(", ");
  else if (sizes instanceof HTMLInputElement && !selectedVariants.length) sizes.value = "";
}

function ShopifyProductPicker({
  products, productId, variantIds = [], productIdField, variantIdField, fieldNames, required = false,
}) {
  const [selectedProductId, setSelectedProductId] = React.useState(productId ?? "");
  const [selectedVariantIds, setSelectedVariantIds] = React.useState(variantIds);
  const initializedProduct = React.useRef("");
  const selectedProduct = products.find((product) => product.id === selectedProductId);

  React.useEffect(() => {
    if (!selectedProduct || initializedProduct.current === selectedProduct.id) return;
    initializedProduct.current = selectedProduct.id;
    setSelectedVariantIds(variantIds.length
      ? variantIds
      : selectedProduct.variants.filter((variant) => variant.availableForSale).map((variant) => variant.id));
  }, [selectedProduct, variantIds]);

  function chooseProduct(event) {
    const productIdValue = event.currentTarget.value;
    const product = products.find((item) => item.id === productIdValue);
    setSelectedProductId(productIdValue);
    if (!product) {
      initializedProduct.current = "";
      setSelectedVariantIds([]);
      return;
    }
    const availableIds = product.variants.filter((variant) => variant.availableForSale).map((variant) => variant.id);
    initializedProduct.current = product.id;
    setSelectedVariantIds(availableIds);
    applyImportedProduct(event.currentTarget.form, fieldNames, product, availableIds);
  }

  function toggleVariant(variant, checked, form) {
    const nextIds = checked
      ? [...selectedVariantIds, variant.id]
      : selectedVariantIds.filter((id) => id !== variant.id);
    setSelectedVariantIds(nextIds);
    if (selectedProduct && form) applyImportedProduct(form, fieldNames, selectedProduct, nextIds);
  }

  const displayedVariantIds = new Set((selectedProduct?.variants ?? []).map((variant) => variant.id));
  const retainedVariantIds = selectedVariantIds.filter((id) => !displayedVariantIds.has(id)
    || selectedProduct?.variants.some((variant) => variant.id === id && !variant.availableForSale));
  const productOptions = products.map((product) => {
    const currency = product.variants[0]?.currencyCode;
    const startingPrice = product.variants.find((variant) => variant.availableForSale)?.price
      ?? product.variants[0]?.price;
    return <option key={product.id} value={product.id}>
      {product.title}{startingPrice && currency ? ` · ${currency} ${startingPrice}` : ""}{product.variantsTruncated ? " · first 25 variants" : ""}
    </option>;
  });
  return <>
    <label className="field shopify-product-picker">
      <span>Choose an imported Shopify product</span>
      <select id={productIdField} name={productIdField} value={selectedProductId} onChange={chooseProduct} required={required}>
        <option value="">{products.length ? "Select a product…" : "Sync products from Shopify first"}</option>
        {selectedProductId && !selectedProduct && <option value={selectedProductId}>Previously linked product (not in imported catalog)</option>}
        {productOptions}
      </select>
    </label>
    {selectedProduct ? <fieldset className="shopify-variant-picker">
      <legend>Choose variants</legend>
      <p className="field-hint">Selected variants are saved with this runway piece. Shopify “Size” options populate its sizes; the first selected USD variant sets its price.</p>
      <div className="shopify-variant-picker__list">
        {selectedProduct.variants.map((variant) => <label key={variant.id}>
          <input
            type="checkbox"
            name={variantIdField}
            value={variant.id}
            checked={selectedVariantIds.includes(variant.id)}
            disabled={!variant.availableForSale}
            onChange={(event) => toggleVariant(variant, event.currentTarget.checked, event.currentTarget.form)}
          />
          <span>{variant.title}{variant.price && variant.currencyCode ? ` · ${variant.currencyCode} ${variant.price}` : ""}{!variant.availableForSale ? " · unavailable" : ""}</span>
        </label>)}
      </div>
      {retainedVariantIds.map((id) => <input key={id} type="hidden" name={variantIdField} value={id} />)}
      {selectedProduct.variantsTruncated && <span className="field-hint">Only the first 25 variants are imported. Review this product’s full variant list in Shopify before publishing.</span>}
    </fieldset> : selectedVariantIds.map((id) => <input key={id} type="hidden" name={variantIdField} value={id} />)}
  </>;
}

function ProductField({ piece, index, error, shopifyProducts }) {
  const defaultSizes = piece.position === "feet" ? defaultFootwearSizes : defaultApparelSizes;
  const fields = [
    { name: `product-${index}-name`, label: "Product name", max: 100 },
    { name: `product-${index}-price`, label: "Price (USD)", type: "text" },
    { name: `product-${index}-material`, label: "Material or details (optional)", max: 120, required: false },
    { name: `product-${index}-sizes`, label: "Available sizes (comma-separated)", max: 600 },
  ];
  const values = [
    piece.name,
    piece.price,
    piece.material,
    Array.isArray(piece.sizes) && piece.sizes.length ? piece.sizes.join(", ") : defaultSizes.join(", "),
  ];
  return <div className="product-entry">
    <h3>{piece.name}</h3>
    <ShopifyProductPicker
      products={shopifyProducts}
      productId={piece.shopifyProductId}
      variantIds={piece.shopifyVariantIds}
      productIdField={`product-${index}-id`}
      variantIdField={`product-${index}-variants`}
      fieldNames={{
        name: `product-${index}-name`,
        price: `product-${index}-price`,
        sizes: `product-${index}-sizes`,
      }}
    />
    {error && [`product-${index}-id`, `product-${index}-variants`].includes(error.field)
      && <p className="field-error" role="alert">{error.message}</p>}
    <div className="field-grid">{fields.map((field, position) => {
      const fieldError = error?.field === field.name ? error : null;
      const id = `field-${field.name}`;
      const value = values[position];
      return <div className="field" key={field.name}>
        <label htmlFor={id}>{field.label}</label>
        <input id={id} name={field.name} defaultValue={value} maxLength={field.max} inputMode={position === 1 ? "decimal" : undefined} required={field.required !== false} aria-invalid={fieldError ? "true" : undefined} />
        {fieldError && <span className="field-error">{fieldError.message}</span>}
      </div>;
    })}</div>
    <button className="button danger" type="submit" name="delete-product" value={index} data-confirm-delete="product" formNoValidate>Delete product</button>
  </div>;
}

function Artwork({
  look,
  showWord = false,
  sceneIndex = 0,
  modelPreview,
  worldPreview,
  wordColor,
  resetModel = false,
  resetWorld = false,
}) {
  const scenes = lookScenes(look);
  const modelLook = resetModel
    ? { ...look, scenes: scenes.map((item, index) => index === sceneIndex ? { ...item, modelImage: null } : item) }
    : look;
  const worldLook = resetWorld
    ? { ...look, scenes: scenes.map((item, index) => index === sceneIndex ? { ...item, worldImage: null } : item) }
    : look;
  return <span className={showWord ? "look-art look-art--large" : "look-thumb"} aria-hidden="true">
    <img className="art-world" src={worldPreview ?? worldSource(worldLook, true, "webp", sceneIndex)} alt="" />
    {showWord && <span className="art-word" style={{ "--art-word": wordColor ?? look.word_c }}>{look.word}</span>}
    <img className="art-model" src={modelPreview ?? modelSource(modelLook, "webp", sceneIndex)} alt="" />
  </span>;
}

function Login({ onLogin, initialError = "" }) {
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const form = new FormData(event.currentTarget);
      const body = new URLSearchParams();
      body.set("email", form.get("email"));
      body.set("password", form.get("password"));
      await api("/api/editor/login", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
      onLogin();
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header className="editor-bar"><div className="editor-width bar-inner"><a className="wordmark" href="/editor">VALMOND</a><div className="bar-actions"><a className="text-link" href="/">View storefront</a></div></div></header>
    <main className="editor-width login-layout">
      <div className="login-art" aria-hidden="true"><img className="login-world" src="/assets/worlds/world1.webp" alt="" /><img className="login-model" src="/assets/looks/look1.webp" alt="" /></div>
      <div className="login-content"><h1>Storefront editor</h1><p>Sign in to manage your runway, products, and storefront.</p>
        {(error || initialError) && <p className="notice notice-error" role="alert">{error || initialError}</p>}
        <form className="login-form" onSubmit={submit}>
          <label className="field"><span>Email</span><input type="email" name="email" autoComplete="username" required maxLength={254} /></label>
          <label className="field"><span>Password</span><input type="password" name="password" autoComplete="current-password" required maxLength={128} /></label>
          <button className="button primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </div>
    </main>
  </>;
}

export function Editor() {
  const [site, setSite] = React.useState(null);
  const [authenticated, setAuthenticated] = React.useState(null);
  const [selectedPanel, setSelectedPanel] = React.useState(new URLSearchParams(window.location.search).get("panel") ?? "settings");
  const [error, setError] = React.useState(null);
  const [notice, setNotice] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [imageFiles, setImageFiles] = React.useState({});
  const [imagePreviews, setImagePreviews] = React.useState({});
  const [resetImages, setResetImages] = React.useState({});
  const [scenePreviewIndex, setScenePreviewIndex] = React.useState(0);
  const [wordColorEdit, setWordColorEdit] = React.useState(null);
  const [shopifyConnection, setShopifyConnection] = React.useState(null);
  const [shopifyProducts, setShopifyProducts] = React.useState([]);
  const [shopifyStatusError, setShopifyStatusError] = React.useState("");
  const [shopifyFeedback, setShopifyFeedback] = React.useState(null);
  const [shopifyConnecting, setShopifyConnecting] = React.useState(false);
  const [shopifySyncing, setShopifySyncing] = React.useState(false);

  React.useEffect(() => {
    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = "/css/editor.css?v=shopify-variants-1";
    stylesheet.dataset.editorStyles = "true";
    document.head.append(stylesheet);
    document.title = "Storefront editor | Valmond";
    return () => stylesheet.remove();
  }, []);

  React.useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(""), 2000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  React.useEffect(() => {
    const previews = Object.fromEntries(Object.entries(imageFiles)
      .map(([name, file]) => [name, URL.createObjectURL(file)]));
    setImagePreviews(previews);
    return () => Object.values(previews).forEach((preview) => URL.revokeObjectURL(preview));
  }, [imageFiles]);

  React.useEffect(() => {
    setImageFiles({});
    setResetImages({});
    setScenePreviewIndex(0);
    setWordColorEdit(null);
  }, [selectedPanel, site?.draft_version]);

  const loadSession = React.useCallback(() => {
    setAuthenticated(null);
    api("/api/editor/session")
      .then((value) => {
        setSite(value);
        const queryPanel = new URLSearchParams(window.location.search).get("panel");
        setSelectedPanel(queryPanel && (queryPanel === "settings" || value.draft.looks.some((look) => look.id === queryPanel))
          ? queryPanel : value.draft.looks[0].id);
        setAuthenticated(true);
        setError(null);
      })
      .catch((reason) => {
        if (reason.status === 401) setAuthenticated(false);
        else { setError({ message: reason.message }); setAuthenticated(false); }
      });
  }, []);

  React.useEffect(() => { loadSession(); }, [loadSession]);

  React.useEffect(() => {
    if (authenticated !== true) {
      setShopifyConnection(null);
      setShopifyProducts([]);
      setShopifyStatusError("");
      return undefined;
    }
    let active = true;
    api("/api/editor/shopify/status")
      .then((value) => {
        if (!active) return;
        setShopifyConnection(value);
        if (value.connected) {
          api("/api/editor/shopify/products")
            .then((result) => { if (active) setShopifyProducts(result.products); })
            .catch((reason) => { if (active) setShopifyFeedback({ success: false, message: reason.message }); });
        } else {
          setShopifyProducts([]);
        }
      })
      .catch((reason) => {
        if (!active) return;
        if (reason.status === 401) setAuthenticated(false);
        else setShopifyStatusError(reason.message);
      });
    return () => { active = false; };
  }, [authenticated]);

  React.useEffect(() => {
    if (authenticated !== true) return;
    const url = new URL(window.location.href);
    const result = url.searchParams.get("shopify");
    if (!result) return;
    const reason = url.searchParams.get("reason");
    setShopifyFeedback(result === "connected"
      ? { success: true, message: "Shopify store connected successfully." }
      : result === "disconnected"
        ? { success: true, message: "Shopify store disconnected." }
        : { success: false, message: shopifyFailureMessages[reason] ?? "Shopify connection failed. Check the store details and try again." });
    url.searchParams.delete("shopify");
    url.searchParams.delete("reason");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, [authenticated]);

  async function connectShopify(event) {
    event.preventDefault();
    setShopifyConnecting(true);
    setShopifyFeedback({ success: true, message: "Opening Shopify authorization…" });
    try {
      const response = await fetch(event.currentTarget.action, {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        body: new FormData(event.currentTarget),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error?.message ?? "Valmond could not start the Shopify connection. Try again.");
      if (typeof payload.authorizationUrl !== "string") throw new Error("Valmond returned an invalid Shopify authorization link. Try again.");
      window.location.assign(payload.authorizationUrl);
    } catch (reason) {
      setShopifyFeedback({ success: false, message: reason.message || "Valmond could not start the Shopify connection. Try again." });
      setShopifyConnecting(false);
    }
  }

  async function syncShopifyProducts(event) {
    event.preventDefault();
    setShopifySyncing(true);
    setShopifyFeedback({ success: true, message: "Syncing products from Shopify…" });
    try {
      const result = await api("/api/editor/shopify/products/sync", {
        method: "POST",
        headers: { Accept: "application/json" },
        body: new FormData(),
      });
      setShopifyProducts(result.products);
      setShopifyFeedback({
        success: true,
        message: `${result.products.length} active Shopify product${result.products.length === 1 ? "" : "s"} imported${result.truncated ? " (first 1,000 shown)" : ""}${result.products.some((product) => product.variantsTruncated) ? ". Some products have more than 25 variants; review those in Shopify." : "."}`,
      });
    } catch (reason) {
      setShopifyFeedback({ success: false, message: reason.message || "Could not import Shopify products. Try again." });
    } finally {
      setShopifySyncing(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const submitter = event.nativeEvent.submitter;
    if (submitter?.dataset.confirmDelete && !window.confirm(`Delete this ${submitter.dataset.confirmDelete}? This affects the draft until you publish.`)) return;
    const formData = new FormData(event.currentTarget);
    if (submitter?.name) formData.set(submitter.name, submitter.value);
    if (submitter?.dataset.sceneIndex) formData.set("scene-index", submitter.dataset.sceneIndex);
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const result = await api("/api/editor/save", { method: "POST", body: formData });
      setSite(result);
      setSelectedPanel(result.selectedPanel);
      setImageFiles({});
      setResetImages({});
      setWordColorEdit(null);
      const params = new URLSearchParams({ panel: result.selectedPanel });
      window.history.replaceState({}, "", `/editor?${params}`);
      setNotice(result.notice);
      if (result.notice === "preview") {
        window.location.assign(`/editor/preview?panel=${encodeURIComponent(result.selectedPanel)}`);
      }
    } catch (reason) {
      setError({ message: reason.message, field: reason.field });
      if (reason.status === 401) setAuthenticated(false);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    try {
      await api("/api/editor/logout", { method: "POST" });
      setSite(null);
      setAuthenticated(false);
    } catch (reason) {
      setError({ message: reason.message });
    } finally {
      setBusy(false);
    }
  }

  if (authenticated === null) return <main className="editor-width"><p role="status">Loading editor…</p></main>;
  if (!authenticated) return <Login onLogin={loadSession} initialError={error?.message} />;
  if (!site) return <main className="editor-width"><p role="status">Loading your storefront…</p></main>;

  const draft = site.draft;
  const selectedLook = draft.looks.find((look) => look.id === selectedPanel);
  const selectedScenes = selectedLook ? lookScenes(selectedLook) : [];
  const activeSceneIndex = Math.min(scenePreviewIndex, Math.max(0, selectedScenes.length - 1));
  const isSettings = selectedPanel === "settings" || !selectedLook;
  const shopifyStatus = shopifyStatusError
    ? { tone: "error", label: "Unavailable" }
    : !shopifyConnection
      ? { tone: "pending", label: "Checking connection" }
      : shopifyConnection.configured === false
        ? { tone: "error", label: "Setup required" }
        : shopifyConnection.connected
          ? { tone: "connected", label: "Connected" }
          : { tone: "idle", label: "Not connected" };
  const savedWordColor = selectedLook ? wordColorControls(selectedLook.word_c) : null;
  const currentWordColor = wordColorEdit ?? savedWordColor;
  const status = !site.published ? "Unpublished"
    : site.published_version === site.draft_version ? "Published" : "Unpublished changes";

  return <>
    <header className="editor-bar"><div className="editor-width bar-inner">
      <a className="wordmark" href="/editor" aria-label="Valmond editor">VALMOND</a>
      <div className="bar-actions">{site.published && <a className="text-link" href={site.slug === "valmond" ? "/" : `/s/${site.slug}`} target="_blank" rel="noopener">View storefront</a>}
        <button className="text-link" type="button" onClick={logout} disabled={busy}>Sign out</button>
      </div>
    </div></header>
    <main className="editor-width editor-main">
      <div className="editor-heading"><div><h1>Storefront editor</h1><p className="store-status"><span>{draft.brand}</span><span className="publication" data-live={status === "Published"}>{status}</span></p></div>
        <div className="editor-actions">
          <button className="button quiet" type="submit" form="editor-form" name="intent" value="save" disabled={busy}>Save draft</button>
          <button className="button quiet" type="submit" form="editor-form" name="intent" value="preview" disabled={busy}>Preview draft</button>
          <button className="button primary" type="submit" form="editor-form" name="intent" value="publish" disabled={busy}>Publish</button>
        </div>
      </div>
      {error && <p className="notice notice-error" role="alert">{error.message}</p>}
      {!error && notice && <p className="notice" role="status">{({
        save: "Draft saved.",
        preview: "Draft saved. Opening preview.",
        publish: "Storefront published.",
        earlier: "Look order saved.",
        later: "Look order saved.",
        "add-look": "New runway look added.",
        "delete-look": "Runway look deleted from draft.",
        "add-product": "Product added to look.",
        "delete-product": "Product deleted from look draft.",
        "add-scene": "Image scene added to look.",
        "delete-scene": "Image scene removed from look.",
        "earlier-scene": "Image scene order updated.",
        "later-scene": "Image scene order updated.",
      })[notice] ?? "Draft updated."}</p>}
      {isSettings && <section className="integration-panel" aria-labelledby="shopify-heading">
        <div className="integration-panel__header">
          <div className="integration-panel__identity">
            <span className="integration-panel__mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M5.25 8.25h13.5l1 12h-15.5l1-12Z" />
                <path d="M9 9V6.5a3 3 0 0 1 6 0V9" />
              </svg>
            </span>
            <div><p className="integration-panel__eyebrow">Store integration</p><h2 id="shopify-heading">Shopify</h2></div>
          </div>
          <span className={`integration-status is-${shopifyStatus.tone}`} role="status">
            <span className="integration-status__dot" aria-hidden="true" />{shopifyStatus.label}
          </span>
        </div>
        <div className="integration-panel__content">
          {shopifyConnection?.connected
            ? <p className="integration-panel__description">Connected to <strong>{shopifyConnection.shopDomain}</strong>. Sync your catalog above to keep its products up to date.</p>
            : <p className="integration-panel__description">Connect your store to authorize Valmond to read product details. You can then sync products here; checkout is a separate next step.</p>}
          <div className="integration-panel__permissions">
            <span><svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="m3.5 8.5 3 3 6-7" /></svg>Product details only</span>
            <span><svg aria-hidden="true" viewBox="0 0 16 16" fill="none"><path d="M9 3h4v4M13 3 7 9" /><path d="M11 9v4H3V5h4" /></svg>Approval happens on Shopify</span>
          </div>
          {shopifyConnection?.connected && <p className="integration-panel__catalog-count">
            {shopifyProducts.length
              ? `${shopifyProducts.length} imported product${shopifyProducts.length === 1 ? "" : "s"} available in the editor.`
              : "No products imported yet. Sync your catalog to add Shopify products to runway looks."}
          </p>}
          {shopifyConnection?.configured === false && <p className="notice notice-error" role="alert">Shopify setup is incomplete. Contact your Valmond administrator to finish configuring the integration.</p>}
          {shopifyFeedback && <p className={`notice${shopifyFeedback.success ? "" : " notice-error"}`} role={shopifyFeedback.success ? "status" : "alert"}>{shopifyFeedback.message}</p>}
          {shopifyStatusError && <p className="notice notice-error" role="alert">{shopifyStatusError}</p>}
        </div>
        <div className="integration-panel__action">
          <div className="shopify-connect-actions">
            {shopifyConnection?.connected && <form className="shopify-sync" onSubmit={syncShopifyProducts}>
              <button className="button quiet" type="submit" disabled={shopifySyncing} aria-busy={shopifySyncing}>
                {shopifySyncing ? "Syncing products…" : "Sync products from Shopify"}
              </button>
            </form>}
            <form className="shopify-connect" method="post" action="/api/editor/shopify/connect" onSubmit={connectShopify}>
              <label className="field"><span>Shopify store domain</span>
                <input
                  key={shopifyConnection?.shopDomain ?? "unloaded"}
                  name="shop"
                  type="text"
                  defaultValue={shopifyConnection?.shopDomain ?? ""}
                  placeholder="your-store.myshopify.com"
                  pattern="[A-Za-z0-9][A-Za-z0-9-]*[.]myshopify[.]com"
                  required
                  maxLength={100}
                  disabled={shopifyConnection?.configured === false}
                  onInvalid={(event) => event.currentTarget.setCustomValidity("Enter only the store-name.myshopify.com domain, without https:// or a path.")}
                  onInput={(event) => event.currentTarget.setCustomValidity("")}
                />
                <span className="field-hint">Use the domain ending in <code>.myshopify.com</code> — no URL or path.</span>
              </label>
              <button className="button primary" type="submit" disabled={!shopifyConnection?.configured || shopifyConnecting} aria-busy={shopifyConnecting}>
                {shopifyConnecting ? "Opening Shopify…" : shopifyConnection?.connected ? "Reconnect store" : "Connect Shopify"}
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none"><path d="M4 10h11m-4-4 4 4-4 4" /></svg>
              </button>
            </form>
            {shopifyConnection?.connected && <form className="shopify-disconnect" method="post" action="/api/editor/shopify/disconnect" onSubmit={(event) => {
              if (!window.confirm(`Disconnect ${shopifyConnection.shopDomain} from Valmond?`)) event.preventDefault();
            }}>
              <button className="button danger" type="submit">Disconnect store</button>
              <span className="field-hint">Removes Valmond’s saved access. The app remains installed in Shopify.</span>
            </form>}
          </div>
        </div>
      </section>}
      <form id="editor-form" className="editor-layout" onSubmit={submit} key={`${site.draft_version}-${selectedPanel}`}>
        <input type="hidden" name="panel" value={selectedPanel} />
        <input type="hidden" name="version" value={site.draft_version} />
        <nav className="look-rail" aria-label="Storefront sections">
          <button className="settings-link" type="submit" name="intent" value="open:settings" aria-current={isSettings ? "true" : undefined}>Store settings</button>
          <h2>Runway looks</h2>
          <ol className="look-list">{draft.looks.map((look, index) => <li key={look.id}>
            <button className="look-link" type="submit" name="intent" value={`open:${look.id}`} aria-current={selectedPanel === look.id ? "true" : undefined}>
              <span className="look-number">{String(index + 1).padStart(2, "0")}</span><Artwork look={look} /><span className="look-name">{look.title}</span>
            </button>
          </li>)}</ol>
          <button className="button quiet add-look" type="submit" name="intent" value="add-look" disabled={busy}>Add runway look</button>
        </nav>

        {isSettings
          ? <section className="editor-panel" aria-labelledby="panel-title"><div className="panel-heading"><h2 id="panel-title">Store settings</h2></div>
            <div className="field-grid settings-fields">{settingsFields.map((field) => <Field key={field.name} field={field} value={draft[field.name]} error={error} />)}</div>
          </section>
          : <section className="editor-panel" aria-labelledby="panel-title">
            <div className="panel-heading"><h2 id="panel-title">{selectedLook.title}</h2><div className="reorder" role="group" aria-label="Change look order">
              <button className="button quiet" type="submit" name="intent" value="earlier" disabled={busy || draft.looks[0].id === selectedLook.id}>Move earlier</button>
              <button className="button quiet" type="submit" name="intent" value="later" disabled={busy || draft.looks.at(-1).id === selectedLook.id}>Move later</button>
              <button className="button danger" type="submit" name="intent" value="delete-look" data-confirm-delete="look" formNoValidate disabled={busy || draft.looks.length === 1}>Delete look</button>
            </div></div>
            {draft.looks.length === 1 && <p className="field-hint">At least one runway look must remain.</p>}
            <div className="look-layout"><div className="field-grid">{lookFields.map((field) => <Field key={field.name} field={field} value={selectedLook[field.name]} error={error} />)}
              <label className="field" htmlFor="field-wordColor"><span>Runway word color</span>
                <input id="field-wordColor" name="wordColor" type="color" value={currentWordColor.color} aria-invalid={error?.field === "wordColor" ? "true" : undefined} onChange={(event) => {
                  const color = event.currentTarget.value;
                  setWordColorEdit((current) => ({ color, opacity: current?.opacity ?? savedWordColor.opacity }));
                }} />
                {error?.field === "wordColor" && <span className="field-error">{error.message}</span>}
              </label>
              <label className="field" htmlFor="field-wordOpacity"><span>Blend with backdrop ({currentWordColor.opacity}%)</span>
                <input id="field-wordOpacity" name="wordOpacity" type="range" min="0" max="100" step="1" value={currentWordColor.opacity} aria-invalid={error?.field === "wordOpacity" ? "true" : undefined} onChange={(event) => {
                  const opacity = Number(event.currentTarget.value);
                  setWordColorEdit((current) => ({ color: current?.color ?? savedWordColor.color, opacity }));
                }} />
                {error?.field === "wordOpacity" && <span className="field-error">{error.message}</span>}
              </label>
            </div>
              <Artwork
                look={selectedLook}
                showWord
                sceneIndex={activeSceneIndex}
                modelPreview={imagePreviews[`scene-${activeSceneIndex}-modelImage`]}
                worldPreview={imagePreviews[`scene-${activeSceneIndex}-worldImage`]}
                wordColor={wordColorValue(currentWordColor.color, currentWordColor.opacity)}
                resetModel={resetImages[`scene-${activeSceneIndex}-modelImage`]}
                resetWorld={resetImages[`scene-${activeSceneIndex}-worldImage`]}
              />
            </div>
            <fieldset className="image-scenes">
              <legend>Model and backdrop scenes</legend>
              <input type="hidden" name="scene-count" value={selectedScenes.length} />
              <input type="hidden" name="scene-index" value={activeSceneIndex} />
              <p className="field-hint">Pair one model with one backdrop in each scene. Shoppers can browse up to {maxLookScenes} scenes per look. JPEG, PNG or WebP images up to 6 MB each.</p>
              <div className="image-scenes__list">{selectedScenes.map((scene, sceneIndex) => <section className={`image-scene${activeSceneIndex === sceneIndex ? " is-active" : ""}`} key={`${selectedLook.id}-scene-${sceneIndex}`}>
                <div className="image-scene__heading">
                  <button className="button quiet" type="button" aria-pressed={activeSceneIndex === sceneIndex} onClick={() => setScenePreviewIndex(sceneIndex)}>Scene {sceneIndex + 1}{activeSceneIndex === sceneIndex ? " · Preview" : ""}</button>
                  <div className="scene-actions" role="group" aria-label={`Manage scene ${sceneIndex + 1}`}>
                    <button className="button quiet" type="submit" name="intent" value="earlier-scene" data-scene-index={sceneIndex} formNoValidate disabled={busy || sceneIndex === 0}>Move earlier</button>
                    <button className="button quiet" type="submit" name="intent" value="later-scene" data-scene-index={sceneIndex} formNoValidate disabled={busy || sceneIndex === selectedScenes.length - 1}>Move later</button>
                    <button className="button danger" type="submit" name="intent" value="delete-scene" data-scene-index={sceneIndex} formNoValidate disabled={busy || selectedScenes.length === 1}>Remove scene</button>
                  </div>
                </div>
                <div className="field-grid image-fields">{sceneImageFields.map((field) => {
                  const name = `scene-${sceneIndex}-${field.name}`;
                  const selectedImage = scene[field.name];
                  return <div className="field" key={name}><label htmlFor={name}>{field.label}</label>
                    <input id={name} name={name} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
                      const file = event.currentTarget.files?.[0];
                      setImageFiles((current) => {
                        const next = { ...current };
                        if (file) next[name] = file;
                        else delete next[name];
                        return next;
                      });
                      setResetImages((current) => ({ ...current, [name]: false }));
                    }} />
                    {field.hint && <span className="field-hint">{field.hint} </span>}
                    <span className="field-hint">Preview updates immediately; save the draft to keep it.</span>
                    {selectedImage && <label className="image-reset"><input type="checkbox" name={`reset-${name}`} value="yes" checked={Boolean(resetImages[name])} onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setResetImages((current) => ({ ...current, [name]: checked }));
                      if (checked) {
                        document.getElementById(name).value = "";
                        setImageFiles((current) => {
                          const next = { ...current };
                          delete next[name];
                          return next;
                        });
                      }
                    }} /> Restore original image</label>}
                    {error?.field === name && <span className="field-error">{error.message}</span>}
                  </div>;
                })}</div>
              </section>)}</div>
              <button className="button quiet add-scene" type="submit" name="intent" value="add-scene" formNoValidate disabled={busy || selectedScenes.length >= maxLookScenes}>Add paired scene</button>
            </fieldset>
            <fieldset className="products"><legend>Shopify products</legend>
              <p className="field-hint">Choose an imported Shopify product and its available variants for each runway piece.</p>
              <div className="field-grid">{selectedLook.pieces.length
                ? selectedLook.pieces.map((piece, index) => <ProductField key={`${selectedLook.id}-${index}`} piece={piece} index={index} error={error} shopifyProducts={shopifyProducts} />)
                : <p className="field-hint">This look has no product pieces yet.</p>}
              </div>
              <h3>Add a product</h3><p className="field-hint">Select an imported product and at least one available variant. Review the name, USD price, and sizes before adding.</p>
              <ShopifyProductPicker
                products={shopifyProducts}
                productIdField="new-product-id"
                variantIdField="new-product-variants"
                fieldNames={{
                  name: "new-product-name",
                  price: "new-product-price",
                  sizes: "new-product-sizes",
                }}
                required
              />
              <div className="field-grid">
                <label className="field"><span>Product name</span><input name="new-product-name" maxLength={100} /></label>
                <label className="field"><span>Price (USD)</span><input name="new-product-price" inputMode="decimal" /></label>
                <label className="field"><span>Material or details (optional)</span><input name="new-product-material" maxLength={120} /></label>
                <label className="field"><span>Available sizes</span><input name="new-product-sizes" maxLength={600} placeholder="XS, S, M, L, XL" /></label>
              </div>
              {error?.field?.startsWith("new-product") && <p className="field-error" role="alert">{error.message}</p>}
              <button className="button quiet" type="submit" name="intent" value="add-product" disabled={busy}>Add product</button>
            </fieldset>
          </section>}
      </form>
    </main>
  </>;
}
