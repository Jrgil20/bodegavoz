# F2 report: handoff, language switch and deployment

Date: 2026-12-29. Environment: Linux, Node 24.15.0, Docker 29.5.0. Nothing is committed.

## Result

Callers can ask for a person (RF-017) and switch between Spanish and English (RF-018), and the app runs in Docker with a deployment guide. **The handoff ends the AI session but does not dial a person yet.** No real Twilio call, real SMS or real Gemini request has been made.

| Check | Result |
|---|---|
| `npm run check` | OK: no type errors; 81 tests, 81 passed, 0 failed, 0 skipped |
| `npm run demo:call -- --repeat` | Exit 0, two orders; Spanish output identical to F1 |
| `docker build` and run | OK, details below |

The 63 earlier tests still pass; only the expected list of tool names changed. 18 tests are new. No dependencies were added.

## What changed

| Area | Files |
|---|---|
| Tools `transfer_to_human` and `set_language` | `src/tools.ts`, `src/prompt.ts` |
| Stopping the turn after a handoff; fixed lines in both languages | `src/agent.ts` |
| `end` and `language` messages | `src/relay.ts`, `src/server.ts` |
| Spanish and English declared in the TwiML | `src/twiml.ts` |
| Offline model: handoff and full order in English | `src/mock-llm.ts` |
| Simulator accepts the new messages | `scripts/simulate-call.ts` |
| Tests | `test/agent.test.ts`, `test/relay.test.ts`, `test/tools.test.ts`, `test/twiml.test.ts`, `test/demo-call.test.ts`, `test/helpers.ts` |
| Packaging | `Dockerfile`, `.dockerignore`, `.env.production.example`, `.gitignore` |
| Docs | `docs/DEPLOY.md`, `README.md`, `F2-REPORT.md` |

`docs/STATUS.md`, `docs/devpost-submission.md`, `docs/architecture.*` and `docs/screenshots/` are also uncommitted, but were not created or edited in this work.

## Behaviour worth knowing

