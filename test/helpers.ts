import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { WebSocket } from "ws";
import { type Catalog, loadCatalog } from "../src/catalog.ts";
import { loadConfig } from "../src/config.ts";
import type { ChatMessage, ChatModel, ModelEvent } from "../src/llm.ts";
import type { LogFields } from "../src/log.ts";
import { type RunningServer, type ServerOverrides, startServer } from "../src/server.ts";
import type { SmsResult } from "../src/sms.ts";
import { type Order, Store } from "../src/store.ts";
import { OrderTools, type OrderToolsOptions } from "../src/tools.ts";

export const PHONE = "+584141234567";
export const CATALOG_FILE = "data/catalog.json";

export function temporaryStateFile(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), "bodegavoz-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, "state.json");
}

export function createFixture(t: TestContext) {
  const file = temporaryStateFile(t);
  const catalog: Catalog = loadCatalog(CATALOG_FILE);
  const store = new Store(file, catalog);
  const sms: { to: string; order: Order }[] = [];
  const tools = (options: Partial<OrderToolsOptions> = {}) =>
    new OrderTools({
      catalog,
      store,
      phone: PHONE,
      sendSms: async (to, order): Promise<SmsResult> => {
        sms.push({ to, order });
        return { sent: false, status: "simulated" };
      },
      ...options,
    });
  return { file, catalog, store, sms, tools };
}

/** Runs a tool and fails loudly when it returns an error. */
export async function run(tools: OrderTools, name: string, args: object = {}): Promise<Record<string, any>> {
  const result = await tools.execute(name, JSON.stringify(args));
  if (!result.ok) throw new Error(`${name}: ${result.error}`);
  return result;
}

export async function runError(tools: OrderTools, name: string, args: object = {}): Promise<string> {
  const result = await tools.execute(name, JSON.stringify(args));
  if (result.ok) throw new Error(`${name} debía fallar`);
  return result.error;
}

export type Script = (messages: ChatMessage[], signal: AbortSignal) => AsyncIterable<ModelEvent>;

/** Model that plays one script per request; the last one repeats. */
export class ScriptedModel implements ChatModel {
  readonly requests: ChatMessage[][] = [];
  readonly #scripts: Script[];

  constructor(...scripts: Script[]) {
    this.#scripts = scripts;
  }

  stream(messages: ChatMessage[], _tools: unknown, signal: AbortSignal): AsyncIterable<ModelEvent> {
    const script = this.#scripts[Math.min(this.requests.length, this.#scripts.length - 1)]!;
    this.requests.push(messages);
    return script(messages, signal);
  }
}

export const says = (...parts: string[]): Script =>
  async function* () {
    for (const text of parts) yield { type: "text", text };
  };

export const calls = (name: string, args: object = {}): Script =>
  async function* () {
    yield { type: "tool_calls", calls: [{ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }] };
  };

/** Several calls in one response, after an optional spoken line. */
export const batch = (text: string, ...list: [name: string, args?: object][]): Script =>
  async function* () {
    if (text) yield { type: "text", text };
    yield {
      type: "tool_calls",
      calls: list.map(([name, args = {}]) => ({ id: crypto.randomUUID(), name, arguments: JSON.stringify(args) })),
    };
  };

/** Emits text, waits until released and then tries to keep talking, even if aborted. */
export function gated(before: string, after: string): { script: Script; release: () => void } {
  const gate = Promise.withResolvers<void>();
  return {
    release: gate.resolve,
    script: async function* () {
      yield { type: "text", text: before };
      await gate.promise;
      yield { type: "text", text: after };
    },
  };
}

export interface TestServer extends RunningServer {
  url: string;
  logs: ({ event: string } & LogFields)[];
}

export async function startTestServer(
  t: TestContext,
  env: Record<string, string> = {},
  overrides: ServerOverrides = {},
): Promise<TestServer> {
  const logs: TestServer["logs"] = [];
  const config = loadConfig({ PORT: "0", LLM_PROVIDER: "mock", STATE_FILE: temporaryStateFile(t), ...env });
  const server = await startServer(config, {
    log: (event, fields) => logs.push({ event, ...fields }),
    fetch: () => Promise.reject(new Error("las pruebas no usan la red")),
    ...overrides,
  });
  t.after(() => server.close().catch(() => undefined));
  return { ...server, url: `http://127.0.0.1:${server.port}`, logs };
}

/** Any message from the server; only "text" ones carry token and last. */
interface RelayMessage {
  type: string;
  token?: string;
  last?: boolean;
  handoffData?: string;
}

/** Plays Twilio's side of the protocol. */
export class CallClient {
  readonly received: RelayMessage[] = [];
  readonly socket: WebSocket;
  #read = 0;
  #wake: () => void = () => {};

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on("message", (data) => {
      this.received.push(JSON.parse(data.toString()) as RelayMessage);
      this.#wake();
    });
  }

  static async connect(port: number, options: { from?: string; callSid?: string } = {}): Promise<CallClient> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const client = new CallClient(socket);
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    client.send({
      type: "setup",
      sessionId: "VX1",
      callSid: options.callSid ?? "CA1",
      from: options.from ?? PHONE,
      to: "+15550001111",
      direction: "inbound",
      customParameters: {},
    });
    return client;
  }

  send(message: object): void {
    this.socket.send(JSON.stringify(message));
  }

  prompt(voicePrompt: string): void {
    this.send({ type: "prompt", voicePrompt, lang: "es-MX", last: true });
  }

  /** Next unread message. The test runner's timeout covers a missing one. */
  async next(): Promise<RelayMessage> {
    while (this.#read >= this.received.length) {
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
    return this.received[this.#read++]!;
  }

  /** Reads a whole reply, up to last:true or the end of the call. */
  async reply(): Promise<string> {
    let text = "";
    for (;;) {
      const message = await this.next();
      text += message.token ?? "";
      if (message.last || message.type === "end") return text;
    }
  }

  async say(voicePrompt: string): Promise<string> {
    this.prompt(voicePrompt);
    return this.reply();
  }

  /** Resolves once the server has processed everything sent so far. */
  async sync(): Promise<void> {
    const pong = new Promise((resolve) => this.socket.once("pong", resolve));
    this.socket.ping();
    await pong;
  }
}
