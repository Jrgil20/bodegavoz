import { WebSocket } from "ws";
import { z } from "zod";
import { AgentSession } from "./agent.ts";
import type { Catalog } from "./catalog.ts";
import type { ChatModel } from "./llm.ts";
import type { Logger, LogFields } from "./log.ts";
import { maskPhone, normalizePhone } from "./phone.ts";
import { buildSystemPrompt } from "./prompt.ts";
import type { SmsResult } from "./sms.ts";
import type { Order, Store } from "./store.ts";
import { OrderTools, toLanguage } from "./tools.ts";

const incomingSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setup"), sessionId: z.string(), callSid: z.string(), from: z.string().optional() }),
  z.object({ type: z.literal("prompt"), voicePrompt: z.string(), last: z.boolean().optional() }),
  z.object({ type: z.literal("interrupt"), utteranceUntilInterrupt: z.string().optional() }),
  z.object({ type: z.literal("dtmf"), digit: z.string().optional() }),
  z.object({ type: z.literal("error"), description: z.string().optional() }),
]);

type Incoming = z.infer<typeof incomingSchema>;
type Setup = Extract<Incoming, { type: "setup" }>;

/** Twilio rejects unknown fields, so these are the exact shapes. */
type Outgoing =
  | { type: "text"; token: string; last: boolean }
  | { type: "language"; ttsLanguage: string; transcriptionLanguage: string }
  | { type: "end"; handoffData: string };

const LIMIT_MESSAGE: Record<"es-MX" | "en-US", string> = {
  "es-MX": "Hemos alcanzado el límite de esta llamada. Si necesitas algo más, vuelve a llamar. Gracias.",
  "en-US": "We have reached the limit for this call. Please call back if you need anything else. Thank you.",
};

export interface RelayDependencies {
  catalog: Catalog;
  store: Store;
  model: ChatModel;
  sendSms: (to: string, order: Order) => Promise<SmsResult>;
  log: Logger;
  welcomeGreeting: string;
  /** Configured VOICE_LANGUAGE, the one the call starts in. */
  voiceLanguage: string;
  minOrderUsd: number;
  /** Maximum spoken caller turns per call. 0 disables the cap. */
  maxTurnsPerCall?: number;
  /** Maximum call duration in seconds. 0 disables the cap. */
  maxCallDurationSeconds?: number;
}

/** Speaks the Conversation Relay protocol. Every connection is an independent call. */
export class Relay {
  readonly #deps: RelayDependencies;
  readonly #calls = new Set<Call>();

  constructor(deps: RelayDependencies) {
    this.#deps = deps;
  }

  get activeCalls(): number {
    return this.#calls.size;
  }

