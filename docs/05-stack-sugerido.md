# Stack sugerido: BodegaVoz

La recomendación es una propuesta, no una decisión cerrada. Cada elección se vincula con restricciones o requisitos ya documentados.

## Restricciones consideradas
- Hackathon Twilio Voice AI Track 1: llamada real, Conversation Relay recomendado, cierre 25 ene 2027 (entrega objetivo 20 ene).
- Equipo de una sola persona; presupuesto de infraestructura mínimo ($25 crédito Twilio, Gemini free tier, hosting/túnel gratuito).
- Demo aislada, repo público sin referencias a marcas de otros proyectos.
- RNF-008: debe correr local sin claves con `LLM_PROVIDER=mock`.
- RNF-006: TypeScript estricto y tests automatizados sin red.

## Recomendación
| Área | Tecnología sugerida | Justificación |
|---|---|---|
| Backend | Node.js 24 + TypeScript estricto (ESM), `express`, `ws`, `zod`, SDK `openai` apuntando al endpoint compatible de Gemini | Un solo proceso sirve HTTP (`/twiml`, `/`, `/api/orders`, `/health`) y WebSocket (`/ws`) con Conversation Relay; `openai` permite cambiar de proveedor por variables de entorno; RNF-006 y RNF-008. |
| Voz | Twilio Conversation Relay (STT Deepgram, TTS Amazon `Mia-Neural`, `es-MX`) | Recomendado por Twilio para proyectos nuevos; maneja STT/TTS/interrupciones/turn-taking y reduce el código propio (RF-001 a RF-003). |
| LLM | Gemini Flash vía Google AI Studio (free tier) con API compatible OpenAI, configurable por env | Latencia baja y tool calling suficiente; costo cero en desarrollo (restricción de presupuesto); el adaptador `LLM_PROVIDER=mock` cubre tests y demos offline (RF-015). |
| Datos | Archivos JSON versionables (`data/catalog.json` semilla + `orders.json`/`customers.json` o SQLite local) con escritura atómica | Cero infraestructura; suficiente para una bodega y demo; fácil de inspeccionar por los jueces (RF-004, RF-007, RF-009). |
| Frontend demo | Página servida por Express (HTML + JS ligero, sin build) que consume `GET /api/orders` | Peso mínimo, misma app y mismo deploy; muestra pedidos en vivo e instrucciones (RF-014). |
| SMS | REST de Twilio con `fetch` (sin SDK) cuando hay credenciales; simulado si no | Cumple RF-008 sin dependencias extra. |
| Pruebas | `node:test` + `node:assert/strict` con `tsx` y pruebas unitarias/integración (servidor real en puerto efímero + cliente `ws`) | RNF-002, RNF-006, RNF-008; corre en CI de GitHub Actions. |
| Despliegue demo | `cloudflared` tunnel para desarrollo local y un host gratuito de Node (Render/Railway/Fly) o VPS propio para la URL pública + número Twilio | Twilio exige `wss://` público; el túnel resuelve el demo y el host mantiene el número activo hasta el final del concurso. |
| Repo | GitHub público `Jrgil20/bodegavoz`, licencia MIT, temas (`twilio`, `voice-ai`, `hackathon`, `conversation-relay`, `gemini`, `nodejs`, `typescript`, `voice-agent`), descripción corta | Requisito del hackathon: repo público con licencia detectable. |

## Alternativa
| Área | Tecnología alternativa | Ventaja y costo de cambio |
|---|---|---|
| Backend | Python 3.12 + FastAPI + `websockets` | Buen soporte; costo: starter kits de Twilio en Python existen, pero el ecosistema del usuario y del proyecto es TypeScript. |
| LLM | Groq (Llama/otros) u OpenAI | Más velocidad o calidad; costo: requiere otra API key y salir del free tier. |
| Datos | SQLite con `node:sqlite` o `better-sqlite3` | Consultas más ricas; costo: dependencia nativa y más código para el mismo demo. |
| Despliegue | Solo `cloudflared` + laptop encendida durante el concurso | Cero costo; costo: disponibilidad si la laptop se apaga (RNF-003). |

## Riesgos y decisiones pendientes
- **Voz de Conversation Relay:** verificar que `ttsProvider=Amazon` y `voice=Mia-Neural` con `es-MX` conecte sin error 64101; si falla, usar los valores por defecto de Twilio o Google TTS.
- **Gemini free tier:** límites de tasa y disponibilidad del endpoint compatible OpenAI con tool calling; validar con llamada real y tener el mock como respaldo para el video.
- **Latencia real:** medir RNF-001 con Gemini Flash; si supera el umbral, probar streaming de tokens y respuestas más cortas.
- **Crédito Twilio:** el promo de $25 debe pedirse antes del 22 ene 12 pm PT (pausa por fiestas del 23 dic al 4 ene) y el trial no incluye Conversation Relay hasta aplicar el código.
- **LLM key:** el usuario debe generar gratis su Gemini API key en Google AI Studio para la llamada real.
- **Número Twilio:** mantenerlo activo hasta el 19 feb 2027 (juicio); requiere saldo tras el promo.
- **Hosting público:** decidir entre túnel local y host gratuito para la URL de demo que consumen los jueces.

## Siguiente paso
Validar este stack con el usuario y pasar al diseño de arquitectura y a la implementación F0 (crear el repo `bodegavoz` en GitHub, scaffold, backend, pruebas y página de demo) con el tope de 5,000 créditos Perplexity.
