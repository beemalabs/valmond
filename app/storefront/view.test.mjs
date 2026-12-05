import assert from "node:assert/strict";
import test from "node:test";
import { starter } from "./content.mjs";
import { renderStorefront } from "./view.mjs";

test("rendered storefront data includes every runway look", () => {
  const site = structuredClone(starter);
  site.looks.push({
    ...structuredClone(site.looks[0]),
    id: "look-new",
    title: "New Look",
    pieces: [],
  });

  const html = renderStorefront(site);
  const match = html.match(/<script id="storefront-data" type="application\/json">([^<]*)<\/script>/);

  assert.ok(match);
  const looks = JSON.parse(match[1]);
  assert.equal(looks.length, site.looks.length);
  assert.equal(looks.at(-1).title, "New Look");
});
