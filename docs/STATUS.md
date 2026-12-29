# Estado del proyecto — BodegaVoz

Actualizado: 2026-12-29.

## Resumen

- **Repo público:** https://github.com/Jrgil20/bodegavoz (licencia MIT, rama `main`).
- **Hackathon:** Twilio Voice AI Hackathon, **Track 1 — The Voice AI Agent** (registrado en Devpost; envío pendiente).
- **Código:** backend completo (F0), página de demo + simulador + README + CI (F1), handoff a humano + cambio de idioma + Docker/deploy (F2), y endurecimiento previo al 5 de enero: transferencia real `<Connect action="/twiml/handoff">` + `<Dial>` (`HANDOFF_PHONE_NUMBER`), confirmación de pedido forzada en código (`prepare_order` + `confirm_order` en turno posterior con token y versión de carrito), rate limiting / topes de consumo (`src/limits.ts`) y validación de `TWILIO_ACCOUNT_SID` (`AC…`, rechazando API Keys `SK…`). Ver `F0-REPORT.md`, `F1-REPORT.md`, `F2-REPORT.md`.
- **Probado con Gemini real en local (29 dic):** `LLM_PROVIDER=gemini` + `gemini-3.5-flash-lite` completó `npm run demo:call -- --repeat` en 47.7 s: 2 llamadas, saludo por nombre a la clienta recurrente, repetir último pedido, sugerencia por afinidad y pedidos BV-1001/BV-1002 creados.
- **Calidad:** `npm run check` (TypeScript estricto + tests offline) y CI de GitHub Actions en verde.
- **Artefactos listos:** capturas reales de la página de demo (`docs/screenshots/demo-desktop.png`, `demo-mobile.png`) tomadas con dos pedidos creados por el simulador; diagrama de arquitectura (`docs/architecture.png`, `docs/architecture.svg`); borrador de respuestas y guion de video en `docs/devpost-submission.md`.

## Pausa actual: crédito de Twilio (hasta el 5 de enero)

El proyecto está **pausado hasta el 5 de enero de 2027** por el crédito de Twilio: el formulario de solicitud del crédito de **$25** está **pausado por las fiestas**:

- Formulario: https://docs.google.com/forms/d/e/1FAIpQLSftUvw5FKWKEpHIqh9IXh5--xfCBVGX4uJku_1CMOw3ebT6bA/viewform
- Twilio no procesa solicitudes del **23 de diciembre al 4 de enero**; el formulario reanuda el **4 de enero de 2027** y la solicitud del código se hace el **5 de enero de 2027**.
- Fecha límite para pedir el código: **22 de enero de 2027, 12:00 pm PT** (16:00 VET). Una solicitud por participante; respuesta en hasta 3 días hábiles.
- El código promocional vence el **25 de enero de 2027, 5:00 pm PT**.
- El trial de Twilio **no** incluye Conversation Relay ni Agent Connect: hay que subir la cuenta aplicando el código.

Mientras el formulario está pausado hasta el 5 de enero, todo lo que no depende de Twilio quedó terminado, probado y documentado. Pendiente del usuario en `.env`: credenciales de Twilio correctas (`TWILIO_ACCOUNT_SID=AC…` y `TWILIO_AUTH_TOKEN`, rechazando `SK…` al arrancar), opcionalmente `HANDOFF_PHONE_NUMBER` para `<Dial>`, y elegir el hosting persistente sin suspensión (VPS con Docker, Render pago, Railway con `RAILWAY_RUN_UID=0`, Fly.io con `auto_stop_machines = "off"` o túnel `cloudflared` nombrado).

## Fechas clave

| Fecha (2027) | Evento |
|---|---|
| 5 ene | Pedir el código de $25 (el formulario reanuda el 4 ene) |
| 22 ene, 12:00 pm PT | Límite para pedir el código de $25 |
| 25 ene, 9:00 pm VET (01:00 UTC del 26) | Cierre de envíos del hackathon |
| 25 ene, 5:00 pm PT | Vence el código promocional |
| 4–16 feb | Jueceo (hasta el 16 feb, noche) |
| 19 feb | Anuncio de ganadores |

Los jueces pueden llamar hasta el final del juicio, así que el número Twilio necesita **saldo propio** después del crédito promocional.

