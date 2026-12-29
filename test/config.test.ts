import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";

test("arranca sin variables de entorno, en modo mock y sin mínimo de orden", () => {
  const config = loadConfig({});
  assert.equal(config.port, 3000);
  assert.equal(config.llm.provider, "mock");
  assert.equal(config.voice.voice, "Mia-Neural");
  assert.equal(config.minOrderUsd, 0);
  assert.equal(config.smsCredentials, undefined);
});

test("trata los valores vacíos como ausentes", () => {
  assert.equal(loadConfig({ PORT: "", MIN_ORDER_USD: " " }).port, 3000);
});

test("rechaza valores inválidos y un proveedor real sin clave", () => {
  assert.throws(() => loadConfig({ PORT: "abc" }), /PORT/);
  assert.throws(() => loadConfig({ LLM_PROVIDER: "otro" }), /LLM_PROVIDER/);
  assert.throws(() => loadConfig({ LLM_PROVIDER: "gemini" }), /LLM_API_KEY/);
});

test("solo habilita SMS con las tres credenciales", () => {
  const partial = { TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "token" };
  assert.equal(loadConfig(partial).smsCredentials, undefined);
  assert.equal(loadConfig({ ...partial, TWILIO_FROM_NUMBER: "+15550001111" }).smsCredentials?.accountSid, "AC1");
});
