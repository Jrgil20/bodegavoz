# Requisitos no funcionales: BodegaVoz

Incluye solo categorías pertinentes. Toda afirmación de calidad tiene una métrica comprobable; las cifras propuestas se marcan como supuesto.

## Requisitos

### RNF-001 — Rendimiento: respuesta de voz
- **Categoría:** rendimiento
- **Requisito:** La primera palabra de la respuesta al primer `prompt` debe ser audible sin pausas incómodas y el turno debe cerrar en pocos segundos.
- **Métrica y umbral:** primer token `text` enviado al WebSocket en ≤ 1.5 s desde el `prompt` (p95) y fin de turno en ≤ 6 s para respuestas de hasta 3 oraciones, medido en 10 llamadas de prueba con Gemini Flash.
- **Verificación:** registro de timestamps por turno en los logs + muestra de 10 llamadas.
- **Supuesto:** Sí (umbrales propuestos; dependen de la latencia del proveedor).

### RNF-002 — Comportamiento bajo interrupción
- **Categoría:** rendimiento / usabilidad
- **Requisito:** Una interrupción debe detener la generación y el envío de tokens del turno en curso.
- **Métrica y umbral:** 100% de las pruebas de interrupción no reciben tokens del turno abortado tras el `interrupt`.
- **Verificación:** prueba automatizada de WebSocket con interrupción a mitad de turno.
- **Supuesto:** No

### RNF-003 — Disponibilidad para jueces
- **Categoría:** disponibilidad
- **Requisito:** El servidor debe arrancar con un comando y exponer salud, y la demo pública debe permanecer operativa durante el periodo de evaluación.
- **Métrica y umbral:** `GET /health` responde 200 en < 500 ms; disponibilidad objetivo 99% entre el 20 de enero y el 19 de febrero de 2027.
- **Verificación:** chequeo manual en el demo + endpoint `/health`; monitoreo básico o ping periódico.
- **Supuesto:** Sí (disponibilidad objetivo).

### RNF-004 — Seguridad de secretos y webhook
- **Categoría:** seguridad
- **Requisito:** El repo no debe contener credenciales y el webhook de voz debe validar la firma de Twilio cuando exista `TWILIO_AUTH_TOKEN`.
- **Métrica y umbral:** 0 secretos versionados (escaneo en CI); 100% de peticiones a `/twiml` con firma inválida rechazadas con 403 cuando la validación está activa; la página demo no expone teléfonos completos de clientes.
- **Verificación:** `.env.example`, `.gitignore`, prueba unitaria de firma y revisión del repo público.
- **Supuesto:** No

### RNF-005 — Privacidad de datos
- **Categoría:** privacidad
- **Requisito:** Solo se almacenan los datos necesarios (teléfono, nombre, dirección, pedido) y no se envían a terceros más allá de los proveedores declarados (Twilio, Gemini).
- **Métrica y umbral:** 0 datos de pago o documentos almacenados; los datos de demo se pueden borrar vaciando el archivo de pedidos/clientes.
- **Verificación:** revisión del esquema de persistencia y del README.
- **Supuesto:** No

### RNF-006 — Calidad y mantenibilidad
- **Categoría:** mantenibilidad
- **Requisito:** El código debe compilar en TypeScript estricto y tener pruebas automatizadas de los flujos críticos que corran sin red ni claves.
- **Métrica y umbral:** `npm run typecheck` sin errores y `npm test` 100% en verde en CI (GitHub Actions) en cada push.
- **Verificación:** workflow de CI y salida local de los comandos.
- **Supuesto:** No

### RNF-007 — Calidad de la experiencia de voz
- **Categoría:** usabilidad
- **Requisito:** El agente debe hablar español claro, frases de 1 a 3 oraciones, sin markdown ni emojis, confirmar datos antes de crear el pedido y pedir la información faltante.
- **Métrica y umbral:** 0 respuestas con markdown/emojis tras el sanitizador (prueba unitaria); en 5 llamadas de prueba el agente pide confirmación explícita antes de `confirm_order` en el 100% de los casos.
- **Verificación:** pruebas unitarias del sanitizador y del system prompt + llamadas de prueba.
- **Supuesto:** Sí (tamaño de la muestra).

### RNF-008 — Ejecución local sin claves
- **Categoría:** portabilidad
- **Requisito:** Cualquier evaluador debe poder correr el proyecto en local con Node 24 y `LLM_PROVIDER=mock`, sin claves ni servicios externos.
- **Métrica y umbral:** desde un clon limpio, `npm install && npm test` termina en verde sin variables de entorno en ≤ 2 minutos.
- **Verificación:** ejecución en copia limpia / CI.
- **Supuesto:** No

### RNF-009 — Observabilidad por llamada
- **Categoría:** operabilidad
- **Requisito:** El servidor debe registrar por llamada los eventos clave (setup, prompt, tool calls, pedido creado, errores) con identificador de sesión.
- **Métrica y umbral:** 100% de las llamadas de prueba dejan líneas de log con `callSid`/`sessionId` para setup, al menos un prompt y resultado (pedido o error).
- **Verificación:** revisión de logs durante una prueba de integración.
- **Supuesto:** No
