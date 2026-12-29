# Devpost submission draft — Twilio Voice AI Hackathon (Track 1)

Status: **not submitted yet**. Registration is done (`registered`). Submission waits on the real
Twilio number, public demo URL, and a video with a live call (see `docs/STATUS.md`).

Rules and terms (require the user's explicit confirmation before submitting):
https://twilio.devpost.com/rules · https://info.devpost.com/terms

## Form fields

| Field | Value / status |
|---|---|
| Submitter Country of Residence | Venezuela |
| Age of Majority | Yes (user confirms) |
| Eligible Jurisdiction | Yes (user confirms) |
| Which Track are you submitting to? | Track 1: The Voice AI Agent |
| Is your project new, or did it exist before December 1, 2026? | New project (built Dec 2026) |
| Public code repository URL | https://github.com/Jrgil20/bodegavoz |
| Working demo URL | **PENDING** — public host with persistent disk (see `docs/DEPLOY.md`) |
| Testing instructions or credentials | **PENDING** — will describe: call the number, speak Spanish, order products, confirm; call again from the same phone to hear the returning-customer greeting and "repetir mi último pedido"; live orders at the demo URL |
| Phone number judges can dial | **PENDING** — Twilio number, kept active with its own balance through Feb 19, 2027 |
| Submitter Type | Individual (confirm exact dropdown option) |
| Explain how your project meets the main technology requirement | See draft below |
| Submitting on behalf of an organization | No |
| How much did this hackathon help you develop new skills or knowledge? | User answers (dropdown) |
| Affiliation declaration | No, I do not work for Twilio |
| Architectural Diagram | Upload `docs/architecture.png` |
| Video | **PENDING** — record a real call; rules require an English translation |

### Draft: how the project meets the main technology requirement

> BodegaVoz is a real-time voice AI agent built on Twilio Programmable Voice and Twilio
> Conversation Relay. Incoming calls hit our `POST /twiml` webhook, which returns
> `<Connect><ConversationRelay>` TwiML pointing to our WebSocket endpoint. Twilio handles
> speech-to-text (Deepgram), text-to-speech (Amazon, es-MX voice), turn-taking and barge-in,
> and relays transcribed caller speech to our Node.js 24 + TypeScript backend. Our agent streams
> tokens back to Conversation Relay as they arrive, aborts in-flight generations when the caller
> interrupts, and calls Google Gemini 3.5 Flash-Lite (streaming + tool calling) through an
> OpenAI-compatible endpoint. Tools let the model search the supplier catalog, manage the cart,
> check stock, suggest basket-affinity add-ons, repeat a returning customer's last order, enforce
> explicit two-step cross-turn order confirmation in code (`prepare_order` + `confirm_order`)
> before persisting orders with frozen prices and reserved stock, and check order status. On
> confirmation, Twilio's REST Messages API sends the order summary by SMS. The agent also
> recognizes returning callers by phone number, supports real human handoff (`<ConversationRelay>`
> `end` + `handoffData` routed to a signed `POST /twiml/handoff` `<Connect action>` endpoint that
> returns `<Dial>` to the shop), switches the session language between Spanish and English mid-call
> with Conversation Relay `language` messages, and enforces built-in call/SMS/API rate limits.

## Video script (~90–120 s, record a real call; English audio or English subtitles)

1. **0:00–0:15 — Hook.** "Neighbourhood bodegas take orders by phone; after hours nobody
   answers. BodegaVoz answers every call in Spanish, takes a real order, and remembers who
   called." Show the phone dialing the Twilio number.
2. **0:15–0:55 — Live call #1.** Speaker on; split screen with the demo page.
   - "Hola, ¿tienes harina de maíz?" → agent searches the catalog and answers with price/stock.
   - "Quiero dos harina de maíz y un café" → cart built; agent offers one affinity add-on
     ("¿Quieres agregar queso blanco?"); caller accepts.
   - Agent asks for name and address (María Pérez, Calle Bolívar, casa 12, El Tigre),
     reads back items, quantities and total (9.50 USD), asks for confirmation.
   - Caller interrupts mid-sentence once to show barge-in handling.
   - "Sí, confirmo" → order **BV-1001** appears live on the demo page; SMS summary arrives.
3. **0:55–1:20 — Live call #2 (memory).** Call again from the same number: agent greets
   "Hola, María" and offers to repeat her last order; caller accepts; stock is validated and
   order **BV-1002** is created. Optional: ask for order status by voice.
4. **1:20–1:45 — Architecture and engineering.** Cut to `docs/architecture.png`: Twilio
   Conversation Relay (STT/TTS/interruptions) ↔ Node.js WebSocket relay ↔ agent loop with
   tool calling ↔ Gemini 3.5 Flash-Lite ↔ JSON store ↔ Twilio SMS. Show the repo, the live
   tests (`npm test`) and CI badge.
5. **1:45–2:00 — Close.** Impact: any bodega gets a 24/7 order line without building an app;
   memory and basket-affinity suggestions drive repeat orders. Next: minimum order, hosting.

Constraints: no third-party trademarks in the video; the Twilio hackathon rules require an
English translation of the video; keep it under the submission limit (check current rules).
