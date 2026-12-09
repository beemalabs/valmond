import React from "react";
import { api, lookScenes, modelSource, storefrontSlug, worldSource } from "./api.js";

const COLLECTION_PAGE_SIZE = 6;
const MAX_ORDER_QUANTITY = 99;
const MAX_BAG_LINES = 250;
const moneyFormatters = new Map();

function validQuantity(value) {
  const quantity = Number(value);
  return Number.isInteger(quantity) && quantity >= 1 && quantity <= MAX_ORDER_QUANTITY
    ? quantity
    : null;
}

function normalizedQuantity(value) {
  const quantity = Number(value);
  if (!Number.isFinite(quantity)) return "1";
  return String(Math.min(MAX_ORDER_QUANTITY, Math.max(1, Math.trunc(quantity))));
}

function variantsFor(piece, catalog) {
  return (piece.shopifyVariantIds ?? []).map((id) => catalog[id])
    .filter((variant) => variant && variant.productId === piece.shopifyProductId);
}

function sizeOption(variant) {
  return variant.options?.find(({ name }) => name.trim().toLowerCase() === "size");
}

function variantLabel(variant) {
  const size = sizeOption(variant);
  if (!size) return variant.title === "Default Title" ? "" : variant.title;
  const otherValues = variant.options.filter((option) => option !== size).map(({ value }) => value);
  return [size.value, ...otherValues].join(" / ");
}

function variantDescription(variant) {
  const label = variantLabel(variant);
  return sizeOption(variant) ? `Size ${label}` : label;
}

function money(price, quantity = 1) {
  if (!price) return "";
  const { amount, currencyCode } = price;
  if (!moneyFormatters.has(currencyCode)) {
    moneyFormatters.set(currencyCode, new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode }));
  }
  return moneyFormatters.get(currencyCode).format(Number(amount) * quantity);
}

function variantPriceLabel(variants) {
  const available = variants.filter((variant) => variant.availableForSale);
  const choices = available.length ? available : variants;
  const cheapest = choices.reduce((lowest, variant) => !lowest || Number(variant.price.amount) < Number(lowest.price.amount)
    ? variant : lowest, null);
  if (!cheapest) return "";
  const price = money(cheapest.price);
  return choices.some((variant) => Number(variant.price.amount) !== Number(cheapest.price.amount)) ? `From ${price}` : price;
}

function subtotal(lines) {
  const currencyCode = lines[0]?.variant?.price.currencyCode;
  if (!currencyCode || lines.some(({ variant }) => variant?.price.currencyCode !== currencyCode)) return "";
  const amount = lines.reduce((sum, { variant, quantity }) => sum + Number(variant.price.amount) * quantity, 0);
  return money({ amount, currencyCode });
}

function Icon({ children, viewBox = "0 0 24 24" }) {
  return <svg className="icon" viewBox={viewBox} aria-hidden="true">{children}</svg>;
}

function PiecePhoto({ imageUrl, position, modelUrl }) {
  const [failedUrl, setFailedUrl] = React.useState(null);
  if (imageUrl && imageUrl !== failedUrl) {
    return <img className="piece__photo" src={imageUrl} alt="" loading="lazy" onError={() => setFailedUrl(imageUrl)} />;
  }
  return <span className="piece__photo" data-position={position} aria-hidden="true" style={{ backgroundImage: `url("${modelUrl}")` }} />;
}

function QuantityControl({ value, label, onChange }) {
  const quantity = Number(normalizedQuantity(value));
  const setQuantity = (nextQuantity) => onChange(String(nextQuantity));

  return <div className="quantity-control">
    <button
      type="button"
      aria-label={`Decrease ${label}`}
      disabled={quantity <= 1}
      onClick={() => setQuantity(quantity - 1)}
    ><Icon><path d="M5 12h14" /></Icon></button>
    <input
      type="number"
      min="1"
      max={MAX_ORDER_QUANTITY}
      step="1"
      value={value}
      aria-label={label}
      aria-invalid={validQuantity(value) ? undefined : "true"}
      onChange={(event) => onChange(event.currentTarget.value)}
      onBlur={(event) => onChange(normalizedQuantity(event.currentTarget.value))}
    />
    <button
      type="button"
      aria-label={`Increase ${label}`}
      disabled={quantity >= MAX_ORDER_QUANTITY}
      onClick={() => setQuantity(quantity + 1)}
    ><Icon><path d="M12 5v14m-7-7h14" /></Icon></button>
  </div>;
}

