import assert from "node:assert/strict";
import { test } from "node:test";
import { AFFINITY } from "../src/affinity.ts";
import { loadCatalog } from "../src/catalog.ts";
import { CATALOG_FILE } from "./helpers.ts";

const catalog = loadCatalog(CATALOG_FILE);
const first = (query: string) => catalog.search(query)[0]?.id;

test("busca por nombre y alias sin importar acentos, mayúsculas o plurales", () => {
  assert.equal(first("harina"), "harina-maiz-1kg");
  assert.equal(first("PAPEL HIGIENICO"), "papel-higienico-4");
  assert.equal(first("birras"), "cerveza-pilsen-six");
  assert.equal(first("pasta de dientes"), "pasta-dental-100ml");
  assert.equal(first("pañal"), "panales-m-24");
  assert.equal(first("café"), "cafe-molido-250g");
});

test("pan encuentra el pan canilla antes que la harina", () => {
  assert.equal(first("pan"), "pan-canilla");
  assert.equal(first("harina de maíz"), "harina-maiz-1kg");
});

test("no devuelve nada para productos inexistentes o consultas vacías", () => {
  assert.deepEqual(catalog.search("bicicleta"), []);
  assert.deepEqual(catalog.search("de la"), []);
});

test("respeta el límite de resultados", () => {
  assert.equal(catalog.search("harina", 2).length, 2);
});

test("resuelve solo coincidencias únicas", () => {
  assert.equal(catalog.resolve("azúcar").kind, "found");
  assert.equal(catalog.resolve("pilsen").kind, "found");
  assert.equal(catalog.resolve("lata").kind, "ambiguous");
  assert.equal(catalog.resolve("bicicleta").kind, "none");
});

test("cada alias identifica a su propio producto", () => {
  for (const product of catalog.products) {
    for (const alias of [product.name, ...product.aliases]) {
      const match = catalog.resolve(alias);
      assert.equal(match.kind === "found" && match.product.id, product.id, alias);
    }
  }
});

test("las reglas de afinidad solo citan productos del catálogo", () => {
  for (const id of Object.entries(AFFINITY).flatMap(([source, targets]) => [source, ...targets])) {
    assert.ok(catalog.get(id), id);
  }
});
