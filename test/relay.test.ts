import assert from "node:assert/strict";
import { test } from "node:test";
import { batch, CallClient, calls, gated, says, ScriptedModel, startTestServer } from "./helpers.ts";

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

test("al pedir una persona se despide, envía end al final y calla", async (t) => {
  const server = await startTestServer(t);
  const call = await CallClient.connect(server.port);
  assert.equal(await call.say("Necesito hablar con una persona"), "Claro, te estoy transfiriendo con una persona.");
  call.prompt("¿Hola?");
  await call.sync();

  assert.deepEqual(call.received.at(-2), { type: "text", token: "", last: true });
  const end = call.received.at(-1)!;
  assert.deepEqual(Object.keys(end), ["type", "handoffData"]);
  assert.equal(end.type, "end");
  assert.deepEqual(JSON.parse(end.handoffData!), {
    callSid: "CA1",
    sessionId: "VX1",
    reason: "El cliente pidió hablar con una persona.",
  });
  assert.equal(call.received.filter(({ type }) => type === "end").length, 1);
  assert.equal(call.socket.readyState, call.socket.OPEN);
  assert.equal(server.logs.filter(({ event }) => event === "prompt").length, 1);
});

test("un prompt posterior a la transferencia no llega al modelo y el motivo no se registra", async (t) => {
  const model = new ScriptedModel(batch("Te transfiero.", ["transfer_to_human", { reason: "Reclamo de Ana" }]), says("NUNCA"));
  const server = await startTestServer(t, {}, { model });
  const call = await CallClient.connect(server.port);
  call.prompt("Un humano");
  await call.reply();
  call.send({ type: "interrupt", utteranceUntilInterrupt: "Te" });
  call.prompt("¿Hola?");
  await call.sync();
  assert.equal(call.received.at(-1)?.type, "end");
  assert.equal(JSON.parse(call.received.at(-1)!.handoffData!).reason, "Reclamo de Ana");
  assert.equal(model.requests.length, 1);
  assert.ok(server.logs.some(({ event, callSid }) => event === "handoff" && callSid === "CA1"));
  assert.doesNotMatch(JSON.stringify(server.logs), /Reclamo|Ana/);
});

test("reconoce las formas de pedir una persona sin confundir otras frases", async (t) => {
  const server = await startTestServer(t);
  const ended = async (text: string) => {
    const call = await CallClient.connect(server.port);
    await call.say(text);
    await call.sync();
    call.socket.close();
    return call.received.at(-1)?.type === "end";
  };
  for (const text of ["Quiero un humano", "¿Eres una persona real?", "Quiero hablar con alguien", "Pásame con una persona", "I need a human", "Can I talk to a real person?", "Let me speak to someone"]) {
    assert.ok(await ended(text), text);
  }
  for (const text of ["Quiero arroz para 4 personas", "Es para una persona", "Hola", "Quiero dos harina de maíz"]) {
    assert.ok(!(await ended(text)), text);
  }
});

test("el mensaje language sale antes de las palabras en el idioma nuevo", async (t) => {
  const server = await startTestServer(t);
  const call = await CallClient.connect(server.port);
  assert.equal(await call.say("¿Hablas inglés?"), "Sure, let's continue in English. What would you like to order?");
  assert.deepEqual(call.received[0], { type: "language", ttsLanguage: "en-US", transcriptionLanguage: "en-US" });
  assert.equal(call.received.filter(({ type }) => type === "language").length, 1);
  assert.ok(server.logs.some(({ event, language }) => event === "language" && language === "en-US"));

  const before = call.received.length;
  assert.equal(await call.say("Not English, Spanish please"), "Claro, seguimos en español. ¿Qué te gustaría pedir?");
  assert.deepEqual(call.received[before], { type: "language", ttsLanguage: "es-MX", transcriptionLanguage: "es-MX" });
  assert.match(await call.say("Quiero dos arroz"), /Agregué 2 de Arroz/);
  assert.match(await call.say("En español, por favor"), /Con gusto/);
  assert.equal(call.received.filter(({ type }) => type === "language").length, 2);
});

