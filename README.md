# BodegaVoz

<!-- animated-readme:start -->
<picture>
  <source media="(max-width: 600px)" srcset="./assets/readme/hero-mobile.svg" />
  <img src="./assets/readme/hero.svg" width="100%" alt="BodegaVoz: A phone line that takes grocery orders in Spanish and remembers who is calling." />
</picture>
<!-- animated-readme:end -->

<!-- contribute-badges:start -->
[![GitHub stars](https://img.shields.io/github/stars/Jrgil20/bodegavoz?style=social)](https://github.com/Jrgil20/bodegavoz)
[![Help test](https://img.shields.io/badge/help-test%20it-blue)](https://github.com/Jrgil20/bodegavoz/issues/new?template=test-report.yml)
<!-- contribute-badges:end -->

**A phone line that takes grocery orders in Spanish for a neighbourhood shop, and remembers who is calling.**

Customers of a Venezuelan *bodega* order by phone. After hours nobody answers, and orders written on paper end up with wrong prices or items that are out of stock. With BodegaVoz the customer calls a normal number and speaks naturally. The agent looks up the real catalog, builds the cart, suggests one add-on, saves the order once the caller confirms and texts a summary. On the next call it greets the customer by name and offers to repeat the last order.

Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com/), Track 1, with Twilio Conversation Relay. Callers need no app and no account.

**Try it in a minute, with no keys:** `npm install && npm run demo:call -- --repeat`

## Architecture

```mermaid
flowchart LR
  caller([Caller]) <-->|voice| twilio["Twilio number +<br/>Conversation Relay<br/>(STT, TTS, interruptions)"]
  twilio -->|POST /twiml| http
  twilio <-->|WebSocket /ws| relay
  subgraph app["BodegaVoz: one Node.js process"]
    http["Express<br/>TwiML, API, demo page"]
    relay["Relay<br/>one session per call"] <--> agent["Agent loop<br/>max 5 tool rounds"]
    agent <--> tools["Tools<br/>catalog, cart, order, status,<br/>handoff, language"]
    tools <--> store[("JSON store<br/>customers, orders, stock")]
    http --> store
  end
  agent <-->|streaming + tool calls| llm["Gemini, OpenAI<br/>or offline mock"]
  tools -->|order summary| sms["Twilio SMS<br/>(simulated without credentials)"]
  browser([Demo page]) -->|GET /api/orders| http
```

Twilio handles the audio. The app receives text, streams tokens back as the model produces them, and stops when the caller interrupts. The model never sets prices or stock: tools read both from the catalog, and the store checks stock again when it saves the order.

## Features

<!-- animated-readme:start flow -->
<picture>
  <source media="(max-width: 600px)" srcset="./assets/readme/flow-mobile.svg" />
  <img src="./assets/readme/flow.svg" width="100%" alt="Call → Catalog → Cart → Confirm → Summary" />
</picture>
<!-- animated-readme:end flow -->

| Feature | Requirement | Priority |
|---|---|---|
| Answers calls with Conversation Relay TwiML | RF-001 | Must |
| Streams replies, one isolated session per call | RF-002 | Must |
| Stops on interruption and remembers only what was heard | RF-003 | Must |
| Catalog of 44 products, searchable by everyday names | RF-004 | Must |
| Cart with catalog prices and stock checks | RF-005 | Must |
| LLM tool calling, limited to 5 rounds per turn | RF-006 | Must |
| Saved orders with frozen prices and reserved stock | RF-007 | Must |
| SMS summary, simulated without credentials | RF-008 | Must |
| Recognises callers by phone number | RF-009 | Must |
| Repeats the last order against current stock | RF-010 | Must |
| Greets returning customers by name | RF-011 | Must |
| Suggests add-ons that go with the cart | RF-012 | Should |
| Order status by voice | RF-013 | Should |
| Live demo page | RF-014 | Should |
| Full offline mode | RF-015 | Should |
| Optional minimum order (`MIN_ORDER_USD`) | RF-016 | Could |
| Hands off when the caller asks for a person | RF-017 | Could |
| Switches between Spanish and English during the call | RF-018 | Could |

All of these are implemented. RF-016 is off by default, and RF-017 transfers calls to `HANDOFF_PHONE_NUMBER` via `<Connect action="/twiml/handoff">` and `<Dial>` when configured (or ends cleanly when unset).

## Screenshots

| Desktop | Mobile |
|---|---|
| [![Demo page on a desktop screen, with two live orders](docs/screenshots/demo-desktop.png)](docs/screenshots/demo-desktop.png) | [<img src="docs/screenshots/demo-mobile.png" alt="Demo page on a phone screen" width="260">](docs/screenshots/demo-mobile.png) |

## Handoff and language

The model controls both through tools, and the relay turns them into Conversation Relay messages:

| Tool | The caller says | Sent to Twilio |
|---|---|---|
| `transfer_to_human({ reason? })` | "Quiero hablar con una persona" | `{"type":"end","handoffData":"{\"callSid\":…,\"sessionId\":…,\"reason\":…}"}` |
| `set_language({ language })` | "Can we speak English?", "en español" | `{"type":"language","ttsLanguage":"en-US","transcriptionLanguage":"en-US"}` |

- **Handoff:** the agent says one short line, sends `end` with `handoffData` and goes silent. When `HANDOFF_PHONE_NUMBER` is set, `/twiml` adds `action` on `<Connect>` pointing to `POST /twiml/handoff`, which verifies the Twilio signature and returns `<Dial>` to the shop's number only when `HandoffData` came from `transfer_to_human` (otherwise `<Hangup/>`).
- **Language:** `es-MX` and `en-US`, for both voice and speech recognition. The choice lasts for the rest of the call. The welcome greeting and the SMS stay in Spanish, and so do product names in the catalog.

Both also work offline with `LLM_PROVIDER=mock`.

## Quickstart

Requires Node.js 24 or later. No keys, accounts or build step.

```bash
npm install
npm test              # offline test suite
npm run demo:call     # simulated phone call, prints the conversation and the order
npm run dev           # server and demo page at http://localhost:3000
```

`npm run demo:call` starts the real server on a free port and plays Twilio's side of the WebSocket. Add `-- --repeat` for a second call from the same number. It uses temporary data, so its orders do not appear in `npm run dev`. It ignores Twilio credentials, so it never sends a real SMS.

`npm run check` runs the type check and the tests, as CI does.

## Configuration

Copy [`.env.example`](.env.example) to `.env`. Everything is optional for local use. For a server, start from [`.env.production.example`](.env.production.example).

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP and WebSocket port |
| `PUBLIC_WSS_URL` | none | Public WebSocket URL, `wss://<host>/ws`. Required for real calls |
| `PUBLIC_BASE_URL` | from request headers | Public `https://<host>`, used to validate Twilio signatures |
| `BUSINESS_NAME` | `BodegaVoz` | Shop name on the demo page |
| `DEMO_PHONE_NUMBER` | none | Number to call, shown on the demo page |
| `VOICE_LANGUAGE` | `es-MX` | Speech language at the start of the call. Keep it Spanish: the agent's instructions start in Spanish |
| `TTS_PROVIDER`, `TTS_VOICE` | `Amazon`, `Mia-Neural` | Agent voice |
| `TRANSCRIPTION_PROVIDER` | `Deepgram` | Speech recognition |
| `WELCOME_GREETING` | Spanish greeting | First sentence, spoken by Twilio |
| `LLM_PROVIDER` | `mock` | `mock`, `gemini` or `openai` |
| `LLM_BASE_URL` | Gemini's OpenAI-compatible URL | For OpenAI, use `https://api.openai.com/v1` |
| `LLM_API_KEY` | none | Required unless the provider is `mock` |
| `LLM_MODEL` | `gemini-3.5-flash-lite` | Model name |
| `CATALOG_FILE` | `./data/catalog.json` | Product catalog |
| `STATE_FILE` | `./data/state.json` | Customers, orders and reserved stock |
| `TWILIO_ACCOUNT_SID` | none | Account SID (`AC…`, never an API Key `SK…`). Needed for real SMS |
| `TWILIO_AUTH_TOKEN` | none | Main Auth Token; needed for real SMS and turns on signature validation |
| `TWILIO_FROM_NUMBER` | none | Number that sends the SMS |
| `HANDOFF_PHONE_NUMBER` | none | Shop number in E.164 format dialed by `POST /twiml/handoff` on human transfer |
| `MIN_ORDER_USD` | off | Minimum order in USD |
| `MAX_CONCURRENT_CALLS` | `3` | Max simultaneous calls (`0` disables) |
| `MAX_CALLS_PER_HOUR`, `MAX_CALLS_PER_DAY` | `20`, `60` | Rolling hourly and 24-hour call caps (`0` disables) |
| `MAX_CALLS_PER_CALLER_PER_HOUR` | `10` | Rolling hourly cap per caller phone (`0` disables) |
| `MAX_CALL_DURATION_SECONDS`, `MAX_TURNS_PER_CALL` | `300`, `30` | Per-call duration and spoken-turn caps (`0` disables) |
| `MAX_SMS_PER_DAY` | `30` | Rolling 24-hour cap for real SMS (`0` disables) |
| `API_RATE_LIMIT_PER_MINUTE` | `120` | Rolling per-IP request limit on `/api/*` (`0` disables) |

## Gemini setup (free tier)

1. Create an API key in [Google AI Studio](https://aistudio.google.com/apikey).
2. Set these values in `.env`:

   ```bash
   LLM_PROVIDER=gemini
   LLM_API_KEY=<your key>
   LLM_MODEL=gemini-3.5-flash-lite
   ```

3. Restart the server.

As of December 2026 the free tier allows about 15 requests per minute and 500 per day for this model. Google shows the exact limits of each project only in [AI Studio](https://aistudio.google.com/rate-limit). One spoken turn usually takes two or more requests, because each round of tool calls adds one. That is enough for one call at a time, not for several at once. Google also [uses free-tier content to improve its products](https://ai.google.dev/gemini-api/docs/pricing), so use a paid key for real customers.

## Twilio Conversation Relay setup

1. **Get an account that can use Conversation Relay.** It is [not available on trial accounts](https://twilio.devpost.com/rules). Registered hackathon entrants can request one $25 promo code by January 22, 2027, 12:00 pm PT, and apply it when upgrading. Codes are first come, first served, are not processed from December 23 to January 4 (requests resume January 4; this project requests its code on January 5), and expire on January 25, 2027.
2. **Accept the AI/ML addendum.** In the Twilio Console, open **Communications > Voice > Settings > Privacy & Security**, accept the *Predictive and Generative AI/ML Features Addendum* and save. In the legacy console it is under **Voice > Settings > General** ([onboarding guide](https://www.twilio.com/docs/voice/conversationrelay/onboarding)).
3. **Buy a phone number** with voice, and with SMS if you want real summaries.
4. **Open a tunnel** to your machine and note the host it prints:

   ```bash
   cloudflared tunnel --url http://localhost:3000   # or: ngrok http 3000
   ```

5. **Set the public URLs** in `.env`. Do not leave out `/ws`:

   ```bash
   PUBLIC_WSS_URL=wss://<host>/ws
   PUBLIC_BASE_URL=https://<host>
   DEMO_PHONE_NUMBER=<your Twilio number>
   TWILIO_ACCOUNT_SID=AC<your account SID>
   TWILIO_AUTH_TOKEN=<your auth token>
   ```

6. **Start the server** with `npm start`.
7. **Point the number at the app.** In the number's voice configuration, set *A call comes in* to **Webhook**, `https://<host>/twiml`, **HTTP POST**.
8. **Call the number**, then watch the order appear at `https://<host>/`.

For real SMS, also set `TWILIO_FROM_NUMBER` and enable the destination country in Twilio's messaging geographic permissions. Always use the Account SID (`AC…`) and main Auth Token — never an API Key (`SK…`), which breaks webhook signature validation and SMS (rejected on startup). For real human transfers, set `HANDOFF_PHONE_NUMBER` in E.164 format.

**Signature validation.** With `TWILIO_AUTH_TOKEN` set, unsigned or wrongly signed requests get a 403 on `/twiml` and `/twiml/handoff` and a 401 on `/ws`. The URLs in `.env` must match the ones Twilio uses exactly. Without the token those endpoints accept anyone, so always set it on a public server.

| Symptom | Likely cause |
|---|---|
| 500 on `/twiml` | `PUBLIC_WSS_URL` is missing or does not start with `wss://` |
| 403 on `/twiml` or `/twiml/handoff` | `PUBLIC_BASE_URL` differs from the webhook host, or the token is wrong |
| Call connects, then drops | `PUBLIC_WSS_URL` is wrong, lacks `/ws`, or the addendum is not accepted |

## Public demo deployment

**[docs/DEPLOY.md](docs/DEPLOY.md) is the full guide**: Docker, persistent disk, tunnels, hosts, Twilio setup, security and a demo checklist. To try the image without keys:

```bash
docker build -t bodegavoz .
docker run --rm -p 3000:3000 -e LLM_PROVIDER=mock bodegavoz
```

Without Docker, install with `npm ci` and start with `npm start`. Check health at `GET /health`. The host must support WebSockets and HTTPS.

- **Run one instance.** Only one process may use a state file.
- **Keep the state file on a persistent disk**, or orders and customer memory are lost on restart.
- **Avoid hosts that sleep.** Render's free plan, for example, [stops after 15 idle minutes, takes about a minute to wake and loses local files](https://render.com/docs/free), so the first call would fail.
- **Quick tunnels are for testing.** Cloudflare's [change host on every start and have no uptime guarantee](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/). Use a named tunnel or a host for judging.
- **Update** `PUBLIC_WSS_URL`, `PUBLIC_BASE_URL` and the Twilio webhook whenever the host changes.

## Privacy and security

- **Stored:** phone, name, address and orders, in one local JSON file ignored by git. No payment data. Delete the file while the server is stopped to erase everything.
- **Public:** the demo page and `/api/orders` have no login. They show customer names and only the last four digits of the phone, never addresses or notes. Tell demo callers their name will be visible.
- **Logs:** no names, addresses or full phone numbers.
- **Third parties:** Twilio and its speech providers process the call. The configured LLM receives the conversation, including name and address.
- **Identity:** a caller is recognised by caller ID, which can be spoofed. That is acceptable for a demo, not for sensitive data.
- **Secrets:** read from environment variables only; `.env` is ignored by git.

## Project structure

```text
src/
  server.ts         HTTP routes, WebSocket server, startup
  relay.ts          Conversation Relay protocol, one session per call
  agent.ts          LLM loop, streaming and interruptions
  tools.ts          Tools the model can call, cart and two-step order confirmation
  limits.ts         Rate limiting and call/SMS usage caps
  store.ts          Customers, orders and stock, written atomically
  catalog.ts        Product search
  llm.ts            OpenAI-compatible adapter; mock-llm.ts is the offline model
  twiml.ts, sms.ts  Twilio integration (Conversation Relay, handoff <Dial>, SMS)
public/             Demo page, no build step
scripts/            Call simulator
test/               Offline tests (node:test)
data/catalog.json   Seed catalog
docs/               Deployment guide, screenshots, and inception documents in Spanish
```

## Limitations and roadmap

- Verified locally with a real Gemini key (`LLM_PROVIDER=gemini`, `gemini-3.5-flash-lite`, `npm run demo:call -- --repeat`), but not yet tested on a real Twilio phone call; live voice latency, `<Dial>` handoff audio and mid-call language switching have not yet been heard on a phone.
- Order confirmation is enforced in code through a two-step cross-turn gate (`prepare_order` generates a confirmation token bound to the cart version and turn; `confirm_order` only accepts it in a later turn with `customer_confirmed: true` and an unchanged cart).
- Rate limits and usage caps live in memory for a single process; restarting resets rolling counters.
- One shop and one server process. Prices are demo data, and orders stay as "Por confirmar" because there is no back office yet.

Next:

- **Live phone verification:** run real Twilio calls (latency, real SMS, `<Dial>` handoff and language switch) once the account is upgraded.
- **Minimum order:** tune it with real orders.

## Documentation

The inception documents are in Spanish: [vision](docs/00-vision.md), [scope](docs/01-alcance.md), [functional requirements](docs/02-requisitos-funcionales.md), [non-functional requirements](docs/03-requisitos-no-funcionales.md), [features](docs/04-features.md) and [stack](docs/05-stack-sugerido.md). To deploy, see [docs/DEPLOY.md](docs/DEPLOY.md). Build reports: [F0](F0-REPORT.md), [F1](F1-REPORT.md) and [F2](F2-REPORT.md).

<!-- contribute:start -->
## Contributing

- **Star it** if it is useful to you: it helps other people find it.
- **[Try it and tell us how it went](https://github.com/Jrgil20/bodegavoz/issues/new?template=test-report.yml)**, even if everything worked.

Using an AI agent? Tell it: "I want to contribute to Jrgil20/bodegavoz, follow its CONTRIBUTING.md".

Rules in [CONTRIBUTING.md](CONTRIBUTING.md).
<!-- contribute:end -->

## License

[MIT](LICENSE)
