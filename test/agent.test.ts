import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { AgentSession, MAX_TOOL_ITERATIONS } from "../src/agent.ts";
import { buildSystemPrompt } from "../src/prompt.ts";
import { batch, calls, createFixture, gated, PHONE, says, ScriptedModel } from "./helpers.ts";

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
  const prepared = await tools.execute("prepare_order", '{"customer_name":"Ana","delivery_address":"Calle 1"}');
  assert.ok(prepared.ok);
  const model = new ScriptedModel(
    calls("confirm_order", { confirmation_token: prepared.confirmationToken, customer_confirmed: true }),
    says("Ya está creado."),
  );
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

test("impide que el modelo confirme el pedido en el mismo turno que prepare_order", async (t) => {
  const { store, tools: create } = createFixture(t);
  const tools = create();
  let capturedToken = "";
  const model = new ScriptedModel(
    batch("", ["add_to_cart", { name: "arroz", quantity: 1 }], ["prepare_order", { customer_name: "Ana", delivery_address: "Calle 1" }]),
    async function* (messages) {
      const prep = messages
        .filter((m) => m.role === "tool")
        .map((m) => JSON.parse(m.content) as { confirmationToken?: string })
        .findLast((r) => r.confirmationToken);
      capturedToken = prep?.confirmationToken ?? "";
      yield {
        type: "tool_calls",
        calls: [{ id: "eager", name: "confirm_order", arguments: JSON.stringify({ confirmation_token: capturedToken, customer_confirmed: true }) }],
      };
    },
    says("Es 1 de Arroz, total 1.30 dólares, para Ana en Calle 1. ¿Confirmas?"),
    async function* () {
      yield {
        type: "tool_calls",
        calls: [{ id: "ok", name: "confirm_order", arguments: JSON.stringify({ confirmation_token: capturedToken, customer_confirmed: true }) }],
      };
    },
    says("Listo, pedido creado."),
  );
  const agent = new AgentSession({ model, tools, systemPrompt: "Reglas" });

  const spoken: string[] = [];
  await agent.respond("Quiero 1 arroz para Ana en Calle 1", (tok) => spoken.push(tok));
  // Blocked in turn 1: no order created yet, model had to ask the caller first.
  assert.equal(store.listOrders().length, 0);
  assert.match(spoken.join(""), /¿Confirmas\?/);

  // Allowed in turn 2 after the caller replies.
  await agent.respond("Sí, confirmo", () => {});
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
  assert.match(unknown, /prepare_order/);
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

test("la transferencia termina el turno sin otra petición al modelo ni más herramientas", async (t) => {
  const { store, tools: create } = createFixture(t);
  const tools = create();
  const model = new ScriptedModel(
    batch("Te transfiero.", ["add_to_cart", { name: "arroz", quantity: 1 }], ["transfer_to_human", { reason: "Reclamo" }], [
      "confirm_order",
      { confirmation_token: "x", customer_confirmed: true },
    ]),
  );
  const agent = new AgentSession({ model, tools, systemPrompt: "Reglas" });
  const spoken: string[] = [];
  assert.deepEqual(await agent.respond("Un humano", (token) => spoken.push(token)), { status: "handoff", reason: "Reclamo" });

  assert.equal(spoken.join(""), "Te transfiero.");
  assert.equal(model.requests.length, 1);
  assert.deepEqual(store.listOrders(), []);
  const results = agent.history.flatMap((message) => (message.role === "tool" ? [JSON.parse(message.content)] : []));
  assert.deepEqual(results.map(({ ok }) => ok), [true, true, false]);
  assert.match(results[2].error, /transfiriendo/);
});

test("una transferencia silenciosa dice una frase breve en el idioma activo", async (t) => {
  const spanish = createAgent(t, new ScriptedModel(calls("transfer_to_human")));
  assert.equal((await spanish.respond("Un humano")).status, "handoff");
  assert.equal(spanish.spoken.join(""), "Un momento, te estoy transfiriendo.");

  const english = createAgent(t, new ScriptedModel(batch("", ["set_language", { language: "en-US" }], ["transfer_to_human"])));
  assert.equal((await english.respond("A human")).status, "handoff");
  assert.equal(english.spoken.join(""), "One moment, I'm transferring you.");
});

test("una transferencia con datos inválidos vuelve al modelo", async (t) => {
  const model = new ScriptedModel(calls("transfer_to_human", { reason: "x".repeat(201) }), says("¿Me lo repites?"));
  const { spoken, respond } = createAgent(t, model);
  assert.deepEqual(await respond("Un humano"), { status: "completed" });
  assert.equal(model.requests.length, 2);
  assert.equal(spoken.join(""), "¿Me lo repites?");
});

test("una transferencia ya ejecutada se informa aunque el turno se interrumpa", async (t) => {
  const tools = createFixture(t).tools();
  const agent: AgentSession = new AgentSession({
    model: new ScriptedModel(calls("transfer_to_human", { reason: "Reclamo" })),
    tools,
    systemPrompt: "Reglas",
    onToolCall: () => agent.interrupt(),
  });
  const spoken: string[] = [];
  assert.deepEqual(await agent.respond("Un humano", (token) => spoken.push(token)), { status: "handoff", reason: "Reclamo" });
  assert.deepEqual(spoken, []);
});

test("las disculpas siguen el idioma activo", async (t) => {
  const english = calls("set_language", { language: "en-US" });
  const silent = createAgent(t, new ScriptedModel(english, says()));
  await silent.respond("English");
  assert.match(silent.spoken.join(""), /^Sorry, I couldn't complete/);

  const failing = createAgent(t, new ScriptedModel(english, async function* () { throw new Error("503"); }));
  assert.equal((await failing.respond("English")).status, "failed");
  assert.match(failing.spoken.join(""), /^Sorry, I had a technical problem/);
});

test("el prompt del sistema explica el cambio de idioma y la transferencia", () => {
  const prompt = buildSystemPrompt({ customer: undefined, lastOrder: undefined, phoneVisible: true, welcomeGreeting: "Hola", minOrderUsd: 0 });
  assert.match(prompt, /en español salvo que el cliente pida inglés/);
  assert.match(prompt, /set_language con en-US antes de decir nada/);
  assert.match(prompt, /set_language con es-MX/);
  assert.match(prompt, /errores en español: comunícalos siempre en el idioma activo/);
  assert.match(prompt, /transfer_to_human en esa misma respuesta/);
  assert.match(prompt, /No prometas/);
});
