const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MINUTE_MS = 60 * 1000;
const MAX_TRACKED_KEYS = 1000;

export interface LimitsConfig {
  /** Maximum simultaneous active calls. 0 disables the cap. */
  maxConcurrentCalls: number;
  /** Maximum accepted calls across all callers in a rolling 1-hour window. 0 disables. */
  maxCallsPerHour: number;
  /** Maximum accepted calls across all callers in a rolling 24-hour window. 0 disables. */
  maxCallsPerDay: number;
  /** Maximum accepted calls per caller phone in a rolling 1-hour window. 0 disables. */
  maxCallsPerCallerPerHour: number;
  /** Maximum duration of a single call in seconds. 0 disables. */
  maxCallDurationSeconds: number;
  /** Maximum spoken user turns handled in a single call. 0 disables. */
  maxTurnsPerCall: number;
  /** Maximum real SMS messages sent in a rolling 24-hour window. 0 disables. */
  maxSmsPerDay: number;
  /** Maximum HTTP API/page requests per IP in a rolling 1-minute window. 0 disables. */
  apiRateLimitPerMinute: number;
}

export type CallLimitReason =
  | "max_concurrent_calls"
  | "max_calls_per_hour"
  | "max_calls_per_day"
  | "max_calls_per_caller_per_hour";

export type CallCheckResult = { allowed: true } | { allowed: false; reason: CallLimitReason };
export type SmsCheckResult = { allowed: true } | { allowed: false; reason: "max_sms_per_day" };
export type ApiCheckResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * In-memory sliding-window guardrails for calls, SMS and HTTP requests.
 * Protects Twilio balance and LLM quota on a single-instance deployment.
 */
export class UsageLimiter {
  readonly #limits: LimitsConfig;
  readonly #now: () => number;
  readonly #callTimes: number[] = [];
  readonly #callerTimes = new Map<string, number[]>();
  readonly #smsTimes: number[] = [];
  readonly #apiTimes = new Map<string, number[]>();

  constructor(limits: LimitsConfig, now: () => number = Date.now) {
    this.#limits = limits;
    this.#now = now;
  }

  get config(): LimitsConfig {
    return this.#limits;
  }

  /** Checks concurrency without consuming a call slot (used on WebSocket upgrade). */
  canAcceptConnection(activeCalls: number): boolean {
    return this.#limits.maxConcurrentCalls === 0 || activeCalls < this.#limits.maxConcurrentCalls;
  }

  /** Checks all call caps and, when allowed, records this call in the rolling windows. */
  consumeCall(callerPhone: string | undefined, activeCalls: number): CallCheckResult {
    const now = this.#now();
    if (!this.canAcceptConnection(activeCalls)) {
      return { allowed: false, reason: "max_concurrent_calls" };
    }

    pruneOlderThan(this.#callTimes, now - DAY_MS);
    if (this.#limits.maxCallsPerDay > 0 && this.#callTimes.length >= this.#limits.maxCallsPerDay) {
      return { allowed: false, reason: "max_calls_per_day" };
    }

    if (this.#limits.maxCallsPerHour > 0) {
      const hourCount = countSince(this.#callTimes, now - HOUR_MS);
      if (hourCount >= this.#limits.maxCallsPerHour) {
        return { allowed: false, reason: "max_calls_per_hour" };
      }
    }

    if (callerPhone && this.#limits.maxCallsPerCallerPerHour > 0) {
      const recent = this.#callerTimes.get(callerPhone) ?? [];
      pruneOlderThan(recent, now - HOUR_MS);
      if (recent.length >= this.#limits.maxCallsPerCallerPerHour) {
        this.#callerTimes.set(callerPhone, recent);
        return { allowed: false, reason: "max_calls_per_caller_per_hour" };
      }
    }

    this.#callTimes.push(now);
    if (callerPhone) {
      const recent = this.#callerTimes.get(callerPhone) ?? [];
      pruneOlderThan(recent, now - HOUR_MS);
      recent.push(now);
      setBounded(this.#callerTimes, callerPhone, recent);
    }
    return { allowed: true };
  }

  /** Checks and records a real SMS send against the rolling 24-hour cap. */
  consumeSms(): SmsCheckResult {
    if (this.#limits.maxSmsPerDay === 0) return { allowed: true };
    const now = this.#now();
    pruneOlderThan(this.#smsTimes, now - DAY_MS);
    if (this.#smsTimes.length >= this.#limits.maxSmsPerDay) {
      return { allowed: false, reason: "max_sms_per_day" };
    }
    this.#smsTimes.push(now);
    return { allowed: true };
  }

  /** Checks and records an HTTP request from a client IP against the 1-minute cap. */
  consumeApiRequest(ip: string): ApiCheckResult {
    if (this.#limits.apiRateLimitPerMinute === 0) return { allowed: true };
    const now = this.#now();
    const cutoff = now - MINUTE_MS;
    const recent = this.#apiTimes.get(ip) ?? [];
    pruneOlderThan(recent, cutoff);
    if (recent.length >= this.#limits.apiRateLimitPerMinute) {
      const retryAfterMs = Math.max(1000, recent[0]! + MINUTE_MS - now);
      setBounded(this.#apiTimes, ip, recent);
      return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
    }
    recent.push(now);
    setBounded(this.#apiTimes, ip, recent);
    return { allowed: true };
  }

  stats(): { callsLastHour: number; callsLastDay: number; smsLastDay: number } {
    const now = this.#now();
    pruneOlderThan(this.#callTimes, now - DAY_MS);
    pruneOlderThan(this.#smsTimes, now - DAY_MS);
    return {
      callsLastHour: countSince(this.#callTimes, now - HOUR_MS),
      callsLastDay: this.#callTimes.length,
      smsLastDay: this.#smsTimes.length,
    };
  }
}

function pruneOlderThan(timestamps: number[], cutoff: number): void {
  let drop = 0;
  while (drop < timestamps.length && timestamps[drop]! <= cutoff) drop++;
  if (drop > 0) timestamps.splice(0, drop);
}

function countSince(timestamps: number[], cutoff: number): number {
  let count = 0;
  for (let i = timestamps.length - 1; i >= 0 && timestamps[i]! > cutoff; i--) count++;
  return count;
}

function setBounded(map: Map<string, number[]>, key: string, value: number[]): void {
  if (map.has(key)) map.delete(key);
  else if (map.size >= MAX_TRACKED_KEYS) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}
