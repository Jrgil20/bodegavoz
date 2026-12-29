# Requisitos funcionales: BodegaVoz

Cada requisito es verificable, tiene prioridad MoSCoW y pertenece a exactamente una feature. No se reutilizan IDs retirados.

## Requisitos

### RF-001 — Atención de la llamada con TwiML de Conversation Relay
- **Requisito:** El sistema debe responder `POST /twiml` con TwiML que conecta la llamada a `<ConversationRelay>` con la URL WebSocket (`wss://`), idioma y saludo de bienvenida configurables.
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-01
- **Criterios de aceptación:**
  1. La respuesta es XML válido con `Content-Type: text/xml` y contiene `<ConversationRelay url="{PUBLIC_WSS_URL}">`.
  2. Si `PUBLIC_WSS_URL` falta o no empieza por `wss://`, responde error 500 con mensaje claro.
- **Estado:** Confirmado

### RF-002 — Conversación de voz con streaming y fin de turno
- **Requisito:** El sistema debe atender el WebSocket de Conversation Relay (`setup`, `prompt`, `interrupt`, `dtmf`, `error`) y transmitir la respuesta del LLM en tokens `text` sucesivos, cerrando con `last: true`.
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-01
- **Criterios de aceptación:**
  1. Ante un `prompt` con `last: true`, el servidor envía al menos un mensaje `text` y el último con `last: true`.
  2. Cada conexión mantiene su propio historial y estado de carrito, sin mezclarse con otras llamadas.
- **Estado:** Confirmado

### RF-003 — Corte por interrupción
- **Requisito:** El sistema debe abortar la generación en curso al recibir `interrupt` y descartar los tokens pendientes de ese turno.
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-01
- **Criterios de aceptación:**
  1. Tras un `interrupt`, no se envían tokens del turno abortado.
  2. El historial conserva solo lo efectivamente dicho y el siguiente `prompt` responde con normalidad.
- **Estado:** Confirmado

### RF-004 — Catálogo semilla con búsqueda
- **Requisito:** El sistema debe cargar un catálogo semilla de ~38 productos de Venezuela (id, nombre, alias coloquiales, precio USD, existencias, unidad) y buscar por nombre o alias.
- **Actor:** Agente / Cliente final
- **Prioridad:** Must
- **Feature:** F-02
- **Criterios de aceptación:**
  1. La búsqueda "harina" encuentra Harina PAN y "pan" no la confunde con panadería inexistente.
  2. Los resultados incluyen precio y existencias actuales.
- **Estado:** Confirmado

### RF-005 — Carrito por llamada con validación de stock y precio
- **Requisito:** El sistema debe agregar, actualizar (cantidad 0 elimina) y listar ítems del carrito de la llamada usando siempre el precio del catálogo y rechazando cantidades sin existencias.
- **Actor:** Agente / Cliente final
- **Prioridad:** Must
- **Feature:** F-02
- **Criterios de aceptación:**
  1. Agregar un producto descuenta visualmente la disponibilidad del carrito y calcula el total en USD.
  2. Pedir más que las existencias devuelve un error en español comprensible para el LLM.
- **Estado:** Confirmado

### RF-006 — Tool calling del LLM
- **Requisito:** El sistema debe exponer al LLM las herramientas de catálogo, carrito, pedido y estado, y ejecutar el bucle de tool calls (máximo 5 iteraciones por turno).
- **Actor:** Agente
- **Prioridad:** Must
- **Feature:** F-02
- **Criterios de aceptación:**
  1. Un tool call del modelo se ejecuta y su resultado vuelve al modelo antes de la respuesta final.
  2. Al superar 5 iteraciones el turno se cierra con un mensaje de disculpa en español.
- **Estado:** Confirmado

### RF-007 — Creación persistida del pedido
- **Requisito:** El sistema debe crear y persistir un pedido con identificador, cliente (teléfono y nombre), líneas con precio congelado, total USD, estado inicial "Por confirmar" y decremento de existencias.
- **Actor:** Cliente final / Bodega
- **Prioridad:** Must
- **Feature:** F-03
- **Criterios de aceptación:**
  1. Confirmar un pedido lo deja guardado y consultable tras reiniciar el servidor.
  2. El pedido no se crea con carrito vacío ni sin nombre y dirección del cliente.
- **Estado:** Confirmado

### RF-008 — SMS de resumen del pedido
- **Requisito:** El sistema debe enviar un SMS al teléfono del cliente con el id y total del pedido; si no hay credenciales Twilio, debe registrar el envío como simulado sin fallar.
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-03
- **Criterios de aceptación:**
  1. Con credenciales configuradas, hace la llamada REST de Twilio al endpoint de mensajes.
  2. Sin credenciales, responde `{ sent: false, status: "simulated" }` y el pedido se crea igual.
- **Estado:** Confirmado

### RF-009 — Identificación del cliente por teléfono
- **Requisito:** El sistema debe identificar al llamante por su número entrante y crear o actualizar su ficha (teléfono, nombre, pedidos previos).
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-04
- **Criterios de aceptación:**
  1. La primera llamada crea la ficha al confirmar el pedido.
  2. Una llamada posterior desde el mismo número recupera la ficha y su historial.
