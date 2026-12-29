import type { ChatMessage, ChatModel, ToolCall } from "./llm.ts";
import { SpeechStream } from "./speech.ts";
import { type OrderTools, toolDefinitions, type ToolResult } from "./tools.ts";

export const MAX_TOOL_ITERATIONS = 5;
const NO_ANSWER = "Disculpa, no pude completar eso. ¿Me lo repites de otra forma?";
const MODEL_FAILED = "Disculpa, tuve un problema técnico. ¿Puedes repetirlo, por favor?";

export type TurnOutcome = { status: "completed" | "aborted" } | { status: "failed"; error: unknown };

export interface AgentOptions {
  model: ChatModel;
  tools: OrderTools;
  systemPrompt: string;
  onToolCall?: (call: ToolCall, result: ToolResult) => void;
}

interface Turn {
  controller: AbortController;
  /** Index in the history of this turn's first message after the caller's. */
  start: number;
  /** Text already handed to the voice channel. */
  spoken: string;
  /** What the caller heard, once an interruption reports it. */
  heard: string | undefined;
  settled: boolean;
  done: Promise<unknown>;
}

/** Conversation of a single call. Turns run one at a time; a new one replaces the previous. */
export class AgentSession {
  readonly #options: AgentOptions;
  readonly #history: ChatMessage[];
  #turn: Turn | undefined;

  constructor(options: AgentOptions) {
    this.#options = options;
    this.#history = [{ role: "system", content: options.systemPrompt }];
  }

  get history(): readonly ChatMessage[] {
    return this.#history;
  }

  respond(userText: string, onText: (text: string) => void): Promise<TurnOutcome> {
    const previous = this.#turn;
    previous?.controller.abort();
    const turn: Turn = {
      controller: new AbortController(),
      start: 0,
      spoken: "",
      heard: undefined,
      settled: false,
      done: Promise.resolve(),
    };
    this.#turn = turn;
    const outcome = this.#run(turn, previous?.done, userText, onText);
    turn.done = outcome;
    return outcome;
  }

  /** Stops the current turn and keeps in the history only what the caller heard. */
  interrupt(heard = ""): void {
    const turn = this.#turn;
    if (!turn || turn.heard !== undefined) return;
    turn.heard = heard.trim();
    turn.controller.abort();
    if (turn.settled) this.#keepOnlyHeard(turn, turn.heard);
  }

  async #run(
    turn: Turn,
    previous: Promise<unknown> | undefined,
    userText: string,
    onText: (text: string) => void,
  ): Promise<TurnOutcome> {
    // The previous turn may still be saving an order; its results must enter the history first.
    await previous;
    this.#history.push({ role: "user", content: userText });
    turn.start = this.#history.length;

    const { signal } = turn.controller;
    const say = (text: string) => {
      if (!text || signal.aborted) return;
      turn.spoken += text;
      onText(text);
    };

    let outcome: TurnOutcome = { status: "completed" };
    try {
      await this.#converse(signal, say);
    } catch (error) {
      if (!signal.aborted) {
        outcome = { status: "failed", error };
        say(MODEL_FAILED);
        this.#history.push({ role: "assistant", content: MODEL_FAILED });
      }
    }
    turn.settled = true;
    if (!signal.aborted) return outcome;
    this.#keepOnlyHeard(turn, turn.heard ?? turn.spoken.trim());
    return { status: "aborted" };
  }

  async #converse(signal: AbortSignal, say: (text: string) => void): Promise<void> {
    for (let iteration = 0; iteration <= MAX_TOOL_ITERATIONS; iteration++) {
      const { text, calls } = await this.#generate(signal, say);
      if (signal.aborted) return;
      if (calls.length === 0) {
        // Silence on the line is worse than asking again.
        if (!text.trim()) break;
        this.#history.push({ role: "assistant", content: text });
        return;
      }
      if (iteration === MAX_TOOL_ITERATIONS) break;

      // Tools that already started always finish, so the history matches what really happened.
      const results: ChatMessage[] = [];
      for (const call of calls) {
        const result: ToolResult = signal.aborted
          ? { ok: false, error: "No se ejecutó: el cliente interrumpió." }
          : await this.#options.tools.execute(call.name, call.arguments);
        this.#options.onToolCall?.(call, result);
        results.push({ role: "tool", toolCallId: call.id, content: JSON.stringify(result) });
      }
      this.#history.push({ role: "assistant", content: text, toolCalls: calls }, ...results);
      if (signal.aborted) return;
      if (text && !text.endsWith(" ")) say(" ");
    }
    say(NO_ANSWER);
    this.#history.push({ role: "assistant", content: NO_ANSWER });
  }

  async #generate(signal: AbortSignal, say: (text: string) => void): Promise<{ text: string; calls: ToolCall[] }> {
    const speech = new SpeechStream();
    let text = "";
    let calls: ToolCall[] = [];
    const speak = (piece: string) => {
      text += piece;
      say(piece);
    };
    for await (const event of this.#options.model.stream([...this.#history], toolDefinitions, signal)) {
      if (signal.aborted) break;
      if (event.type === "text") speak(speech.push(event.text));
      else calls = event.calls;
    }
    speak(speech.flush());
    return { text, calls };
  }

  /** Tool calls and results stay, because they did happen; unheard words do not. */
  #keepOnlyHeard(turn: Turn, heard: string): void {
    const kept = this.#history.splice(turn.start).flatMap((message): ChatMessage[] => {
      if (message.role !== "assistant") return [message];
      return message.toolCalls ? [{ ...message, content: "" }] : [];
    });
    this.#history.push(...kept);
    if (heard) this.#history.push({ role: "assistant", content: heard });
  }
}