- **Handoff:** the agent says one line, the relay closes the reply and sends `end` with `callSid`, `sessionId` and `reason`. Nothing is sent after it, and later prompts are ignored. If the caller speaks again before the transfer runs, the new request replaces it, as in any other turn. The reason is not logged, because it could contain personal data.
- **Language needs TwiML too:** Twilio only switches with a plain `language` message to [languages the session already has](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages#switch-language-message). `/twiml` now declares `es-MX` and `en-US`, with the Joanna-Neural voice for English.
- **Still in Spanish after a switch:** product names and the SMS.
- **`VOICE_LANGUAGE` should stay Spanish.** An English value changes the voice, but the agent's instructions still start in Spanish.
- **Offline model limits:** "English please, I want two coffees" only switches the language, so the order must be repeated. In English mode, a name or address containing "Spanish" or "Castellano" is taken as a language request.

## Docker result

Image `bodegavoz`, 393 MB, built from `node:24-slim`. Tested on port 39871, because 3000 was in use:

- `/health` returned `{"status":"ok","calls":0}` with a temporary `STATE_FILE`, and the container health check reached `healthy`.
- The process runs as uid 1000.
- With settings based on `.env.production.example` and a dummy auth token, an unsigned `POST /twiml` returned 403.
- An empty directory mounted on `/app/data` works, because the server reads a catalog copy outside the volume.
- Orders in Spanish and in English were created, and survived replacing the container.
- A request for a person ended with `end`, and two more prompts got no reply.
- `docker stop` takes under a second but reports exit code 1 instead of 0.

Test containers and volumes were removed; the image remains.

## `npm run check` output

```text
> bodegavoz@0.1.0 check
> npm run typecheck && npm test


> bodegavoz@0.1.0 typecheck
> tsc --noEmit


> bodegavoz@0.1.0 test
> node --import tsx --test test/*.test.ts

✔ transmite el texto por partes y lo guarda en el historial (17.923682ms)
✔ ejecuta la herramienta y devuelve el resultado al modelo antes de responder (8.560877ms)
✔ corta tras cinco iteraciones de herramientas con una disculpa (6.997043ms)
✔ un fallo o una respuesta vacía del modelo termina en una disculpa (7.189227ms)
✔ al interrumpir no se dice nada más y el historial guarda solo lo escuchado (18.326942ms)
✔ interrumpir la voz de un turno ya generado también recorta el historial (3.575013ms)
✔ un pedido creado durante la interrupción queda en el historial antes del turno siguiente (13.119401ms)
✔ un prompt nuevo reemplaza al turno en curso (5.270901ms)
✔ el prompt del sistema exige confirmación e incluye al cliente recurrente (7.929574ms)
✔ la transferencia termina el turno sin otra petición al modelo ni más herramientas (10.111895ms)
✔ una transferencia silenciosa dice una frase breve en el idioma activo (12.522664ms)
✔ una transferencia con datos inválidos vuelve al modelo (6.693071ms)
✔ una transferencia ya ejecutada se informa aunque el turno se interrumpa (7.754191ms)
✔ las disculpas siguen el idioma activo (8.383746ms)
✔ el prompt del sistema explica el cambio de idioma y la transferencia (0.33491ms)
✔ busca por nombre y alias sin importar acentos, mayúsculas o plurales (4.509358ms)
✔ pan encuentra el pan canilla antes que la harina (0.701253ms)
✔ no devuelve nada para productos inexistentes o consultas vacías (1.451438ms)
✔ respeta el límite de resultados (0.575265ms)
✔ resuelve solo coincidencias únicas (1.574931ms)
✔ cada alias identifica a su propio producto (29.88533ms)
✔ las reglas de afinidad solo citan productos del catálogo (0.531793ms)
✔ arranca sin variables de entorno, en modo mock y sin mínimo de orden (7.799422ms)
✔ trata los valores vacíos como ausentes (0.475961ms)
✔ rechaza valores inválidos y un proveedor real sin clave (4.770035ms)
✔ solo habilita SMS con las tres credenciales (1.205092ms)
✔ acepta el teléfono de la demo como lo escribe la gente y rechaza lo que no es un teléfono (4.095693ms)
✔ demo:call --repeat completa dos llamadas e ignora las credenciales de Twilio (1155.522241ms)
✔ la simulación termina cuando el modelo cambia de idioma y transfiere la llamada (806.973662ms)
✔ transmite texto y arma los argumentos fragmentados de una herramienta (59.465886ms)
✔ separa llamadas paralelas que comparten índice y conserva los metadatos del proveedor (15.352496ms)
✔ un pedido completo por voz se crea y cada respuesta cierra con last:true (108.586835ms)
✔ un cliente recurrente es saludado por su nombre y puede repetir su pedido (96.052131ms)
✔ tras interrupt no llegan tokens del turno abortado y el siguiente responde (17.267317ms)
✔ dos llamadas simultáneas no comparten carrito ni historial (50.170914ms)
✔ tolera dtmf, errores, parciales y mensajes inválidos (13.054012ms)
✔ al pedir una persona se despide, envía end al final y calla (11.082914ms)
✔ un prompt posterior a la transferencia no llega al modelo y el motivo no se registra (11.648736ms)
✔ reconoce las formas de pedir una persona sin confundir otras frases (74.02097ms)
✔ el mensaje language sale antes de las palabras en el idioma nuevo (14.64525ms)
✔ un pedido completo se puede hacer en inglés (63.642676ms)
✔ cambiar de idioma con una pregunta pendiente no guarda la petición como respuesta (53.395157ms)
✔ el idioma inicial sale de VOICE_LANGUAGE (24.488936ms)
✔ /health cuenta las llamadas activas (103.020406ms)
✔ /twiml responde XML, o 500 si falta la URL pública (40.831932ms)
✔ con TWILIO_AUTH_TOKEN, /twiml exige una firma válida (112.639448ms)
✔ con TWILIO_AUTH_TOKEN, /ws rechaza conexiones que no vienen de Twilio (17.630273ms)
✔ un pedido por /ws aparece en la API, protege los datos del cliente y sobrevive al reinicio (154.383913ms)
✔ / sirve la página de demo completa y sin recursos externos (26.797468ms)
✔ /api/meta tiene valores por defecto (9.885108ms)
✔ /api/meta muestra la configuración sin filtrar secretos (16.759548ms)
✔ sin credenciales simula el envío (40.948793ms)
✔ con credenciales llama a la API de mensajes de Twilio (12.602046ms)
✔ un fallo de Twilio o de red se informa sin lanzar (7.710523ms)
✔ quita markdown y emojis sin tocar números ni direcciones (2.196173ms)
✔ el resultado no depende de cómo se corte la transmisión (9.529871ms)
✔ el pedido, el cliente y el stock sobreviven a un reinicio (78.014134ms)
✔ un pedido rechazado no cambia nada, aunque falle en la última línea (2.208306ms)
✔ si el disco falla, la memoria conserva el estado anterior (1.785409ms)
✔ un número nuevo no crea ficha hasta confirmar; uno conocido actualiza su última llamada (5.721813ms)
✔ un archivo dañado detiene el arranque sin sobrescribirse (1.521372ms)
✔ expone un esquema de objeto por herramienta (1.812269ms)
✔ el carrito suma, actualiza, elimina y calcula totales exactos (8.832806ms)
✔ la búsqueda descuenta lo que ya está en el carrito (2.905025ms)
✔ los errores vuelven en español y no alteran el carrito (4.134491ms)
✔ acepta null en los campos opcionales (1.874581ms)
✔ sugiere complementos disponibles que no están en el carrito (34.297508ms)
✔ confirmar guarda el pedido, aparta stock, avisa por SMS y vacía el carrito (6.842146ms)
✔ no crea el pedido sin carrito, nombre, dirección o teléfono visible (2.669082ms)
✔ dos llamadas no pueden vender las mismas existencias (5.158468ms)
✔ el mínimo de orden, si está activo, indica cuánto falta (4.688039ms)
✔ repite el último pedido y separa lo que ya no alcanza (5.181066ms)
✔ consulta el estado por número dictado, por teléfono local o por la llamada (5.331081ms)
✔ transfer_to_human devuelve el motivo, con uno por defecto, y limita su largo (2.206337ms)
✔ set_language cambia el idioma activo, avisa y rechaza otros idiomas (2.205044ms)
✔ deduce el idioma inicial del código configurado (0.225217ms)
✔ genera ConversationRelay con los atributos configurados (1.417864ms)
✔ escapa los caracteres especiales de XML (0.296617ms)
✔ exige una URL wss:// (0.869617ms)
✔ la firma coincide con el ejemplo publicado por Twilio (0.987051ms)
✔ declara español e inglés para poder cambiar de idioma en la llamada (0.591652ms)
ℹ tests 81
ℹ suites 0
ℹ pass 81
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 2351.681849
```

## Pending

1. **Real transfer:** add an `action` URL to `<Connect>` that returns `<Dial>` with the shop's number. Until then the agent says it is transferring the caller and the call ends.
2. **Real call:** confirm that Twilio accepts the `<Language>` settings, that both voices and the switch work, and that the transfer line is heard in full before `end` closes the session.
3. **Real model:** check that Gemini calls both tools at the right moment.
4. **Twilio credit:** requests are paused until January 4, 2027 (reopen January 4; request on January 5). Request the code by January 22, 12:00 pm PT; it [expires on January 25](https://twilio.devpost.com/rules). Judging runs until February 16, so the number needs its own balance.
5. **Public host:** none chosen, and none of the hosts in `docs/DEPLOY.md` has been tested.
6. **CI:** has not run on these changes, because nothing was pushed.
