import assert from "node:assert/strict";
import { test } from "node:test";
import { WebSocket } from "ws";
import { twilioSignature } from "../src/twiml.ts";
import { CallClient, startTestServer, temporaryStateFile } from "./helpers.ts";

const WSS = "wss://demo.example/ws";

test("/health cuenta las llamadas activas", async (t) => {
  const server = await startTestServer(t);
  const health = async () => (await fetch(`${server.url}/health`)).json();
  assert.deepEqual(await health(), { status: "ok", calls: 0 });
  const call = await CallClient.connect(server.port);
  await call.sync();
  assert.deepEqual(await health(), { status: "ok", calls: 1 });
  call.socket.close();
  await new Promise((resolve) => call.socket.once("close", resolve));
  assert.deepEqual(await health(), { status: "ok", calls: 0 });
});

test("/twiml responde XML, o 500 si falta la URL pública", async (t) => {
  const configured = await startTestServer(t, { PUBLIC_WSS_URL: WSS });
  const response = await fetch(`${configured.url}/twiml`, { method: "POST" });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/xml/);
  assert.ok((await response.text()).includes(`<ConversationRelay url="${WSS}"`));

  const missing = await startTestServer(t);
  const failure = await fetch(`${missing.url}/twiml`, { method: "POST" });
  assert.equal(failure.status, 500);
  assert.match(await failure.text(), /PUBLIC_WSS_URL/);
});

test("con TWILIO_AUTH_TOKEN, /twiml exige una firma válida", async (t) => {
  const base = "https://demo.example";
  for (const env of [{ PUBLIC_BASE_URL: `${base}/` }, {}] as Record<string, string>[]) {
    const server = await startTestServer(t, { PUBLIC_WSS_URL: WSS, TWILIO_AUTH_TOKEN: "token", ...env });
    const params = { From: "+584141234567", CallSid: "CA1" };
    const post = (signature?: string) =>
      fetch(`${server.url}/twiml`, {
        method: "POST",
        body: new URLSearchParams(params),
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-host": "demo.example",
          ...(signature ? { "x-twilio-signature": signature } : {}),
        },
      });
    assert.equal((await post()).status, 403);
    assert.equal((await post("falsa")).status, 403);
    assert.equal((await post(twilioSignature("token", `${base}/twiml`, params))).status, 200);
  }
});

test("con TWILIO_AUTH_TOKEN, /ws rechaza conexiones que no vienen de Twilio", async (t) => {
  const server = await startTestServer(t, { PUBLIC_WSS_URL: WSS, TWILIO_AUTH_TOKEN: "token" });
  const connect = (signature: string) =>
    new Promise<string>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, { headers: { "x-twilio-signature": signature } });
      socket.once("open", () => {
        socket.close();
        resolve("open");
      });
      socket.once("error", (error) => resolve(error.message));
    });
  assert.match(await connect("falsa"), /401/);
  assert.equal(await connect(twilioSignature("token", WSS)), "open");
});

test("un pedido por /ws aparece en la API, protege los datos del cliente y sobrevive al reinicio", async (t) => {
  const env = { STATE_FILE: temporaryStateFile(t) };
  const server = await startTestServer(t, env);
  const call = await CallClient.connect(server.port);
  for (const text of ["Quiero 4 huevos", "Es todo", "María", "Calle 5", "Sí"]) await call.say(text);

  const orders = await (await fetch(`${server.url}/api/orders`)).json() as Record<string, unknown>[];
  assert.equal(orders.length, 1);
  assert.equal(orders[0]?.id, "BV-1001");
  assert.equal(orders[0]?.customerPhone, "***4567");
  assert.equal(orders[0]?.totalUsd, 26);
  assert.doesNotMatch(JSON.stringify(orders), /414123|Calle 5/);

  const catalog = await (await fetch(`${server.url}/api/catalog`)).json() as { id: string; stock: number }[];
  assert.equal(catalog.find(({ id }) => id === "huevos-carton-30")?.stock, 11);

  await server.close();
  const restarted = await startTestServer(t, env);
  assert.deepEqual(await (await fetch(`${restarted.url}/api/orders`)).json(), orders);
});

test("/ sirve la página de demo completa y sin recursos externos", async (t) => {
  const server = await startTestServer(t);
  const response = await fetch(server.url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /html/);
  const html = await response.text();
  assert.match(html, /<html lang="es">/);
  for (const heading of ["Cómo pedir", "Pedidos en vivo", "Catálogo", "Cómo funciona"]) {
    assert.match(html, new RegExp(`<h2[^>]*>${heading}</h2>`));
  }

  const assets = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]!);
  assert.deepEqual(assets.toSorted(), ["/app.js", "/styles.css"]);
  const sources = [html];
  for (const asset of assets) {
    const file = await fetch(server.url + asset);
    assert.equal(file.status, 200, asset);
    sources.push(await file.text());
  }
  for (const source of sources) {
    assert.doesNotMatch(source, /https?:\/\/|(?:src|href)="\/\/|url\(["']?\/\//i);
    // Callers dictate their names, so the page must never parse API data as HTML.
    assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  }
});

