# Visión del proyecto: BodegaVoz

## Resumen
BodegaVoz es una línea telefónica con un agente de voz en español que toma pedidos para una bodega de barrio. El cliente llama a un número, pide sus productos hablando naturalmente y el agente arma el pedido con el catálogo real del proveedor (existencias y precios fijos), lo deja creado en el sistema de la bodega y envía un SMS de resumen.

## Problema
Los clientes de una bodega de barrio piden por teléfono o WhatsApp. Fuera de horario nadie contesta, el tendero anota en papel o mensajes sueltos, y se pierden ventas o se cometen errores de precio y stock. Una bodega digital sin inventario propio vende el catálogo de un solo proveedor cuyas existencias cambian todo el tiempo.

## Propuesta de valor
- **Para el cliente final:** pedir por una llamada natural en español, sin app ni registro, con confirmación por SMS y reconocimiento al volver a llamar.
- **Para la bodega:** pedidos completos y persistidos, con precio congelado y stock apartado, sin trabajo manual.
- **Diferenciador:** memoria entre llamadas (reconoce al cliente recurrente y le ofrece repetir su pedido anterior) y sugerencias de complementos por afinidad de canasta.

## Objetivos
- Atender una llamada real con Twilio Conversation Relay y crear un pedido persistido.
- Reconocer a un cliente recurrente por su teléfono y ofrecerle repetir su último pedido.
- Entregar repo público, página de demo y video con llamada real para el envío al hackathon.

## Actores
| Actor | Necesidad o responsabilidad |
|---|---|
| Cliente final | Llamar, pedir productos con cantidades, confirmar y recibir el resumen. |
| Bodega digital (dueño/operador) | Recibir pedidos con precio congelado y stock apartado; en el MVP la confirmación es inmediata y el pedido nace "Por confirmar". |
| Proveedor (catálogo) | Fuente de productos, existencias y precio fijo; en el MVP se representa con datos semilla. |
| Jurado / evaluador | Probar la llamada, la página de demo y el repo público. |

## Criterios de éxito
| Criterio | Métrica o evidencia |
|---|---|
| Llamada real crea un pedido | Tras llamar al número Twilio, el pedido aparece en el almacén y en la página de demo con su resumen. |
| Memoria entre llamadas | Una segunda llamada del mismo teléfono saluda por nombre y ofrece repetir el pedido anterior. |
| Demo pública | Repo público con README, licencia y tests verdes; página demo accesible; video con llamada real. |
| Envío completo | Formulario de Devpost enviado antes del 20 de enero de 2027 con repo, video, URL de demo y número telefónico. |

## Supuestos
- Equipo de una sola persona (confirmado).
- Llamada en español, voz es-MX (confirmado).
- Sin marcas ni referencias a otros proyectos del autor en el repo público (confirmado).
- Semilla de catálogo de ~38 productos de Venezuela (confirmado como referencia; los precios son datos de demo).
- LLM en la nube con Gemini free tier (confirmado).
- Presupuesto: $25 de crédito Twilio (promoción del hackathon) y allowance de Perplexity con tope de 10,000 créditos, de los cuales 5,000 se usan en esta implementación (confirmado).
- Entrega objetivo del envío: 20 de enero de 2027 (confirmado).
