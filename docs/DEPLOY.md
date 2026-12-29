# Deploying BodegaVoz

BodegaVoz is one Node.js process that serves HTTP and WebSockets on one port and saves its data in one JSON file. It needs:

- a public HTTPS host that supports WebSockets and does not sleep
- **one** running instance, because only one process may use a state file
- a persistent disk for `STATE_FILE`

## 1. Run with Docker

```bash
docker build -t bodegavoz .
```

Try it without keys. Port 3000 on your machine must be free; otherwise change the first number.

```bash
docker run --rm -p 3000:3000 -e LLM_PROVIDER=mock bodegavoz
curl http://localhost:3000/health   # {"status":"ok","calls":0}
```

For production, fill in the settings and keep the data in a named volume:

```bash
cp .env.production.example .env.production   # ignored by git
docker run -d --name bodegavoz --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file .env.production \
  -v bodegavoz-data:/app/data \
  bodegavoz
docker logs -f bodegavoz
```

`127.0.0.1` keeps the port private to the machine, for use behind a tunnel or reverse proxy that provides HTTPS.

Do not put quotes around values in `.env.production`: `docker --env-file` keeps them, so the voice would receive them as part of the greeting.

To update, rebuild, run `docker rm -f bodegavoz` and repeat `docker run`. The named volume keeps the data. This ends any call in progress.

## 2. Persistent disk

In the image, `STATE_FILE` is `/app/data/state.json` and `/app/data` is a volume. Without a named volume or a mounted disk, a new container starts with no orders or customers.

- **Permissions:** the app runs as uid 1000 (`node`) and writes a temporary file next to `STATE_FILE`, so it needs write access to the whole directory. A new named volume already has it. For a bind mount, run `sudo chown 1000:1000 <directory>`.
- **Catalog:** the server reads `/app/catalog.json`, outside the volume. An empty disk cannot hide it, and a rebuilt image always uses its own catalog.
- **Backup:** `docker cp bodegavoz:/app/data/state.json ./state-backup.json`. The file contains names, phones and addresses, so store it privately.
- **Reset the demo:** `docker rm -f bodegavoz && docker volume rm bodegavoz-data`. This permanently deletes every order and customer.

## 3. Expose a local machine with cloudflared

**Quick tunnel, for testing only.** It needs no account:

```bash
cloudflared tunnel --url http://localhost:3000
```

Use the printed host in `PUBLIC_WSS_URL` and `PUBLIC_BASE_URL`, recreate the container so it reads them, and update the Twilio webhook. Quick tunnels [get a new hostname each time and have no uptime guarantee](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/).

**Named tunnel, for a stable address.** It needs a domain on Cloudflare:

```bash
cloudflared tunnel login
cloudflared tunnel create bodegavoz
cloudflared tunnel route dns bodegavoz bodega.example.com
cloudflared tunnel run --url http://localhost:3000 bodegavoz
```

Cloudflare's [locally-managed tunnel guide](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/create-local-tunnel/) covers the configuration file. The computer and the tunnel must stay on for as long as judges may call.

## 4. Hosts with a persistent disk

Check current prices before choosing. None of these has been tested with BodegaVoz yet.