test("/api/meta tiene valores por defecto", async (t) => {
  const server = await startTestServer(t);
  assert.deepEqual(await (await fetch(`${server.url}/api/meta`)).json(), {
    businessName: "BodegaVoz",
    phoneNumber: null,
    llmProvider: "mock",
    smsMode: "simulated",
  });
});

test("/api/meta muestra la configuración sin filtrar secretos", async (t) => {
  const server = await startTestServer(t, {
    BUSINESS_NAME: "Bodega La Esquina",
    DEMO_PHONE_NUMBER: "+1 (555) 000-1111",
    LLM_PROVIDER: "gemini",
    LLM_API_KEY: "clave-secreta",
    LLM_BASE_URL: "https://llm.secreto.example/",
    PUBLIC_WSS_URL: WSS,
    PUBLIC_BASE_URL: "https://demo.example",
    TWILIO_ACCOUNT_SID: "AC-secreto",
    TWILIO_AUTH_TOKEN: "token-secreto",
    TWILIO_FROM_NUMBER: "+15559998888",
  });
  const body = await (await fetch(`${server.url}/api/meta`)).text();
  // deepEqual also proves that no other field, secret or not, is exposed.
  assert.deepEqual(JSON.parse(body), {
    businessName: "Bodega La Esquina",
    phoneNumber: "+1 (555) 000-1111",
    llmProvider: "gemini",
    smsMode: "real",
  });
  assert.doesNotMatch(body, /secret|example|5559998888/);
});

