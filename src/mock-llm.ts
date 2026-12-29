import { normalizeText } from "./catalog.ts";
import type { ChatMessage, ChatModel, ModelEvent, ToolCall } from "./llm.ts";
import { CUSTOMER_NAME_LABEL, LAST_ADDRESS_LABEL } from "./prompt.ts";
import type { Language } from "./tools.ts";

const HANDOFF = new RegExp(
  [
    String.raw`\b(human[oa]?|persona real|real person)\b`,
    String.raw`\b(hablar|comunic\w+|pas[ae]\w*) con (alguien|una persona|un agente|un operador)\b`,
    String.raw`\b(speak|talk) (to|with) (someone|somebody|a person|an agent|an operator)\b`,
  ].join("|"),
);
const LANGUAGE_NAMES = /\b(?:(ingles|english)|espanol|spanish|castellano)\b/g;

const SPANISH = {
  askName: "¿A nombre de quién va el pedido?",
  askAddress: "¿Cuál es la dirección de entrega?",
  askConfirm: "¿Confirmas el pedido?",
  askMore: "¿Algo más?",
  transferring: "Claro, te estoy transfiriendo con una persona.",
  switched: "Claro, seguimos en español.",
  help: "¿Qué te gustaría pedir?",
  welcome: "Con gusto te ayudo. Dime qué productos quieres y cuántos.",
  welcomeBack: (name: string) => `Hola, ${name}. ¿Quieres repetir tu último pedido o prefieres algo distinto?`,
  offer: (product: string) => `¿Quieres agregar también ${product}?`,
  added: (items: string) => `Agregué ${items}.`,
  runningTotal: (total: string) => `Vas por ${total}.`,
  loaded: (items: string, total: string) => `Cargué ${items}. Son ${total}.`,
  missing: (products: string) => `No hay suficiente de ${products}.`,
  emptyCart: "Tu carrito está vacío. Dime qué productos quieres.",
  summary: (items: string, total: string, name: string, address: string) =>
    `Son ${items}, total ${total}, para ${name} en ${address}.`,
  created: (id: string, total: string) => `Listo, tu pedido ${id} quedó creado por ${total}. Gracias por llamar.`,
  status: (id: string, status: string, total: string) => `El pedido ${id} está ${status}, por ${total}.`,
  found: (products: string) => `Tengo ${products}.`,
  product: (name: string, price: string, available: number) => `${name} a ${price}, quedan ${available}`,
  item: (quantity: number, name: string) => `${quantity} de ${name}`,
  money: (amount: string) => `${amount} dólares`,
  errors: (errors: string) => errors,
  numbers: {
    un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12,
  } as Record<string, number>,
  heard: {
    yes: /^(si|claro|dale|correcto|confirmo|confirmado|ok)\b/,
    offered: /agregar también (.+?)\?/,
    repeat: /\b(repetir|repite|lo mismo|lo de siempre)\b/,
    status: /\b(estado|estatus|como va)\b/,
    done: /\b(es todo|nada mas|seria todo|confirmar|listo)\b/,
    wanted: /\b(?:quiero|dame|agrega|ponme|necesito|mandame)\s+(.+)/,
    query: /\b(?:tienes|tienen|hay|cuesta|precio de|busco)\s+(.+)/,
    separator: /,| y /,
    unit: /^(kilos?|paquetes?|latas?|botellas?|bolsas?|unidades) de /,
    courtesy: / por favor$/,
  },
};

