import { createHmac, timingSafeEqual } from "node:crypto";
import type { VoiceConfig } from "./config.ts";
import type { Language } from "./tools.ts";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Amazon voice of each language the agent can switch to. */
const VOICES: Record<Language, string> = { "es-MX": "Mia-Neural", "en-US": "Joanna-Neural" };

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ENTITIES[character]!);
}

function xmlAttributes(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}="${escapeXml(value)}"`)
    .join(" ");
}

export function buildTwiml(wssUrl: string | undefined, voice: VoiceConfig): string {
  if (!wssUrl?.startsWith("wss://")) {
    throw new Error("PUBLIC_WSS_URL es obligatoria y debe empezar por wss://");
  }
  const attributes = xmlAttributes({
    url: wssUrl,
    language: voice.language,
    ttsProvider: voice.ttsProvider,
    voice: voice.voice,
    transcriptionProvider: voice.transcriptionProvider,
    welcomeGreeting: voice.welcomeGreeting,
  });
  // A call can only switch to declared languages. The main one inherits the settings above.
  const languages = Object.entries(VOICES).map(([code, name]) => {
    const settings = { ttsProvider: "Amazon", voice: name, transcriptionProvider: voice.transcriptionProvider };
    return `<Language ${xmlAttributes({ code, ...(code === voice.language ? {} : settings) })}/>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay ${attributes}>${languages.join("")}</ConversationRelay></Connect></Response>`;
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
