import assert from "node:assert/strict";
import { test } from "node:test";
import { type OrderTools, toLanguage, toolDefinitions } from "../src/tools.ts";
import { createFixture, PHONE, run, runError } from "./helpers.ts";

const DELIVERY = { customer_name: "María Pérez", delivery_address: "Calle 5, casa 12" };

async function confirmPrepared(tools: OrderTools, delivery: object = DELIVERY) {
  const prepared = await run(tools, "prepare_order", delivery);
  tools.advanceTurn();
  return run(tools, "confirm_order", { confirmation_token: prepared.confirmationToken, customer_confirmed: true });
}

test("expone un esquema de objeto por herramienta", () => {
  assert.deepEqual(
    toolDefinitions.map(({ name }) => name),
    [
      "search_products",
      "get_cart",
      "add_to_cart",
      "update_cart_item",
      "get_affinity_suggestions",
      "repeat_last_order",
      "prepare_order",
      "confirm_order",
      "get_order_status",
      "transfer_to_human",
      "set_language",
    ],
  );
  for (const { parameters } of toolDefinitions) assert.equal(parameters.type, "object");
  const prepare = toolDefinitions.find(({ name }) => name === "prepare_order");
  assert.deepEqual(prepare?.parameters.required, ["customer_name", "delivery_address"]);
  const confirm = toolDefinitions.find(({ name }) => name === "confirm_order");
  assert.deepEqual(confirm?.parameters.required, ["confirmation_token", "customer_confirmed"]);
});

test("el carrito suma, actualiza, elimina y calcula totales exactos", async (t) => {
  const tools = createFixture(t).tools();
  await run(tools, "add_to_cart", { name: "harina de maíz", quantity: 2 });
  await run(tools, "add_to_cart", { product_id: "refresco-cola-2l", quantity: 1 });
  let cart = await run(tools, "add_to_cart", { product_id: "sardinas-lata-170g", quantity: 3 });
  assert.equal(cart.totalUsd, 7.8);

  cart = await run(tools, "update_cart_item", { product_id: "harina-maiz-1kg", quantity: 1 });
  assert.equal(cart.totalUsd, 6.55);
  cart = await run(tools, "update_cart_item", { product_id: "refresco-cola-2l", quantity: 0 });
  assert.deepEqual(cart.items.map((item: { productId: string }) => item.productId), ["harina-maiz-1kg", "sardinas-lata-170g"]);
  assert.deepEqual(await run(tools, "get_cart"), cart);
});

test("la búsqueda descuenta lo que ya está en el carrito", async (t) => {
  const tools = createFixture(t).tools();
  await run(tools, "add_to_cart", { name: "café", quantity: 5 });
  const { products } = await run(tools, "search_products", { query: "café" });
  assert.equal(products[0].available, 35);
  assert.equal(products[0].priceUsd, 3.2);
});

test("los errores vuelven en español y no alteran el carrito", async (t) => {
  const tools = createFixture(t).tools();
  await run(tools, "add_to_cart", { name: "huevos", quantity: 10 });
  assert.match(await runError(tools, "add_to_cart", { name: "huevos", quantity: 6 }), /solo hay 15/);
  assert.match(await runError(tools, "add_to_cart", { name: "bicicleta", quantity: 1 }), /No encontré/);
  assert.match(await runError(tools, "add_to_cart", { name: "lata", quantity: 1 }), /Pregunta cuál/);
  assert.match(await runError(tools, "add_to_cart", { quantity: 1 }), /qué producto/);
  assert.match(await runError(tools, "add_to_cart", { name: "arroz", quantity: 1.5 }), /Datos inválidos.*quantity/);
  assert.match(await runError(tools, "update_cart_item", { product_id: "arroz-1kg", quantity: 1 }), /no está en el carrito/);
  assert.match(await runError(tools, "borrar_todo"), /no existe/);
  const broken = await tools.execute("add_to_cart", "{roto");
  assert.ok(!broken.ok && /JSON/.test(broken.error));
  assert.equal((await run(tools, "get_cart")).totalUsd, 65);
});

test("acepta null en los campos opcionales", async (t) => {
  const tools = createFixture(t).tools();
  await run(tools, "add_to_cart", { product_id: null, name: "arroz", quantity: 1 });
});

test("sugiere complementos disponibles que no están en el carrito", async (t) => {
  const { store, tools: create } = createFixture(t);
  const tools = create();
  const suggested = async () =>
    (await run(tools, "get_affinity_suggestions")).suggestions.map((item: { productId: string }) => item.productId);

  assert.deepEqual(await suggested(), []);
  await run(tools, "add_to_cart", { name: "leche", quantity: 1 });
  assert.deepEqual(await suggested(), ["cereal-maiz-300g", "avena-hojuelas-400g"]);
  await run(tools, "add_to_cart", { name: "avena", quantity: 1 });
  assert.deepEqual(await suggested(), ["cereal-maiz-300g"]);
  store.createOrder({
    customerPhone: "+584240000000",
    customerName: "Otro",
    deliveryAddress: "Calle 9",
    items: [{ productId: "cereal-maiz-300g", quantity: 18 }],
  });
  assert.deepEqual(await suggested(), []);
});

