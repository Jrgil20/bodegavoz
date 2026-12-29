import { z } from "zod";

const optionalText = z.string().trim().optional();

/** Accepts how people write numbers, such as +1 (555) 000-1111. */
function isPhoneLike(text: string): boolean {
  const digits = text.replace(/\D/g, "").length;
  return /^\(?\+?[\d\s().-]+$/.test(text) && digits >= 7 && digits <= 15;
}

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  // Validated when TwiML is built, so a missing URL never prevents local use.
  PUBLIC_WSS_URL: optionalText,
  PUBLIC_BASE_URL: z.url({ protocol: /^https?$/ }).optional(),
  VOICE_LANGUAGE: z.string().default("es-MX"),
  TTS_PROVIDER: z.string().default("Amazon"),
  TTS_VOICE: z.string().default("Mia-Neural"),
  TRANSCRIPTION_PROVIDER: z.string().default("Deepgram"),
  WELCOME_GREETING: z
    .string()
    .default("Hola, gracias por llamar a la bodega. ¿Qué te gustaría pedir hoy?"),
  LLM_PROVIDER: z.enum(["openai", "gemini", "mock"]).default("mock"),
  LLM_BASE_URL: z.url().default("https://generativelanguage.googleapis.com/v1beta/openai/"),
  LLM_API_KEY: optionalText,
  LLM_MODEL: z.string().default("gemini-3.5-flash-lite"),
  CATALOG_FILE: z.string().default("./data/catalog.json"),
  STATE_FILE: z.string().default("./data/state.json"),
  TWILIO_ACCOUNT_SID: optionalText,
  TWILIO_AUTH_TOKEN: optionalText,
  TWILIO_FROM_NUMBER: optionalText,
  BUSINESS_NAME: z.string().trim().default("BodegaVoz"),
  // Display only: TWILIO_FROM_NUMBER is the one that sends SMS.
  DEMO_PHONE_NUMBER: z.string().trim().refine(isPhoneLike, "debe ser un número de teléfono, como +1 (555) 000-1111").optional(),
  // Unset or 0 disables the minimum order (RF-016).
  MIN_ORDER_USD: z.coerce.number().min(0).default(0),
});

export interface TwilioCredentials {
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

export interface VoiceConfig {
  language: string;
  ttsProvider: string;
  voice: string;
  transcriptionProvider: string;
  welcomeGreeting: string;
}

export interface LlmConfig {
  provider: "openai" | "gemini" | "mock";
  baseUrl: string;
  apiKey: string | undefined;
  model: string;
}

export interface Config {
  port: number;
  publicWssUrl: string | undefined;
  publicBaseUrl: string | undefined;
  voice: VoiceConfig;
  llm: LlmConfig;
  catalogFile: string;
  stateFile: string;
  twilioAuthToken: string | undefined;
  /** Present only when every value needed to send SMS is set. */
  smsCredentials: TwilioCredentials | undefined;
  minOrderUsd: number;
  businessName: string;
  /** Number shown on the demo page, as written in .env. */
  demoPhoneNumber: string | undefined;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // An empty value in .env means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value?.trim()));
  const parsed = envSchema.safeParse(present);
  if (!parsed.success) {
    throw new Error(`Configuración inválida:\n${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  if (e.LLM_PROVIDER !== "mock" && !e.LLM_API_KEY) {
    throw new Error(`Configuración inválida: LLM_API_KEY es obligatoria con LLM_PROVIDER=${e.LLM_PROVIDER}`);
  }

  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER } = e;
  return {
    port: e.PORT,
    publicWssUrl: e.PUBLIC_WSS_URL,
    publicBaseUrl: e.PUBLIC_BASE_URL?.replace(/\/+$/, ""),
    voice: {
      language: e.VOICE_LANGUAGE,
      ttsProvider: e.TTS_PROVIDER,
      voice: e.TTS_VOICE,
      transcriptionProvider: e.TRANSCRIPTION_PROVIDER,
      welcomeGreeting: e.WELCOME_GREETING,
    },
    llm: { provider: e.LLM_PROVIDER, baseUrl: e.LLM_BASE_URL, apiKey: e.LLM_API_KEY, model: e.LLM_MODEL },
    catalogFile: e.CATALOG_FILE,
    stateFile: e.STATE_FILE,
    twilioAuthToken: TWILIO_AUTH_TOKEN,
    smsCredentials:
      TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN && TWILIO_FROM_NUMBER
        ? { accountSid: TWILIO_ACCOUNT_SID, authToken: TWILIO_AUTH_TOKEN, fromNumber: TWILIO_FROM_NUMBER }
        : undefined,
    minOrderUsd: e.MIN_ORDER_USD,
    businessName: e.BUSINESS_NAME,
    demoPhoneNumber: e.DEMO_PHONE_NUMBER,
  };
}