/** Product names stay in Spanish, as in the catalog. */
const ENGLISH: typeof SPANISH = {
  askName: "What name should I put on the order?",
  askAddress: "What is the delivery address?",
  askConfirm: "Do you confirm the order?",
  askMore: "Anything else?",
  transferring: "Sure, I'm transferring you to a person.",
  switched: "Sure, let's continue in English.",
  help: "What would you like to order?",
  welcome: "Happy to help. Tell me which products you want and how many.",
  welcomeBack: (name) => `Hi, ${name}. Would you like to repeat your last order or get something different?`,
  offer: (product) => `Would you also like to add ${product}?`,
  added: (items) => `I added ${items}.`,
  runningTotal: (total) => `Your total so far is ${total}.`,
  loaded: (items, total) => `I loaded ${items}. That comes to ${total}.`,
  missing: (products) => `There is not enough stock of ${products}.`,
  emptyCart: "Your cart is empty. Tell me which products you want.",
  summary: (items, total, name, address) => `That is ${items}, total ${total}, for ${name} at ${address}.`,
  created: (id, total) => `Done, your order ${id} was created for ${total}. Thanks for calling.`,
  status: (id, status, total) =>
    `Order ${id} is ${status === "Por confirmar" ? "pending confirmation" : "being processed"}, for ${total}.`,
  found: (products) => `I have ${products}.`,
  product: (name, price, available) => `${name} at ${price}, ${available} left`,
  item: (quantity, name) => `${quantity} of ${name}`,
  money: (amount) => `${amount} dollars`,
  // Tool errors arrive in Spanish, so they are not read aloud.
  errors: (errors) => (errors ? "Sorry, I couldn't complete everything you asked for." : ""),
  numbers: { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 },
  heard: {
    yes: /^(yes|yeah|yep|sure|correct|confirm|confirmed|i confirm|that s right|ok|okay)\b/,
    offered: /also like to add (.+?)\?/,
    repeat: /\b(repeat|same as|same order|same thing|the usual)\b/,
    status: /\b(status|how is my order|where is my order)\b/,
    done: /\b(that s (all|it)|that is all|that ll be all|that will be all|nothing else|no more|confirm|check ?out|i m done)\b/,
    wanted: /\b(?:want|give me|add|need|i d like|i would like|i ll have|send me)\s+(?:to (?:add|order|buy|get)\s+)?(.+)/,
    query: /\b(?:do you have|is there|are there|how much (?:is|are|does|for)|price of|looking for)\s+(?:(?:any|some|the)\s+)?(.+?)(?: cost| please)?$/,
    separator: /,| and /,
    unit: /^(kilos?|packs?|packages?|cans?|bottles?|bags?|units?) of /,
    courtesy: / please$/,
  },
};

type Phrases = typeof SPANISH;
const PHRASES: Record<Language, Phrases> = { "es-MX": SPANISH, "en-US": ENGLISH };

/** Questions whose answer is stored, so a language switch has to ask them again. */
type Question = "askName" | "askAddress" | "askConfirm";
const QUESTIONS: Question[] = ["askName", "askAddress", "askConfirm"];

type Calls = [tool: string, args: object][];
type Step = string | Calls | { say: string; calls: Calls };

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
  confirmationToken?: string;
  customerName?: string;
  deliveryAddress?: string;
  orderId?: string;
  status?: string;
  language?: Language;
}

/**
 * Offline model for tests and demos. It keeps no state: each reply is decided
 * from the conversation, exactly like a real model.
 */
