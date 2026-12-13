import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesSearch, normalizeSearch, priceRangeFor } from "../client/src/lib/discovery";

test("la búsqueda ignora tildes y espacios, y combina nombre y descripción", () => {
  assert.equal(matchesSearch(normalizeSearch("  cafe   NEIVA "), "Café", "En Neiva"), true);
  assert.equal(matchesSearch(normalizeSearch("café playa"), "Café", "En Neiva"), false);
  assert.equal(matchesSearch(normalizeSearch(" "), null, undefined), true);
  assert.equal(matchesSearch(normalizeSearch("null"), null), false);
});

test("el filtro conserva los límites de precio sin inventar categorías", () => {
  for (const invalid of [null, "", 0, -1, NaN, Infinity, false, true, {}]) {
    assert.equal(priceRangeFor(invalid), undefined);
  }
  assert.equal(priceRangeFor("120000"), "$");
  assert.equal(priceRangeFor(120001), "$$");
  assert.equal(priceRangeFor("350000"), "$$");
  assert.equal(priceRangeFor(350001), "$$$");
});