export function Storefront({ initialSite = null, preview = false }) {
  const slug = initialSite?.slug ?? storefrontSlug(window.location.pathname);
  const storefrontApi = `/api/storefront/${encodeURIComponent(slug)}`;
  const variantApi = preview ? "/api/editor/preview/variants" : `${storefrontApi}/variants`;
  const [site, setSite] = React.useState(initialSite);
  const [error, setError] = React.useState("");
  const [index, setIndex] = React.useState(0);
  const [playing, setPlaying] = React.useState(true);
  const [transition, setTransition] = React.useState(null);
  const [counterIndex, setCounterIndex] = React.useState(0);
  const [progress, setProgress] = React.useState(0);
  const [intro, setIntro] = React.useState(true);
  const [runwayInView, setRunwayInView] = React.useState(true);
  const [reducedMotion, setReducedMotion] = React.useState(() =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const [filter, setFilter] = React.useState("all");
  const [collectionPage, setCollectionPage] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [activeDialog, setActiveDialog] = React.useState("");
  const [drawerMode, setDrawerMode] = React.useState("look");
  const [bag, setBag] = React.useState([]);
  const [catalog, setCatalog] = React.useState({ variants: {}, loading: true, error: "" });
  const [catalogRequest, setCatalogRequest] = React.useState(0);
  const [selectedVariants, setSelectedVariants] = React.useState({});
  const [checkoutPending, setCheckoutPending] = React.useState(false);
  const [checkoutError, setCheckoutError] = React.useState("");
  const [productQuantities, setProductQuantities] = React.useState({});
  const [lookQuantities, setLookQuantities] = React.useState({});
  const [collectionSceneIndexes, setCollectionSceneIndexes] = React.useState({});
  const [drawerSceneIndexes, setDrawerSceneIndexes] = React.useState({});
  const [hoveredSceneLookId, setHoveredSceneLookId] = React.useState(null);
  const [lightboxScene, setLightboxScene] = React.useState(null);
  const [drawerNotice, setDrawerNotice] = React.useState("");
  const [newsletterMessage, setNewsletterMessage] = React.useState("");
  const bagDialog = React.useRef(null);
  const searchDialog = React.useRef(null);
  const sceneLightbox = React.useRef(null);
  const runwayRef = React.useRef(null);
  const collectionGridRef = React.useRef(null);
  const marqueeRef = React.useRef(null);
  const transitionRef = React.useRef(null);
  const transitionId = React.useRef(0);
  const autoplayStart = React.useRef(0);
  const selectLookRef = React.useRef(null);

  React.useEffect(() => {
    if (initialSite) {
      setSite(initialSite);
      setError("");
      return undefined;
    }
    let active = true;
    api(storefrontApi)
      .then((value) => { if (active) setSite({ slug, draft: value }); })
      .catch((reason) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [initialSite, slug, storefrontApi]);

  React.useEffect(() => {
    const dialog = activeDialog === "bag" ? bagDialog.current : searchDialog.current;
    const other = activeDialog === "bag" ? searchDialog.current : bagDialog.current;
    if (other?.open) other.close();
    if (activeDialog && dialog && !dialog.open) dialog.showModal();
    if (!activeDialog) {
      if (bagDialog.current?.open) bagDialog.current.close();
      if (searchDialog.current?.open) searchDialog.current.close();
    }
  }, [activeDialog]);

  React.useEffect(() => {
    const dialog = sceneLightbox.current;
    if (lightboxScene && dialog && !dialog.open) dialog.showModal();
    else if (!lightboxScene && dialog?.open) dialog.close();
  }, [lightboxScene]);

  React.useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("has-overlay", Boolean(activeDialog));
    return () => root.classList.remove("has-overlay");
  }, [activeDialog]);

  React.useEffect(() => {
    if (!drawerNotice) return undefined;
    const timer = window.setTimeout(() => setDrawerNotice(""), 2000);
    return () => window.clearTimeout(timer);
  }, [drawerNotice]);

  React.useEffect(() => {
    if (!newsletterMessage) return undefined;
    const timer = window.setTimeout(() => setNewsletterMessage(""), 2000);
    return () => window.clearTimeout(timer);
  }, [newsletterMessage]);

  const looks = site?.draft?.looks ?? [];
  const hasShopifyLinks = looks.some((item) => item.pieces.some((piece) =>
    piece.shopifyProductId && piece.shopifyVariantIds?.length
  ));
  React.useEffect(() => {
    if (!hasShopifyLinks) return undefined;
    const controller = new AbortController();
    api(variantApi, { signal: controller.signal })
      .then(({ variants }) => {
        if (!controller.signal.aborted) setCatalog({ variants, loading: false, error: "" });
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setCatalog({ variants: {}, loading: false, error: reason.message });
      });
    return () => controller.abort();
  }, [hasShopifyLinks, variantApi, catalogRequest]);

  React.useEffect(() => {
    if (!hoveredSceneLookId || reducedMotion) return undefined;
    const activeLook = looks.find((item) => item.id === hoveredSceneLookId);
    if (!activeLook) return undefined;
    const sceneCount = lookScenes(activeLook).length;
    if (sceneCount <= 1) return undefined;
    const timer = window.setInterval(() => {
      setCollectionSceneIndexes((current) => ({
        ...current,
        [activeLook.id]: (Math.min(current[activeLook.id] ?? 0, sceneCount - 1) + 1) % sceneCount,
      }));
    }, 2500);
    return () => window.clearInterval(timer);
  }, [hoveredSceneLookId, looks, reducedMotion]);
  const look = looks[index] ?? looks[0];
  const sceneIndexFor = (indexes, item) => item
    ? Math.min(indexes[item.id] ?? 0, lookScenes(item).length - 1)
    : 0;
  const collectionSceneIndexFor = (item) => sceneIndexFor(collectionSceneIndexes, item);
  const drawerSceneIndexFor = (item) => sceneIndexFor(drawerSceneIndexes, item);
  const changeDrawerScene = (item, direction) => {
    const sceneCount = lookScenes(item).length;
    if (sceneCount <= 1) return;
    setDrawerSceneIndexes((current) => ({
      ...current,
      [item.id]: (Math.min(current[item.id] ?? 0, sceneCount - 1) + direction + sceneCount) % sceneCount,
    }));
  };
  const drawerSceneIndex = drawerSceneIndexFor(look);
  const drawerSceneCount = look ? lookScenes(look).length : 0;
  const bagQuantity = bag.reduce((total, piece) => total + piece.quantity, 0);
  const selectLook = React.useCallback((position, direction = position > index ? 1 : -1) => {
    if (!looks[position] || position === index || transitionRef.current) return;

    const motion = {
      id: ++transitionId.current,
      from: index,
      to: position,
      direction: direction < 0 ? -1 : 1,
    };
    transitionRef.current = motion;
    autoplayStart.current = performance.now();
    setProgress(0);
    setTransition(motion);
    setIndex(position);
  }, [index, looks]);
  selectLookRef.current = selectLook;

  React.useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  React.useEffect(() => {
    if (!look) return undefined;
    const timer = window.setTimeout(() => setIntro(false), reducedMotion ? 450 : 2200);
    return () => window.clearTimeout(timer);
  }, [look, reducedMotion]);

  React.useEffect(() => {
    if (!transition) {
      setCounterIndex(index);
      return undefined;
    }

    const counterTimer = window.setTimeout(
      () => setCounterIndex(transition.to),
      reducedMotion ? 200 : 450,
    );
    const finishTimer = window.setTimeout(() => {
      if (transitionRef.current?.id !== transition.id) return;
      transitionRef.current = null;
      autoplayStart.current = performance.now();
      setTransition(null);
    }, reducedMotion ? 450 : 2200);

    return () => {
      window.clearTimeout(counterTimer);
      window.clearTimeout(finishTimer);
    };
  }, [index, reducedMotion, transition]);

  React.useEffect(() => {
    if (looks.length < 2 || !playing || preview) {
      setProgress(0);
      return undefined;
    }

    autoplayStart.current = performance.now() - progress * 7000;
    const timer = window.setInterval(() => {
      if (activeDialog) {
        autoplayStart.current = performance.now() - progress * 7000;
        return;
      }

      if (!runwayInView || document.hidden || transitionRef.current) {
        autoplayStart.current = performance.now();
        setProgress(0);
        return;
      }

      const fraction = Math.min((performance.now() - autoplayStart.current) / 7000, 1);
      setProgress(fraction);
      if (fraction >= 1) selectLook((index + 1) % looks.length, 1);
    }, 80);

    return () => window.clearInterval(timer);
  }, [activeDialog, index, looks.length, playing, preview, runwayInView, selectLook]);

  React.useEffect(() => {
    const runway = runwayRef.current;
    if (!runway || !("IntersectionObserver" in window)) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      setRunwayInView(entry.intersectionRatio >= 0.35);
    }, { threshold: [0, 0.35] });
    observer.observe(runway);
    return () => observer.disconnect();
  }, [site]);

  React.useEffect(() => {
    const grid = collectionGridRef.current;
    if (!grid) return undefined;
    const cards = Array.from(grid.querySelectorAll(".look-card"));
    if (!("IntersectionObserver" in window)) {
      cards.forEach((card) => card.classList.add("will-reveal", "is-revealed"));
      return undefined;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-revealed");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12 });
    cards.forEach((card) => {
      card.classList.add("will-reveal");
      observer.observe(card);
    });
    return () => observer.disconnect();
  }, [collectionPage, filter, search, site]);

  React.useEffect(() => {
    const marquee = marqueeRef.current;
    if (!marquee || !("IntersectionObserver" in window)) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      marquee.classList.toggle("is-in-view", entry.isIntersecting);
    });
    observer.observe(marquee);
    return () => observer.disconnect();
  }, [site]);

  React.useEffect(() => {
    const runway = runwayRef.current;
    if (!runway) return undefined;
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const pointer = { targetX: 0, targetY: 0, x: 0, y: 0, frame: 0 };
    let swipeStart = null;

    const resetPointer = () => {
      pointer.targetX = 0;
      pointer.targetY = 0;
      if (pointer.frame) return;
      if (!reducedMotion && finePointer.matches) {
        pointer.frame = window.requestAnimationFrame(movePointer);
      }
    };
    const movePointer = () => {
      const dx = pointer.targetX - pointer.x;
      const dy = pointer.targetY - pointer.y;
      if (Math.abs(dx) <= 0.0005 && Math.abs(dy) <= 0.0005) {
        pointer.frame = 0;
        return;
      }
      pointer.x += dx * 0.06;
      pointer.y += dy * 0.06;
      [["world", 8, 5], ["word", 4, 3], ["model", -6, -4]].forEach(([layer, x, y]) => {
        runway.style.setProperty(`--${layer}-x`, `${(pointer.x * x).toFixed(2)}px`);
        runway.style.setProperty(`--${layer}-y`, `${(pointer.y * y).toFixed(2)}px`);
      });
      pointer.frame = window.requestAnimationFrame(movePointer);
    };
    const schedulePointer = () => {
      if (!pointer.frame && !reducedMotion && finePointer.matches) {
        pointer.frame = window.requestAnimationFrame(movePointer);
      }
    };
    const onPointerMove = (event) => {
      if (event.pointerType === "touch" || !finePointer.matches || reducedMotion) return;
      const bounds = runway.getBoundingClientRect();
      pointer.targetX = Math.max(-1, Math.min(1, 2 * (event.clientX - bounds.left) / bounds.width - 1));
      pointer.targetY = Math.max(-1, Math.min(1, 2 * (event.clientY - bounds.top) / bounds.height - 1));
      schedulePointer();
    };
    const onPointerDown = (event) => {
      if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button, a")) return;
      swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const onPointerUp = (event) => {
      if (swipeStart?.id !== event.pointerId) return;
      const dx = event.clientX - swipeStart.x;
      const dy = event.clientY - swipeStart.y;
      swipeStart = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) {
        selectLookRef.current?.((index + (dx < 0 ? 1 : -1) + looks.length) % looks.length, dx < 0 ? 1 : -1);
      }
    };
    const onPointerCancel = () => { swipeStart = null; };
    const onKeyDown = (event) => {
      const focus = document.activeElement;
      if (activeDialog || !runwayInView || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey
        || focus?.isContentEditable || focus?.matches("input, textarea, select")) return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        selectLookRef.current?.((index + (event.key === "ArrowRight" ? 1 : -1) + looks.length) % looks.length,
          event.key === "ArrowRight" ? 1 : -1);
      }
    };

    runway.addEventListener("pointermove", onPointerMove, { passive: true });
    runway.addEventListener("pointerleave", resetPointer);
    runway.addEventListener("pointerdown", onPointerDown, { passive: true });
    runway.addEventListener("pointerup", onPointerUp);
    runway.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", resetPointer);
    return () => {
      runway.removeEventListener("pointermove", onPointerMove);
      runway.removeEventListener("pointerleave", resetPointer);
      runway.removeEventListener("pointerdown", onPointerDown);
      runway.removeEventListener("pointerup", onPointerUp);
      runway.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", resetPointer);
      if (pointer.frame) window.cancelAnimationFrame(pointer.frame);
      [["world", 8, 5], ["word", 4, 3], ["model", -6, -4]].forEach(([layer]) => {
        runway.style.setProperty(`--${layer}-x`, "0px");
        runway.style.setProperty(`--${layer}-y`, "0px");
      });
    };
  }, [activeDialog, index, looks.length, reducedMotion, runwayInView]);

  React.useEffect(() => {
    if (look) {
      const root = document.documentElement;
      root.dataset.tone = look.tone;
      root.style.setProperty("--ink", look.ink);
      root.style.setProperty("--word-c", look.word_c);
      root.style.setProperty("--shade", look.shade);
      root.style.setProperty("--on-ink", look.tone === "light" ? "var(--cream)" : "var(--carbon)");
      root.classList.add("js", "is-ready");
    }
  }, [look]);

  React.useEffect(() => {
    if (site?.draft) document.title = `${site.draft.brand}, ${site.draft.season}`;
  }, [site]);

  React.useEffect(() => {
    setCollectionPage(1);
  }, [site]);

  React.useEffect(() => {
    const header = document.querySelector(".site-header");
    const runway = runwayRef.current;
    if (!header || !runway) return undefined;
    const syncHeader = () => {
      header.classList.toggle("is-cream", runway.getBoundingClientRect().bottom <= header.offsetHeight);
    };
    syncHeader();
    window.addEventListener("scroll", syncHeader, { passive: true });
    return () => window.removeEventListener("scroll", syncHeader);
  }, [site]);

  if (error) return <main className="editor-width storefront-error"><h1>Storefront unavailable</h1><p role="alert">{error}</p></main>;
  if (!site || !look) return <main className="editor-width storefront-error"><p role="status">Loading the runway…</p></main>;

  const priceLabelFor = (piece) => variantPriceLabel(variantsFor(piece, catalog.variants));
  const filteredLooks = looks.map((item, itemIndex) => ({ item, itemIndex }))
    .filter(({ item }) => filter === "all" || item.gender.toLowerCase() === filter)
    .filter(({ item }) => {
      const query = search.trim().toLowerCase();
      const searchableFields = [
        item.title,
        item.word,
        item.gender,
        item.category,
        item.description,
        ...item.pieces.flatMap((piece) => [piece.name, piece.material, priceLabelFor(piece)]),
      ];
      return !query || searchableFields
        .join(" ").toLowerCase().includes(query);
    });
  const pageCount = Math.max(1, Math.ceil(filteredLooks.length / COLLECTION_PAGE_SIZE));
  const currentPage = Math.min(collectionPage, pageCount);
  const pageLooks = filteredLooks.slice(
    (currentPage - 1) * COLLECTION_PAGE_SIZE,
    currentPage * COLLECTION_PAGE_SIZE,
  );
  const firstVisibleLook = filteredLooks.length ? (currentPage - 1) * COLLECTION_PAGE_SIZE + 1 : 0;
  const lastVisibleLook = Math.min(currentPage * COLLECTION_PAGE_SIZE, filteredLooks.length);
  const changeFilter = (value) => {
    setFilter(value);
    setCollectionPage(1);
  };
  const changeCollectionPage = (page) => {
    setCollectionPage(page);
    collectionGridRef.current?.scrollIntoView({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "start",
    });
  };
  const lookQuantityValue = lookQuantities[look.id] ?? "1";
  const lookQuantity = validQuantity(lookQuantityValue);
  const lookProducts = look.pieces.map((piece, pieceIndex) => {
    const key = `${look.id}:${pieceIndex}`;
    const variants = variantsFor(piece, catalog.variants);
    const variant = variants.length === 1 ? variants[0] : variants.find(({ id }) => id === selectedVariants[key]);
    return { piece, key, variants, variant };
  });
  const fullLookAvailable = lookProducts.length > 0 && lookProducts.every(({ variants }) =>
    variants.some(({ availableForSale }) => availableForSale)
  );
  const canAddFullLook = fullLookAvailable && lookQuantity && lookProducts.every(({ variant }) => variant?.availableForSale);
  const lookSubtotal = canAddFullLook ? subtotal(lookProducts.map(({ variant }) => ({ variant, quantity: lookQuantity }))) : "";
  const bagProducts = bag.map((item) => ({ ...item, variant: catalog.variants[item.variantId] }));
  const bagAvailable = bagProducts.length > 0 && bagProducts.every(({ variant }) => variant?.availableForSale);
  const bagSubtotal = bagAvailable ? subtotal(bagProducts) : "";
  const showCatalogStatus = bag.length > 0 || (drawerMode === "look" && lookProducts.some(({ piece }) =>
    piece.shopifyProductId && piece.shopifyVariantIds?.length
  ));
  const searchQuery = search.trim().toLowerCase();
  const searchResults = looks.flatMap((item, itemIndex) => {
    const lookFields = [item.title, item.word, item.gender, item.category, item.description];
    const results = [];

    if (!searchQuery || lookFields.join(" ").toLowerCase().includes(searchQuery)) {
      results.push({ type: "look", item, itemIndex, key: `look-${item.id}` });
    }

    if (searchQuery) {
      item.pieces.forEach((piece, pieceIndex) => {
        const priceLabel = priceLabelFor(piece);
        const productFields = [piece.name, piece.material, priceLabel];
        if (productFields.join(" ").toLowerCase().includes(searchQuery)) {
          results.push({
            type: "product",
            item,
            itemIndex,
            piece,
            priceLabel,
            key: `product-${item.id}-${pieceIndex}`,
          });
        }
      });
    }

    return results;
  });
  const outgoingLook = transition ? looks[transition.from] : null;
  const renderWorld = (item, className, key) => <div className={className} key={key}>
    <picture className="world__media">
      <source srcSet={worldSource(item, true)} media="(max-width: 860px)" />
      <img src={worldSource(item)} width="2400" height="1350" alt="" fetchPriority="high" />
    </picture>
  </div>;
  const renderWord = (item, className, key) => <div className={`runway-word${className ? ` ${className}` : ""}`} key={key}>
    {Array.from(item.word, (character, letterIndex) => <span key={letterIndex} style={{ "--letter-index": letterIndex }}>
      {character === " " ? "\u00a0" : character}
    </span>)}
  </div>;
  const renderModel = (item, className, key, direction = 1) => <div
    className={`runway-model${className ? ` ${className}` : ""}`}
    key={key}
    style={transition && className === "is-entering" ? {
      "--model-enter-x": `${direction * 7}vw`,
      "--model-exit-x": `${-direction * 5}vw`,
      "--model-delay": "180ms",
    } : undefined}
  >
    <img className="model-photo" src={modelSource(item)} width="530" height="1500" alt="" fetchPriority="high" />
  </div>;
  const renderCopyLines = (item, className, key) => <div
    className={`runway-copy__lines${className ? ` ${className}` : ""}`}
    key={key}
    aria-hidden={className === "is-leaving" || undefined}
  >
    <p className="runway-copy__eyebrow">{item.gender} — {item.category}</p>
    <h1 className="runway-copy__title">{item.title}</h1>
    <p className="runway-copy__description">{item.description}</p>
  </div>;
  const refreshCatalog = () => {
    if (!hasShopifyLinks || catalog.loading) return;
    setCatalog({ variants: {}, loading: true, error: "" });
    setCatalogRequest((request) => request + 1);
  };
  const openLookDrawer = () => {
    setDrawerMode("look");
    setDrawerNotice("");
    refreshCatalog();
    setActiveDialog("bag");
  };
  const openShoppingBag = () => {
    setDrawerMode("bag");
    setDrawerNotice("");
    if (bag.length) refreshCatalog();
    setActiveDialog("bag");
  };
  const toBagItem = (piece, variant, quantity) => ({
    name: piece.name,
    position: piece.position,
    imageUrl: piece.imageUrl,
    variantId: variant.id,
    variantDescription: variantDescription(variant),
    quantity,
    art: look.art,
    modelImage: lookScenes(look)[drawerSceneIndex]?.modelImage ?? null,
    lookTitle: look.title,
  });
  const addToBag = (additions, notice) => {
    const next = new Map(bag.map((item) => [item.variantId, item]));
    for (const item of additions) {
      const existing = next.get(item.variantId);
      const quantity = (existing?.quantity ?? 0) + item.quantity;
      if (quantity > MAX_ORDER_QUANTITY) {
        setDrawerNotice(`You can add up to ${MAX_ORDER_QUANTITY} of each variant to your bag.`);
        return;
      }
      next.set(item.variantId, { ...(existing ?? item), quantity });
    }
    if (next.size > MAX_BAG_LINES) {
      setDrawerNotice(`You can add up to ${MAX_BAG_LINES} different variants to your bag.`);
      return;
    }
    setBag([...next.values()]);
    setCheckoutError("");
    setDrawerNotice(notice);
  };
  const removeBagItem = (item) => {
    setBag((current) => current.filter(({ variantId }) => variantId !== item.variantId));
    setCheckoutError("");
    setDrawerNotice(`${item.quantity} × ${item.name} removed from your bag.`);
  };
  const addLookToBag = () => {
    if (!canAddFullLook || checkoutPending) return;
    addToBag(
      lookProducts.map(({ piece, variant }) => toBagItem(piece, variant, lookQuantity)),
      `${lookQuantity} full look${lookQuantity === 1 ? "" : "s"} added to your bag.`,
    );
  };
  const startCheckout = async () => {
    if (!bagAvailable || preview || checkoutPending) return;
    setCheckoutPending(true);
    setCheckoutError("");
    try {
      const { checkoutUrl } = await api(`${storefrontApi}/checkout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines: bag.map(({ variantId, quantity }) => ({ variantId, quantity })) }),
      });
      window.location.assign(checkoutUrl);
    } catch (reason) {
      setCheckoutError(reason.message);
      if (reason.status === 409) refreshCatalog();
    } finally {
      setCheckoutPending(false);
    }
  };
  const closeDialog = () => setActiveDialog("");
  const handleSearchResult = (result) => {
    selectLook(result.itemIndex);
    if (result.type === "product") {
      openLookDrawer();
      return;
    }
    closeDialog();
    document.querySelector("#runway")?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" });
  };
  const bagProductList = <ul className="piece-list" aria-label="Products in your bag">{bagProducts.map((item) => {
    const { variant, quantity } = item;
    const description = variant ? variantDescription(variant) : item.variantDescription;
    const details = [item.lookTitle, description, `Qty ${quantity}`].filter(Boolean).join(" · ");
    return <li className="piece" key={item.variantId}>
      <PiecePhoto imageUrl={item.imageUrl} position={item.position} modelUrl={modelSource(item, "png")} />
      <div>
        <h3 className="piece__title">{item.name}</h3>
        <p className="piece__detail">{details}</p>
        {variant && <p className="piece__unit-price">{money(variant.price)} each</p>}
        {!catalog.loading && !catalog.error && !variant?.availableForSale && <p className="piece__detail">{variant ? "Sold out" : "Unavailable online"}</p>}
      </div>
      <div className="piece__purchase">
        {variant && <span className="piece__price">{money(variant.price, quantity)}</span>}
        <button className="piece__add" type="button" aria-label={`Remove ${quantity} ${item.name}${description ? `, ${description},` : ""} from bag`} disabled={checkoutPending} onClick={() => removeBagItem(item)}>Remove</button>
      </div>
    </li>;
  })}</ul>;

  return <>
    {preview && <div className="preview-banner"><span>Draft preview — only you can see this</span><a className="button quiet" href={`/editor?panel=${encodeURIComponent(new URLSearchParams(window.location.search).get("panel") ?? "settings")}`}>Back to editor</a></div>}
    <a className="skip-link" href="#runway">Skip to the runway</a>
    <header className="site-header" id="site-header">
      <a className="brand" href="#runway" aria-label={`${site.draft.brand} runway`}>{site.draft.brand}</a>
      <nav className="site-nav" aria-label="Main navigation">
        <a href="#collection" onClick={() => changeFilter("men")}>Men</a>
        <a href="#collection" onClick={() => changeFilter("women")}>Women</a>
        <a href="#collection" onClick={() => changeFilter("all")}>Collections</a>
        <a href="#collection" onClick={() => changeFilter("all")}>New Arrivals</a>
      </nav>
      <div className="header-actions">
        <button className="header-action" type="button" aria-label="Search" onClick={() => setActiveDialog("search")}>
          <Icon><circle cx="10.75" cy="10.75" r="5.75" /><path d="m15 15 4.25 4.25" /></Icon><span className="header-action__label">Search</span>
        </button>
        <button className="header-action" type="button" aria-label={`Shopping bag, ${bagQuantity} product${bagQuantity === 1 ? "" : "s"}`} onClick={openShoppingBag}>
          <Icon><path d="M5 8.5h14l1.15 12H3.85L5 8.5Z" /><path d="M9 9V6a3 3 0 0 1 6 0v3" /></Icon>
          <span className="header-action__label">Bag</span><span className="bag-count" aria-hidden="true">{bagQuantity}</span>
        </button>
      </div>
    </header>

    <main>
      <section className="runway" id="runway" ref={runwayRef} tabIndex="-1" aria-label={`${site.draft.season} — The Runway`}
        aria-busy={Boolean(transition)}
        style={{ "--ink": look.ink, "--word-c": look.word_c, "--shade": look.shade }}>
        <div className="runway__worlds" aria-hidden="true">
          {transition ? <>
            {renderWorld(outgoingLook, "world is-active", `world-${transition.from}`)}
            {renderWorld(look, `world is-arriving is-entering from-${transition.direction > 0 ? "right" : "left"}`, `world-${transition.to}-${transition.id}`)}
          </> : renderWorld(look, "world is-active", `world-${index}`)}
        </div>
        <div className="runway__shade" aria-hidden="true" />
        <div className="runway__words" aria-hidden="true">
          {transition ? <>
            {renderWord(outgoingLook, "is-leaving", `word-${transition.from}`)}
            {renderWord(look, "is-entering", `word-${transition.to}-${transition.id}`)}
          </> : renderWord(look, intro ? "is-entering" : "", `word-${index}`)}
        </div>
        <div className="runway__models" aria-hidden="true">
          {transition ? <>
            {renderModel(outgoingLook, "is-leaving", `model-${transition.from}`)}
            {renderModel(look, "is-entering", `model-${transition.to}-${transition.id}`, transition.direction)}
          </> : renderModel(look, intro ? "is-entering" : "is-settled", `model-${index}`)}
        </div>
        <div
          className={`runway__leak${transition ? ` from-${transition.direction > 0 ? "right" : "left"}` : ""}`}
          key={transition?.id ?? "idle"}
          aria-hidden="true"
        />
        <div className="runway__grain" aria-hidden="true" />
        <div className="runway__ui">
          <div className="runway-copy">
            {transition ? <>
              {renderCopyLines(outgoingLook, "is-leaving", `copy-${transition.from}`)}
              {renderCopyLines(look, "is-entering", `copy-${transition.to}-${transition.id}`)}
            </> : renderCopyLines(look, intro ? "is-entering" : "", `copy-${index}`)}
            <button className="shop-button" type="button" onClick={openLookDrawer}><span>Shop the look</span><span aria-hidden="true">→</span></button>
          </div>
          <div className="runway-controls" role="group" aria-label="Runway controls">
            <div className={`runway-counter${transition ? " is-rolling" : ""}`} aria-hidden="true"><span className="runway-counter__window"><span className="runway-counter__digits">{String(counterIndex + 1).padStart(2, "0")}</span></span><span className="runway-counter__total">/ {String(looks.length).padStart(2, "0")}</span></div>
            <div className="runway-progress" role="group" aria-label="Choose a look" style={{ gridTemplateColumns: `repeat(${looks.length}, minmax(0, 1fr))` }}>
              {looks.map((item, itemIndex) => <button
                className={`progress-segment${itemIndex < index ? " is-complete" : ""}`}
                key={item.id}
                type="button"
                aria-label={`Show look ${itemIndex + 1}: ${item.title}`}
                aria-current={itemIndex === index ? "step" : undefined}
                disabled={Boolean(transition)}
                style={{ "--segment-fill": itemIndex === index ? progress : undefined }}
                onClick={() => selectLook(itemIndex)}
              />)}
            </div>
            <div className="runway-controls__buttons">
              <button className="round-button" type="button" aria-label="Previous look" disabled={Boolean(transition)} onClick={() => selectLook((index - 1 + looks.length) % looks.length, -1)}><Icon><path d="M19 12H5m6 6-6-6 6-6" /></Icon></button>
              <button className="round-button" type="button" aria-label={playing ? "Pause autoplay" : "Play autoplay"} onClick={() => setPlaying((state) => !state)}><Icon>{playing ? <path d="M9 6.5v11m6-11v11" /> : <path d="m9 6 9 6-9 6V6Z" />}</Icon></button>
              <button className="round-button" type="button" aria-label="Next look" disabled={Boolean(transition)} onClick={() => selectLook((index + 1) % looks.length, 1)}><svg className="progress-ring" viewBox="0 0 46 46" aria-hidden="true" style={{ "--progress": progress }}><circle cx="23" cy="23" r="22.25" pathLength="1" /></svg><Icon><path d="M5 12h14m-6-6 6 6-6 6" /></Icon></button>
            </div>
          </div>
          <a className="scroll-cue" href="#collection"><span>Scroll · The collection</span><span className="scroll-cue__line" aria-hidden="true" /></a>
          <p className="visually-hidden" aria-live="polite">{`Look ${index + 1} of ${looks.length}: ${look.title}`}</p>
        </div>
      </section>

      <section className="collection" id="collection" aria-labelledby="collection-title">
        <div className="editorial-shell">
          <div className="collection__intro">
            <p className="editorial-label">{site.draft.season} — The Runway</p>
            <h2 className="collection__title" id="collection-title">{site.draft.collectionTitle}</h2>
            <div className="collection__bar"><p>{site.draft.collectionDescription}</p>
              <div className="collection-filters" role="group" aria-label="Filter the collection">
                {["all", "men", "women"].map((item) => <button className="filter-chip" type="button" key={item} aria-pressed={filter === item} onClick={() => changeFilter(item)}>{item === "all" ? "All" : item[0].toUpperCase() + item.slice(1)}</button>)}
              </div>
            </div>
          </div>
          <div className="collection-grid" id="collection-grid" ref={collectionGridRef}>
            {pageLooks.map(({ item, itemIndex }) => <article className="look-card" key={item.id} onMouseEnter={() => setHoveredSceneLookId(item.id)} onMouseLeave={() => setHoveredSceneLookId((current) => current === item.id ? null : current)} style={{
              "--card-shade": item.shade,
              "--card-word": item.word_c,
              "--card-ink": item.ink,
            }}>
              <a className="look-card__link" href="#runway" onClick={() => { selectLook(itemIndex); document.querySelector("#runway")?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth" }); }}>
                <div className="look-card__scene" aria-hidden="true">
                  <img className="look-card__world" src={worldSource(item, true, "webp", collectionSceneIndexFor(item))} width="1280" height="720" alt="" loading="lazy" decoding="async" />
                  <span className="look-card__word">{item.word}</span>
                  <div className="look-card__figure"><img className="look-card__model" src={modelSource(item, "webp", collectionSceneIndexFor(item))} alt="" loading="lazy" decoding="async" /></div>
                  <span className="look-card__number">{String(itemIndex + 1).padStart(2, "0")}</span>
                </div>
                <div className="look-card__caption"><span className="look-card__eyebrow">{item.gender} — {item.category}</span><h3 className="look-card__title">{item.title}</h3><span className="look-card__view">Explore <span aria-hidden="true">→</span></span></div>
              </a>
              <button className="look-card__shop" type="button" aria-label={`Shop the look: ${item.title}`} aria-haspopup="dialog" disabled={Boolean(transition) && itemIndex !== index} onClick={() => {
                selectLook(itemIndex);
                openLookDrawer();
              }}><span>Shop the look</span><span aria-hidden="true">→</span></button>
            </article>)}
            {filteredLooks.length === 0 && <p className="search-empty">No looks match this search.</p>}
          </div>
          {pageCount > 1 && <div className="collection-pagination">
            <p className="collection-pagination__status" aria-live="polite">
              Showing {firstVisibleLook}–{lastVisibleLook} of {filteredLooks.length} looks
            </p>
            <nav className="collection-pagination__controls" aria-label="Collection pages" aria-controls="collection-grid">
              <button className="collection-pagination__button" type="button" aria-label="Go to first collection page" disabled={currentPage === 1} onClick={() => changeCollectionPage(1)}>First</button>
              <button className="collection-pagination__button" type="button" disabled={currentPage === 1} onClick={() => changeCollectionPage(currentPage - 1)}>Previous</button>
              <span className="collection-pagination__page" aria-current="page">Page {currentPage} of {pageCount}</span>
              <button className="collection-pagination__button" type="button" disabled={currentPage === pageCount} onClick={() => changeCollectionPage(currentPage + 1)}>Next</button>
              <button className="collection-pagination__button" type="button" aria-label="Go to last collection page" disabled={currentPage === pageCount} onClick={() => changeCollectionPage(pageCount)}>Last</button>
            </nav>
          </div>}
        </div>
      </section>

      <section className="house" id="house" aria-labelledby="house-title">
        <div className="house-marquee" ref={marqueeRef}><div className="house-marquee__track" aria-hidden="true">
          {[false, true, false, true].map((offset, groupIndex) => <div className={`house-marquee__group${offset ? " house-marquee__group--offset" : ""}`} key={groupIndex}>
            {looks.map((item) => <span key={item.id}>{item.word}</span>)}
          </div>)}
        </div></div>
        <div className="editorial-shell house__editorial">
          <h2 className="editorial-label" id="house-title">The house</h2>
          <blockquote className="house__quote">{site.draft.houseQuote}</blockquote>
          <div className="house__copy"><p>{site.draft.houseDescription}</p><p>{site.draft.houseClosing}</p></div>
        </div>
      </section>
    </main>

    <footer className="site-footer"><div className="editorial-shell">
      <div className="site-footer__main">
        <section className="private-list" aria-labelledby="private-list-title"><h2 id="private-list-title">The private list</h2><p>Runway releases and seasonal notes from {site.draft.brand}.</p>
          <form onSubmit={(event) => { event.preventDefault(); setNewsletterMessage("Thank you for joining the private list."); event.currentTarget.reset(); }}>
            <div className="private-list__field"><label className="visually-hidden" htmlFor="private-email">Email address</label><input id="private-email" type="email" placeholder="Email address" required /><button type="submit">Join <span aria-hidden="true">→</span></button></div><p className="private-list__feedback" role="status">{newsletterMessage}</p>
          </form>
        </section>
        <nav className="footer-links" aria-label="Footer">
          <div className="footer-links__column"><h3 className="editorial-label">Client care</h3><a href={`mailto:${site.draft.contactEmail}`}>Contact</a><button type="button" onClick={openShoppingBag}>Shopping bag</button></div>
          <div className="footer-links__column"><h3 className="editorial-label">Maison</h3><a href="#runway">The runway</a><a href="#collection">The collection</a><a href="#house">The house</a></div>
          <div className="footer-links__column"><h3 className="editorial-label">Follow</h3><a href="https://www.instagram.com/">Instagram</a><a href="https://www.pinterest.com/">Pinterest</a><a href="#private-list">The private list</a></div>
        </nav>
      </div>
      <div className="site-footer__wordmark"><a className="footer-mark" href="#runway">{site.draft.brand}</a></div>
      <div className="site-footer__fine-print"><small>© {new Date().getFullYear()} {site.draft.brand}</small><small>{site.draft.season}</small></div>
    </div></footer>

    <dialog className="overlay drawer" ref={bagDialog} onClose={() => setActiveDialog((current) => current === "bag" ? "" : current)} aria-labelledby="drawer-title">
      <header className="dialog-heading"><div><p className="editorial-label">{drawerMode === "bag" ? `${bagQuantity} product${bagQuantity === 1 ? "" : "s"}` : look.title}</p><h2 className="dialog-title" id="drawer-title">{drawerMode === "bag" ? "Your bag" : "Shop the look"}</h2></div>
        <button className="dialog-close" type="button" onClick={closeDialog} aria-label="Close drawer"><Icon><path d="m6 6 12 12M18 6 6 18" /></Icon></button>
      </header>
      <div className="drawer__body">
        {showCatalogStatus && catalog.loading && <p className="bag-empty" role="status">Checking Shopify availability…</p>}
        {showCatalogStatus && catalog.error && <div className="drawer-status">
          <p className="bag-empty" role="alert">{catalog.error}</p>
          <button className="piece__add" type="button" onClick={refreshCatalog}>Try again</button>
        </div>}
        {drawerMode === "look" ? <>
          <div className="drawer__look"><button className="drawer__hero" type="button" aria-label={`Enlarge ${look.title}, scene ${drawerSceneIndex + 1}`} onClick={() => setLightboxScene({ look, sceneIndex: drawerSceneIndex })}><img className="drawer__world" src={worldSource(look, false, "jpg", drawerSceneIndex)} width="960" height="540" alt="" loading="lazy" /><img className="drawer__model" src={modelSource(look, "png", drawerSceneIndex)} alt="" loading="lazy" /></button>
            {drawerSceneCount > 1 && <div className="scene-switcher" role="group" aria-label={`${look.title} image scenes`}>
              <button type="button" className="scene-switcher__button" aria-label="Previous scene" onClick={() => changeDrawerScene(look, -1)}><Icon><path d="M19 12H5m6 6-6-6 6-6" /></Icon></button>
              <span>Scene {drawerSceneIndex + 1} of {drawerSceneCount}</span>
              <button type="button" className="scene-switcher__button" aria-label="Next scene" onClick={() => changeDrawerScene(look, 1)}><Icon><path d="M5 12h14m-6-6 6 6-6 6" /></Icon></button>
            </div>}
            {lookProducts.length > 0
              ? <ul className="piece-list" aria-label="Products in this look">{lookProducts.map(({ piece, key, variants, variant }) => {
                const quantityValue = productQuantities[key] ?? "1";
                const quantity = validQuantity(quantityValue);
                const canOrder = variants.some(({ availableForSale }) => availableForSale);
                const canAdd = variant?.availableForSale && quantity && !checkoutPending;
                const priceLabel = variant ? money(variant.price, quantity ?? 1) : variantPriceLabel(variants);
                const checkingPiece = piece.shopifyVariantIds?.length && (catalog.loading || catalog.error);
                const choices = variants.map((option) => ({ option, label: variantLabel(option) })).filter(({ label }) => label);
                const hasSizes = choices.every(({ option }) => sizeOption(option));
                return <li className="piece" key={key}>
                  <PiecePhoto imageUrl={piece.imageUrl} position={piece.position} modelUrl={modelSource(look, "png", drawerSceneIndex)} />
                  <div><h3 className="piece__title">{piece.name}</h3><p className="piece__detail">{piece.material}</p>
                    {choices.length > 0 && <fieldset className="size-picker piece__size-picker">
                      <legend>{hasSizes ? "Size" : "Options"}</legend>
                      <div className="size-picker__options">{choices.map(({ option, label }) => <label className="size-chip" key={option.id}>
                        <input
                          type="radio"
                          name={`variant-${key}`}
                          value={option.id}
                          checked={variant?.id === option.id}
                          disabled={!option.availableForSale}
                          onChange={() => setSelectedVariants((current) => ({ ...current, [key]: option.id }))}
                        />
                        <span>{label}{option.availableForSale ? "" : " · Sold out"}</span>
                      </label>)}</div>
                    </fieldset>}
                    {variants.length > 0 && !choices.length && !canOrder && <p className="piece__detail">Sold out</p>}
                    {!variants.length && !checkingPiece && <p className="piece__detail">Unavailable online</p>}
                  </div>
                  <div className="piece__purchase">
                    {priceLabel && <span className="piece__price">{priceLabel}</span>}
                    {canOrder && <div className="piece__quantity"><span>Qty (1–99)</span><QuantityControl
                      value={quantityValue}
                      label={`Quantity for ${piece.name}`}
                      onChange={(value) => setProductQuantities((current) => ({ ...current, [key]: value }))}
                    /></div>}
                    {canOrder && <button className="piece__add" type="button" aria-label={`Add ${piece.name} to bag`} disabled={!canAdd} onClick={() => {
                      addToBag([toBagItem(piece, variant, quantity)], `${quantity} × ${piece.name} added to your bag.`);
                    }}>Add</button>}
                  </div>
                </li>;
              })}</ul>
              : <p className="bag-empty" role="status">There are no products in this look yet.</p>}
            {fullLookAvailable && lookProducts.some(({ variant }) => !variant?.availableForSale) && <p className="piece__size-hint">Choose an option for each piece to add the full look.</p>}
          </div>
          {bag.length > 0 && <div className="drawer__bag"><p className="bag-empty">{bagQuantity} product{bagQuantity === 1 ? "" : "s"} in your bag.</p>{bagProductList}<button className="piece__add" type="button" onClick={openShoppingBag}>View bag</button></div>}
        </> : bag.length > 0
          ? <div className="drawer__bag">{bagProductList}</div>
          : <p className="bag-empty" role="status">No products in the bag yet.</p>}
      </div>
      {((drawerMode === "look" && fullLookAvailable) || (drawerMode === "bag" && bag.length > 0) || drawerNotice) && <footer className="drawer__footer"><p className={`drawer-toast${drawerNotice ? " is-visible" : ""}`} role="status">{drawerNotice}</p>
        {drawerMode === "look" && fullLookAvailable && <div className="drawer-quantity"><span>Full look quantity (1–99)</span><QuantityControl
          value={lookQuantityValue}
          label="Quantity for the full look"
          onChange={(value) => setLookQuantities((current) => ({ ...current, [look.id]: value }))}
        /></div>}
        {drawerMode === "look" && lookSubtotal && <div className="drawer-total"><span className="editorial-label">Full look × {lookQuantity}</span><span className="drawer-total__price">{lookSubtotal}</span></div>}
        {drawerMode === "look" && fullLookAvailable && <button id="add-full-look" className="drawer-buy" type="button" disabled={!canAddFullLook || checkoutPending} onClick={addLookToBag}><span>Add the full look</span><span aria-hidden="true">→</span></button>}
        {drawerMode === "bag" && bag.length > 0 && <>
          {bagSubtotal && <div className="drawer-total"><span className="editorial-label">Bag subtotal</span><span className="drawer-total__price">{bagSubtotal}</span></div>}
          {checkoutError && <p className="piece__size-hint" role="alert">{checkoutError}</p>}
          {preview && <p className="piece__size-hint">Publish your look to enable checkout.</p>}
          <button className="drawer-buy drawer-buy--center" type="button" disabled={preview || !bagAvailable || checkoutPending} onClick={startCheckout} aria-busy={checkoutPending}><span className="drawer-buy__label">{checkoutPending ? "Opening checkout…" : "Checkout"}</span></button>
        </>}
      </footer>}
    </dialog>

    <dialog className="overlay search-dialog" ref={searchDialog} onClose={() => setActiveDialog((current) => current === "search" ? "" : current)} aria-labelledby="search-title">
      <div className="dialog-heading"><h2 className="dialog-title" id="search-title">Search the collection</h2><button className="dialog-close" type="button" onClick={closeDialog} aria-label="Close search"><Icon><path d="m6 6 12 12M18 6 6 18" /></Icon></button></div>
      <form className="search-form" role="search" onSubmit={(event) => event.preventDefault()}><label className="visually-hidden" htmlFor="search-query">Search the collection</label><input id="search-query" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setCollectionPage(1); }} placeholder="Search looks, products, materials…" autoComplete="off" autoFocus /></form>
      {!searchResults.length && <p className="search-empty" role="status">No looks or products match this search.</p>}
      <ul className="search-results" aria-label="Matching looks and products">{searchResults.map((result, resultIndex) => <li key={result.key}><a href="#runway" onClick={() => handleSearchResult(result)}><span className="search-results__number">{String(resultIndex + 1).padStart(2, "0")}</span><span className="search-results__content"><span className="search-results__title">{result.type === "product" ? result.piece.name : result.item.title}</span><span className="search-results__detail">{result.type === "product" ? [result.piece.material, result.priceLabel, result.item.title].filter(Boolean).join(" · ") : `${result.item.gender} · ${result.item.category}`}</span></span><span className="search-results__type">{result.type}</span></a></li>)}</ul>
    </dialog>

    <dialog
      className="overlay scene-lightbox"
      ref={sceneLightbox}
      aria-label={lightboxScene ? `${lightboxScene.look.title}, scene ${lightboxScene.sceneIndex + 1}` : "Enlarged look scene"}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      onClose={() => setLightboxScene(null)}
    >
      {lightboxScene && <>
        <button className="scene-lightbox__close" type="button" aria-label="Close enlarged scene" onClick={() => sceneLightbox.current?.close()}>
          <Icon><path d="m6 6 12 12M18 6 6 18" /></Icon>
        </button>
        <div className="scene-lightbox__frame" role="img" aria-label={`${lightboxScene.look.title}, scene ${lightboxScene.sceneIndex + 1}`}>
          <img className="scene-lightbox__world" src={worldSource(lightboxScene.look, false, "jpg", lightboxScene.sceneIndex)} alt="" />
          <img className="scene-lightbox__model" src={modelSource(lightboxScene.look, "png", lightboxScene.sceneIndex)} alt="" />
        </div>
      </>}
    </dialog>
  </>;
}
