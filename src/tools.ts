import { randomBytes } from "node:crypto";
import { z } from "zod";
import { AFFINITY } from "./affinity.ts";
import type { Catalog, Product } from "./catalog.ts";
import type { ToolDefinition } from "./llm.ts";
import { lineTotal, sumUsd } from "./money.ts";
import { normalizePhone } from "./phone.ts";
import type { SmsResult } from "./sms.ts";
import { type Order, OrderError, type Store } from "./store.ts";

z.config(z.locales.es());

const MAX_SUGGESTIONS = 3;
const DEFAULT_HANDOFF_REASON = "El cliente pidió hablar con una persona.";

/** Languages the agent can speak; the TwiML must declare every one of them. */
const LANGUAGES = ["es-MX", "en-US"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Closest supported language for a configured code such as es-ES or en-GB. */
export function toLanguage(code: string): Language {
  return /^en\b/i.test(code) ? "en-US" : "es-MX";
}

const requiredText = (missing: string, max: number) =>
  z.string({ error: missing }).trim().min(1, missing).max(max);

const schemas = {
  search_products: z.object({
    query: z.string().trim().min(1).max(100).describe("Nombre o apodo del producto, por ejemplo: harina de maíz"),
    limit: z.number().int().min(1).max(10).optional().describe("Máximo de resultados, 5 por defecto"),
  }),
  get_cart: z.object({}),
  add_to_cart: z.object({
    product_id: z.string().optional().describe("Id exacto devuelto por search_products"),
    name: z.string().max(100).optional().describe("Nombre del producto si no tienes el id"),
    quantity: z.number().int().min(1).max(999).describe("Unidades que se suman al carrito"),
  }),
  update_cart_item: z.object({
    product_id: z.string().describe("Id del producto que ya está en el carrito"),
    quantity: z.number().int().min(0).max(999).describe("Cantidad final; 0 elimina el producto"),
  }),
  get_affinity_suggestions: z.object({}),
  repeat_last_order: z.object({}),
  prepare_order: z.object({
    customer_name: requiredText("Falta el nombre del cliente; pídeselo.", 80),
    delivery_address: requiredText("Falta la dirección de entrega; pídesela.", 200),
    notes: z.string().trim().max(200).optional().describe("Indicaciones para la entrega"),
  }),
  confirm_order: z.object({
    confirmation_token: requiredText(
      "Falta confirmation_token; llama primero a prepare_order, lee el resumen y espera la confirmación del cliente.",
      64,
    ).describe("Token devuelto por prepare_order para el resumen que el cliente confirmó"),
    customer_confirmed: z
      .literal(true, { error: "El cliente debe confirmar el resumen explícitamente (customer_confirmed: true)." })
      .describe("Debe ser true solo después de que el cliente acepte el resumen explícitamente"),
  }),
  get_order_status: z.object({
    order_id: z.string().optional().describe("Número de pedido, por ejemplo BV-1001"),
    phone: z.string().optional().describe("Teléfono del cliente; si se omite se usa el de la llamada"),
  }),
  transfer_to_human: z.object({
    reason: z.string().trim().max(200).optional().describe("Motivo breve en español, sin datos personales"),
  }),
  set_language: z.object({
    language: z
      .enum(LANGUAGES, { error: "Idioma no disponible; usa es-MX o en-US." })
      .describe("es-MX para español, en-US para inglés"),
  }),
};

type ToolName = keyof typeof schemas;
type Args<N extends ToolName> = z.infer<(typeof schemas)[N]>;

const descriptions: Record<ToolName, string> = {
  search_products: "Busca productos del catálogo por nombre o apodo. Devuelve precio en USD y existencias actuales.",
  get_cart: "Devuelve el carrito de esta llamada con cantidades, precios y total.",
  add_to_cart: "Suma unidades de un producto al carrito. Indica product_id o name.",
  update_cart_item: "Cambia la cantidad de un producto del carrito; con 0 lo elimina.",
  get_affinity_suggestions: "Sugiere complementos disponibles según lo que hay en el carrito.",
  repeat_last_order: "Carga en el carrito el último pedido del cliente que llama, con precios y existencias actuales.",
  prepare_order:
    "Valida existencias, pedido mínimo y datos de entrega, y devuelve el resumen y un confirmation_token. Úsala antes de confirm_order, lee el resumen al cliente y espera su confirmación en el siguiente turno.",
  confirm_order:
    "Crea el pedido definitivo usando el confirmation_token de prepare_order. Solo funciona en un turno posterior a prepare_order, después de que el cliente acepte el resumen de forma explícita.",
  get_order_status: "Consulta estado, total y fecha de un pedido por número o por teléfono.",
  transfer_to_human:
    "Transfiere la llamada a una persona y termina tu participación. Úsala cuando el cliente pida hablar con una persona.",
  set_language: "Cambia el idioma de la voz y de la transcripción. Úsala antes de responder en el otro idioma.",
};

export const toolDefinitions: ToolDefinition[] = (Object.keys(schemas) as ToolName[]).map((name) => {
  const { $schema: _, ...parameters } = z.toJSONSchema(schemas[name], { io: "input" });
  return { name, description: descriptions[name], parameters };
});

export type ToolResult = { ok: true; [key: string]: unknown } | { ok: false; error: string };

/** A business rule failure whose message goes back to the model. */
class ToolError extends Error {}

interface PendingConfirmation {
  token: string;
  turn: number;
  cartVersion: number;
  customerName: string;
  deliveryAddress: string;
  notes?: string;
}

export interface OrderToolsOptions {
  catalog: Catalog;
  store: Store;
  /** Normalized caller number, or undefined when the call hides it. */
  phone: string | undefined;
  sendSms: (to: string, order: Order) => Promise<SmsResult>;
  minOrderUsd?: number;
  onOrderCreated?: (order: Order, sms: SmsResult) => void;
  /** Language the call starts in, es-MX by default. */
  language?: Language;
  onLanguageChanged?: (language: Language) => void;
}

/** Tools and cart of a single call. */
export class OrderTools {
  readonly #options: OrderToolsOptions;
  readonly #cart = new Map<string, number>();
  #confirmed: Order | undefined;
  #pending: PendingConfirmation | undefined;
  #turn = 0;
  #cartVersion = 0;
  #language: Language;

  constructor(options: OrderToolsOptions) {
    this.#options = options;
    this.#language = options.language ?? "es-MX";
  }

  /** Language the caller is being served in. */
  get language(): Language {
    return this.#language;
  }

  /** Marks the start of a new caller utterance so confirm_order can enforce a cross-turn confirmation. */
  advanceTurn(): void {
    this.#turn += 1;
  }

  /** Runs a tool requested by the model. Every failure is returned, never thrown. */
  async execute(name: string, rawArguments: string): Promise<ToolResult> {
    if (!Object.hasOwn(schemas, name)) return { ok: false, error: `La herramienta ${name} no existe.` };
    try {
      return { ok: true, ...(await this.#run(name as ToolName, parseArguments(rawArguments))) };
    } catch (error) {
      if (error instanceof z.ZodError) {
        const issues = error.issues.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message));
        return { ok: false, error: `Datos inválidos. ${issues.join(" ")}` };
      }
      if (error instanceof ToolError || error instanceof OrderError) return { ok: false, error: error.message };
      return { ok: false, error: "Hubo un problema interno al procesar la solicitud. Intenta de nuevo." };
    }
  }

  #run(name: ToolName, args: unknown): object | Promise<object> {
    switch (name) {
      case "search_products":
        return this.#search(schemas[name].parse(args));
      case "get_cart":
        return this.#cartView();
      case "add_to_cart":
        return this.#add(schemas[name].parse(args));
      case "update_cart_item":
        return this.#update(schemas[name].parse(args));
      case "get_affinity_suggestions":
        return this.#suggest();
      case "repeat_last_order":
        return this.#repeatLastOrder();
      case "prepare_order":
        return this.#prepare(schemas[name].parse(args));
      case "confirm_order":
        return this.#confirm(schemas[name].parse(args));
      case "get_order_status":
        return this.#status(schemas[name].parse(args));
      case "transfer_to_human":
        return { reason: schemas[name].parse(args).reason || DEFAULT_HANDOFF_REASON };
      case "set_language":
        return this.#setLanguage(schemas[name].parse(args));
    }
  }

  #markCartChanged(): void {
    this.#cartVersion += 1;
    this.#pending = undefined;
  }

  #search({ query, limit }: Args<"search_products">) {
    const products = this.#options.catalog.search(query, limit);
    if (products.length === 0) throw new ToolError(`No encontré "${query}" en el catálogo.`);
    return { products: products.map((product) => this.#productView(product)) };
  }

  #add({ product_id, name, quantity }: Args<"add_to_cart">) {
    const product = this.#findProduct(product_id, name);
    this.#setQuantity(product, (this.#cart.get(product.id) ?? 0) + quantity);
    this.#markCartChanged();
    return { added: { productId: product.id, name: product.name, quantity }, ...this.#cartView() };
  }

  #update({ product_id, quantity }: Args<"update_cart_item">) {
    const product = this.#options.catalog.get(product_id);
    if (!product || !this.#cart.has(product_id)) throw new ToolError("Ese producto no está en el carrito.");
    if (quantity === 0) this.#cart.delete(product_id);
    else this.#setQuantity(product, quantity);
    this.#markCartChanged();
    return this.#cartView();
  }

  #suggest() {
    const { catalog } = this.#options;
    const ids = new Set([...this.#cart.keys()].flatMap((id) => AFFINITY[id] ?? []));
    const suggestions = [...ids]
      .filter((id) => !this.#cart.has(id) && this.#remaining(id) > 0)
      .flatMap((id) => catalog.get(id) ?? [])
      .slice(0, MAX_SUGGESTIONS);
    return { suggestions: suggestions.map((product) => this.#productView(product)) };
  }

  #repeatLastOrder() {
    const { catalog, store, phone } = this.#options;
    const last = phone && store.getLastOrder(phone);
    if (!last) throw new ToolError("Este cliente no tiene pedidos anteriores.");

    const unavailable: { name: string; requested: number; available: number }[] = [];
    for (const { productId, name, quantity } of last.items) {
      const available = store.availableStock(productId);
      if (catalog.get(productId) && quantity <= available) this.#cart.set(productId, quantity);
      else unavailable.push({ name, requested: quantity, available });
    }
    this.#markCartChanged();
    return { repeatedOrderId: last.id, unavailable, ...this.#cartView() };
  }

  #prepare({ customer_name, delivery_address, notes }: Args<"prepare_order">) {
    const { catalog, store, phone, minOrderUsd = 0 } = this.#options;
    if (this.#cart.size === 0) {
      throw new ToolError(
        this.#confirmed
          ? `El pedido ${this.#confirmed.id} ya fue creado y el carrito está vacío. No lo confirmes otra vez.`
          : "El carrito está vacío; agrega productos antes de confirmar.",
      );
    }
    if (!phone) {
      throw new ToolError("La llamada no muestra un número de teléfono. Pide al cliente que llame con su número visible.");
    }
    for (const [productId, quantity] of this.#cart) {
      const product = catalog.get(productId);
      const available = store.availableStock(productId);
      if (!product || quantity > available) {
        const label = product?.name ?? productId;
        throw new ToolError(
          available === 0
            ? `${label} está agotado.`
            : `No hay suficiente ${label}: pediste ${quantity} y solo quedan ${available}.`,
        );
      }
    }
    const cart = this.#cartView();
    const missing = missingForMinimum(cart.totalUsd, minOrderUsd);
    if (missing > 0) {
      throw new ToolError(`El pedido mínimo es de ${minOrderUsd.toFixed(2)} USD; faltan ${missing.toFixed(2)} USD.`);
    }

    const customerName = customer_name.replace(/\s+/g, " ");
    const deliveryAddress = delivery_address.replace(/\s+/g, " ");
    const token = randomBytes(4).toString("hex");
    this.#pending = {
      token,
      turn: this.#turn,
      cartVersion: this.#cartVersion,
      customerName,
      deliveryAddress,
      ...(notes ? { notes } : {}),
    };
    return {
      confirmationToken: token,
      customerName,
      deliveryAddress,
      ...(notes ? { notes } : {}),
      ...cart,
      message: "Lee este resumen al cliente y espera su confirmación explícita en el siguiente turno antes de llamar a confirm_order.",
    };
  }

  async #confirm({ confirmation_token }: Args<"confirm_order">) {
    const { store, phone, sendSms, minOrderUsd = 0, onOrderCreated } = this.#options;
    if (this.#cart.size === 0) {
      throw new ToolError(
        this.#confirmed
          ? `El pedido ${this.#confirmed.id} ya fue creado y el carrito está vacío. No lo confirmes otra vez.`
          : "El carrito está vacío; agrega productos antes de confirmar.",
      );
    }
    if (!phone) {
      throw new ToolError("La llamada no muestra un número de teléfono. Pide al cliente que llame con su número visible.");
    }
    const pending = this.#pending;
    if (!pending) {
      throw new ToolError(
        "Primero llama a prepare_order con el nombre y la dirección, lee el resumen al cliente y espera su confirmación en el siguiente turno.",
      );
    }
    if (pending.cartVersion !== this.#cartVersion) {
      this.#pending = undefined;
      throw new ToolError(
        "El carrito cambió después del resumen. Llama de nuevo a prepare_order, lee el nuevo resumen y pide confirmación.",
      );
    }
    if (pending.token !== confirmation_token) {
      throw new ToolError(
        "El confirmation_token no coincide con el último resumen preparado. Usa el token de prepare_order o prepara un resumen nuevo.",
      );
    }
    if (this.#turn <= pending.turn) {
      throw new ToolError(
        "Todavía no has recibido la confirmación del cliente. Lee el resumen del pedido en voz alta y espera su respuesta en el siguiente turno antes de llamar a confirm_order.",
      );
    }
    const missing = missingForMinimum(this.#cartView().totalUsd, minOrderUsd);
    if (missing > 0) {
      throw new ToolError(`El pedido mínimo es de ${minOrderUsd.toFixed(2)} USD; faltan ${missing.toFixed(2)} USD.`);
    }

    const order = store.createOrder({
      customerPhone: phone,
      customerName: pending.customerName,
      deliveryAddress: pending.deliveryAddress,
      notes: pending.notes,
      items: [...this.#cart].map(([productId, quantity]) => ({ productId, quantity })),
    });
    // Cleared before awaiting the SMS so an overlapping confirmation cannot duplicate the order.
    this.#cart.clear();
    this.#pending = undefined;
    this.#confirmed = order;

    const sms = await sendSms(phone, order);
    onOrderCreated?.(order, sms);
    store.setSmsStatus(order.id, sms.status);
    return {
      orderId: order.id,
      status: order.status,
      totalUsd: order.totalUsd,
      items: order.items.map(({ name, quantity }) => ({ name, quantity })),
      smsStatus: sms.status,
    };
  }

  #status({ order_id, phone }: Args<"get_order_status">) {
    const { store } = this.#options;
    if (order_id) {
      // Speech may arrive as "BV 1001", "bv1001" or just "1001".
      const order = store.getOrder(`BV-${order_id.replace(/\D/g, "")}`);
      if (!order) throw new ToolError(`No existe ningún pedido con el número ${order_id}.`);
      return statusView(order);
    }
    const lookup = phone ? normalizePhone(phone) : this.#options.phone;
    const order = lookup && store.getLastOrder(lookup);
    if (!order) throw new ToolError("No hay pedidos registrados con ese teléfono.");
    return statusView(order);
  }

  #setLanguage({ language }: Args<"set_language">) {
    this.#language = language;
    this.#options.onLanguageChanged?.(language);
    return { language, message: language === "en-US" ? "Continúa en inglés." : "Continúa en español." };
  }

  #findProduct(id: string | undefined, name: string | undefined): Product {
    const byId = id ? this.#options.catalog.get(id) : undefined;
    if (byId) return byId;
    if (!name) {
      throw new ToolError(id ? `No existe el producto ${id}; búscalo primero.` : "Indica qué producto quieres agregar.");
    }
    const match = this.#options.catalog.resolve(name);
    if (match.kind === "found") return match.product;
    if (match.kind === "none") throw new ToolError(`No encontré "${name}" en el catálogo.`);
    const options = match.options.map((option) => `${option.name} (${option.id})`).join(", ");
    throw new ToolError(`"${name}" no es preciso. Pregunta cuál prefiere: ${options}.`);
  }

  #setQuantity(product: Product, quantity: number): void {
    const available = this.#options.store.availableStock(product.id);
    if (quantity > available) {
      throw new ToolError(
        available === 0
          ? `${product.name} está agotado.`
          : `No hay suficiente ${product.name}: el carrito quedaría con ${quantity} y solo hay ${available}.`,
      );
    }
    this.#cart.set(product.id, quantity);
  }

  /** Units still free after what this call already holds. */
  #remaining(productId: string): number {
    return Math.max(0, this.#options.store.availableStock(productId) - (this.#cart.get(productId) ?? 0));
  }

  #productView({ id, name, priceUsd, unit }: Product) {
    return { productId: id, name, priceUsd, unit, available: this.#remaining(id) };
  }

  #cartView() {
    const items = [...this.#cart].flatMap(([id, quantity]) => {
      const product = this.#options.catalog.get(id);
      if (!product) return [];
      const lineTotalUsd = lineTotal(product.priceUsd, quantity);
      return [{ ...this.#productView(product), quantity, lineTotalUsd }];
    });
    const totalUsd = sumUsd(items.map((item) => item.lineTotalUsd));
    const missing = missingForMinimum(totalUsd, this.#options.minOrderUsd ?? 0);
    return { items, totalUsd, ...(missing > 0 ? { missingForMinimumUsd: missing } : {}) };
  }
}

/** Amount still needed to reach the minimum order; 0 when reached or disabled. */
export function missingForMinimum(totalUsd: number, minOrderUsd: number): number {
  return Math.max(0, sumUsd([minOrderUsd, -totalUsd]));
}

function statusView({ id, status, totalUsd, createdAt }: Order) {
  return { orderId: id, status, totalUsd, createdAt };
}

function parseArguments(raw: string): unknown {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "{}");
  } catch {
    throw new ToolError("Los argumentos de la herramienta no son JSON válido.");
  }
  if (typeof parsed !== "object" || parsed === null) return parsed;
  // Some models send null for optional fields they mean to omit.
  return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== null));
}
