(() => {
  "use strict";

  const root = document.documentElement;
  const storefrontData = document.querySelector("#storefront-data");
  const hasCustomLooks = storefrontData && storefrontData.textContent.trim() !== "[]";
  const looks = hasCustomLooks ? JSON.parse(storefrontData.textContent) : window.VALMOND_LOOKS;
  if (!looks?.length) {
    root.classList.remove("js");
    return;
  }

  const runway = document.querySelector("#runway");
  const header = document.querySelector("#site-header");
  const loader = document.querySelector("#loader");
  const percent = loader.querySelector(".loader__percent");
  const worldsLayer = runway.querySelector(".runway__worlds");
  const wordsLayer = runway.querySelector(".runway__words");
  const modelsLayer = runway.querySelector(".runway__models");
  const leak = runway.querySelector(".runway__leak");
  const copy = runway.querySelector(".runway-copy");
  const copyLines = copy.querySelector(".runway-copy__lines");
  const [eyebrow, title, description] = copyLines.children;
  const counter = runway.querySelector(".runway-counter");
  const digits = counter.querySelector(".runway-counter__digits");
  counter.querySelector(".runway-counter__total").textContent = `/ ${String(looks.length).padStart(2, "0")}`;
  const progress = runway.querySelector(".runway-progress");
  const pause = runway.querySelector("#runway-pause");
  const nextButton = runway.querySelector("#runway-next");
  const announcement = runway.querySelector("#runway-announcement");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const smallStage = matchMedia("(max-width: 860px)");
  const finePointer = matchMedia("(pointer: fine)");
  const options = new URLSearchParams(location.search);
  const autoplayDisabled = options.get("autoplay") === "0";
  const compatibleImages = options.get("images") === "compat";
  const lookTime = 6500;

  let index = 0;
  let copyIndex = 0;
  let ready = false;
  let userPaused = false;
  let drawerOpen = false;
  let stageInView = false;
  let stageMostlyInView = false;
  let elapsed = 0;
  let lastFrame = null;
  let lockedUntil = 0;
  let change = 0;
  let swipeStart = null;
  let requestedVisit = null;
  let wordWidths = [];

  let currentWorld = worldsLayer.firstElementChild;
  let currentWord = wordsLayer.firstElementChild;
  let currentModel = modelsLayer.firstElementChild;
  const firstWorldImage = currentWorld.querySelector("img");
  const firstModelImage = currentModel.querySelector("img");
  const targetPointer = { x: 0, y: 0 };
  const easedPointer = { x: 0, y: 0 };
  const parallax = [["world", -14, -8], ["word", 9, 5], ["model", 22, 9]];

  const ordinal = (number) => String(number + 1).padStart(2, "0");
  const assets = new URL("../assets/", document.currentScript.src);

  function modelPath(position, format = "webp") {
    const { art = position + 1, modelImage } = looks[position];
    return new URL(modelImage ? `/media/${modelImage}` : `looks/look${art}.${format}`, assets).href;
  }

  function worldPath(position, small = false, format = "webp") {
    const { art = position + 1, worldImage } = looks[position];
    return new URL(worldImage ? `/media/${worldImage}`
      : `worlds/world${art}${small ? "-sm" : ""}.${format}`, assets).href;
  }

  function setImage(image, source, compatibleSource) {
    if (source === compatibleSource) delete image.dataset.compatibleSrc;
    else image.dataset.compatibleSrc = compatibleSource;
    if (compatibleImages && image.dataset.compatibleSrc) useCompatibleImage(image);
    else if (image.src !== source) image.src = source;
  }

  function setModelImage(image, position) {
    setImage(image, modelPath(position), modelPath(position, "png"));
  }

  function setWorldImage(image, position, responsive = false) {
    if (responsive) {
      const picture = image.parentElement;
      if (compatibleImages || looks[position].worldImage) {
        picture.querySelector("source")?.remove();
      } else {
        let source = picture.querySelector("source");
        if (!source) {
          source = document.createElement("source");
          source.media = smallStage.media;
          source.type = "image/webp";
          picture.prepend(source);
        }
        const smallWorld = worldPath(position, true);
        if (source.srcset !== smallWorld) source.srcset = smallWorld;
      }
    }
    setImage(image, worldPath(position, !responsive), worldPath(position, false, "jpg"));
  }

  function useCompatibleImage(image) {
    const source = image.dataset.compatibleSrc;
    if (!source) return;
    if (image.parentElement?.matches("picture")) image.parentElement.querySelector("source")?.remove();
    delete image.dataset.compatibleSrc;
    image.src = source;
  }

  function onImageError(event) {
    if (event.target instanceof HTMLImageElement) useCompatibleImage(event.target);
  }

  function decodeOpeningImage(image) {
    if (typeof image.decode !== "function") {
      if (image.complete && image.naturalWidth) return Promise.resolve();
      return new Promise((resolve) => image.addEventListener("load", resolve, { once: true }));
    }
    return image.decode().catch(() => {
      useCompatibleImage(image);
      return image.decode();
    });
  }

  function cssTime(element, property) {
    const value = getComputedStyle(element).getPropertyValue(property).trim();
    return parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
  }

  function afterMotion(element, type, name, duration, complete) {
    function finish() {
      clearTimeout(backstop);
      element.removeEventListener(type, onEnd);
      complete();
    }

    function onEnd(event) {
      if (event.target === element && (event.animationName ?? event.propertyName) === name) finish();
    }

    element.addEventListener(type, onEnd);
    const backstop = setTimeout(finish, duration + 280);
  }

  function putLetters(element, value) {
    const letters = Array.from(value, (character, position) => {
      const letter = document.createElement("span");
      letter.textContent = character;
      letter.style.setProperty("--letter-index", position);
      return letter;
    });
    element.replaceChildren(...letters);
  }

  function measureWords() {
    const measurements = document.createElement("div");
    measurements.className = "word-measures";
    measurements.setAttribute("aria-hidden", "true");
    const samples = looks.map(({ word }) => {
      const sample = document.createElement("div");
      sample.className = "word-measure";
      putLetters(sample, word);
      return sample;
    });
    const footerSample = document.createElement("span");
    footerSample.className = "word-measure footer-word-measure";
    footerSample.textContent = document.querySelector(".footer-mark").textContent;
    measurements.append(...samples, footerSample);
    runway.append(measurements);
    wordWidths = samples.map((sample) => sample.getBoundingClientRect().width);
    wordWidths.forEach((width, position) => {
      root.style.setProperty(`--card-type-${position + 1}`, `${8800 / width}cqi`);
    });
    root.style.setProperty("--footer-mark-size", `${9900 / footerSample.getBoundingClientRect().width}cqi`);
    measurements.remove();
    fitWords();
  }

  function fitWords() {
    if (!wordWidths.length) return;
    const { clientWidth: width, clientHeight: height } = runway;
    const small = smallStage.matches;
    const widthLimit = width * (small ? .94 : .80);
    const heightLimit = height * (small ? .24 : .34);
    const eyebrowTop = copy.offsetTop + eyebrow.offsetTop;

    const candidates = Array.from(wordsLayer.children, (word) => {
      const size = Math.min(100 * widthLimit / wordWidths[Number(word.dataset.index)], heightLimit);
      word.style.setProperty("--word-size", `${size}px`);
      return { word, size };
    });
    const fitted = candidates.map(({ word, size }) => {
      // The optical-size axis can change the advance widths at smaller display sizes.
      const renderedWidth = word.getBoundingClientRect().width;
      const ratio = renderedWidth > widthLimit ? (widthLimit - .2) / renderedWidth : 1;
      return { word, size: size * ratio };
    });

    for (const { word, size } of fitted) {
      // Allow a pixel for the rounded offsets used to measure the copy.
      const aboveCopy = eyebrowTop - 31 - size * .74 / 2;
      const center = small ? height * .44 : Math.max(height * .30, Math.min(height * .50, aboveCopy));
      word.style.setProperty("--word-size", `${size}px`);
      word.style.setProperty("--word-top", `${center}px`);
    }
  }

  setWorldImage(firstWorldImage, 0, true);
  setModelImage(firstModelImage, 0);
  const worlds = [currentWorld];
  const worldFragment = document.createDocumentFragment();
  for (let position = 1; position < looks.length; position += 1) {
    const frame = worlds[0].cloneNode(true);
    frame.className = "world";
    const image = frame.querySelector("img");
    image.fetchPriority = "low";
    setWorldImage(image, position, true);
    worlds.push(frame);
    worldFragment.append(frame);
  }
  worlds.forEach((world, position) => { world.dataset.index = position; });
  worldsLayer.append(worldFragment);

  const modelImages = looks.map((look, position) => {
    if (position === 0) return firstModelImage;
    const image = new Image();
    image.alt = "";
    image.className = "model-photo";
    image.fetchPriority = "low";
    image.addEventListener("error", onImageError);
    setModelImage(image, position);
    return image;
  });
  document.addEventListener("error", onImageError, true);

  const segments = looks.map((look, position) => {
    const segment = document.createElement("button");
    segment.type = "button";
    segment.className = "progress-segment";
    segment.setAttribute("aria-label", `Look ${ordinal(position)} — ${look.title}`);
    segment.addEventListener("click", () => go(position));
    return segment;
  });
  progress.append(...segments);

  function setTheme({ tone, ink, word_c, shade }) {
    root.dataset.tone = tone;
    root.style.setProperty("--ink", ink);
    root.style.setProperty("--word-c", word_c);
    root.style.setProperty("--shade", shade);
    root.style.setProperty("--on-ink", tone === "dark" ? "var(--carbon)" : "var(--cream)");
  }

  function setCopy(position) {
    const look = looks[position];
    copyIndex = position;
    eyebrow.textContent = `${look.gender} — ${look.category}`;
    title.textContent = look.title;
    description.textContent = look.description;
    copy.querySelector(".shop-button").hidden = !look.pieces.length;
  }

  function drawProgress() {
    const fraction = elapsed / lookTime;
    segments[index].style.setProperty("--segment-fill", fraction);
    nextButton.style.setProperty("--progress", fraction);
  }

  function selectSegment() {
    segments.forEach((segment, position) => {
      segment.style.removeProperty("--segment-fill");
      segment.classList.toggle("is-complete", position < index);
      if (position === index) segment.setAttribute("aria-current", "true");
      else segment.removeAttribute("aria-current");
    });
    drawProgress();
  }

  function restart(element, classes, activeClass) {
    element.classList.remove(...classes);
    void element.offsetWidth;
    element.classList.add(activeClass);
  }

  function freezeExitStart(elements) {
    const states = Array.from(elements, (element) => {
      const { opacity, transform, filter } = getComputedStyle(element);
      return { element, opacity, transform, filter };
    });
    for (const { element, opacity, transform, filter } of states) {
      element.style.setProperty("--exit-opacity", opacity);
      element.style.setProperty("--exit-transform", transform);
      element.style.setProperty("--exit-filter", filter);
    }
  }

  function wipeWorld(position, direction, duration) {
    const outgoing = currentWorld;
    let incoming = worlds[position];

    // During the last fifth of a wipe, a reversal can bring its still-visible underlay back.
    if (incoming.matches(".is-active, .is-entering")) {
      incoming = incoming.cloneNode(true);
      incoming.className = "world";
      incoming.dataset.temporary = "true";
      worldsLayer.append(incoming);
    }

    currentWorld = incoming;
    incoming.style.zIndex = change;
    incoming.classList.add("is-arriving", "is-entering", `from-${direction}`);
    afterMotion(incoming, "animationend", `world-wipe-${direction}`, duration, () => {
      outgoing.className = "world";
      outgoing.style.removeProperty("z-index");
      if (outgoing.dataset.temporary) outgoing.remove();
      incoming.classList.remove("is-entering", `from-${direction}`);
      incoming.classList.add("is-active");

      if (incoming !== worlds[position] && !worlds[position].matches(".is-active, .is-entering")) {
        worlds[position].remove();
        delete incoming.dataset.temporary;
        worlds[position] = incoming;
      }
    });
  }

  function changeWord(position) {
    const leaving = currentWord;
    freezeExitStart(leaving.children);
    leaving.classList.remove("is-entering");
    leaving.classList.add("is-leaving");
    const reduced = reducedMotion.matches;
    const duration = reduced ? 400 : 750 + 28 * (leaving.children.length - 1);
    afterMotion(leaving.lastElementChild, "animationend", reduced ? "fade-out" : "word-out", duration, () => leaving.remove());

    const word = document.createElement("div");
    word.className = "runway-word is-entering";
    word.dataset.index = position;
    putLetters(word, looks[position].word);
    wordsLayer.append(word);
    currentWord = word;
    fitWords();
  }

  function enterModel(model, direction, delay = 180) {
    model.style.setProperty("--model-enter-x", `${direction * 7}vw`);
    model.style.setProperty("--model-delay", `${delay}ms`);
    model.classList.add("is-entering");
    const reduced = reducedMotion.matches;
    afterMotion(model, "animationend", reduced ? "fade-in" : "model-in", reduced ? 400 : delay + 1350, () => {
      if (model.classList.contains("is-leaving")) return;
      model.classList.remove("is-entering");
      model.classList.add("is-settled");
    });
  }

  function changeModel(position, direction) {
    const leaving = currentModel;
    freezeExitStart([leaving]);
    leaving.style.setProperty("--model-exit-x", `${-direction * 5}vw`);
    leaving.classList.remove("is-entering");
    leaving.classList.add("is-leaving");
    const reduced = reducedMotion.matches;
    afterMotion(leaving, "animationend", reduced ? "fade-out" : "model-out", reduced ? 400 : 950, () => leaving.remove());

    const model = document.createElement("div");
    model.className = "runway-model";
    model.dataset.index = position;
    model.append(modelImages[position].cloneNode());
    enterModel(model, direction);
    modelsLayer.append(model);
    currentModel = model;
  }

  function go(position, dir = position > index ? 1 : -1, announce = true) {
    const now = performance.now();
    if (!ready || now < lockedUntil || !Number.isInteger(position) || !looks[position] || position === index) return false;

    const wipe = cssTime(runway, "--wipe");
    const reduced = reducedMotion.matches;
    const direction = dir < 0 ? -1 : 1;
    const side = direction > 0 ? "right" : "left";
    const thisChange = ++change;
    const at = (time, callback) => setTimeout(() => {
      if (change === thisChange) callback();
    }, time);

    lockedUntil = now + wipe * .8;
    index = position;
    runway.dataset.look = ordinal(index);
    elapsed = 0;
    selectSegment();

    leak.classList.remove("from-right", "from-left");
    void leak.offsetWidth;
    wipeWorld(position, side, wipe);
    leak.classList.add(`from-${side}`);
    if (reduced) setTheme(looks[position]);
    else at(360, () => setTheme(looks[position]));

    changeWord(position);
    changeModel(position, direction);

    freezeExitStart(copyLines.children);
    restart(copyLines, ["is-entering", "is-leaving"], "is-leaving");
    at(reduced ? 180 : 480, () => {
      copyLines.classList.remove("is-leaving");
      setCopy(position);
      fitWords();
      copyLines.classList.add("is-entering");
      if (announce) announcement.textContent = `Look ${ordinal(position)}, ${looks[position].title}.`;
    });

    restart(counter, ["is-rolling"], "is-rolling");
    at(reduced ? 200 : 450, () => { digits.textContent = ordinal(position); });
    return true;
  }

  function step(direction, announce = true) {
    go((index + direction + looks.length) % looks.length, direction, announce);
  }

  function visitLook(position) {
    requestedVisit = { position, expires: performance.now() + 2500 };
    window.scrollTo({ top: 0, behavior: reducedMotion.matches ? "auto" : "smooth" });
  }

  function handleVisit(now) {
    if (!requestedVisit) return;
    if (now > requestedVisit.expires) {
      requestedVisit = null;
      return;
    }
    if (window.scrollY > 1 || now < lockedUntil || drawerOpen) return;
    const { position } = requestedVisit;
    requestedVisit = null;
    runway.focus({ preventScroll: true });
    if (position !== index) go(position);
    else {
      elapsed = 0;
      drawProgress();
    }
  }

  function syncPause() {
    const paused = autoplayDisabled || userPaused;
    pause.disabled = autoplayDisabled;
    pause.classList.toggle("is-paused", paused);
    pause.setAttribute("aria-label", autoplayDisabled ? "Autoplay disabled" : paused ? "Play autoplay" : "Pause autoplay");
    pause.setAttribute("aria-pressed", paused ? "true" : "false");
  }

  function togglePause() {
    if (autoplayDisabled) return;
    userPaused = !userPaused;
    syncPause();
  }

  function syncHeader() {
    header.classList.toggle("is-cream", runway.getBoundingClientRect().bottom <= header.offsetHeight);
  }

  new IntersectionObserver(([entry]) => {
    stageInView = entry.isIntersecting;
    stageMostlyInView = entry.intersectionRatio >= .35;
  }, { threshold: [0, .35] }).observe(runway);

  new ResizeObserver(() => {
    fitWords();
    syncHeader();
  }).observe(runway);

  window.addEventListener("scroll", syncHeader, { passive: true });
  document.addEventListener("visibilitychange", () => { lastFrame = null; });

  runway.querySelector("#runway-prev").addEventListener("click", () => step(-1));
  nextButton.addEventListener("click", () => step(1));
  pause.addEventListener("click", togglePause);

  copy.querySelector(".shop-button").addEventListener("click", () => {
    runway.dispatchEvent(new CustomEvent("valmond:shop", {
      bubbles: true,
      detail: { index: copyIndex, look: looks[copyIndex] },
    }));
  });

  window.addEventListener("keydown", (event) => {
    if (!ready || !stageInView || drawerOpen || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const focus = document.activeElement;
    if (focus?.isContentEditable || focus?.matches("input, textarea, select")) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      step(event.key === "ArrowLeft" ? -1 : 1);
    } else if (event.key === " " && (!focus || focus === document.body || focus === root) && !autoplayDisabled && !event.repeat) {
      event.preventDefault();
      togglePause();
    }
  });

  function resetPointer() {
    targetPointer.x = 0;
    targetPointer.y = 0;
  }

  function setDrawerOpen(open) {
    drawerOpen = Boolean(open);
    if (drawerOpen) resetPointer();
  }

  runway.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch" || !finePointer.matches || reducedMotion.matches || drawerOpen) return;
    const bounds = runway.getBoundingClientRect();
    targetPointer.x = Math.max(-1, Math.min(1, 2 * (event.clientX - bounds.left) / bounds.width - 1));
    targetPointer.y = Math.max(-1, Math.min(1, 2 * (event.clientY - bounds.top) / bounds.height - 1));
  }, { passive: true });
  runway.addEventListener("pointerleave", resetPointer);
  window.addEventListener("blur", resetPointer);
  reducedMotion.addEventListener("change", resetPointer);

  runway.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" || !event.isPrimary || event.target.closest("button, a")) return;
    swipeStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }, { passive: true });

  runway.addEventListener("pointerup", (event) => {
    if (swipeStart?.id !== event.pointerId) return;
    const x = event.clientX - swipeStart.x;
    const y = event.clientY - swipeStart.y;
    swipeStart = null;
    if (Math.abs(x) > 50 && Math.abs(x) > Math.abs(y)) step(x < 0 ? 1 : -1);
  });
  runway.addEventListener("pointercancel", () => { swipeStart = null; });

  function updateParallax() {
    if (reducedMotion.matches || !finePointer.matches) return;
    const dx = targetPointer.x - easedPointer.x;
    const dy = targetPointer.y - easedPointer.y;
    if (Math.abs(dx) <= .0005 && Math.abs(dy) <= .0005) return;
    easedPointer.x += dx * .06;
    easedPointer.y += dy * .06;
    for (const [layer, x, y] of parallax) {
      runway.style.setProperty(`--${layer}-x`, `${(easedPointer.x * x).toFixed(2)}px`);
      runway.style.setProperty(`--${layer}-y`, `${(easedPointer.y * y).toFixed(2)}px`);
    }
  }

  function tick(now) {
    const delta = lastFrame === null ? 0 : Math.min(100, now - lastFrame);
    lastFrame = now;

    handleVisit(now);
    if (stageMostlyInView && !document.hidden && !userPaused && !drawerOpen && !autoplayDisabled && !requestedVisit) {
      elapsed = Math.min(lookTime, elapsed + delta);
      if (elapsed >= lookTime) step(1, false);
      drawProgress();
    }
    updateParallax();
    requestAnimationFrame(tick);
  }

  function waitForFonts() {
    if (!document.fonts) return Promise.resolve().then(measureWords);
    return Promise.allSettled([
      document.fonts.load('400 100px "Bodoni Moda"'),
      document.fonts.load('italic 400 52px "Bodoni Moda"'),
      document.fonts.load("300 16px Jost"),
      document.fonts.load("400 16px Jost"),
      document.fonts.load("500 11px Jost"),
    ]).then(measureWords);
  }

  function loaderProgress(value) {
    loader.style.setProperty("--loader-progress", value);
    percent.textContent = `${Math.round(value * 100)}%`;
  }

  function startRunway() {
    if (!wordWidths.length) measureWords();
    loaderProgress(1);
    const fade = cssTime(loader, "--loader-fade");
    afterMotion(loader, "transitionend", "opacity", fade, () => {
      loader.hidden = true;
      runway.inert = false;
      header.inert = false;
      root.classList.add("is-ready");
      currentWord.style.setProperty("--word-delay", "210ms");
      currentWord.classList.add("is-entering");
      enterModel(currentModel, 1, 160);
      ready = true;
      requestAnimationFrame(tick);
    });
    loader.classList.add("is-leaving");
  }

  function followLookLink(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    event.preventDefault();
    return true;
  }

  function mountCollection() {
    const grid = document.querySelector("#collection-grid");
    const template = document.querySelector("#look-card-template");
    const filters = Array.from(document.querySelectorAll(".collection-filters [data-filter]"));
    const status = document.querySelector("#collection-status");
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-revealed");
        observer.unobserve(entry.target);
      }
    }, { threshold: .12 });

    const cards = looks.map((look, position) => {
      const card = template.content.firstElementChild.cloneNode(true);
      const link = card.querySelector(".look-card__link");
      card.dataset.gender = look.gender.toLowerCase();
      card.classList.add("will-reveal");
      card.style.setProperty("--card-ink", look.ink);
      card.style.setProperty("--card-word", look.word_c);
      card.style.setProperty("--card-shade", look.shade);
      card.style.setProperty("--card-word-size", `var(--card-type-${position + 1}, 23cqi)`);
      setWorldImage(card.querySelector(".look-card__world"), position);
      setModelImage(card.querySelector(".look-card__model"), position);
      card.querySelector(".look-card__word").textContent = look.word;
      card.querySelector(".look-card__number").textContent = ordinal(position);
      card.querySelector(".look-card__title").textContent = look.title;
      card.querySelector(".look-card__eyebrow").textContent = `${look.gender} — ${look.category}`;
      link.setAttribute("aria-label", `View ${look.title}, look ${ordinal(position)}, on the runway`);
      link.addEventListener("click", (event) => {
        if (followLookLink(event)) visitLook(position);
      });
      return card;
    });
    grid.append(...cards);
    cards.forEach((card) => observer.observe(card));

    function filterLooks(filter) {
      filters.forEach((chip) => chip.setAttribute("aria-pressed", String(chip.dataset.filter === filter)));
      for (const card of cards) card.hidden = filter !== "all" && card.dataset.gender !== filter;
      const count = cards.filter((card) => !card.hidden).length;
      status.textContent = `${count} looks shown.`;
    }

    filters.forEach((chip) => chip.addEventListener("click", () => filterLooks(chip.dataset.filter)));
    header.querySelectorAll("a[data-filter]").forEach((link) => {
      link.addEventListener("click", (event) => {
        if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) filterLooks(link.dataset.filter);
      });
    });
  }

  function mountHouse() {
    const marquee = document.querySelector(".house-marquee");
    const track = marquee.querySelector(".house-marquee__track");
    const group = track.firstElementChild;
    const toggle = marquee.querySelector("#marquee-toggle");
    group.replaceChildren(...looks.map(({ word }) => {
      const label = document.createElement("span");
      label.textContent = word;
      return label;
    }));
    const offset = group.cloneNode(true);
    offset.classList.add("house-marquee__group--offset");
    track.append(offset, group.cloneNode(true), offset.cloneNode(true));

    new IntersectionObserver(([entry]) => {
      marquee.classList.toggle("is-in-view", entry.isIntersecting);
    }).observe(marquee);
    toggle.addEventListener("click", () => {
      const paused = marquee.classList.toggle("is-paused");
      toggle.setAttribute("aria-pressed", String(paused));
      toggle.setAttribute("aria-label", paused ? "Play the house marquee" : "Pause the house marquee");
    });
  }

  function mountPrivateList() {
    const form = document.querySelector("#private-list-form");
    const email = form.querySelector("#private-email");
    const feedback = form.querySelector("#private-list-feedback");
    form.noValidate = true;

    email.addEventListener("input", () => {
      email.removeAttribute("aria-invalid");
      feedback.textContent = "";
      delete feedback.dataset.state;
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const valid = email.validity.valid;
      feedback.dataset.state = valid ? "valid" : "invalid";
      feedback.textContent = valid ? "Email accepted for this preview."
        : email.validity.valueMissing ? "Enter your email address." : "Enter a valid email address.";
      email.setAttribute("aria-invalid", String(!valid));
      if (!valid) email.focus();
    });
  }

  function mountShopping() {
    const drawer = document.querySelector("#shop-drawer");
    const drawerEyebrow = drawer.querySelector("#drawer-eyebrow");
    const drawerTitle = drawer.querySelector("#drawer-title");
    const drawerLook = drawer.querySelector("#drawer-look");
    const drawerBag = drawer.querySelector("#drawer-bag");
    const drawerBody = drawer.querySelector(".drawer__body");
    const drawerPieces = drawer.querySelector("#drawer-pieces");
    const bagPieces = drawer.querySelector("#bag-pieces");
    const bagEmpty = drawer.querySelector("#bag-empty");
    const totalLabel = drawer.querySelector("#drawer-total-label");
    const totalPrice = drawer.querySelector("#drawer-total-price");
    const addFullLook = drawer.querySelector("#add-full-look");
    const toast = drawer.querySelector("#drawer-toast");
    const template = document.querySelector("#piece-template");
    const bagButton = header.querySelector("#bag-button");
    const bagBadge = bagButton.querySelector(".bag-count");
    const shopButton = copy.querySelector(".shop-button");
    const searchButton = header.querySelector("#search-button");
    const search = document.querySelector("#site-search");
    const query = search.querySelector("#search-query");
    const searchList = search.querySelector("#search-results");
    const noMatches = search.querySelector("#search-empty");
    const bag = new Map();
    const currency = new Intl.NumberFormat("en-US", {
      style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2,
    });
    const keywords = looks.map(({ word, title, gender, category, pieces }) =>
      [word, title, gender, category, ...pieces.flatMap(({ name, material }) => [name, material])].join(" ").toLowerCase());
    let shoppingIndex = 0;
    let toastTimer;
    let modal = null;

    const countBag = () => Array.from(bag.values()).reduce((count, line) => count + line.quantity, 0);

    function openOverlay(dialog, trigger) {
      const gutter = Math.max(0, window.innerWidth - document.body.clientWidth);
      root.style.setProperty("--overlay-gutter", `${gutter}px`);
      root.classList.add("has-overlay");
      modal = { dialog, trigger, closing: false, action: null };
      dialog.showModal();
      setDrawerOpen(true);
    }

    function closeOverlay(dialog, action = null) {
      if (modal?.dialog !== dialog || modal.closing) return;
      modal.closing = true;
      modal.action = action;
      if (reducedMotion.matches) {
        dialog.close();
        return;
      }
      freezeExitStart([dialog]);
      const effect = dialog === drawer ? "drawer-out" : "search-out";
      afterMotion(dialog, "animationend", effect, cssTime(dialog, "--overlay-exit-duration"), () => dialog.close());
      dialog.classList.add("is-dismissing");
    }

    for (const dialog of [drawer, search]) {
      dialog.querySelector("[data-dismiss-dialog]").addEventListener("click", () => closeOverlay(dialog));
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        closeOverlay(dialog);
      });
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const bounds = dialog.getBoundingClientRect();
        const { clientX, clientY } = event;
        if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) closeOverlay(dialog);
      });
      dialog.addEventListener("close", () => {
        if (modal?.dialog !== dialog) return;
        const { trigger, action } = modal;
        modal = null;
        dialog.classList.remove("is-dismissing");
        root.classList.remove("has-overlay");
        root.style.removeProperty("--overlay-gutter");
        setDrawerOpen(false);
        trigger.focus({ preventScroll: true });
        action?.();
      });
    }

    function updateBagBadge() {
      const count = countBag();
      bagBadge.textContent = String(count);
      bagButton.setAttribute("aria-label", `Shopping bag, ${count} ${count === 1 ? "item" : "items"}`);
      return count;
    }

    function showToast(message) {
      clearTimeout(toastTimer);
      toast.textContent = message;
      toast.classList.add("is-visible");
      toastTimer = setTimeout(() => {
        toast.classList.remove("is-visible");
        toast.textContent = "";
      }, 2800);
    }

    function addPieces(positions, message) {
      const size = drawer.querySelector("[name=look-size]:checked").value;
      for (const pieceIndex of positions) {
        const key = `${shoppingIndex}/${pieceIndex}/${size}`;
        const line = bag.get(key) || { lookIndex: shoppingIndex, pieceIndex, size, quantity: 0 };
        line.quantity += 1;
        bag.set(key, line);
      }
      const count = updateBagBadge();
      showToast(`${message} ${count} ${count === 1 ? "piece" : "pieces"} in your bag.`);
    }

    function makePiece(position, piece, detail, price) {
      const row = template.content.firstElementChild.cloneNode(true);
      const photo = row.querySelector(".piece__photo");
      photo.dataset.position = piece.position;
      photo.style.backgroundImage = `url("${modelPath(position, "png")}")`;
      photo.style.setProperty("--piece-tint", looks[position].shade);
      row.querySelector(".piece__title").textContent = piece.name;
      row.querySelector(".piece__detail").textContent = detail;
      row.querySelector(".piece__price").textContent = currency.format(price);
      return row;
    }

    function prepareDrawer(isBag) {
      drawerLook.hidden = isBag;
      drawerBag.hidden = !isBag;
      addFullLook.hidden = isBag;
      totalLabel.textContent = isBag ? "Bag total" : "Full look";
      clearTimeout(toastTimer);
      toast.textContent = "";
      toast.classList.remove("is-visible");
    }

    function shopLook(position) {
      if (modal) return;
      shoppingIndex = position;
      const look = looks[position];
      prepareDrawer(false);
      drawerEyebrow.textContent = `Look ${ordinal(position)} / ${String(looks.length).padStart(2, "0")} — ${look.gender} — ${look.category}`;
      drawerTitle.textContent = look.title;
      setWorldImage(drawer.querySelector(".drawer__world"), position);
      setModelImage(drawer.querySelector(".drawer__model"), position);
      drawerPieces.replaceChildren(...look.pieces.map((piece, item) => {
        const row = makePiece(position, piece, piece.material, piece.price);
        const add = row.querySelector(".piece__add");
        add.setAttribute("aria-label", `Add ${piece.name}`);
        add.addEventListener("click", () => addPieces([item], `${piece.name} added.`));
        return row;
      }));
      totalPrice.textContent = currency.format(look.pieces.reduce((sum, piece) => sum + piece.price, 0));
      openOverlay(drawer, shopButton);
      drawerBody.scrollTop = 0;
    }

    function showBag(trigger) {
      if (modal) return;
      prepareDrawer(true);
      const count = countBag();
      drawerEyebrow.textContent = `Demo bag — ${count} ${count === 1 ? "piece" : "pieces"}`;
      drawerTitle.textContent = "Shopping bag";
      bagEmpty.hidden = bag.size > 0;
      let total = 0;
      bagPieces.replaceChildren(...Array.from(bag.values(), ({ lookIndex, pieceIndex, size, quantity }) => {
        const piece = looks[lookIndex].pieces[pieceIndex];
        const subtotal = piece.price * quantity;
        total += subtotal;
        const row = makePiece(lookIndex, piece, `Size ${size} · Quantity ${quantity}`, subtotal);
        row.querySelector(".piece__add").remove();
        return row;
      }));
      totalPrice.textContent = currency.format(total);
      openOverlay(drawer, trigger);
      drawerBody.scrollTop = 0;
    }

    runway.addEventListener("valmond:shop", (event) => shopLook(event.detail.index));
    addFullLook.addEventListener("click", () => addPieces(looks[shoppingIndex].pieces.map((_, position) => position), "Full look added."));
    bagButton.addEventListener("click", () => showBag(bagButton));
    document.querySelectorAll("[data-open-bag]").forEach((button) => button.addEventListener("click", () => showBag(button)));

    function resultsForQuery() {
      const terms = query.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
      const matches = keywords.flatMap((text, position) => terms.every((term) => text.includes(term)) ? [position] : []);
      const items = matches.map((position) => {
        const item = document.createElement("li");
        const link = document.createElement("a");
        const number = document.createElement("span");
        const name = document.createElement("span");
        const arrow = document.createElement("span");
        link.href = "#runway";
        number.className = "search-results__number";
        number.textContent = ordinal(position);
        name.textContent = looks[position].title;
        arrow.textContent = "→";
        arrow.setAttribute("aria-hidden", "true");
        link.append(number, name, arrow);
        link.addEventListener("click", (event) => {
          if (followLookLink(event)) closeOverlay(search, () => visitLook(position));
        });
        item.append(link);
        return item;
      });
      searchList.replaceChildren(...items);
      noMatches.hidden = matches.length > 0;
    }

    searchButton.addEventListener("click", () => {
      if (modal) return;
      query.value = "";
      resultsForQuery();
      openOverlay(search, searchButton);
    });
    query.addEventListener("input", resultsForQuery);
    query.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      closeOverlay(search);
    });
    search.querySelector("#search-form").addEventListener("submit", (event) => event.preventDefault());
  }

  currentWord.dataset.index = 0;
  currentModel.dataset.index = 0;
  runway.dataset.look = ordinal(0);
  putLetters(currentWord, looks[0].word);
  setTheme(looks[0]);
  setCopy(0);
  selectSegment();
  syncPause();
  runway.inert = true;
  header.inert = true;

  mountCollection();
  mountHouse();
  mountPrivateList();
  mountShopping();

  window.VALMOND_RUNWAY = Object.freeze({
    go,
    get index() { return index; },
    setDrawerOpen,
  });

  let loaded = 0;
  let loaderTimeout;
  const openingImages = [firstWorldImage, firstModelImage];
  const initial = [...openingImages.map(decodeOpeningImage), waitForFonts()];
  const settled = Promise.allSettled(initial.map((asset) => asset.finally(() => {
    loaded += 1;
    if (!loader.classList.contains("is-leaving")) loaderProgress(loaded / initial.length);
  })));
  const failsafe = new Promise((resolve) => {
    loaderTimeout = setTimeout(() => {
      for (const image of openingImages) {
        if (!image.complete || !image.naturalWidth) useCompatibleImage(image);
      }
      resolve();
    }, 6000);
  });
  Promise.race([settled, failsafe]).then(() => {
    clearTimeout(loaderTimeout);
    startRunway();
  });
})();
