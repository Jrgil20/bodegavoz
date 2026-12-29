import assert from "node:assert/strict";
import { test } from "node:test";
import { CallClient, gated, says, ScriptedModel, startTestServer } from "./helpers.ts";

test("un pedido completo por voz se crea y cada respuesta cierra con last:true", async (t) => {
  const server = await startTestServer(t);
  const call = await CallClient.connect(server.port);

  assert.match(await call.say("Quiero dos harina de maíz y un café"), /2 de Harina de maíz.*1 de Café.*5\.70/);
  assert.match(await call.say("Eso es todo"), /nombre/);
  assert.match(await call.say("María Pérez"), /dirección/);
  assert.match(await call.say("Calle 5, casa 12"), /5\.70.*María Pérez en Calle 5, casa 12.*Confirmas/);
  assert.match(await call.say("Sí, confirmo"), /BV-1001/);

  assert.ok(call.received.every(({ type, token }) => type === "text" && typeof token === "string"));
  assert.deepEqual(call.received.at(-1), { type: "text", token: "", last: true });
  assert.ok(call.received.filter(({ last }) => !last).length > 5);

  const events = server.logs.filter(({ callSid, sessionId }) => callSid === "CA1" && sessionId === "VX1").map(({ event }) => event);
  for (const event of ["setup", "prompt", "tool_call", "order_created", "turn_end"]) assert.ok(events.includes(event), event);
  assert.doesNotMatch(JSON.stringify(server.logs), /4141234567|María|Calle 5/);
});

test("un cliente recurrente es saludado por su nombre y puede repetir su pedido", async (t) => {
  const server = await startTestServer(t);
  const first = await CallClient.connect(server.port);
  assert.doesNotMatch(await first.say("Hola"), /María/);
  for (const text of ["Quiero 3 arroz", "Es todo", "María", "Calle 5"]) await first.say(text);
  assert.match(await first.say("Sí"), /BV-1001/);
  first.socket.close();

  const second = await CallClient.connect(server.port, { callSid: "CA2" });
  assert.match(await second.say("Hola"), /Hola, María/);
  assert.match(await second.say("Lo mismo de siempre"), /3 de Arroz/);
  assert.match(await second.say("Es todo"), /para María en Calle 5/);
  assert.match(await second.say("Sí"), /BV-1002/);
  assert.match(await second.say("¿Cuál es el estado de mi pedido?"), /BV-1002 está Por confirmar/);
});

test("tras interrupt no llegan tokens del turno abortado y el siguiente responde", async (t) => {
  const { script, release } = gated("Tengo muchas ", "TARDE TARDE");
  const model = new ScriptedModel(script, says("Seguimos."));
  const server = await startTestServer(t, {}, { model });
  const call = await CallClient.connect(server.port);

  call.prompt("¿Qué tienes?");
  assert.equal((await call.next()).token, "Tengo muchas ");
  call.send({ type: "interrupt", utteranceUntilInterrupt: "Tengo", durationUntilInterruptMs: 200 });
  await call.sync();
  release();
  await call.sync();
  assert.equal(call.received.length, 1);

  assert.equal(await call.say("Otra cosa"), "Seguimos.");
  assert.doesNotMatch(JSON.stringify(call.received), /TARDE/);
  assert.deepEqual(model.requests[1]?.slice(1), [
    { role: "user", content: "¿Qué tienes?" },
    { role: "assistant", content: "Tengo" },
    { role: "user", content: "Otra cosa" },
  ]);
});

test("dos llamadas simultáneas no comparten carrito ni historial", async (t) => {
  const server = await startTestServer(t);
  const one = await CallClient.connect(server.port, { callSid: "CA1" });
  const two = await CallClient.connect(server.port, { callSid: "CA2", from: "+584240000000" });
  await Promise.all([one.say("Quiero 2 arroz"), two.say("Quiero un cloro")]);
  for (const call of [one, two]) for (const text of ["Es todo", "Ana"]) await call.say(text);
  const [first, second] = await Promise.all([one.say("Calle 1"), two.say("Calle 2")]);
  assert.match(first, /2 de Arroz.*Calle 1/);
  assert.doesNotMatch(first, /Cloro/);
  assert.match(second, /1 de Cloro.*Calle 2/);
  assert.doesNotMatch(second, /Arroz/);
});

test("tolera dtmf, errores, parciales y mensajes inválidos", async (t) => {
  const server = await startTestServer(t);
  const call = await CallClient.connect(server.port);
  call.socket.send("no es json");
  call.send({ type: "desconocido" });
  call.send({ type: "dtmf", digit: "1" });
  call.send({ type: "error", description: "64107" });
  call.send({ type: "interrupt" });
  call.send({ type: "prompt", voicePrompt: "Quie", last: false });
  await call.sync();
  assert.equal(call.received.length, 0);
  assert.match(await call.say("Hola"), /Con gusto/);
});