- **Estado:** Confirmado

### RF-010 — Repetir el pedido anterior
- **Requisito:** El sistema debe ofrecer al cliente recurrente repetir su último pedido y, si acepta, cargarlo al carrito validando existencias actuales.
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-04
- **Criterios de aceptación:**
  1. Si el último pedido tiene stock disponible, el carrito queda con las mismas líneas y cantidades.
  2. Si un producto no tiene stock, se informa y el resto se carga correctamente.
- **Estado:** Confirmado

### RF-011 — Saludo personalizado al cliente recurrente
- **Requisito:** El agente debe recibir en su contexto si el llamante es recurrente y su nombre, y saludarlo por su nombre al inicio de la conversación.
- **Actor:** Cliente final
- **Prioridad:** Must
- **Feature:** F-04
- **Criterios de aceptación:**
  1. La segunda llamada desde un número con pedidos previos produce un saludo con el nombre del cliente.
  2. Un número nuevo recibe el saludo genérico.
- **Estado:** Confirmado

### RF-012 — Sugerencias por afinidad de canasta
- **Requisito:** El sistema debe exponer una herramienta que sugiera productos complementarios según reglas de afinidad (p. ej. leche→cereal, cerveza→snacks) y el agente debe ofrecerlos brevemente.
- **Actor:** Agente / Cliente final
- **Prioridad:** Should
- **Feature:** F-05
- **Criterios de aceptación:**
  1. Al agregar leche, la herramienta sugiere cereal del catálogo disponible.
  2. La sugerencia no repite productos que ya están en el carrito ni productos agotados.
- **Estado:** Confirmado

### RF-013 — Consulta de estado del pedido por voz
- **Requisito:** El sistema debe permitir consultar el estado de un pedido por su identificador o por el teléfono del cliente.
- **Actor:** Cliente final
- **Prioridad:** Should
- **Feature:** F-06
- **Criterios de aceptación:**
  1. Con el id o el teléfono, devuelve estado, total y fecha del pedido.
  2. Con datos inexistentes, responde un mensaje en español sin inventar pedidos.
- **Estado:** Confirmado

### RF-014 — Página web de demo observable
- **Requisito:** El sistema debe servir una página web pública con instrucciones para llamar y la lista de pedidos creados (id, cliente, ítems, total, estado).
- **Actor:** Jurado / Evaluador
- **Prioridad:** Should
- **Feature:** F-07
- **Criterios de aceptación:**
  1. `GET /` muestra la página de demo y `GET /api/orders` devuelve los pedidos en JSON.
  2. Un pedido creado por llamada aparece en la página sin reiniciar el servidor.
- **Estado:** Confirmado

### RF-015 — Modo mock offline
- **Requisito:** El sistema debe funcionar con `LLM_PROVIDER=mock` sin claves ni red, permitiendo completar un pedido de principio a fin en pruebas y demos locales.
- **Actor:** Desarrollador / Jurado
- **Prioridad:** Should
- **Feature:** F-07
- **Criterios de aceptación:**
  1. Con `LLM_PROVIDER=mock`, una prueba de integración por WebSocket crea un pedido sin llamadas externas.
  2. `npm test` pasa sin variables de entorno secretas.
- **Estado:** Confirmado

### RF-016 — Mínimo de orden
- **Requisito:** El sistema debe avisar cuando el total del carrito no alcanza el mínimo configurado (10 USD) y permitir completar el pedido solo si se alcanza.
- **Actor:** Cliente final / Bodega
- **Prioridad:** Could
- **Feature:** F-08
- **Criterios de aceptación:**
  1. Un pedido por debajo del mínimo se rechaza con el monto faltante.
  2. Al superar el mínimo se confirma normalmente.
- **Estado:** Confirmado

### RF-017 — Transferencia a humano / handoff
- **Requisito:** El sistema debe terminar la sesión con `handoffData` en español cuando el cliente pida hablar con una persona.
- **Actor:** Cliente final
- **Prioridad:** Could
- **Feature:** F-08
- **Criterios de aceptación:**
  1. El agente emite el mensaje `end` con el motivo.
- **Estado:** Confirmado

### RF-018 — Cambio de idioma en la llamada
- **Requisito:** El sistema debe permitir atender en inglés cuando el cliente lo pida.
- **Actor:** Cliente final
- **Prioridad:** Could
- **Feature:** F-08
- **Criterios de aceptación:**
  1. El agente continúa la conversación en inglés tras la solicitud.
- **Estado:** Confirmado

### RF-019 — Pagos y deudas del pedido
- **Requisito:** El sistema debe registrar pagos, deudas y fiado de los pedidos.
- **Actor:** Bodega
- **Prioridad:** Won't
- **Feature:** F-09
- **Criterios de aceptación:**
  1. No aplica en el MVP.
- **Estado:** Confirmado

### RF-020 — Red multi-bodega / multi-proveedor
- **Requisito:** El sistema debe soportar varias bodegas y proveedores con catálogos y existencias separados.
- **Actor:** Bodega / Proveedor
- **Prioridad:** Won't
- **Feature:** F-09
- **Criterios de aceptación:**
  1. No aplica en el MVP.
- **Estado:** Confirmado
