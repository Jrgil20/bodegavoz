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
  assert.equal(config.businessName, "BodegaVoz");
  assert.equal(config.demoPhoneNumber, undefined);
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

test("acepta el teléfono de la demo como lo escribe la gente y rechaza lo que no es un teléfono", () => {
  for (const phone of ["+1 (555) 000-1111", "+584141234567", "0212-555.12.34", "(+58) 414 1234567"]) {
    assert.equal(loadConfig({ DEMO_PHONE_NUMBER: ` ${phone} ` }).demoPhoneNumber, phone);
  }
  for (const text of ["llámanos", "555-PIZZA-00", "+1 555", "1234567890123456", "+1+5550001111", "javascript:5550001111"]) {
    assert.throws(() => loadConfig({ DEMO_PHONE_NUMBER: text }), /DEMO_PHONE_NUMBER/, text);
  }
  assert.equal(loadConfig({ DEMO_PHONE_NUMBER: "+15550001111" }).smsCredentials, undefined);
});

test("rechaza API Keys SK en TWILIO_ACCOUNT_SID y exige prefijo AC", () => {
  assert.throws(() => loadConfig({ TWILIO_ACCOUNT_SID: "SK1234567890" }), /AC[\s\S]*TWILIO_ACCOUNT_SID/);
  assert.equal(loadConfig({ TWILIO_ACCOUNT_SID: "AC1234567890" }).smsCredentials, undefined);
});

test("valida HANDOFF_PHONE_NUMBER en formato E.164", () => {
  assert.equal(loadConfig({}).handoffPhoneNumber, undefined);
  assert.equal(loadConfig({ HANDOFF_PHONE_NUMBER: " +584141234567 " }).handoffPhoneNumber, "+584141234567");
  for (const bad of ["04141234567", "+1 (555) 000-1111", "abc", "+123"]) {
    assert.throws(() => loadConfig({ HANDOFF_PHONE_NUMBER: bad }), /HANDOFF_PHONE_NUMBER/, bad);
  }
});

test("carga límites de consumo por defecto y permite ajustarlos o desactivarlos con 0", () => {
  assert.deepEqual(loadConfig({}).limits, {
    maxConcurrentCalls: 3,
    maxCallsPerHour: 20,
    maxCallsPerDay: 60,
    maxCallsPerCallerPerHour: 10,
    maxCallDurationSeconds: 300,
    maxTurnsPerCall: 30,
    maxSmsPerDay: 30,
    apiRateLimitPerMinute: 120,
  });
  const custom = loadConfig({ MAX_CONCURRENT_CALLS: "0", MAX_CALLS_PER_DAY: "15", MAX_TURNS_PER_CALL: "12" });
  assert.equal(custom.limits.maxConcurrentCalls, 0);
  assert.equal(custom.limits.maxCallsPerDay, 15);
  assert.equal(custom.limits.maxTurnsPerCall, 12);
  assert.throws(() => loadConfig({ MAX_CALLS_PER_HOUR: "-1" }), /MAX_CALLS_PER_HOUR/);
});
