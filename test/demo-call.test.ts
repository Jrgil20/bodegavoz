import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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

test("la simulación termina cuando el modelo cambia de idioma y transfiere la llamada", { timeout: 30_000 }, async (t) => {
  const calls = [
    { index: 0, id: "c1", function: { name: "set_language", arguments: '{"language":"en-US"}' } },
    { index: 1, id: "c2", function: { name: "transfer_to_human", arguments: "{}" } },
  ];
  const model = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: calls } }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
  t.after(() => model.close());

  const demo = promisify(execFile)(process.execPath, ["scripts/simulate-call.ts"], {
    env: {
      ...process.env,
      LLM_PROVIDER: "openai",
      LLM_API_KEY: "prueba",
      LLM_BASE_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,
    },
  });
  // Without an order the demo reports a failure, but it must not hang waiting for replies.
  await assert.rejects(demo, (error: any) => {
    assert.match(error.stdout, /One moment, I'm transferring you\.\n\n\[El agente transfirió/);
    assert.match(error.stderr, /Se esperaban 1 pedidos y hay 0/);
    return true;
  });
});
