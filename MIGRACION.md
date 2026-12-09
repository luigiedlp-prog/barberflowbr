# Migración BarberFlowBR 1.0 → 2.0

Pasa sola, una única vez, en el primer arranque del Worker (cuando alguien abre cualquier página). Es una sola transacción: si algo fallara no queda nada a medias y se reintenta en la próxima visita. Las tablas `bf_*` de la 1.0 **no se modifican ni se borran**: quedan de respaldo en la misma D1.

## Qué se migra
| 1.0 (`bf_*`) | 2.0 (`bp_*`) | Notas |
|---|---|---|
| Clientes | Clientes | Mismos ids, visitas, ausencias, total gastado y última visita |
| Turnos (pendientes, hechos, cancelados, no asistió) | Turnos | Todos quedan a nombre de Santi. Los hechos figuran cobrados en efectivo (la 1.0 no guardaba el medio de pago) |
| Servicios | Servicios | Mismos ids y precios; se les asignan las fotos de `public/img/` |
| Horarios, dirección, teléfono | Ajustes | Se copian tal cual |
| Bloqueos | Bloqueos | Día completo o por franja |
| Promociones (porcentaje) | Promos | Con sus servicios, fechas y mensaje |
| PIN de Santi y pregunta/respuesta de seguridad | Equipo y Seguridad | **El PIN y la respuesta de la 1.0 siguen valiendo**; se pasan al formato nuevo en el primer ingreso |
| Suscripciones de avisos (Santi y clientes) | Avisos | Siguen funcionando si el dominio y los secrets son los mismos |
| Últimos avisos del panel | Avisos | Los 60 más recientes |

## Qué no se migra
- Contadores de cancelaciones y cancelaciones tardías por cliente (la 1.0 no registraba cobros). Los turnos cancelados sí pasan.
- Resúmenes diarios (`bf_daily_summaries`): la 2.0 los calcula sola desde los turnos.
- Avisos a clientes ya enviados (`bf_client_notifications`).

## Configuración inicial de la 2.0
- Cancelación a menos de 1 hora: **avisa y registra el cobro del 50%** (equivale a la regla de la 1.0). Se cambia en Ajustes → Cancelaciones.
- **PIN de Finanzas** (pantalla nueva): arranca con el PIN temporal `3001`. Cambiarlo en Finanzas → Cambiar PIN.
- **Fidelidad** arranca inactiva: se activa en Gestión → Fidelidad.
- La sincronización con la barbería de Fausto queda apagada (`SYNC_ACTIVO = "0"`); se puede borrar el secret `SYNC_KEY` de Cloudflare.

## Si algo sale mal
D1 → tu base → **Time Travel** permite volver a cualquier minuto de los últimos días (hasta 30, según el plan). Para repetir la migración desde cero, borrar las tablas `bp_*` (las `bf_*` no hacen falta tocarlas) y abrir la página.
