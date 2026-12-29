# Features: BodegaVoz

Cada feature agrupa uno o más requisitos funcionales. Cada RF aparece aquí exactamente una vez.

## F-01 — Llamada de voz con agente
- **Descripción:** El cliente llama al número Twilio, Conversation Relay conecta por WebSocket y el agente responde en español en streaming, respetando interrupciones.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-001, RF-002, RF-003
- **Verificación:** POST `/twiml` devuelve TwiML con `<ConversationRelay>`; prueba de WebSocket con `prompt` e `interrupt`; llamada real al número Twilio.

## F-02 — Toma de pedido por voz
- **Descripción:** El agente consulta el catálogo semilla, arma el carrito de la llamada con precios del catálogo y existencias, usando tool calling del LLM.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-004, RF-005, RF-006
- **Verificación:** pruebas de catálogo, herramientas y bucle de tool calls; llamada real pidiendo 2–3 productos.

## F-03 — Pedido persistido y SMS
- **Descripción:** Al confirmar, se crea el pedido con precio congelado, stock apartado y estado "Por confirmar", y se envía (o simula) un SMS con el resumen.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-007, RF-008
- **Verificación:** prueba de persistencia y de SMS con `fetch` inyectado; pedido visible tras reiniciar; SMS recibido en llamada real si hay saldo Twilio.

## F-04 — Cliente recurrente y memoria
- **Descripción:** El sistema identifica al llamante por su teléfono, saluda por nombre si ya compró y le ofrece repetir su último pedido validando stock actual.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-009, RF-010, RF-011
- **Verificación:** prueba de integración con dos llamadas desde el mismo número; el segundo saludo usa el nombre y el carrito se precarga.

## F-05 — Sugerencias por afinidad de canasta
- **Descripción:** Una herramienta de afinidad sugiere complementos (leche→cereal, cerveza→snacks) y el agente los ofrece brevemente durante la llamada.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-012
- **Verificación:** prueba unitaria de afinidad y de sugerencias sin agotados ni repetidos; llamada de prueba donde el agente ofrece un complemento.

## F-06 — Consulta de estado por voz
- **Descripción:** El cliente puede preguntar por el estado de su pedido dando el id o desde su mismo teléfono.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-013
- **Verificación:** prueba de la herramienta de estado con id/teléfono existente e inexistente.

## F-07 — Demo observable y modo mock
- **Descripción:** Página web pública con instrucciones de llamada y pedidos en vivo; modo `LLM_PROVIDER=mock` para correr todo offline.
- **Corte del MVP:** incluida
- **Requisitos asociados:** RF-014, RF-015
- **Verificación:** `GET /` y `GET /api/orders`; prueba de integración WebSocket en modo mock creando un pedido; CI verde.

## F-08 — Extras implementados
- **Descripción:** Mínimo de orden configurable (`MIN_ORDER_USD`), transferencia a humano (handoff) y cambio de idioma español/inglés en la llamada.
- **Corte del MVP:** incluida. Nota: el handoff envía `end` con `handoffData` y cierra la llamada; conectar a un humano real con `<Connect action>` queda como seguimiento.
- **Requisitos asociados:** RF-016, RF-017, RF-018
- **Verificación:** pruebas unitarias y de relay en `test/tools.test.ts`, `test/relay.test.ts` y `test/agent.test.ts`; `npm run check` en verde (81 tests).

## F-09 — Fuera del MVP
- **Descripción:** Pagos/deudas y red multi-bodega/multi-proveedor.
- **Corte del MVP:** excluida
- **Requisitos asociados:** RF-019, RF-020
- **Verificación:** no aplica.

## Trazabilidad
| Requisito | Feature | ¿Incluido en el MVP? |
|---|---|---|
| RF-001 | F-01 | Sí |
| RF-002 | F-01 | Sí |
| RF-003 | F-01 | Sí |
| RF-004 | F-02 | Sí |
| RF-005 | F-02 | Sí |
| RF-006 | F-02 | Sí |
| RF-007 | F-03 | Sí |
| RF-008 | F-03 | Sí |
| RF-009 | F-04 | Sí |
| RF-010 | F-04 | Sí |
| RF-011 | F-04 | Sí |
| RF-012 | F-05 | Sí |
| RF-013 | F-06 | Sí |
| RF-014 | F-07 | Sí |
| RF-015 | F-07 | Sí |
| RF-016 | F-08 | Sí |
| RF-017 | F-08 | Sí (handoff cierra la llamada; transferencia real pendiente) |
| RF-018 | F-08 | Sí |
| RF-019 | F-09 | No (Won't) |
| RF-020 | F-09 | No (Won't) |