## Qué hacer al reanudar (5 de enero)

1. Pedir el código de $25 con el formulario (cuenta Twilio ya creada) el 5 de enero.
2. Generar la API key gratis de Gemini en Google AI Studio y guardarla en `.env` local (nunca en el repo):
   `LLM_PROVIDER=gemini`, `LLM_MODEL=gemini-3.5-flash-lite`, `LLM_API_KEY=...`.
3. Comprar un número local de Twilio y aplicar el código (subir la cuenta desbloquea Conversation Relay/Agent Connect).
4. Elegir hosting público con disco persistente para `STATE_FILE` (ver `docs/DEPLOY.md`): opciones con Docker o túnel `cloudflared`.
5. Configurar el número: webhook de voz `POST https://<host>/twiml`; en el servidor `PUBLIC_WSS_URL=wss://<host>/ws` y `PUBLIC_BASE_URL=https://<host>` (deben coincidir exactamente para la validación de firma). Poner `DEMO_PHONE_NUMBER` para que la página muestre el número.
6. Hacer la primera llamada real: verificar voz `es-MX` + Amazon `Mia-Neural`, latencia (RNF-001), SMS real y creación del pedido.
7. Grabar el video con una llamada real (las reglas exigen traducción al inglés del video; sin marcas de terceros) y tomar capturas reales del demo público.
8. Enviar en Devpost: el usuario debe **confirmar explícitamente** la aceptación de reglas (`https://twilio.devpost.com/rules`), términos (`https://info.devpost.com/terms`) y elegibilidad; las respuestas del formulario están en `docs/devpost-submission.md`; subir `docs/architecture.png` como diagrama de arquitectura.

## Retomar desde un clon nuevo (u otra máquina)

Todo el código, los tests, la documentación, el diagrama, las capturas y los borradores están en el repo (`main` = `8f85da4` o posterior). Lo que **no** está en el repo (a propósito) y hay que recrear en local:

- **`.env`**: copiar `.env.example` y rellenar las claves reales (nunca commitearlas):
  ```bash
  git clone https://github.com/Jrgil20/bodegavoz.git && cd bodegavoz
  cp .env.example .env && chmod 600 .env
  ```
  - `LLM_PROVIDER=gemini`, `LLM_MODEL=gemini-3.5-flash-lite`, `LLM_API_KEY=<API key de Google AI Studio>`
  - `TWILIO_ACCOUNT_SID=AC…` y `TWILIO_AUTH_TOKEN=<Auth Token>` (no sirve una API Key `SK…`)
- **`.local/`** (ignorado por git): copia local del ledger de Perplexity; el resumen de presupuesto está abajo y en este mismo archivo.
- **Cuenta Twilio / Devpost**: el registro del hackathon y la cuenta de Twilio viven en sus webs, no en el repo (Devpost: `registered`, envío pendiente).

Comprobación rápida tras clonar:

```bash
npm ci
npm run check                          # typecheck + 98 tests offline
set -a && . ./.env && set +a
npm run demo:call -- --repeat          # prueba local con Gemini real (sin Twilio)
```

Mapa de archivos para retomar: `docs/STATUS.md` (este archivo: pausa, fechas y plan) · `docs/DEPLOY.md` (Docker, túnel, Twilio paso a paso) · `docs/devpost-submission.md` (respuestas del formulario + guion del video) · `docs/architecture.png` (diagrama para Devpost) · `README.md` (arquitectura, configuración y límites) · `F0/F1/F2-REPORT.md` (evidencia de cada fase).

## Presupuesto Perplexity (allowance Engineering)

- Tope de implementación acordado: **5,000 créditos** (mitad de los 10,000 del hackathon). Detalle en `.local/BUDGET.md`.
- Estado: **3,047.27 / 5,000 créditos** usados en la implementación (F0 570.55 + F1 1,097.05 + F2 1,337.45 + ping/placeholder 42.22); quedan **1,952.73** de la mitad. Allowance Engineering restante: **82,069.95 / 105,000**.
- La otra mitad del presupuesto del hackathon (5,000) queda para la conexión real con Twilio, depuración de llamadas reales y artefactos del envío.
