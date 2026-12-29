import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";

test("demo:call --repeat completa dos llamadas e ignora las credenciales de Twilio", { timeout: 30_000 }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/simulate-call.ts", "--repeat"], {
    env: {
      ...process.env,
      LLM_PROVIDER: "mock",
      TWILIO_ACCOUNT_SID: "AC1",
      TWILIO_AUTH_TOKEN: "token",
      TWILIO_FROM_NUMBER: "+15550001111",
    },
  });
  assert.match(stdout, /Hola, María Pérez\. ¿Quieres repetir/);
  assert.match(stdout, /BV-1001 \| María Pérez \| \*\*\*1122 \| Por confirmar \| SMS: simulated/);
  assert.match(stdout, /BV-1002/);
  assert.match(stdout, /Demo completada/);
});
