import assert from "node:assert/strict";
import { test } from "node:test";
import { sendOrderSms } from "../src/sms.ts";
import { createFixture, PHONE } from "./helpers.ts";

const credentials = { accountSid: "AC1", authToken: "secreto", fromNumber: "+15550001111" };

function createOrder(t: Parameters<typeof createFixture>[0]) {
  return createFixture(t).store.createOrder({
    customerPhone: PHONE,
    customerName: "María",
    deliveryAddress: "Calle 1",
    items: [{ productId: "arroz-1kg", quantity: 2 }],
  });
}

test("sin credenciales simula el envío", async (t) => {
  const result = await sendOrderSms(PHONE, createOrder(t), { credentials: undefined });
  assert.deepEqual(result, { sent: false, status: "simulated" });
});

test("con credenciales llama a la API de mensajes de Twilio", async (t) => {
  const requests: { url: string; init: RequestInit }[] = [];
  const result = await sendOrderSms(PHONE, createOrder(t), {
    credentials,
    fetch: async (url, init) => {
      requests.push({ url: String(url), init: init! });
      return new Response("{}", { status: 201 });
    },
  });
  assert.deepEqual(result, { sent: true, status: "sent" });
  const [request] = requests;
  assert.equal(request?.url, "https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json");
  assert.equal(new Headers(request?.init.headers).get("authorization"), `Basic ${btoa("AC1:secreto")}`);
  const body = request?.init.body as URLSearchParams;
  assert.equal(body.get("To"), PHONE);
  assert.equal(body.get("From"), "+15550001111");
  assert.match(body.get("Body") ?? "", /BV-1001.*2\.60 USD/);
});

test("un fallo de Twilio o de red se informa sin lanzar", async (t) => {
  const order = createOrder(t);
  const rejected = await sendOrderSms(PHONE, order, { credentials, fetch: async () => new Response("", { status: 400 }) });
  assert.deepEqual(rejected, { sent: false, status: "failed", error: "Twilio respondió HTTP 400" });
  const offline = await sendOrderSms(PHONE, order, { credentials, fetch: () => Promise.reject(new Error("sin red")) });
  assert.equal(offline.status, "failed");
});
