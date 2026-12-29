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