test("confirmar guarda el pedido, aparta stock, avisa por SMS y vacía el carrito", async (t) => {
  const { store, sms, tools: create } = createFixture(t);
  const tools = create();
  await run(tools, "add_to_cart", { name: "arroz", quantity: 4 });
  const result = await confirmPrepared(tools, { ...DELIVERY, notes: "Tocar el timbre" });

  assert.equal(result.orderId, "BV-1001");
  assert.equal(result.totalUsd, 5.2);
  const order = store.getOrder("BV-1001");
  assert.equal(order?.status, "Por confirmar");
  assert.equal(order?.customerPhone, PHONE);
  assert.equal(order?.notes, "Tocar el timbre");
  assert.equal(order?.smsStatus, "simulated");
  assert.equal(order?.items[0]?.unitPriceUsd, 1.3);
  assert.equal(store.availableStock("arroz-1kg"), 46);
  assert.equal(sms[0]?.to, PHONE);
  assert.match(await runError(tools, "confirm_order", { confirmation_token: "abc", customer_confirmed: true }), /BV-1001 ya fue creado/);
  assert.equal(store.listOrders().length, 1);
});

test("exige prepare_order, turno posterior, confirmación explícita y carrito sin cambios", async (t) => {
  const { store, tools: create } = createFixture(t);
  const tools = create();
  await run(tools, "add_to_cart", { name: "arroz", quantity: 2 });

  // Without prepare_order
  assert.match(
    await runError(tools, "confirm_order", { confirmation_token: "inventado", customer_confirmed: true }),
    /prepare_order/,
  );

  // Same turn as prepare_order -> blocked
  const first = await run(tools, "prepare_order", DELIVERY);
  assert.ok(typeof first.confirmationToken === "string" && first.confirmationToken.length > 0);
  assert.match(
    await runError(tools, "confirm_order", { confirmation_token: first.confirmationToken, customer_confirmed: true }),
    /siguiente turno/,
  );

  // Next turn, but customer_confirmed is false or token is wrong -> blocked
  tools.advanceTurn();
  assert.match(
    await runError(tools, "confirm_order", { confirmation_token: first.confirmationToken, customer_confirmed: false }),
    /confirmar/,
  );
  assert.match(
    await runError(tools, "confirm_order", { confirmation_token: "equivocado", customer_confirmed: true }),
    /no coincide/,
  );

  // Modifying cart invalidates pending confirmation token
  await run(tools, "add_to_cart", { name: "café", quantity: 1 });
  tools.advanceTurn();
  assert.match(
    await runError(tools, "confirm_order", { confirmation_token: first.confirmationToken, customer_confirmed: true }),
    /prepare_order/,
  );
  assert.deepEqual(store.listOrders(), []);

  // Re-preparing and confirming on a subsequent turn succeeds with the updated cart
  const second = await run(tools, "prepare_order", DELIVERY);
  tools.advanceTurn();
  const order = await run(tools, "confirm_order", { confirmation_token: second.confirmationToken, customer_confirmed: true });
  assert.equal(order.orderId, "BV-1001");
  assert.equal(order.totalUsd, 5.8);
});

test("no crea el pedido sin carrito, nombre, dirección o teléfono visible", async (t) => {
  const { store, tools: create } = createFixture(t);
  const tools = create();
  assert.match(await runError(tools, "prepare_order", DELIVERY), /vacío/);
  assert.match(await runError(tools, "confirm_order", { confirmation_token: "x", customer_confirmed: true }), /vacío/);
  await run(tools, "add_to_cart", { name: "arroz", quantity: 1 });
  assert.match(await runError(tools, "prepare_order", { delivery_address: "Calle 1" }), /Falta el nombre/);
  assert.match(await runError(tools, "prepare_order", { customer_name: "Ana", delivery_address: " " }), /Falta la dirección/);

  const hidden = create({ phone: undefined });
  await run(hidden, "add_to_cart", { name: "arroz", quantity: 1 });
  assert.match(await runError(hidden, "prepare_order", DELIVERY), /número visible/);
  assert.deepEqual(store.listOrders(), []);
});

