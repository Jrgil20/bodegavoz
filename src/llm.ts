import OpenAI from "openai";
import type { LlmConfig } from "./config.ts";
import { MockLlm } from "./mock-llm.ts";

export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Raw JSON produced by the model. */
  arguments: string;
  /** Provider metadata returned untouched (Gemini thought signatures travel here). */
  extraContent?: unknown;
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export type ModelEvent = { type: "text"; text: string } | { type: "tool_calls"; calls: ToolCall[] };

export interface ChatModel {
  /** Yields text as it arrives and, at most once and last, the complete tool calls. */
  stream(messages: ChatMessage[], tools: ToolDefinition[], signal: AbortSignal): AsyncIterable<ModelEvent>;
}

export function createChatModel(config: LlmConfig): ChatModel {
  return config.provider === "mock" ? new MockLlm() : new OpenAiCompatibleModel(config);
}

type ToolCallDelta = OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta.ToolCall & { extra_content?: unknown };

/** Works with any endpoint that speaks OpenAI Chat Completions, including Gemini. */
export class OpenAiCompatibleModel implements ChatModel {
  readonly #client: OpenAI;
  readonly #model: string;

  constructor(config: Omit<LlmConfig, "provider">, fetchImpl?: typeof fetch) {
    this.#client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
      timeout: 15_000,
      maxRetries: 1,
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
    this.#model = config.model;
  }

  async *stream(messages: ChatMessage[], tools: ToolDefinition[], signal: AbortSignal): AsyncGenerator<ModelEvent> {
    const chunks = await this.#client.chat.completions.create(
      {
        model: this.#model,
        stream: true,
        messages: messages.map(toOpenAiMessage),
        tools: tools.map((tool) => ({ type: "function" as const, function: { ...tool } })),
      },
      { signal },
    );

    const calls = new ToolCallAccumulator();
    for await (const chunk of chunks) {
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) yield { type: "text", text: delta.content };
      for (const part of delta?.tool_calls ?? []) calls.add(part);
    }
    if (calls.list.length > 0) yield { type: "tool_calls", calls: calls.list };
  }
}

class ToolCallAccumulator {
  readonly list: ToolCall[] = [];
  readonly #byIndex = new Map<number, ToolCall>();

  add(delta: ToolCallDelta): void {
    const index = delta.index ?? 0;
    let call = this.#byIndex.get(index);
    // Some providers send parallel calls under the same index, told apart only by id.
    if (!call || (delta.id && delta.id !== call.id)) {
      call = { id: delta.id || `call_${crypto.randomUUID()}`, name: "", arguments: "" };
      this.#byIndex.set(index, call);
      this.list.push(call);
    }
    call.name += delta.function?.name ?? "";
    call.arguments += delta.function?.arguments ?? "";
    if (delta.extra_content !== undefined) call.extraContent = delta.extra_content;
  }
}

function toOpenAiMessage(message: ChatMessage): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  switch (message.role) {
    case "tool":
      return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
    case "assistant":
      if (!message.toolCalls) return { role: "assistant", content: message.content };
      return {
        role: "assistant",
        content: message.content || null,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function" as const,
          function: { name: call.name, arguments: call.arguments },
          ...(call.extraContent === undefined ? {} : { extra_content: call.extraContent }),
        })),
      };
    default:
      return { role: message.role, content: message.content };
  }
}
