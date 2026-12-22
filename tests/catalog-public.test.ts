import assert from "node:assert/strict";
import { test } from "node:test";
import { publicProvider } from "../server/account-names.js";
import { formatCatalogItem, type CatalogItem } from "../server/catalog.js";

test("la presentación no deriva un alias del acceso y solo expone alias emitidos", () => {
  const handle = "vn_" + "12".repeat(16);
  assert.deepEqual(publicProvider("hotel12", "Hotel", handle, false), {legacy: "hotel12", handle: null, name: "Hotel"});
  assert.deepEqual(publicProvider("hotel12", "Hotel", handle, true), {legacy: "", handle, name: "Hotel"});
  assert.deepEqual(publicProvider("hotel12", "Hotel12", "@anterior", true), {legacy: "", handle: null, name: "Proveedor de ViaNova"});
  for (const email of ["owner@example.test", "owner＠example.test"]) {
    assert.deepEqual(publicProvider(email, email, null, false), {legacy: "", handle: null, name: "Proveedor de ViaNova"});
  }
});
test("el texto del catálogo omite cuentas con correo y conserva los nombres compatibles", () => {
  const item = {category: "hotel", name: "Hotel", price: 100, currency: "COP", rating: null, providerUsername: "owner@example.test"} as CatalogItem;
  assert.doesNotMatch(formatCatalogItem(item), /owner|@/);
  assert.match(formatCatalogItem({...item, providerUsername: "hotel12"}), /@hotel12/);
});