test("un pedido completo se puede hacer en inglés", async (t) => {
  const server = await startTestServer(t);
  const call = await CallClient.connect(server.port);
  const replies: string[] = [];
  const say = async (text: string) => {
    const reply = await call.say(text);
    replies.push(reply);
    return reply;
  };
  await say("English, please");
  assert.match(await say("Hello"), /^Happy to help/);
  assert.match(await say("Do you have any arroz?"), /^I have Arroz blanco.* at 1\.30 dollars, 50 left/);
  assert.match(await say("I want two harina de maíz and one café, please"), /^I added 2 of Harina de maíz.*1 of Café.*5\.70 dollars.*Would you also like to add/);
  assert.match(await say("Yes"), /^I added 1 of/);
  assert.match(await say("Give me a bicicleta"), /^Sorry/);
  assert.match(await say("I'd like to add 3 cans of atún"), /^I added 3 of Atún/);
  assert.equal(await say("No, that's all"), "What name should I put on the order?");
  assert.equal(await say("John Smith"), "What is the delivery address?");
  assert.match(await say("5 Bolívar Street"), /for John Smith at 5 Bolívar Street\. Do you confirm the order\?$/);
  assert.match(await say("Yes, I confirm"), /^Done, your order BV-1001/);
  assert.match(await say("What's the status of my order?"), /^Order BV-1001 is pending confirmation/);
  assert.match(await say("Repeat my last order"), /^I loaded .*Anything else\?$/);
  assert.doesNotMatch(replies.join(" "), /[¿¡]|dólares|Agregué|No encontré|Por confirmar/);
});

test("cambiar de idioma con una pregunta pendiente no guarda la petición como respuesta", async (t) => {
  const server = await startTestServer(t);
  const call = await CallClient.connect(server.port);
  await call.say("Quiero dos arroz");
  assert.match(await call.say("Es todo"), /nombre/);
  assert.equal(await call.say("In English, please"), "Sure, let's continue in English. What name should I put on the order?");
  assert.equal(await call.say("John"), "What is the delivery address?");
  assert.equal(await call.say("Mejor en español"), "Claro, seguimos en español. ¿Cuál es la dirección de entrega?");
  assert.match(await call.say("Calle 5"), /para John en Calle 5\. ¿Confirmas el pedido\?/);
  assert.equal(await call.say("English"), "Sure, let's continue in English. Do you confirm the order?");
  assert.match(await call.say("Yes"), /BV-1001/);
  const orders = (await (await fetch(`${server.url}/api/orders`)).json()) as { customerName: string }[];
  assert.equal(orders[0]?.customerName, "John");
});

test("el idioma inicial sale de VOICE_LANGUAGE", async (t) => {
  const server = await startTestServer(t, { VOICE_LANGUAGE: "en-GB" }, { model: new ScriptedModel(calls("transfer_to_human")) });
  const call = await CallClient.connect(server.port);
  assert.equal(await call.say("Hi"), "One moment, I'm transferring you.");
});

test("MAX_TURNS_PER_CALL corta la llamada con cortesía y sin disparar handoff humano", async (t) => {
  const server = await startTestServer(t, { MAX_TURNS_PER_CALL: "2" });
  const call = await CallClient.connect(server.port);
  await call.say("Hola");
  await call.say("English, please");

  // 3rd prompt exceeds MAX_TURNS_PER_CALL=2 and closes in the active language (en-US).
  const closing = await call.say("Do you have arroz?");
  await call.sync();
  assert.match(closing, /reached the limit/);
  const end = call.received.at(-1);
  assert.deepEqual(end, { type: "end", handoffData: "" });
  assert.ok(server.logs.some(({ event, reason }) => event === "call_limit_reached" && reason === "max_turns"));
});

test("MAX_CALL_DURATION_SECONDS cierra la llamada al vencer el tiempo con handoffData vacío", async (t) => {
  const server = await startTestServer(t, { MAX_CALL_DURATION_SECONDS: "1" });
  const call = await CallClient.connect(server.port);
  const closing = await call.reply();
  await call.sync();
  assert.match(closing, /límite de esta llamada/);
  assert.deepEqual(call.received.at(-1), { type: "end", handoffData: "" });
  assert.ok(server.logs.some(({ event, reason }) => event === "call_limit_reached" && reason === "max_duration"));
});