export class MockLlm implements ChatModel {
  async *stream(messages: ChatMessage[], _tools: unknown, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    signal.throwIfAborted();
    const step = nextStep(messages);
    const { say, calls } =
      typeof step === "string" ? { say: step, calls: undefined } : Array.isArray(step) ? { say: "", calls: step } : step;
    for (const text of say.match(/\S+\s*/g) ?? []) {
      signal.throwIfAborted();
      yield { type: "text", text };
    }
    if (!calls) return;
    yield {
      type: "tool_calls",
      calls: calls.map(([name, args]): ToolCall => ({
        id: `mock_${crypto.randomUUID()}`,
        name,
        arguments: JSON.stringify(args),
      })),
    };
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
  const language = activeLanguage(messages);
  const phrases = PHRASES[language];
  const { heard } = phrases;

  // Before anything else, so these requests are never taken as a name or an address.
  if (HANDOFF.test(text)) return { say: phrases.transferring, calls: [["transfer_to_human", {}]] };
  const requested = requestedLanguage(said, language);
  if (requested) return [["set_language", { language: requested }]];

  const asked = messages.findLast((message) => message.role === "assistant")?.content ?? "";
  const pending = pendingQuestion(asked);
  const yes = heard.yes.test(text);

  if (pending === "askName") return answerTo(messages, "askAddress") ? [["get_cart", {}]] : phrases.askAddress;
  if (pending === "askAddress") return [["get_cart", {}]];
  if (pending === "askConfirm" && yes) {
    const token = lastConfirmationToken(messages);
    return [["confirm_order", { confirmation_token: token ?? "", customer_confirmed: true }]];
  }
  const suggested = heard.offered.exec(asked)?.[1];
  if (suggested && yes) return [["add_to_cart", { name: suggested, quantity: 1 }]];

  if (heard.repeat.test(text)) return [["repeat_last_order", {}]];
  if (heard.status.test(text)) {
    const id = /\d{4,}/.exec(text)?.[0];
    return [["get_order_status", id ? { order_id: id } : {}]];
  }
  if (heard.done.test(text)) return [["get_cart", {}]];
  const wanted = heard.wanted.exec(normalizeKeepingCommas(said))?.[1];
  if (wanted) return parseItems(wanted, phrases).map((item) => ["add_to_cart", item]);
  const query = heard.query.exec(text)?.[1];
  if (query) return [["search_products", { query }]];

  const name = fromPrompt(messages, CUSTOMER_NAME_LABEL);
  return name ? phrases.welcomeBack(name) : phrases.welcome;
}

function afterTools(messages: ChatMessage[], turn: ChatMessage[]): Step {
  const phrases = PHRASES[activeLanguage(messages)];
  const names = turn.flatMap((message) => (message.role === "assistant" ? (message.toolCalls ?? []) : []));
  const outputs = turn.flatMap(toolOutput);
  const last = outputs.at(-1);
  if (!last) return phrases.askMore;
  const errors = phrases.errors(outputs.flatMap((output) => output.error ?? []).join(" "));
  const money = (amount = 0) => phrases.money(amount.toFixed(2));
  const describe = (items: CartItem[]) => items.map((item) => phrases.item(item.quantity, item.name)).join(", ");

  switch (names.at(-1)?.name) {
    case "set_language": {
      const before = messages.slice(0, -turn.length);
      const pending = pendingQuestion(before.findLast((message) => message.role === "assistant")?.content ?? "");
      return last.ok ? `${phrases.switched} ${pending ? phrases[pending] : phrases.help}` : errors;
    }
    case "add_to_cart":
      return outputs.some((output) => output.ok) ? [["get_affinity_suggestions", {}]] : errors;
    case "get_affinity_suggestions": {
      const added = outputs.flatMap((output) => output.added ?? []);
      const total = outputs.findLast((output) => output.totalUsd !== undefined)?.totalUsd;
      const suggestion = last.suggestions?.[0];
      const offer = suggestion ? phrases.offer(suggestion.name) : phrases.askMore;
      return [phrases.added(describe(added)), errors, phrases.runningTotal(money(total)), offer].filter(Boolean).join(" ");
    }
    case "repeat_last_order": {
      if (!last.ok) return errors;
      const missing = last.unavailable?.map(({ name }) => name) ?? [];
      return [
        last.items?.length ? phrases.loaded(describe(last.items), money(last.totalUsd)) : "",
        missing.length ? phrases.missing(missing.join(", ")) : "",
        phrases.askMore,
      ]
        .filter(Boolean)
        .join(" ");
    }
    case "get_cart": {
      if (!last.items?.length) return phrases.emptyCart;
      const { name, address } = customerData(messages);
      if (!name) return phrases.askName;
      if (!address) return phrases.askAddress;
      return [["prepare_order", { customer_name: name, delivery_address: address }]];
    }
    case "prepare_order":
      return last.ok
        ? `${phrases.summary(describe(last.items ?? []), money(last.totalUsd), last.customerName ?? "", last.deliveryAddress ?? "")} ${phrases.askConfirm}`
        : errors;
    case "confirm_order":
      return last.ok ? phrases.created(last.orderId ?? "", money(last.totalUsd)) : errors;
    case "get_order_status":
      return last.ok ? phrases.status(last.orderId ?? "", last.status ?? "", money(last.totalUsd)) : errors;
    default:
      return last.products
        ? phrases.found(last.products.slice(0, 2).map((p) => phrases.product(p.name, money(p.priceUsd), p.available)).join("; "))
        : errors;
  }
}

function toolOutput(message: ChatMessage): ToolOutput[] {
  return message.role === "tool" ? [JSON.parse(message.content) as ToolOutput] : [];
}

function lastConfirmationToken(messages: ChatMessage[]): string | undefined {
  return messages.flatMap(toolOutput).findLast(({ ok, confirmationToken }) => ok && confirmationToken)?.confirmationToken;
}

/** Set by the last successful set_language; only that tool returns a language. */
function activeLanguage(messages: ChatMessage[]): Language {
  return messages.flatMap(toolOutput).findLast(({ ok, language }) => ok && language)?.language ?? "es-MX";
}

/** Language the caller asks for, when it is not the active one. The last one mentioned wins. */
function requestedLanguage(said: string, active: Language): Language | undefined {
  const mentioned = [...normalizeText(said).matchAll(LANGUAGE_NAMES)].at(-1);
  if (!mentioned) return undefined;
  const language = mentioned[1] ? "en-US" : "es-MX";
  return language === active ? undefined : language;
}

function pendingQuestion(reply: string): Question | undefined {
  return QUESTIONS.find((question) => asks(reply, question));
}

function asks(reply: string, question: Question): boolean {
  return Object.values(PHRASES).some((phrases) => reply.includes(phrases[question]));
}

function customerData(messages: ChatMessage[]) {
  return {
    name: answerTo(messages, "askName") ?? fromPrompt(messages, CUSTOMER_NAME_LABEL),
    address: answerTo(messages, "askAddress") ?? fromPrompt(messages, LAST_ADDRESS_LABEL),
  };
}

/** The caller's reply right after the last time a question was asked, in either language. */
function answerTo(messages: ChatMessage[], question: Question): string | undefined {
  const asked = messages.findLastIndex((message) => message.role === "assistant" && asks(message.content, question));
  const answer = asked < 0 ? undefined : messages[asked + 1];
  if (answer?.role !== "user") return undefined;
  // An interrupted switch may leave the language request right after the question.
  return requestedLanguage(answer.content, activeLanguage(messages.slice(0, asked))) ? undefined : answer.content.trim();
}

function fromPrompt(messages: ChatMessage[], label: string): string | undefined {
  const prompt = messages[0]?.role === "system" ? messages[0].content : "";
  return prompt.split("\n").find((line) => line.includes(label))?.split(label)[1]?.trim();
}

function normalizeKeepingCommas(text: string): string {
  return text.split(",").map(normalizeText).filter(Boolean).join(", ");
}

/** "dos harina de maíz y un cafe" -> [{ name: "harina de maíz", quantity: 2 }, { name: "cafe", quantity: 1 }] */
function parseItems(text: string, { numbers, heard }: Phrases): { name: string; quantity: number }[] {
  return text.split(heard.separator).flatMap((part) => {
    const words = part.trim().split(" ");
    const first = words[0] ?? "";
    const quantity = numbers[first] ?? (/^\d+$/.test(first) ? Number(first) : undefined);
    const name = words
      .slice(quantity === undefined ? 0 : 1)
      .join(" ")
      .replace(heard.unit, "")
      .replace(heard.courtesy, "");
    return name ? [{ name, quantity: quantity ?? 1 }] : [];
  });
}
