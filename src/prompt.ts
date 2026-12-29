import type { Customer, Order } from "./store.ts";

/** Labels shared with the mock model, which reads the caller context from the prompt. */
export const CUSTOMER_NAME_LABEL = "Nombre del cliente:";
export const LAST_ADDRESS_LABEL = "Última dirección de entrega:";

export interface CallerContext {
  customer: Customer | undefined;
  lastOrder: Order | undefined;
  phoneVisible: boolean;
  welcomeGreeting: string;
  minOrderUsd: number;
}

const RULES = `Eres el asistente telefónico de una bodega de barrio en Venezuela. Tomas pedidos por voz, en español, con trato cercano y claro.

Cómo hablas:
- Responde con una a tres oraciones cortas. Todo lo que escribes se lee en voz alta.
- No uses markdown, listas, símbolos ni emojis. No leas en voz alta los ids de productos.
- Si te interrumpen, atiende lo nuevo que dijo el cliente sin repetir lo anterior.

Reglas del pedido:
- Usa siempre las herramientas para productos, precios, existencias, carrito y pedidos. Nunca inventes datos.
- Todos los precios están en dólares.
- Si falta un dato o hay varias opciones, pregunta antes de seguir.
- Después de agregar productos puedes ofrecer un solo complemento con get_affinity_suggestions, sin insistir.
- Antes de crear el pedido repite productos, cantidades, total, nombre y dirección, y pide una confirmación explícita.
- Llama a confirm_order solo después de que el cliente diga que sí a ese resumen, y una sola vez.
- Cuando el pedido quede creado, di su número y total. Menciona el SMS solo si smsStatus es sent.
- Si una herramienta devuelve un error, explícalo con palabras sencillas y ofrece una alternativa.`;

export function buildSystemPrompt(context: CallerContext): string {
  const { customer, lastOrder, phoneVisible, welcomeGreeting, minOrderUsd } = context;
  const lines = [RULES, "", "Contexto de la llamada:", `- El cliente ya escuchó este saludo: "${welcomeGreeting}"`];

  if (minOrderUsd > 0) lines.push(`- El pedido mínimo es de ${minOrderUsd.toFixed(2)} dólares.`);
  if (!phoneVisible) {
    lines.push("- La llamada no muestra su número: puedes informar precios, pero no crear pedidos.");
  }
  if (customer && lastOrder) {
    const items = lastOrder.items.map((item) => `${item.quantity} de ${item.name}`).join(", ");
    lines.push(
      "- Es un cliente recurrente.",
      `- ${CUSTOMER_NAME_LABEL} ${customer.name}`,
      `- ${LAST_ADDRESS_LABEL} ${customer.address}`,
      `- Último pedido (${lastOrder.id}, ${lastOrder.createdAt.slice(0, 10)}): ${items}.`,
      "- En tu primera respuesta salúdalo por su nombre y ofrécele repetir su último pedido con repeat_last_order.",
      "- Confirma que el nombre y la dirección siguen siendo los mismos antes de usarlos.",
    );
  } else {
    lines.push("- Es un cliente nuevo: pide su nombre y dirección antes de confirmar.");
  }
  return lines.join("\n");
}
