# Alcance del MVP: BodegaVoz

## Incluido (IN)
- Línea telefónica Twilio con Conversation Relay y agente de voz en español con streaming y corte por interrupción.
- Catálogo del proveedor con existencias y precio fijo en USD (semilla de ~38 productos de Venezuela), carrito por llamada y validación de stock.
- Pedido real persistido: líneas con precio congelado, stock apartado, estado inicial "Por confirmar" y SMS de resumen (real si hay credenciales Twilio; simulado si no).
- Memoria entre llamadas: identificación del cliente por teléfono, saludo por nombre y oferta de repetir su pedido anterior.
- Sugerencias de complementos por afinidad de canasta (modelo simple: leche→cereal, cerveza→snacks, etc.).
- Demo autocontenida: repo público con pruebas, modo mock para correr sin claves, Gemini gratis para llamada real y página web para ver pedidos creados e instrucciones de llamada.
- Documentación, diagrama y guion de video.

## Excluido (OUT)
| Capacidad | Motivo |
|---|---|
| Pagos, deudas y fiado | No hace falta para demostrar la acción real (crear el pedido); agrega complejidad financiera. |
| Disputas, cortes y órdenes de proveedor reales, multi-bodega/multi-proveedor | Fuera del alcance de una demo de 3 semanas para una sola bodega. |
| Backoffice con autenticación y gestión de catálogo | El catálogo se edita por archivo semilla. |
| Integración con bases de datos, plataformas o código de otros proyectos del autor | El proyecto es independiente y no debe llevar marcas ni referencias a otros proyectos. |
| Apps móviles, WhatsApp, facturación | Canales y alcance fuera del hackathon. |
| Multi-idioma | Se prioriza español (supuesto confirmado). |

## Ideas futuras
- Mínimo de orden y hora de corte con aviso al cliente.
- Transferencia a un humano con contexto (handoff).
- Cambio de idioma en la llamada (español/inglés).
- Panel administrativo para la bodega con confirmación de pedidos.
- Recordatorios proactivos de reposición ("ya te queda poco café").

## Criterio de corte
Una petición entra al MVP solo si es necesaria para que una llamada real termine en un pedido persistido con resumen SMS, o para que el cliente recurrente sea reconocido y pueda repetir su pedido. Todo lo demás se anota como idea futura.
