import { normalizeText } from "./catalog.ts";
import type { ChatMessage, ChatModel, ModelEvent, ToolCall } from "./llm.ts";
import { CUSTOMER_NAME_LABEL, LAST_ADDRESS_LABEL } from "./prompt.ts";

const ASK_NAME = "¿A nombre de quién va el pedido?";
const ASK_ADDRESS = "¿Cuál es la dirección de entrega?";
const ASK_CONFIRM = "¿Confirmas el pedido?";
const ASK_MORE = "¿Algo más?";

const NUMBERS: Record<string, number> = {
  un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
  seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12,
};

type Step = string | [tool: string, args: object][];

interface CartItem {
  name: string;
  quantity: number;
}

/** What the scripted replies read from the JSON returned by the order tools. */
interface ToolOutput {
  ok: boolean;
  error?: string;
  added?: CartItem;
  items?: CartItem[];
  totalUsd?: number;
  products?: { name: string; priceUsd: number; available: number }[];
  suggestions?: { name: string }[];
  unavailable?: { name: string }[];
  orderId?: string;
  status?: string;
}

/**
 * Offline model for tests and demos. It keeps no state: each reply is decided
 * from the conversation, exactly like a real model.
 */
export class MockLlm implements ChatModel {
  async *stream(messages: ChatMessage[], _tools: unknown, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    signal.throwIfAborted();
    const step = nextStep(messages);
    if (typeof step !== "string") {
      const calls = step.map(([name, args]): ToolCall => ({
        id: `mock_${crypto.randomUUID()}`,
        name,
        arguments: JSON.stringify(args),
      }));
      yield { type: "tool_calls", calls };
      return;
    }
    for (const text of step.match(/\S+\s*/g) ?? []) {
      signal.throwIfAborted();
      yield { type: "text", text };
    }
  }
}

function nextStep(messages: ChatMessage[]): Step {
  const lastUser = messages.findLastIndex((message) => message.role === "user");
  const turn = messages.slice(lastUser + 1);
  return turn.length > 0 ? afterTools(messages, turn) : afterUser(messages);
}

function afterUser(messages: ChatMessage[]): Step {
  const said = messages.at(-1)?.content.trim() ?? "";
  const text = normalizeText(said);
  const asked = messages.findLast((message) => message.role === "assistant")?.content ?? "";
  const yes = /^(si|claro|dale|correcto|confirmo|confirmado|ok)\b/.test(text);

  if (asked.includes(ASK_NAME)) return answerTo(messages, ASK_ADDRESS) ? [["get_cart", {}]] : ASK_ADDRESS;
  if (asked.includes(ASK_ADDRESS)) return [["get_cart", {}]];
  if (asked.includes(ASK_CONFIRM) && yes) {
    const { name, address } = customerData(messages);
    return [["confirm_order", { customer_name: name, delivery_address: address }]];
  }
  const suggested = /agregar también (.+?)\?/.exec(asked)?.[1];
  if (suggested && yes) return [["add_to_cart", { name: suggested, quantity: 1 }]];

  if (/\b(repetir|repite|lo mismo|lo de siempre)\b/.test(text)) return [["repeat_last_order", {}]];
  if (/\b(estado|estatus|como va)\b/.test(text)) {
    const id = /\d{4,}/.exec(text)?.[0];
    return [["get_order_status", id ? { order_id: id } : {}]];
  }
  if (/\b(es todo|nada mas|seria todo|confirmar|listo)\b/.test(text)) return [["get_cart", {}]];
  const wanted = /\b(?:quiero|dame|agrega|ponme|necesito|mandame)\s+(.+)/.exec(normalizeKeepingCommas(said))?.[1];
  if (wanted) return parseItems(wanted).map((item) => ["add_to_cart", item]);
  const query = /\b(?:tienes|tienen|hay|cuesta|precio de|busco)\s+(.+)/.exec(text)?.[1];
  if (query) return [["search_products", { query }]];

  const name = fromPrompt(messages, CUSTOMER_NAME_LABEL);
  return name
    ? `Hola, ${name}. ¿Quieres repetir tu último pedido o prefieres algo distinto?`
    : "Con gusto te ayudo. Dime qué productos quieres y cuántos.";
}

