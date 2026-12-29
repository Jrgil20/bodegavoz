import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { Store } from "../src/store.ts";
import { createFixture, PHONE } from "./helpers.ts";

const order = (items: { productId: string; quantity: number }[]) => ({
  customerPhone: PHONE,
  customerName: "María",
  deliveryAddress: "Calle 1",
  items,
});

test("el pedido, el cliente y el stock sobreviven a un reinicio", (t) => {
  const { file, catalog, store } = createFixture(t);
  const created = store.createOrder(order([{ productId: "cafe-molido-250g", quantity: 3 }]));

  const reopened = new Store(file, catalog);
  assert.deepEqual(reopened.getOrder(created.id), created);
  assert.equal(reopened.getLastOrder(PHONE)?.id, created.id);
  assert.deepEqual(reopened.getCustomer(PHONE)?.orderIds, [created.id]);
  assert.equal(reopened.availableStock("cafe-molido-250g"), 37);
  assert.deepEqual(reopened.stats(), { customers: 1, orders: 1, totalUsd: 9.6 });
  assert.deepEqual(readdirSync(dirname(file)), ["state.json"]);
});

test("un pedido rechazado no cambia nada, aunque falle en la última línea", (t) => {
  const { store } = createFixture(t);
  const items = [
    { productId: "arroz-1kg", quantity: 2 },
    { productId: "huevos-carton-30", quantity: 16 },
  ];
  assert.throws(() => store.createOrder(order(items)), /Huevos.*quedan 15/);
  assert.equal(store.availableStock("arroz-1kg"), 50);
  assert.deepEqual(store.listOrders(), []);
  assert.equal(store.getCustomer(PHONE), undefined);
});

test("si el disco falla, la memoria conserva el estado anterior", (t) => {
  const { catalog, file } = createFixture(t);
  const blocker = `${file}.blocker`;
  writeFileSync(blocker, "");
  const store = new Store(`${blocker}/state.json`, catalog);
  assert.throws(() => store.createOrder(order([{ productId: "arroz-1kg", quantity: 1 }])));
  assert.equal(store.availableStock("arroz-1kg"), 50);
  assert.deepEqual(store.listOrders(), []);
});

test("un número nuevo no crea ficha hasta confirmar; uno conocido actualiza su última llamada", (t) => {
  const { file, catalog } = createFixture(t);
  let now = new Date("2027-01-01T10:00:00Z");
  const store = new Store(file, catalog, () => now);
  assert.equal(store.identifyCustomer(PHONE), undefined);
  store.upsertCustomer(PHONE, { name: "María", address: "Calle 1" });
  now = new Date("2027-01-02T10:00:00Z");
  const customer = store.identifyCustomer(PHONE);
  assert.equal(customer?.createdAt, "2027-01-01T10:00:00.000Z");
  assert.equal(customer?.lastCallAt, "2027-01-02T10:00:00.000Z");
});

test("un archivo dañado detiene el arranque sin sobrescribirse", (t) => {
  const { file, catalog } = createFixture(t);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "{roto");
  assert.throws(() => new Store(file, catalog), /dañado/);
  assert.equal(readFileSync(file, "utf8"), "{roto");
});
