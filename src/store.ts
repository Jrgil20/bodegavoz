import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import type { Catalog } from "./catalog.ts";
import { lineTotal, sumUsd } from "./money.ts";

const customerSchema = z.object({
  phone: z.string(),
  name: z.string(),
  address: z.string(),
  orderIds: z.array(z.string()),
  createdAt: z.string(),
  lastCallAt: z.string(),
});

const orderSchema = z.object({
  id: z.string(),
  customerPhone: z.string(),
  customerName: z.string(),
  deliveryAddress: z.string(),
  notes: z.string().optional(),
  items: z.array(
    z.object({
      productId: z.string(),
      name: z.string(),
      unitPriceUsd: z.number(),
      quantity: z.number().int().positive(),
      lineTotalUsd: z.number(),
    }),
  ),
  totalUsd: z.number(),
  status: z.literal("Por confirmar"),
  createdAt: z.string(),
  smsStatus: z.enum(["pending", "sent", "simulated", "failed"]),
});

const stateSchema = z.object({
  nextOrderNumber: z.number().int(),
  customers: z.record(z.string(), customerSchema),
  orders: z.array(orderSchema),
  /** Units set aside by orders. Current stock = catalog stock - reserved. */
  reserved: z.record(z.string(), z.number().int().min(0)),
});

type State = z.infer<typeof stateSchema>;
export type Customer = Readonly<z.infer<typeof customerSchema>>;
export type Order = Readonly<z.infer<typeof orderSchema>>;
export type SmsStatus = Order["smsStatus"];

export interface NewOrder {
  customerPhone: string;
  customerName: string;
  deliveryAddress: string;
  notes?: string | undefined;
  items: { productId: string; quantity: number }[];
}

/** A rejected order whose message is safe to read back to the caller. */
export class OrderError extends Error {}

export class Store {
  readonly #file: string;
  readonly #catalog: Catalog;
  readonly #now: () => Date;
  #state: State;

  constructor(file: string, catalog: Catalog, now: () => Date = () => new Date()) {
    this.#file = file;
    this.#catalog = catalog;
    this.#now = now;
    this.#state = readState(file);
  }

  getCustomer(phone: string): Customer | undefined {
    return this.#state.customers[phone];
  }

  /** Records the call of a known customer. New callers get a record when they order. */
  identifyCustomer(phone: string): Customer | undefined {
    if (!this.getCustomer(phone)) return undefined;
    this.#commit((state) => {
      state.customers[phone]!.lastCallAt = this.#now().toISOString();
    });
    return this.getCustomer(phone);
  }

  upsertCustomer(phone: string, details: { name: string; address: string }): Customer {
    return this.#commit((state) => this.#upsert(state, phone, details));
  }

  availableStock(productId: string): number {
    return stockIn(this.#state, this.#catalog, productId);
  }

  /** Freezes prices, sets stock aside and saves everything in a single write. */
  createOrder(input: NewOrder): Order {
    return this.#commit((state) => {
      if (input.items.length === 0) throw new OrderError("El pedido no tiene productos.");
      const items = input.items.map(({ productId, quantity }) => {
        const product = this.#catalog.get(productId);
        if (!product) throw new OrderError(`El producto ${productId} no existe en el catálogo.`);
        if (!Number.isInteger(quantity) || quantity < 1) {
          throw new OrderError(`La cantidad de ${product.name} no es válida.`);
        }
        const available = stockIn(state, this.#catalog, productId);
        if (quantity > available) {
          throw new OrderError(`No hay suficiente ${product.name}: pediste ${quantity} y quedan ${available}.`);
        }
        state.reserved[productId] = (state.reserved[productId] ?? 0) + quantity;
        return {
          productId,
          name: product.name,
          unitPriceUsd: product.priceUsd,
          quantity,
          lineTotalUsd: lineTotal(product.priceUsd, quantity),
        };
      });

      const order: Order = {
        id: `BV-${state.nextOrderNumber++}`,
        customerPhone: input.customerPhone,
        customerName: input.customerName,
        deliveryAddress: input.deliveryAddress,
        ...(input.notes ? { notes: input.notes } : {}),
        items,
        totalUsd: sumUsd(items.map((item) => item.lineTotalUsd)),
        status: "Por confirmar",
        createdAt: this.#now().toISOString(),
        smsStatus: "pending",
      };
      state.orders.push(order);
      this.#upsert(state, order.customerPhone, {
        name: order.customerName,
        address: order.deliveryAddress,
      }).orderIds.push(order.id);
      return order;
    });
  }

  setSmsStatus(orderId: string, smsStatus: SmsStatus): void {
    this.#commit((state) => {
      const order = state.orders.find(({ id }) => id === orderId);
      if (order) order.smsStatus = smsStatus;
    });
  }

  getOrder(id: string): Order | undefined {
    return this.#state.orders.find((order) => order.id === id);
  }

  /** Oldest first. */
  findOrdersByPhone(phone: string): Order[] {
    return this.#state.orders.filter((order) => order.customerPhone === phone);
  }

  getLastOrder(phone: string): Order | undefined {
    return this.findOrdersByPhone(phone).at(-1);
  }

  /** Newest first. */
  listOrders(): Order[] {
    return this.#state.orders.toReversed();
  }

  stats(): { customers: number; orders: number; totalUsd: number } {
    const { customers, orders } = this.#state;
    return {
      customers: Object.keys(customers).length,
      orders: orders.length,
      totalUsd: sumUsd(orders.map((order) => order.totalUsd)),
    };
  }

  #upsert(state: State, phone: string, { name, address }: { name: string; address: string }) {
    const now = this.#now().toISOString();
    const customer = state.customers[phone] ?? { phone, name, address, orderIds: [], createdAt: now, lastCallAt: now };
    Object.assign(customer, { name, address, lastCallAt: now });
    state.customers[phone] = customer;
    return customer;
  }

  /** Applies a change to a copy and swaps it in only after it is safely on disk. */
  #commit<T>(change: (state: State) => T): T {
    const next = structuredClone(this.#state);
    const result = change(next);
    writeAtomically(this.#file, JSON.stringify(next, null, 2));
    this.#state = next;
    return result;
  }
}

function stockIn(state: State, catalog: Catalog, productId: string): number {
  return Math.max(0, (catalog.get(productId)?.stock ?? 0) - (state.reserved[productId] ?? 0));
}

function readState(file: string): State {
  if (!existsSync(file)) return { nextOrderNumber: 1001, customers: {}, orders: [], reserved: {} };
  try {
    return stateSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (cause) {
    throw new Error(`El archivo de estado ${file} está dañado; revísalo o bórralo antes de iniciar.`, { cause });
  }
}

function writeAtomically(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, content, { flush: true });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}