test("dos llamadas no pueden vender las mismas existencias", async (t) => {
  const { store, tools: create } = createFixture(t);
  const [one, two] = [create(), create({ phone: "+584240000000" })];
  await run(one, "add_to_cart", { name: "huevos", quantity: 10 });
  await run(two, "add_to_cart", { name: "huevos", quantity: 10 });
  const prepOne = await run(one, "prepare_order", DELIVERY);
  const prepTwo = await run(two, "prepare_order", DELIVERY);
  one.advanceTurn();
  two.advanceTurn();
  await run(one, "confirm_order", { confirmation_token: prepOne.confirmationToken, customer_confirmed: true });
  assert.match(
    await runError(two, "confirm_order", { confirmation_token: prepTwo.confirmationToken, customer_confirmed: true }),
    /quedan 5/,
  );
  assert.equal(store.availableStock("huevos-carton-30"), 5);
});

test("el mínimo de orden, si está activo, indica cuánto falta", async (t) => {
  const tools = createFixture(t).tools({ minOrderUsd: 10 });
  const cart = await run(tools, "add_to_cart", { name: "arroz", quantity: 1 });
  assert.equal(cart.missingForMinimumUsd, 8.7);
  assert.match(await runError(tools, "prepare_order", DELIVERY), /faltan 8\.70 USD/);
  await run(tools, "add_to_cart", { name: "arroz", quantity: 7 });
  await confirmPrepared(tools, DELIVERY);
});

test("repite el último pedido y separa lo que ya no alcanza", async (t) => {
  const { tools: create } = createFixture(t);
  assert.match(await runError(create(), "repeat_last_order"), /no tiene pedidos/);

  const first = create();
  await run(first, "add_to_cart", { name: "arroz", quantity: 2 });
  await run(first, "add_to_cart", { name: "huevos", quantity: 8 });
  await confirmPrepared(first, DELIVERY);

  const second = create();
  const repeated = await run(second, "repeat_last_order");
  assert.deepEqual(repeated.items.map((item: any) => [item.productId, item.quantity]), [["arroz-1kg", 2]]);
  assert.deepEqual(repeated.unavailable, [{ name: "Huevos cartón de 30", requested: 8, available: 7 }]);
});

test("consulta el estado por número dictado, por teléfono local o por la llamada", async (t) => {
  const { tools: create } = createFixture(t);
  const tools = create();
  await run(tools, "add_to_cart", { name: "arroz", quantity: 1 });
  await confirmPrepared(tools, DELIVERY);

  for (const args of [{ order_id: "bv 1001" }, { order_id: "1001" }, { phone: "0414 123 4567" }, {}]) {
    const status = await run(tools, "get_order_status", args);
    assert.equal(status.orderId, "BV-1001");
    assert.equal(status.status, "Por confirmar");
    assert.equal(status.totalUsd, 1.3);
    assert.ok(status.createdAt);
    assert.equal(status.deliveryAddress, undefined);
  }
  assert.match(await runError(tools, "get_order_status", { order_id: "9999" }), /No existe/);
  assert.match(await runError(tools, "get_order_status", { phone: "04249999999" }), /No hay pedidos/);
});

test("transfer_to_human devuelve el motivo, con uno por defecto, y limita su largo", async (t) => {
  const definition = toolDefinitions.find(({ name }) => name === "transfer_to_human");
  assert.equal(definition?.parameters.required, undefined);

  const tools = createFixture(t).tools();
  assert.equal((await run(tools, "transfer_to_human", { reason: "  Reclamo por un pedido  " })).reason, "Reclamo por un pedido");
  for (const args of [{}, { reason: " " }, { reason: null }]) {
    assert.equal((await run(tools, "transfer_to_human", args)).reason, "El cliente pidió hablar con una persona.");
  }
  assert.match(await runError(tools, "transfer_to_human", { reason: "x".repeat(201) }), /Datos inválidos.*reason/);
});

test("set_language cambia el idioma activo, avisa y rechaza otros idiomas", async (t) => {
  const definition = toolDefinitions.find(({ name }) => name === "set_language");
  assert.deepEqual(definition?.parameters.required, ["language"]);
  assert.deepEqual((definition?.parameters.properties as any).language.enum, ["es-MX", "en-US"]);

  const changes: string[] = [];
  const { tools: create } = createFixture(t);
  const tools = create({ onLanguageChanged: (language) => changes.push(language) });
  assert.equal(tools.language, "es-MX");
  assert.equal(create({ language: "en-US" }).language, "en-US");

  await run(tools, "set_language", { language: "en-US" });
  assert.equal(tools.language, "en-US");
  assert.match(await runError(tools, "set_language", { language: "fr-FR" }), /Idioma no disponible/);
  assert.match(await runError(tools, "set_language"), /Idioma no disponible/);
  assert.equal(tools.language, "en-US");
  await run(tools, "set_language", { language: "es-MX" });
  assert.deepEqual(changes, ["en-US", "es-MX"]);
});

test("deduce el idioma inicial del código configurado", () => {
  assert.deepEqual(["es-MX", "es-ES", "en-US", "en-GB", "EN", "fr-FR"].map(toLanguage), ["es-MX", "es-MX", "en-US", "en-US", "en-US", "es-MX"]);
});
