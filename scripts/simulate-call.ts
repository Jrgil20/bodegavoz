/**
 * Plays Twilio's side of a phone call against the real server, on a free port and with temporary data.
 *
 *   npm run demo:call              one call from a new customer
 *   npm run demo:call -- --repeat  adds a second call that repeats the first order
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { WebSocket } from "ws";
import { loadConfig } from "../src/config.ts";
import type { Logger } from "../src/log.ts";
import { startServer } from "../src/server.ts";
import type { Order } from "../src/store.ts";

const CALLER = "+584120001122";
const CUSTOMER = "María Pérez";
const REPLY_TIMEOUT_MS = 60_000;

const FIRST_CALL = [
  "Hola, buenas tardes",
  "¿Tienes harina de maíz?",
  "Quiero dos harina de maíz y un café",
  "Sí, por favor",
  "No, gracias, eso es todo",
  CUSTOMER,
  "Calle Bolívar, casa 12, El Tigre",
  "Sí, confirmo",
];
const REPEAT_CALL = ["Hola", "Sí, quiero repetir mi último pedido", "Eso es todo", "Sí, confirmo", "¿Cuál es el estado de mi pedido?"];

type PublicOrder = Pick<Order, "id" | "customerName" | "customerPhone" | "items" | "totalUsd" | "status" | "smsStatus">;

interface RelayMessage {
  type: string;
  token?: string;
  last?: boolean;
}

/** Plays a whole call and returns what the agent said in each turn. */
async function playCall(port: number, callSid: string, greeting: string, lines: string[]): Promise<string[]> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  socket.send(
    JSON.stringify({
      type: "setup",
      sessionId: `VX-${callSid}`,
      callSid,
      from: CALLER,
      to: "+15550001111",
      direction: "inbound",
      customParameters: {},
    }),
  );
  console.log(`Agente:  ${greeting}`);

  // Kept for the whole call: "end" can arrive right after a reply, when nobody is reading.
  let ended = false;
  socket.on("message", (data) => {
    if ((JSON.parse(data.toString()) as RelayMessage).type === "end") ended = true;
  });

  const replies: string[] = [];
  try {
    for (const line of lines) {
      console.log(`\nCliente: ${line}`);
      const reply = readReply(socket);
      socket.send(JSON.stringify({ type: "prompt", voicePrompt: line, lang: "es-MX", last: true }));
      replies.push(await reply);
      if (ended) {
        console.log("\n[El agente transfirió la llamada a una persona]");
        break;
      }
    }
  } finally {
    socket.close();
  }
  return replies;
}

/** Prints each token as it arrives and resolves with the full reply at last:true or when the agent ends the call. */
function readReply(socket: WebSocket): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = "";
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      socket.off("message", onMessage);
      socket.off("close", onClose);
      settle();
    };
    const onMessage = (data: WebSocket.RawData) => {
      const { type, token = "", last = false } = JSON.parse(data.toString()) as RelayMessage;
      if (!text && token) process.stdout.write("Agente:  ");
      text += token;
      process.stdout.write(token);
      if (!last && type !== "end") return;
      process.stdout.write("\n");
      finish(() => resolve(text));
    };
    const onClose = () => finish(() => reject(new Error("El servidor cerró la llamada antes de responder.")));
    const timer = setTimeout(
      () => finish(() => reject(new Error("El agente no respondió a tiempo."))),
      REPLY_TIMEOUT_MS,
    );
    socket.on("message", onMessage);
    socket.once("close", onClose);
  });
}

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

/** Order lines in a comparable form, whatever order they were added in. */
function lineKeys({ items }: PublicOrder): string {
  return items.map(({ productId, quantity }) => `${quantity} ${productId}`).sort().join(", ");
}

const showActivity: Logger = (event, fields = {}) => {
  if (event === "tool_call") console.log(`         [herramienta] ${fields.tool}: ${fields.ok ? "ok" : fields.error}`);
  if (event === "error") console.log(`         [error] ${fields.error}`);
};

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { repeat: { type: "boolean", default: false } } });
  const directory = mkdtempSync(join(tmpdir(), "bodegavoz-demo-"));
  try {
    // Only the model settings come from the environment. Twilio credentials are left out on purpose:
    // they would send a real SMS to the invented caller and reject this unsigned connection.
    const model = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith("LLM_")));
    const config = loadConfig({
      ...model,
      PORT: "0",
      STATE_FILE: join(directory, "state.json"),
      CATALOG_FILE: fileURLToPath(new URL("../data/catalog.json", import.meta.url)),
    });
    const server = await startServer(config, { log: showActivity });
    try {
      const greeting = config.voice.welcomeGreeting;
      console.log(`BodegaVoz: llamada simulada desde ${CALLER} (modelo: ${config.llm.provider})\n`);
      console.log("=== Llamada 1: cliente nuevo ===");
      await playCall(server.port, "CA-demo-1", greeting, FIRST_CALL);

      let secondCall: string[] = [];
      if (values.repeat) {
        console.log("\n=== Llamada 2: el mismo número vuelve a llamar ===");
        secondCall = await playCall(server.port, "CA-demo-2", greeting, REPEAT_CALL);
      }

      const response = await fetch(`http://127.0.0.1:${server.port}/api/orders`);
      const orders = ((await response.json()) as PublicOrder[]).reverse();
      console.log("\n=== Pedidos en GET /api/orders ===");
      for (const order of orders) {
        console.log(`${order.id} | ${order.customerName} | ${order.customerPhone} | ${order.status} | SMS: ${order.smsStatus}`);
        for (const item of order.items) console.log(`  ${item.quantity} x ${item.name}: ${item.lineTotalUsd.toFixed(2)} USD`);
        console.log(`  Total: ${order.totalUsd.toFixed(2)} USD`);
      }

      const expected = values.repeat ? 2 : 1;
      check(orders.length === expected, `Se esperaban ${expected} pedidos y hay ${orders.length}.`);
      if (values.repeat) {
        check(secondCall[0]?.includes("María") === true, "El agente no saludó por su nombre al cliente recurrente.");
        check(lineKeys(orders[0]!) === lineKeys(orders[1]!), "El segundo pedido no repite el primero.");
      }
      console.log("\nDemo completada.");
    } finally {
      await server.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(`\nLa demo falló: ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
}
