import { z } from "zod";
import type { LimitsConfig } from "./limits.ts";

const optionalText = z.string().trim().optional();
const nonNegativeInt = (fallback: number) => z.coerce.number().int().min(0).default(fallback);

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
  TWILIO_ACCOUNT_SID: z
    .string()
    .trim()
    .refine(
      (value) => value.startsWith("AC"),
      "debe ser un Account SID que empiece por AC (no una API Key SK…)",
    )
    .optional(),
  TWILIO_AUTH_TOKEN: optionalText,
  TWILIO_FROM_NUMBER: optionalText,
  // Shop number dialed by POST /twiml/handoff after transfer_to_human (RF-017).
  HANDOFF_PHONE_NUMBER: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, "debe ser un número en formato E.164, como +584141234567")
    .optional(),
  BUSINESS_NAME: z.string().trim().default("BodegaVoz"),
  // Display only: TWILIO_FROM_NUMBER is the one that sends SMS.
  DEMO_PHONE_NUMBER: z.string().trim().refine(isPhoneLike, "debe ser un número de teléfono, como +1 (555) 000-1111").optional(),
  // Unset or 0 disables the minimum order (RF-016).
  MIN_ORDER_USD: z.coerce.number().min(0).default(0),
  // Rate limits and usage caps (0 disables each limit).
  MAX_CONCURRENT_CALLS: nonNegativeInt(3),
  MAX_CALLS_PER_HOUR: nonNegativeInt(20),
  MAX_CALLS_PER_DAY: nonNegativeInt(60),
  MAX_CALLS_PER_CALLER_PER_HOUR: nonNegativeInt(10),
  MAX_CALL_DURATION_SECONDS: nonNegativeInt(300),
  MAX_TURNS_PER_CALL: nonNegativeInt(30),
  MAX_SMS_PER_DAY: nonNegativeInt(30),
  API_RATE_LIMIT_PER_MINUTE: nonNegativeInt(120),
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
  /** Shop number in E.164 format dialed on human handoff (RF-017). */
  handoffPhoneNumber: string | undefined;
  minOrderUsd: number;
  limits: LimitsConfig;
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
    handoffPhoneNumber: e.HANDOFF_PHONE_NUMBER,
    minOrderUsd: e.MIN_ORDER_USD,
    limits: {
      maxConcurrentCalls: e.MAX_CONCURRENT_CALLS,
      maxCallsPerHour: e.MAX_CALLS_PER_HOUR,
      maxCallsPerDay: e.MAX_CALLS_PER_DAY,
      maxCallsPerCallerPerHour: e.MAX_CALLS_PER_CALLER_PER_HOUR,
      maxCallDurationSeconds: e.MAX_CALL_DURATION_SECONDS,
      maxTurnsPerCall: e.MAX_TURNS_PER_CALL,
      maxSmsPerDay: e.MAX_SMS_PER_DAY,
      apiRateLimitPerMinute: e.API_RATE_LIMIT_PER_MINUTE,
    },
    businessName: e.BUSINESS_NAME,
    demoPhoneNumber: e.DEMO_PHONE_NUMBER,
  };
}