| Host | Disk | Settings that matter |
|---|---|---|
| Any VPS with Docker | Named volume, as above | Add HTTPS with a reverse proxy or a named tunnel |
| [Render](https://render.com/docs/disks) | Paid services only | Mount at `/app/data` and set the health check path to `/health`. Do not use the free plan, which [sleeps when idle](https://render.com/docs/free). Render [sets `PORT` to 10000 by default](https://render.com/docs/web-services), which the app respects |
| [Railway](https://docs.railway.com/volumes/reference) | One volume per service | Mount at `/app/data`. Non-root images have permission problems on volumes; Railway's fix is `RAILWAY_RUN_UID=0`, which runs the app as root |
| [Fly.io](https://fly.io/docs/volumes/overview/) | One volume per machine | Mount at `/app/data`, use `internal_port = 3000`, keep one machine and set [`auto_stop_machines = "off"`](https://docs.fly.io/launch/autostop-autostart) |

If orders fail with a permission error in the log, the mounted disk is not writable by uid 1000. `/health` does not test the disk, so place a test order after every deployment.

## 5. Environment variables

[`.env.production.example`](../.env.production.example) documents every variable. Before going live:

- [ ] `PUBLIC_WSS_URL` is `wss://<host>/ws`
- [ ] `PUBLIC_BASE_URL` is `https://<host>`, the same host, with no path
- [ ] `LLM_PROVIDER=gemini`, `LLM_API_KEY` is set and `LLM_MODEL=gemini-3.5-flash-lite`
- [ ] `STATE_FILE` is on the persistent disk
- [ ] `TWILIO_ACCOUNT_SID` starts with `AC…` (never an API Key `SK…`, which breaks webhook signatures and SMS and is rejected on startup)
- [ ] `TWILIO_AUTH_TOKEN` is the main Auth Token, so signatures are validated on `/twiml`, `/twiml/handoff` and `/ws`
- [ ] `TWILIO_FROM_NUMBER` is set, if you want real SMS
- [ ] `HANDOFF_PHONE_NUMBER` is set in E.164 format (e.g. `+584141234567`), if you want `transfer_to_human` to `<Dial>` the shop
- [ ] Rate limits and usage caps (`MAX_CONCURRENT_CALLS`, `MAX_CALLS_PER_HOUR`, `MAX_CALLS_PER_DAY`, `MAX_CALLS_PER_CALLER_PER_HOUR`, `MAX_CALL_DURATION_SECONDS`, `MAX_TURNS_PER_CALL`, `MAX_SMS_PER_DAY`, `API_RATE_LIMIT_PER_MINUTE`) are tuned for your balance
- [ ] `DEMO_PHONE_NUMBER` and `BUSINESS_NAME` are set for the demo page
- [ ] secrets are in the host's secret store or `.env.production`, never in git or the image

## 6. Twilio

> **Status: paused until January 5, 2027.** The $25 credit request form is paused for the holidays (December 23 to January 4). It reopens on January 4 and this project requests the code on January 5.

### Credit and dates

These dates come from the [official rules](https://twilio.devpost.com/rules). All times are Pacific.

| Date | What happens |
|---|---|
| Until January 4, 2027 | Holiday pause: $25 credit requests are not processed (reopen January 4; request on January 5) |
| January 22, 2027, 12:00 pm | Last moment to request the code. Allow three business days; codes are limited |
| January 25, 2027, 5:00 pm | The code expires and submissions close |
| February 4 to 16, 2027 | Judging. The number must keep working until February 16, 5:00 pm |

**The code expires before judging starts.** Add your own balance to the account so the number stays active and can answer calls through February 16. The built-in rate limits and usage caps help protect that balance across the entire judging window.

### Conversation Relay onboarding

- [ ] Upgrade the account. Conversation Relay is not available on trial accounts. Apply the promo code during the upgrade.
- [ ] Open **Communications > Voice > Settings > Privacy & Security**, accept the *Predictive and Generative AI/ML Features Addendum* and save. In the legacy console it is under **Voice > Settings > General** ([onboarding guide](https://www.twilio.com/docs/voice/conversationrelay/onboarding)).
- [ ] Buy a number with voice, and with SMS if you want real summaries.
- [ ] For SMS, enable the destination country in the messaging geographic permissions.

The guide also creates a TwiML App. BodegaVoz does not need one, because the number points straight at the webhook.

### Phone number

1. Open **Phone numbers & senders** and select the number.
2. In **Configuration details**, open **Voice and emergency address > Edit configuration details**.
3. Choose **Webhook, TwiML Bin, Function, Studio Flow, Proxy Service**, then **Use Webhooks**.
4. Set the URL to `https://<host>/twiml` and the method to **HTTP POST**. Save.

In the legacy console, use **Active Numbers > Voice Configuration > A call comes in > Webhook** ([Twilio's steps for both consoles](https://www.twilio.com/docs/voice/quickstart/server)).

### Handoff to a person

When a caller asks for a person, the agent says a short goodbye line and sends Twilio an `end` message with `handoffData` (`callSid`, `sessionId`, `reason`).

- **With `HANDOFF_PHONE_NUMBER` set** (E.164, e.g. `+584141234567`): `POST /twiml` adds `action="https://<host>/twiml/handoff"` (or `/twiml/handoff`) on `<Connect>`. When Conversation Relay ends, Twilio posts to [`POST /twiml/handoff`](https://www.twilio.com/docs/voice/twiml/connect/conversationrelay#connect-action-url-callback). The server validates the Twilio signature and returns `<Dial>` to `HANDOFF_PHONE_NUMBER` **only** when `HandoffData` came from `transfer_to_human`. Normal disconnects or limit-ended calls receive `<Hangup/>` so the shop phone never rings by mistake.
- **Without `HANDOFF_PHONE_NUMBER`:** `<Connect>` has no `action` attribute and the call ends cleanly after the goodbye line.

## 7. Security and usage caps

- **Always set `TWILIO_AUTH_TOKEN` on a public server.** `/twiml`, `/twiml/handoff` and `/ws` then reject requests without a valid Twilio signature, with 403 and 401. Without it, anyone can open a call as another customer.
- **Use `TWILIO_ACCOUNT_SID` (`AC…`) and the main Auth Token — never an API Key (`SK…`).** Startup rejects non-`AC` SIDs because an API key breaks webhook signature validation and SMS.
- **URLs must match exactly.** The signature covers the URL. `PUBLIC_WSS_URL` must be the exact URL Twilio connects to, including `/ws`, and `PUBLIC_BASE_URL` must match the webhook host.
- **If the auth token changes,** update it and restart, or every call will be rejected.
- **The demo page and `/api/orders` are public.** They show customer names and the last four digits of phones, never addresses. Use test data and tell demo callers.
- **Built-in rate limits and usage caps** protect both Twilio balance (especially during Feb 4–16 judging on own funds) and Gemini's free-tier quota:
  - Calls: `MAX_CONCURRENT_CALLS` (default 3), `MAX_CALLS_PER_HOUR` (20), `MAX_CALLS_PER_DAY` (60), `MAX_CALLS_PER_CALLER_PER_HOUR` (10). Excess calls receive a polite `<Say><Hangup/></Say>` TwiML without opening Conversation Relay (and `/ws` rejects excess concurrency with 429).
  - Per-call guardrails: `MAX_CALL_DURATION_SECONDS` (300 s) and `MAX_TURNS_PER_CALL` (30 turns) end runaway calls politely with empty `handoffData` (never triggering `<Dial>`).
  - SMS: `MAX_SMS_PER_DAY` (30) caps real Twilio SMS while still saving orders.
  - Public API: `API_RATE_LIMIT_PER_MINUTE` (120 req/min per IP on `/api/*`, returning 429 + `Retry-After`; `/health` is exempt).
  - Pair these with a low account balance and a usage trigger in Twilio as defense in depth (in-memory counters reset on process restart).

## 8. Check the deployment

```bash
curl https://<host>/health
# {"status":"ok","calls":0}

curl -o /dev/null -w '%{http_code}\n' -X POST https://<host>/twiml
# 403: signature validation is on. 200 means TWILIO_AUTH_TOKEN is missing.

curl -o /dev/null -w '%{http_code}\n' -X POST https://<host>/twiml/handoff
# 403: signature validation is also on for the handoff action callback.
```

`GET /health` reports that the process is running and how many calls are active. The Docker image runs it every 30 seconds. It does not check Twilio, the model or the disk.

| Symptom | Likely cause |
|---|---|
| Container exits at once | Invalid setting (e.g. `SK…` instead of `AC…` in `TWILIO_ACCOUNT_SID`), or `LLM_API_KEY` missing; see `docker logs` |
| 500 on `/twiml` | `PUBLIC_WSS_URL` is missing or does not start with `wss://` |
| 403 in Twilio's error log | `PUBLIC_BASE_URL` differs from the webhook host, or the token is wrong |
| Call connects, then drops | `PUBLIC_WSS_URL` is wrong or lacks `/ws`, or the addendum is not accepted |
| Call hears "la línea está ocupada" | One of the call caps (`MAX_CONCURRENT_CALLS`, `MAX_CALLS_PER_HOUR`, `MAX_CALLS_PER_DAY`, `MAX_CALLS_PER_CALLER_PER_HOUR`) was reached |
| Agent apologises on every turn | Wrong model key or name, or the model quota is used up |
| Orders disappear after a deploy | `STATE_FILE` is not on the persistent disk |

## 9. Demo checklist

- [ ] `/health` is OK and unsigned `/twiml` and `/twiml/handoff` requests return 403
- [ ] The demo page shows the right number
- [ ] A new caller completes an order (after explicit confirmation of the read-back summary), and it appears on the page
- [ ] The SMS arrives, or the page shows it as simulated
- [ ] The same phone calls again, is greeted by name and repeats the order
- [ ] Interrupting the agent stops it
- [ ] "Can we speak English?" changes both the voice and the recognition, and Spanish works again afterwards
- [ ] "Quiero hablar con una persona": the goodbye line is heard and Twilio dials `HANDOFF_PHONE_NUMBER` (or hangs up cleanly if unset)
- [ ] Orders are still there after a restart
- [ ] Test data is reset before recording or judging
- [ ] The Twilio balance, rate limits and model quota cover the calls through February 16
