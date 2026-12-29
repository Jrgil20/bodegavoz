import assert from "node:assert/strict";
import { test } from "node:test";
import { type ChatMessage, type ModelEvent, OpenAiCompatibleModel } from "../src/llm.ts";
import { toolDefinitions } from "../src/tools.ts";

const config = { baseUrl: "https://llm.example/v1/", apiKey: "clave", model: "modelo" };

async function exchange(messages: ChatMessage[], deltas: object[]) {
  let request: any;
  const body = deltas.map((delta) => `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`).join("") + "data: [DONE]\n\n";
  const model = new OpenAiCompatibleModel(config, async (url, init) => {
    request = { url: String(url), body: JSON.parse(String(init?.body)) };
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  });
  const events: ModelEvent[] = [];
  for await (const event of model.stream(messages, toolDefinitions, new AbortController().signal)) events.push(event);
  return { request, events };
}

test("transmite texto y arma los argumentos fragmentados de una herramienta", async () => {
  const { request, events } = await exchange(
    [{ role: "user", content: "hola" }],
    [
      { content: "Un " },
      { content: "momento" },
      { tool_calls: [{ index: 0, id: "a", function: { name: "add_to_cart", arguments: '{"quan' } }] },
      { tool_calls: [{ index: 0, function: { arguments: 'tity":2}' } }] },
    ],
  );
  assert.equal(request.url, "https://llm.example/v1/chat/completions");
  assert.equal(request.body.model, "modelo");
  assert.equal(request.body.tools.length, toolDefinitions.length);
  assert.deepEqual(events, [
    { type: "text", text: "Un " },
    { type: "text", text: "momento" },
    { type: "tool_calls", calls: [{ id: "a", name: "add_to_cart", arguments: '{"quantity":2}' }] },
  ]);
});

test("separa llamadas paralelas que comparten índice y conserva los metadatos del proveedor", async () => {
  const extra = { google: { thought_signature: "firma" } };
  const { events } = await exchange(
    [{ role: "user", content: "hola" }],
    [
      { tool_calls: [{ index: 0, id: "a", function: { name: "get_cart", arguments: "{}" }, extra_content: extra }] },
      { tool_calls: [{ index: 0, id: "b", function: { name: "repeat_last_order", arguments: "{}" } }] },
    ],
  );
  const event = events[0];
  assert.ok(event?.type === "tool_calls");
  assert.deepEqual(event.calls.map(({ id }) => id), ["a", "b"]);

  const { request } = await exchange(
    [
      { role: "assistant", content: "", toolCalls: event.calls },
      { role: "tool", toolCallId: "a", content: "{}" },
    ],
    [{ content: "ok" }],
  );
  assert.deepEqual(request.body.messages[0].tool_calls[0].extra_content, extra);
  assert.equal(request.body.messages[1].tool_call_id, "a");
});
