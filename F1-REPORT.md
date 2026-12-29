# F1 report: demo page, call simulator, docs and CI

Date: 2026-12-29. Environment: Linux, Node 24.15.0. Nothing is committed.

## Result

Judges can watch orders arrive on a live page and run a full simulated call with one command, without keys. No real Twilio call, real SMS or real Gemini request has been made.

| Check | Result |
|---|---|
| `npm run check` | OK: no type errors; 63 tests, 63 passed, 0 failed, 0 skipped |
| `npm ci` + `npm run check` in a clean copy | OK: 0 vulnerabilities, 63 of 63 passed |
| `npm run demo:call` | Exit 0, one order |
| `npm run demo:call -- --repeat` | Exit 0, two orders |
| Demo page in headless Chrome | OK at 360, 390, 768 and 1280 px, light and dark |

All F0 tests still pass; one gained two assertions for the new settings. The placeholder-page test was replaced by one for the real page, and 4 tests are new. No dependencies were added.

## `npm run demo:call` output

```text
Cliente: Quiero dos harina de maíz y un café
Agente:  Agregué 2 de Harina de maíz precocida blanca 1 kg, 1 de Café molido 250 g. Vas por 5.70 dólares. ¿Quieres agregar también Queso blanco duro 500 g?
...
Cliente: Sí, confirmo
Agente:  Listo, tu pedido BV-1001 quedó creado por 9.50 dólares. Gracias por llamar.

BV-1001 | María Pérez | ***1122 | Por confirmar | SMS: simulated
  Total: 9.50 USD
```

The caller accepts one suggestion and declines the next. With `--repeat`, the second call opens with "Hola, María Pérez. ¿Quieres repetir tu último pedido o prefieres algo distinto?" and creates BV-1002 with the same items.

## What changed

| Area | Files |
|---|---|
| Demo page (RF-014) | `public/index.html`, `public/styles.css`, `public/app.js` |
| `GET /api/meta`, `BUSINESS_NAME`, `DEMO_PHONE_NUMBER` | `src/server.ts`, `src/config.ts`, `.env.example` |
| Call simulator | `scripts/simulate-call.ts`, `package.json`, `tsconfig.json` |
| Tests | `test/server.test.ts`, `test/config.test.ts`, `test/demo-call.test.ts` |
| Docs and CI | `README.md`, `.github/workflows/ci.yml`, `F1-REPORT.md` |

## Behaviour worth knowing

- **Page:** orders refresh every 3 seconds and pause while the tab is hidden. If the server stops, the last orders stay on screen with a notice. Caller-supplied text is never parsed as HTML.
- **`/api/meta`:** returns only the shop name, demo number, LLM provider and whether SMS is real or simulated.
- **Simulator:** reads only `LLM_*` variables from the shell, not `.env`, and ignores Twilio credentials so it cannot text a stranger. The script is written for the mock; a real model may ask different questions and make the final checks fail.

## Pending

1. **Real call:** the open items in [F0-REPORT.md](F0-REPORT.md) still apply (voice, latency, spoken confirmation).
2. **CI:** the workflow has not run on GitHub yet; it starts with the first push.
3. **Twilio credit:** the $25 code must be requested by January 22, 2027, 12:00 pm PT, and [expires on January 25](https://twilio.devpost.com/rules). Judging runs until February 16, so the number needs its own balance to stay active.
4. **Public host:** choose one that does not sleep and keeps `STATE_FILE` on a persistent disk.
5. **Submission:** the rules require an English translation of the video and forbid third-party trademarks in it without permission. The catalog was sanitized: brand-like product names were replaced by generic names (harina de maíz, cerveza pilsen, bebida de malta, snack de queso, detergente) so the demo and video avoid third-party trademarks.
6. **Not tested:** Firefox, Safari, physical phones and screen readers.
