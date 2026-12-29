import type { TwilioCredentials } from "./config.ts";
import type { Order } from "./store.ts";

const TIMEOUT_MS = 4000;

export interface SmsResult {
  sent: boolean;
  status: "sent" | "simulated" | "failed";
  error?: string;
}

export interface SmsOptions {
  credentials: TwilioCredentials | undefined;
  fetch?: typeof fetch;
}

/** Never throws: an SMS problem must not undo an order that is already saved. */
export async function sendOrderSms(to: string, order: Order, options: SmsOptions): Promise<SmsResult> {
  const { credentials, fetch: send = fetch } = options;
  if (!credentials) return { sent: false, status: "simulated" };

  const { accountSid, authToken, fromNumber } = credentials;
  try {
    const response = await send(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}` },
        body: new URLSearchParams({ To: to, From: fromNumber, Body: orderSmsBody(order) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (response.ok) return { sent: true, status: "sent" };
    return { sent: false, status: "failed", error: `Twilio respondió HTTP ${response.status}` };
  } catch (error) {
    return { sent: false, status: "failed", error: error instanceof Error ? error.message : String(error) };
  }
}

function orderSmsBody(order: Order): string {
  const items = order.items.map((item) => `${item.quantity} x ${item.name}`).join(", ");
  return `BodegaVoz: recibimos tu pedido ${order.id}. ${items}. Total: ${order.totalUsd.toFixed(2)} USD. Estado: ${order.status}.`;
}