test("con HANDOFF_PHONE_NUMBER, /twiml añade action y /twiml/handoff marca el número tras transfer_to_human", async (t) => {
  const base = "https://demo.example";
  const server = await startTestServer(t, {
    PUBLIC_WSS_URL: WSS,
    PUBLIC_BASE_URL: base,
    TWILIO_AUTH_TOKEN: "token",
    HANDOFF_PHONE_NUMBER: "+584141234567",
  });

  const twimlParams = { CallSid: "CA1", From: "+584120001111" };
  const twimlRes = await fetch(`${server.url}/twiml`, {
    method: "POST",
    body: new URLSearchParams(twimlParams),
    headers: { "x-twilio-signature": twilioSignature("token", `${base}/twiml`, twimlParams) },
  });
  assert.equal(twimlRes.status, 200);
  const twimlXml = await twimlRes.text();
  assert.ok(twimlXml.includes(`<Connect action="${base}/twiml/handoff">`));

  // Unsigned /twiml/handoff is rejected with 403.
  const unsigned = await fetch(`${server.url}/twiml/handoff`, { method: "POST" });
  assert.equal(unsigned.status, 403);

  // Signed /twiml/handoff with HandoffData dials the shop and never logs the reason.
  const handoffParams = {
    CallSid: "CA1",
    HandoffData: JSON.stringify({ callSid: "CA1", sessionId: "VX1", reason: "Reclamo de María" }),
  };
  const dialRes = await fetch(`${server.url}/twiml/handoff`, {
    method: "POST",
    body: new URLSearchParams(handoffParams),
    headers: { "x-twilio-signature": twilioSignature("token", `${base}/twiml/handoff`, handoffParams) },
  });
  assert.equal(dialRes.status, 200);
  assert.match(dialRes.headers.get("content-type") ?? "", /^text\/xml/);
  assert.equal(
    await dialRes.text(),
    '<?xml version="1.0" encoding="UTF-8"?><Response><Dial>+584141234567</Dial></Response>',
  );
  assert.doesNotMatch(JSON.stringify(server.logs), /Reclamo|María/);

  // Signed /twiml/handoff without HandoffData (normal close or limit end) hangs up cleanly.
  const closeParams = { CallSid: "CA1", HandoffData: "" };
  const hangupRes = await fetch(`${server.url}/twiml/handoff`, {
    method: "POST",
    body: new URLSearchParams(closeParams),
    headers: { "x-twilio-signature": twilioSignature("token", `${base}/twiml/handoff`, closeParams) },
  });
  assert.equal(hangupRes.status, 200);
  assert.equal(await hangupRes.text(), '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
});

test("/twiml y /ws aplican límites de concurrencia y llamadas por hora", async (t) => {
  const server = await startTestServer(t, {
    PUBLIC_WSS_URL: WSS,
    MAX_CONCURRENT_CALLS: "1",
    MAX_CALLS_PER_CALLER_PER_HOUR: "1",
    MAX_CALLS_PER_HOUR: "2",
  });

  // First call from caller A is accepted.
  const first = await fetch(`${server.url}/twiml`, {
    method: "POST",
    body: new URLSearchParams({ CallSid: "CA1", From: "+584141111111" }),
  });
  assert.equal(first.status, 200);
  assert.match(await first.text(), /<ConversationRelay /);

  // Second call from the same caller hits per-caller hourly cap -> polite Say + Hangup.
  const repeatCaller = await fetch(`${server.url}/twiml`, {
    method: "POST",
    body: new URLSearchParams({ CallSid: "CA2", From: "+584141111111" }),
  });
  assert.equal(repeatCaller.status, 200);
  const busyXml = await repeatCaller.text();
  assert.match(busyXml, /<Say .*ocupada.*<\/Say><Hangup\/>/);
  assert.doesNotMatch(busyXml, /ConversationRelay/);

  // Open 1 active WS connection -> second WS connection hits MAX_CONCURRENT_CALLS=1 with 429.
  const active = await CallClient.connect(server.port);
  await active.sync();
  const secondWsError = await new Promise<string>((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
    socket.once("open", () => {
      socket.close();
      resolve("open");
    });
    socket.once("error", (error) => resolve(error.message));
  });
  assert.match(secondWsError, /429/);

  // And /twiml from another caller while active=1 also returns busy TwiML.
  const concurrent = await fetch(`${server.url}/twiml`, {
    method: "POST",
    body: new URLSearchParams({ CallSid: "CA3", From: "+584242222222" }),
  });
  assert.match(await concurrent.text(), /<Hangup\/>/);
  active.socket.close();
});

test("/api limita peticiones por IP con 429 y Retry-After sin bloquear /health", async (t) => {
  const server = await startTestServer(t, { API_RATE_LIMIT_PER_MINUTE: "2" });
  assert.equal((await fetch(`${server.url}/api/meta`)).status, 200);
  assert.equal((await fetch(`${server.url}/api/orders`)).status, 200);
  const blocked = await fetch(`${server.url}/api/catalog`);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
  // /health remains exempt for platform health checks.
  assert.equal((await fetch(`${server.url}/health`)).status, 200);
});

test("MAX_SMS_PER_DAY limita los SMS reales sin impedir que se guarden los pedidos", async (t) => {
  let smsCalls = 0;
  const server = await startTestServer(
    t,
    {
      TWILIO_ACCOUNT_SID: "AC123456",
      TWILIO_AUTH_TOKEN: "token",
      TWILIO_FROM_NUMBER: "+15550001111",
      PUBLIC_WSS_URL: WSS,
      MAX_SMS_PER_DAY: "1",
    },
    {
      fetch: async () => {
        smsCalls += 1;
        return new Response("{}", { status: 201 });
      },
    },
  );
  const connectSigned = async (callSid: string) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, {
      headers: { "x-twilio-signature": twilioSignature("token", WSS) },
    });
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    const received: { type: string; token?: string; last?: boolean }[] = [];
    let wake = () => {};
    let read = 0;
    socket.on("message", (data) => {
      received.push(JSON.parse(data.toString()));
      wake();
    });
    socket.send(
      JSON.stringify({ type: "setup", sessionId: `VX-${callSid}`, callSid, from: "+584141234567", to: "+15550001111" }),
    );
    const say = async (voicePrompt: string) => {
      socket.send(JSON.stringify({ type: "prompt", voicePrompt, lang: "es-MX", last: true }));
      let text = "";
      for (;;) {
        while (read >= received.length) await new Promise<void>((resolve) => { wake = resolve; });
        const msg = received[read++]!;
        text += msg.token ?? "";
        if (msg.last || msg.type === "end") return text;
      }
    };
    return { socket, say };
  };

  const first = await connectSigned("CA1");
  for (const line of ["Quiero 1 arroz", "Es todo", "María", "Calle 5", "Sí"]) await first.say(line);
  first.socket.close();

  const second = await connectSigned("CA2");
  for (const line of ["Quiero 1 café", "Es todo", "Sí"]) await second.say(line);
  second.socket.close();

  const orders = (await (await fetch(`${server.url}/api/orders`)).json()) as { id: string; smsStatus: string }[];
  assert.equal(smsCalls, 1);
  assert.equal(orders.length, 2);
  assert.equal(orders.find(({ id }) => id === "BV-1001")?.smsStatus, "sent");
  assert.equal(orders.find(({ id }) => id === "BV-1002")?.smsStatus, "failed");
});
