import { createHmac, timingSafeEqual } from "node:crypto";
import type { VoiceConfig } from "./config.ts";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ENTITIES[character]!);
}

export function buildTwiml(wssUrl: string | undefined, voice: VoiceConfig): string {
  if (!wssUrl?.startsWith("wss://")) {
    throw new Error("PUBLIC_WSS_URL es obligatoria y debe empezar por wss://");
  }
  const attributes = Object.entries({
    url: wssUrl,
    language: voice.language,
    ttsProvider: voice.ttsProvider,
    voice: voice.voice,
    transcriptionProvider: voice.transcriptionProvider,
    welcomeGreeting: voice.welcomeGreeting,
  })
    .map(([name, value]) => `${name}="${escapeXml(value)}"`)
    .join(" ");
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay ${attributes}/></Connect></Response>`;
}

/** Twilio's scheme: base64 HMAC-SHA1 of the URL followed by the sorted POST parameters. */
export function twilioSignature(authToken: string, url: string, params: Record<string, string> = {}): string {
  const payload = Object.keys(params)
    .sort()
    .reduce((data, key) => data + key + params[key], url);
  return createHmac("sha1", authToken).update(payload, "utf8").digest("base64");
}

export function isValidTwilioSignature(
  authToken: string,
  signature: string | undefined,
  url: string,
  params?: Record<string, string>,
): boolean {
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const received = Buffer.from(signature ?? "");
  return expected.length === received.length && timingSafeEqual(expected, received);
}
