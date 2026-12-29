import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AgentSession, MAX_TOOL_ITERATIONS } from "../src/agent.ts";
import { buildSystemPrompt } from "../src/prompt.ts";
import { calls, createFixture, gated, PHONE, says, ScriptedModel } from "./helpers.ts";

function createAgent(t: TestContext, model: ScriptedModel) {
  const { tools } = createFixture(t);
  const spoken: string[] = [];
  const agent = new AgentSession({ model, tools: tools(), systemPrompt: "Reglas" });
  return { agent, spoken, respond: (text: string) => agent.respond(text, (token) => spoken.push(token)) };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("transmite el texto por partes y lo guarda en el historial", async (t) => {
  const { agent, spoken, respond } = createAgent(t, new ScriptedModel(says("Hola, ", "**buen", "os** ", "días.")));
  assert.deepEqual(await respond("Hola"), { status: "completed" });
  assert.ok(spoken.length > 1);
  assert.equal(spoken.join(""), "Hola, buenos días.");
  assert.deepEqual(agent.history.slice(1), [
    { role: "user", content: "Hola" },
    { role: "assistant", content: "Hola, buenos días." },
  ]);
});

test("ejecuta la herramienta y devuelve el resultado al modelo antes de responder", async (t) => {
  const model = new ScriptedModel(calls("add_to_cart", { name: "arroz", quantity: 2 }), says("Agregado."));
  const { spoken, respond } = createAgent(t, model);
  await respond("Dos de arroz");
  assert.equal(spoken.join(""), "Agregado.");
  const result = model.requests[1]?.at(-1);
  assert.ok(result?.role === "tool");
  assert.equal(JSON.parse(result.content).totalUsd, 2.6);
});

test("corta tras cinco iteraciones de herramientas con una disculpa", async (t) => {
  const model = new ScriptedModel(calls("get_cart"));
  const { agent, spoken, respond } = createAgent(t, model);
  assert.deepEqual(await respond("Hola"), { status: "completed" });
  assert.match(spoken.join(""), /^Disculpa/);
  assert.equal(agent.history.filter(({ role }) => role === "tool").length, MAX_TOOL_ITERATIONS);
});

test("un fallo o una respuesta vacía del modelo termina en una disculpa", async (t) => {
  const failing = createAgent(t, new ScriptedModel(async function* () { throw new Error("503"); }));
  assert.equal((await failing.respond("Hola")).status, "failed");
  assert.match(failing.spoken.join(""), /^Disculpa/);

  const silent = createAgent(t, new ScriptedModel(says()));
  await silent.respond("Hola");
  assert.match(silent.spoken.join(""), /^Disculpa/);
});

test("al interrumpir no se dice nada más y el historial guarda solo lo escuchado", async (t) => {
  const { script, release } = gated("Tengo arroz blanco ", "y muchas cosas más.");
  const { agent, spoken, respond } = createAgent(t, new ScriptedModel(script, says("Claro.")));
  const turn = respond("¿Qué tienes?");
  await tick();
  agent.interrupt("Tengo arroz");
  release();
  assert.deepEqual(await turn, { status: "aborted" });
  assert.equal(spoken.join(""), "Tengo arroz blanco ");
  assert.deepEqual(agent.history.at(-1), { role: "assistant", content: "Tengo arroz" });

  assert.deepEqual(await respond("Mejor café"), { status: "completed" });
  assert.equal(agent.history.at(-1)?.content, "Claro.");
});

test("interrumpir la voz de un turno ya generado también recorta el historial", async (t) => {
  const { agent, respond } = createAgent(t, new ScriptedModel(says("Uno, dos, tres.")));
  await respond("Cuenta");
  agent.interrupt("Uno,");
  assert.deepEqual(agent.history.at(-1), { role: "assistant", content: "Uno," });
});

test("un pedido creado durante la interrupción queda en el historial antes del turno siguiente", async (t) => {
  const { store, tools: create } = createFixture(t);
  const sms = Promise.withResolvers<void>();
  const tools = create({ sendSms: () => sms.promise.then(() => ({ sent: false, status: "simulated" })) });
  await tools.execute("add_to_cart", '{"name":"arroz","quantity":1}');
  const model = new ScriptedModel(calls("confirm_order", { customer_name: "Ana", delivery_address: "Calle 1" }), says("Ya está creado."));
  const agent = new AgentSession({ model, tools, systemPrompt: "Reglas" });

  const first = agent.respond("Sí", () => {});
  await tick();
  agent.interrupt();
  const second = agent.respond("¿Se creó?", () => {});
  sms.resolve();
  assert.equal((await first).status, "aborted");
  assert.equal((await second).status, "completed");
  assert.deepEqual(agent.history.map(({ role }) => role), ["system", "user", "assistant", "tool", "user", "assistant"]);
  assert.equal(store.listOrders().length, 1);
});

test("un prompt nuevo reemplaza al turno en curso", async (t) => {
  const { script, release } = gated("Primero ", "tarde");
  const { spoken, respond } = createAgent(t, new ScriptedModel(script, says("Segundo")));
  const first = respond("uno");
  await tick();
  const second = respond("dos");
  release();
  assert.equal((await first).status, "aborted");
  await second;
  assert.equal(spoken.join(""), "Primero Segundo");
});

test("el prompt del sistema exige confirmación e incluye al cliente recurrente", (t) => {
  const { store } = createFixture(t);
  const base = { phoneVisible: true, welcomeGreeting: "Hola", minOrderUsd: 0 };
  const unknown = buildSystemPrompt({ ...base, customer: undefined, lastOrder: undefined });
  assert.match(unknown, /confirmación explícita/);
  assert.match(unknown, /Nunca inventes/);
  assert.match(unknown, /cliente nuevo/);

  const lastOrder = store.createOrder({
    customerPhone: PHONE,
    customerName: "María",
    deliveryAddress: "Calle 1",
    items: [{ productId: "arroz-1kg", quantity: 2 }],
  });
  const known = buildSystemPrompt({ ...base, customer: store.getCustomer(PHONE), lastOrder });
  assert.match(known, /Nombre del cliente: María/);
  assert.match(known, /2 de Arroz blanco/);
});
