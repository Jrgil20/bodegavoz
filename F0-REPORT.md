# F0 report: core backend

Date: 2026-12-29. Environment: Linux, Node 24.15.0.

## Result

A call can go from `setup` to a persisted order with no keys and no network. Nothing has been tested against real Twilio or Gemini services.

| Check | Result |
|---|---|
| `npm install` (from an empty `node_modules`) | OK, 0 vulnerabilities |
| `npm run typecheck` | OK, no errors |
| `npm test` | 59 passed, 0 failed, 0 skipped (about 2 s) |
| Repeated `npm test` | 5 more runs, all green |
| `npm start` + real WebSocket call in mock mode | Order BV-1001 created and visible in `/api/orders` |

## Coverage by requirement

| Requirements | Where | Tests |
|---|---|---|
| RF-001 | `twiml.ts`, `server.ts` | `twiml`, `server` |
| RF-002, RF-003 | `relay.ts`, `agent.ts` | `relay`, `agent` |
| RF-004 | `catalog.ts`, `data/catalog.json` (44 products) | `catalog` |
| RF-005, RF-012, RF-013, RF-016 | `tools.ts`, `affinity.ts` | `tools` |
| RF-006 | `agent.ts`, `llm.ts` | `agent`, `llm` |
| RF-007, RF-009 | `store.ts` | `store`, `server` |
| RF-008 | `sms.ts` | `sms` |
| RF-010, RF-011 | `tools.ts`, `prompt.ts` | `tools`, `relay` |
| RF-014 | API and placeholder page only | `server` |
| RF-015 | `mock-llm.ts` | `relay`, `server` |

RF-017 and RF-018 (Could) are not implemented.

## Behaviour worth knowing

- **Stock:** current stock is catalog stock minus units reserved by orders. A cart does not reserve units, so stock is checked again on confirmation.
- **State:** each change is written to a temporary file, renamed, and only then applied in memory. A damaged state file stops startup and is never overwritten. Only one server process may use a state file.
- **Interruptions:** the history keeps only what Twilio reports as heard. Tool results stay, because an order created just before an interruption is real.
- **Hidden numbers:** callers without caller ID can ask for prices but cannot order, because the phone identifies the customer.
- **Privacy:** `/api/orders` masks the phone and omits address and notes. It does show the customer name, as RF-014 asks. Logs contain no names, addresses or full phones.
- **Default provider:** `LLM_PROVIDER` defaults to `mock`, so a clean clone starts without keys.
- **Greeting:** Twilio speaks the generic `WELCOME_GREETING`; the agent greets a returning customer by name in its first reply.

## Addition to the requested scope

With `TWILIO_AUTH_TOKEN` set, `/ws` also validates the handshake signature against `PUBLIC_WSS_URL`. Without it, anyone could connect with another person's number and hear their name and address. Twilio documents this check in its [Conversation Relay onboarding guide](https://www.twilio.com/docs/voice/conversationrelay/onboarding).

## Pending before a real call

1. **Model:** the default is now `gemini-3.5-flash-lite` (stable, free tier 15 RPM / 500 requests per day as of Dec 2026). `gemini-2.5-flash` was retired on 2026-12-01 ([Gemini deprecations](https://ai.google.dev/gemini-api/docs/deprecations)).
2. **Public URLs:** `PUBLIC_WSS_URL` must match exactly the URL Twilio connects to, including `/ws`; otherwise the signature check rejects the call.
3. **Voice:** confirm that Amazon `Mia-Neural` with `es-MX` and Deepgram is accepted.
4. **Latency (RNF-001):** measure with real calls. Every turn logs `firstTokenMs` and `durationMs`.
5. **Explicit confirmation (RNF-007):** it is enforced by the prompt, not by code. Check it in the five planned calls.
