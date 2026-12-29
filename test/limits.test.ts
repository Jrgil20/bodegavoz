import assert from "node:assert/strict";
import { test } from "node:test";
import { type LimitsConfig, UsageLimiter } from "../src/limits.ts";

const BASE: LimitsConfig = {
  maxConcurrentCalls: 2,
  maxCallsPerHour: 4,
  maxCallsPerDay: 6,
  maxCallsPerCallerPerHour: 2,
  maxCallDurationSeconds: 300,
  maxTurnsPerCall: 30,
  maxSmsPerDay: 2,
  apiRateLimitPerMinute: 3,
};

test("limita concurrencia, llamadas por hora, por día y por número con ventanas móviles", () => {
  let now = 1_000_000;
  const limiter = new UsageLimiter(BASE, () => now);

  assert.equal(limiter.canAcceptConnection(0), true);
  assert.equal(limiter.canAcceptConnection(2), false);
  assert.deepEqual(limiter.consumeCall("+584141111111", 2), { allowed: false, reason: "max_concurrent_calls" });

  // Caller A: 2 calls allowed in the same hour, 3rd blocked by per-caller cap.
  assert.deepEqual(limiter.consumeCall("+584141111111", 0), { allowed: true });
  assert.deepEqual(limiter.consumeCall("+584141111111", 0), { allowed: true });
  assert.deepEqual(limiter.consumeCall("+584141111111", 0), { allowed: false, reason: "max_calls_per_caller_per_hour" });

  // Caller B: still allowed until global hourly cap (4) is reached.
  assert.deepEqual(limiter.consumeCall("+584242222222", 0), { allowed: true });
  assert.deepEqual(limiter.consumeCall("+584242222222", 0), { allowed: true });
  assert.deepEqual(limiter.consumeCall("+584163333333", 0), { allowed: false, reason: "max_calls_per_hour" });

  // Advance 61 minutes: hourly window clears, daily cap (6) still counts the earlier 4.
  now += 61 * 60 * 1000;
  assert.deepEqual(limiter.consumeCall("+584141111111", 0), { allowed: true });
  assert.deepEqual(limiter.consumeCall("+584141111111", 0), { allowed: true });
  assert.deepEqual(limiter.consumeCall("+584163333333", 0), { allowed: false, reason: "max_calls_per_day" });

  // Advance 24 hours: daily window clears.
  now += 24 * 60 * 60 * 1000;
  assert.deepEqual(limiter.consumeCall("+584163333333", 0), { allowed: true });
});

test("limita SMS diarios y peticiones HTTP por IP con Retry-After", () => {
  let now = 2_000_000;
  const limiter = new UsageLimiter(BASE, () => now);

  assert.deepEqual(limiter.consumeSms(), { allowed: true });
  assert.deepEqual(limiter.consumeSms(), { allowed: true });
  assert.deepEqual(limiter.consumeSms(), { allowed: false, reason: "max_sms_per_day" });
  now += 24 * 60 * 60 * 1000 + 1;
  assert.deepEqual(limiter.consumeSms(), { allowed: true });

  assert.deepEqual(limiter.consumeApiRequest("10.0.0.1"), { allowed: true });
  now += 10_000;
  assert.deepEqual(limiter.consumeApiRequest("10.0.0.1"), { allowed: true });
  assert.deepEqual(limiter.consumeApiRequest("10.0.0.1"), { allowed: true });
  const blocked = limiter.consumeApiRequest("10.0.0.1");
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.retryAfterSeconds, 50);

  // Other IPs are independent.
  assert.deepEqual(limiter.consumeApiRequest("10.0.0.2"), { allowed: true });

  // After the first request ages out of the 1-minute window, requests succeed again.
  now += 50_001;
  assert.deepEqual(limiter.consumeApiRequest("10.0.0.1"), { allowed: true });
});

test("el valor 0 desactiva cada límite individualmente", () => {
  const limiter = new UsageLimiter({
    maxConcurrentCalls: 0,
    maxCallsPerHour: 0,
    maxCallsPerDay: 0,
    maxCallsPerCallerPerHour: 0,
    maxCallDurationSeconds: 0,
    maxTurnsPerCall: 0,
    maxSmsPerDay: 0,
    apiRateLimitPerMinute: 0,
  });
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(limiter.consumeCall("+584141111111", 99), { allowed: true });
    assert.deepEqual(limiter.consumeSms(), { allowed: true });
    assert.deepEqual(limiter.consumeApiRequest("127.0.0.1"), { allowed: true });
  }
});
