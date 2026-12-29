import { createHmac, timingSafeEqual } from "node:crypto";
import type { VoiceConfig } from "./config.ts";
import { type Language, toLanguage } from "./tools.ts";

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

/** Amazon voice of each language the agent can switch to. */
const VOICES: Record<Language, string> = { "es-MX": "Mia-Neural", "en-US": "Joanna-Neural" };

const BUSY_MESSAGE: Record<Language, string> = {
  "es-MX": "Lo sentimos, la línea está ocupada en este momento. Por favor intenta de nuevo más tarde.",
  "en-US": "Sorry, the line is busy right now. Please try again later.",
};

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ENTITIES[character]!);
}

function xmlAttributes(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}="${escapeXml(value)}"`)
    .join(" ");
}

export interface TwimlOptions {
  /** URL Twilio calls when <Connect> ends, carrying HandoffData when transfer_to_human ran. */
  actionUrl?: string;
}

export function buildTwiml(wssUrl: string | undefined, voice: VoiceConfig, options: TwimlOptions = {}): string {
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
  const connect = options.actionUrl ? `Connect ${xmlAttributes({ action: options.actionUrl })}` : "Connect";
  return `<?xml version="1.0" encoding="UTF-8"?><Response><${connect}><ConversationRelay ${attributes}>${languages.join("")}</ConversationRelay></Connect></Response>`;
}

/** True only when HandoffData came from transfer_to_human (and not a normal close or limit end). */
export function isHumanHandoffData(handoffData: string | undefined): boolean {
  const raw = handoffData?.trim();
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as { reason?: unknown }).reason === "string" &&
      (parsed as { reason: string }).reason.trim().length > 0
    );
  } catch {
    return false;
  }
}

/** TwiML returned by the <Connect action> webhook: dials the shop only after a real handoff. */
export function buildHandoffTwiml(handoffNumber: string | undefined, handoffData: string | undefined): string {
  if (handoffNumber && isHumanHandoffData(handoffData)) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Dial>${escapeXml(handoffNumber)}</Dial></Response>`;
  }
  return '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';
}

/** Polite TwiML returned instead of opening ConversationRelay when a call limit is reached. */
export function buildBusyTwiml(voice: Pick<VoiceConfig, "language">): string {
  const language = toLanguage(voice.language);
  const attributes = xmlAttributes({ language, voice: `Polly.${VOICES[language]}` });
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say ${attributes}>${escapeXml(BUSY_MESSAGE[language])}</Say><Hangup/></Response>`;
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
