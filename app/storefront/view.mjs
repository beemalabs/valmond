import { readFileSync } from "node:fs";
import { escapeHtml as h } from "../http/html.mjs";
import { modelSource, starter, worldSource } from "./content.mjs";

const publicTemplate = readFileSync(new URL("../../public/index.html", import.meta.url), "utf8")
  .replace(/\b(src|srcset|href)="((?:assets|css|js)\/)/g, '$1="/$2');

function replaceContent(html, key, content) {
  const element = new RegExp(`(<([a-z0-9]+)\\b[^>]*\\bdata-content="${key}"[^>]*>)[\\s\\S]*?(</\\2>)`, "g");
  return html.replace(element, (_, start, tag, end) => start + content + end);
}

export function renderStorefront(site, editorUrl = null) {
  const first = site.looks[0];
  const lookData = JSON.stringify(site.looks).replaceAll("<", "\\u003c");
  const runwayLabel = `${h(site.season)} — The Runway`;
  const content = {
    brand: h(site.brand),
    season: h(site.season),
    copyright: `© 2026 ${h(site.brand)}`,
    word: h(first.word),
    lookTitle: h(first.title),
    lookCategory: `${h(first.gender)} — ${h(first.category)}`,
    lookDescription: h(first.description),
    collectionSeason: runwayLabel,
    collectionDescription: h(site.collectionDescription),
    collectionIndex: site.looks.map((look) => `<li>${h(look.title)}</li>`).join(""),
    marquee: site.looks.map((look) => `<span>${h(look.word)}</span>`).join(""),
    houseDescription: h(site.houseDescription),
    houseClosing: h(site.houseClosing),
  };
  for (const key of ["collectionTitle", "houseQuote"]) {
    if (site[key] !== starter[key]) content[key] = h(site[key]);
  }

  let html = publicTemplate
    .replace('<script id="storefront-data" type="application/json">[]</script>', () => `<script id="storefront-data" type="application/json">${lookData}</script>`)
    .replace(/<title>[^<]*<\/title>/, () => `<title>${h(site.brand)}, ${h(site.season)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, start) => `${start}${h(site.collectionDescription)}`)
    .replace('aria-label="Autumn / Winter 26 — The Runway"', () => `aria-label="${runwayLabel}"`)
    .replace('aria-label="Valmond runway"', () => `aria-label="${h(site.brand)} runway"`)
    .replace('aria-label="Valmond, back to the runway"', () => `aria-label="${h(site.brand)}, back to the runway"`)
    .replace("mailto:clientcare@valmond.example", () => `mailto:${h(site.contactEmail)}`)
    .replace('data-tone="dark"', () => `data-tone="${first.tone}" style="--ink:${first.ink};--word-c:${first.word_c};--shade:${first.shade};--on-ink:var(--${first.tone === "dark" ? "carbon" : "cream"})"`)
    .replace(/(data-opening="world" src=")[^"]*/, (_, start) => start + h(worldSource(first)))
    .replace(/(data-opening="model" src=")[^"]*/, (_, start) => start + h(modelSource(first)));

  html = first.worldImage
    ? html.replace(/<source data-opening="small-world"[^>]*>\s*/, "")
    : html.replace(/(data-opening="small-world" srcset=")[^"]*/, (_, start) => start + h(worldSource(first, true)));

  for (const [key, value] of Object.entries(content)) html = replaceContent(html, key, value);
  if (editorUrl) {
    html = html.replace("</body>", `
    <aside class="draft-preview" aria-label="Draft preview">
      <span>Draft preview</span>
      <a href="${h(editorUrl)}">Back to editor</a>
    </aside>
  </body>`);
  }
  return html;
}