  handleConnection(socket: WebSocket): void {
    let call: Call | undefined;
    const log: Logger = (event, fields) => (call ? call.log(event, fields) : this.#deps.log(event, fields));

    socket.on("message", (data) => {
      const message = parseMessage(data.toString());
      if (!message) return log("message_ignored", { reason: "formato desconocido" });
      if (message.type === "setup") {
        if (call) return log("message_ignored", { reason: "setup repetido" });
        try {
          call = new Call(socket, message, this.#deps);
          this.#calls.add(call);
        } catch (error) {
          log("error", { callSid: message.callSid, sessionId: message.sessionId, error: errorText(error) });
          socket.close(1011);
        }
        return;
      }
      if (!call) return log("message_ignored", { reason: "falta setup" });
      call.handle(message);
    });
    socket.on("error", (error) => log("error", { error: errorText(error) }));
    socket.on("close", () => {
      if (!call) return;
      call.close();
      this.#calls.delete(call);
    });
  }
}

class Call {
  readonly #socket: WebSocket;
  readonly #ids: { callSid: string; sessionId: string };
  readonly #logger: Logger;
  readonly #tools: OrderTools;
  readonly #agent: AgentSession;
  readonly #maxTurns: number;
  #durationTimer: NodeJS.Timeout | undefined;
  #turns = 0;
  #ended = false;

  constructor(socket: WebSocket, setup: Setup, deps: RelayDependencies) {
    this.#socket = socket;
    this.#logger = deps.log;
    this.#ids = { callSid: setup.callSid, sessionId: setup.sessionId };
    this.#maxTurns = deps.maxTurnsPerCall ?? 0;

    const phone = normalizePhone(setup.from);
    const customer = phone ? deps.store.identifyCustomer(phone) : undefined;
    this.#tools = new OrderTools({
      catalog: deps.catalog,
      store: deps.store,
      phone,
      sendSms: deps.sendSms,
      minOrderUsd: deps.minOrderUsd,
      language: toLanguage(deps.voiceLanguage),
      onLanguageChanged: (language) => {
        this.#send({ type: "language", ttsLanguage: language, transcriptionLanguage: language });
        this.log("language", { language });
      },
      onOrderCreated: (order, sms) =>
        this.log("order_created", {
          orderId: order.id,
          totalUsd: order.totalUsd,
          smsStatus: sms.status,
          smsError: sms.error,
        }),
    });
    this.#agent = new AgentSession({
      model: deps.model,
      systemPrompt: buildSystemPrompt({
        customer,
        lastOrder: phone ? deps.store.getLastOrder(phone) : undefined,
        phoneVisible: phone !== undefined,
        welcomeGreeting: deps.welcomeGreeting,
        minOrderUsd: deps.minOrderUsd,
      }),
      tools: this.#tools,
      onToolCall: (call, result) =>
        this.log("tool_call", { tool: call.name, ok: result.ok, error: result.ok ? undefined : result.error }),
    });
    if (deps.maxCallDurationSeconds && deps.maxCallDurationSeconds > 0) {
      this.#durationTimer = setTimeout(() => this.#endByLimit("max_duration"), deps.maxCallDurationSeconds * 1000);
      this.#durationTimer.unref();
    }
    this.log("setup", { from: phone ? maskPhone(phone) : "oculto", returning: customer !== undefined });
  }

  log(event: string, fields?: LogFields): void {
    this.#logger(event, { ...this.#ids, ...fields });
  }

  handle(message: Exclude<Incoming, Setup>): void {
    switch (message.type) {
      case "prompt": {
        if (this.#ended || message.last !== true) break;
        const prompt = message.voicePrompt.trim();
        if (!prompt) break;
        if (this.#maxTurns > 0 && this.#turns >= this.#maxTurns) {
          this.#endByLimit("max_turns");
          break;
        }
        this.#turns += 1;
        void this.#answer(prompt);
        break;
      }
      case "interrupt":
        this.#agent.interrupt(message.utteranceUntilInterrupt);
        this.log("interrupt");
        break;
      case "dtmf":
        this.log("dtmf");
        break;
      case "error":
        this.log("error", { error: message.description });
        break;
    }
  }

  close(): void {
    this.#clearTimer();
    this.#agent.interrupt();
    this.log("close");
  }

  async #answer(text: string): Promise<void> {
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);
    let firstTokenMs: number | undefined;
    // Content is left out of the logs because callers dictate names and addresses.
    this.log("prompt", { characters: text.length });

    const outcome = await this.#agent.respond(text, (token) => {
      firstTokenMs ??= elapsed();
      this.#send({ type: "text", token, last: false });
    });
    if (outcome.status !== "aborted") this.#send({ type: "text", token: "", last: true });
    if (outcome.status === "failed") this.log("error", { error: errorText(outcome.error) });
    if (outcome.status === "handoff") this.#handOff(outcome.reason);
    this.log("turn_end", { status: outcome.status, firstTokenMs, durationMs: elapsed() });
  }

  /** Returns the call to Twilio, which closes the socket. Nothing may be sent afterwards. */
  #handOff(reason: string): void {
    this.#clearTimer();
    this.#send({ type: "end", handoffData: JSON.stringify({ ...this.#ids, reason }) });
    this.#ended = true;
    // Stops a prompt that was already waiting for this turn.
    this.#agent.interrupt();
    // The reason is left out because it could contain personal data.
    this.log("handoff");
  }

  /** Ends a call that hit its duration or turn cap without triggering a human transfer. */
  #endByLimit(reason: "max_turns" | "max_duration"): void {
    if (this.#ended) return;
    this.#clearTimer();
    this.#agent.interrupt();
    this.#send({ type: "text", token: LIMIT_MESSAGE[this.#tools.language], last: false });
    this.#send({ type: "text", token: "", last: true });
    this.#send({ type: "end", handoffData: "" });
    this.#ended = true;
    this.log("call_limit_reached", { reason });
  }

  #clearTimer(): void {
    if (!this.#durationTimer) return;
    clearTimeout(this.#durationTimer);
    this.#durationTimer = undefined;
  }

  #send(message: Outgoing): void {
    if (this.#ended || this.#socket.readyState !== WebSocket.OPEN) return;
    this.#socket.send(JSON.stringify(message));
  }
}

function parseMessage(raw: string): Incoming | undefined {
  try {
    return incomingSchema.safeParse(JSON.parse(raw)).data;
  } catch {
    return undefined;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