function afterTools(messages: ChatMessage[], turn: ChatMessage[]): Step {
  const names = turn.flatMap((message) => (message.role === "assistant" ? (message.toolCalls ?? []) : []));
  const outputs = turn.flatMap((message) => (message.role === "tool" ? [JSON.parse(message.content) as ToolOutput] : []));
  const last = outputs.at(-1);
  if (!last) return ASK_MORE;
  const errors = outputs.flatMap((output) => output.error ?? []).join(" ");

  switch (names.at(-1)?.name) {
    case "add_to_cart":
      return outputs.some((output) => output.ok) ? [["get_affinity_suggestions", {}]] : errors;
    case "get_affinity_suggestions": {
      const added = outputs.flatMap((output) => output.added ?? []);
      const total = outputs.findLast((output) => output.totalUsd !== undefined)?.totalUsd ?? 0;
      const suggestion = last.suggestions?.[0];
      const offer = suggestion ? `¿Quieres agregar también ${suggestion.name}?` : ASK_MORE;
      return [`Agregué ${describe(added)}.`, errors, `Vas por ${money(total)}.`, offer].filter(Boolean).join(" ");
    }
    case "repeat_last_order": {
      if (!last.ok) return errors;
      const missing = last.unavailable?.map(({ name }) => name) ?? [];
      return [
        last.items?.length ? `Cargué ${describe(last.items)}. Son ${money(last.totalUsd)}.` : "",
        missing.length ? `No hay suficiente de ${missing.join(", ")}.` : "",
        ASK_MORE,
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "get_cart":
      return checkout(messages, last);
    case "confirm_order":
      return last.ok
        ? `Listo, tu pedido ${last.orderId} quedó creado por ${money(last.totalUsd)}. Gracias por llamar.`
        : errors;
    case "get_order_status":
      return last.ok ? `El pedido ${last.orderId} está ${last.status}, por ${money(last.totalUsd)}.` : errors;
    default:
      return last.products
        ? `Tengo ${last.products.slice(0, 2).map((p) => `${p.name} a ${money(p.priceUsd)}, quedan ${p.available}`).join("; ")}.`
        : errors;
  }
}

function checkout(messages: ChatMessage[], cart: ToolOutput): string {
  if (!cart.items?.length) return "Tu carrito está vacío. Dime qué productos quieres.";
  const { name, address } = customerData(messages);
  if (!name) return ASK_NAME;
  if (!address) return ASK_ADDRESS;
  return `Son ${describe(cart.items)}, total ${money(cart.totalUsd)}, para ${name} en ${address}. ${ASK_CONFIRM}`;
}

function customerData(messages: ChatMessage[]) {
  return {
    name: answerTo(messages, ASK_NAME) ?? fromPrompt(messages, CUSTOMER_NAME_LABEL),
    address: answerTo(messages, ASK_ADDRESS) ?? fromPrompt(messages, LAST_ADDRESS_LABEL),
  };
}

/** The caller's reply right after the last time a question was asked. */
function answerTo(messages: ChatMessage[], question: string): string | undefined {
  const asked = messages.findLastIndex((message) => message.role === "assistant" && message.content.includes(question));
  const answer = asked < 0 ? undefined : messages[asked + 1];
  return answer?.role === "user" ? answer.content.trim() : undefined;
}

function fromPrompt(messages: ChatMessage[], label: string): string | undefined {
  const prompt = messages[0]?.role === "system" ? messages[0].content : "";
  return prompt.split("\n").find((line) => line.includes(label))?.split(label)[1]?.trim();
}

function normalizeKeepingCommas(text: string): string {
  return text.split(",").map(normalizeText).filter(Boolean).join(", ");
}

/** "dos harina de maíz y un cafe" -> [{ name: "harina de maíz", quantity: 2 }, { name: "cafe", quantity: 1 }] */
function parseItems(text: string): { name: string; quantity: number }[] {
  return text.split(/,| y /).flatMap((part) => {
    const words = part.trim().split(" ");
    const first = words[0] ?? "";
    const quantity = NUMBERS[first] ?? (/^\d+$/.test(first) ? Number(first) : undefined);
    const name = words
      .slice(quantity === undefined ? 0 : 1)
      .join(" ")
      .replace(/^(kilos?|paquetes?|latas?|botellas?|bolsas?|unidades) de /, "")
      .replace(/ por favor$/, "");
    return name ? [{ name, quantity: quantity ?? 1 }] : [];
  });
}

function describe(items: CartItem[]): string {
  return items.map((item) => `${item.quantity} de ${item.name}`).join(", ");
}

function money(amount = 0): string {
  return `${amount.toFixed(2)} dólares`;
}
