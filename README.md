# BarberFlowBR 2.0

Sistema de turnos y gestión de **BarberFlowBR** (Santi Toro) sobre Cloudflare Workers + **solo D1**. HTML, CSS y JS puros, sin frameworks.

Es el sistema de Fausto Furlano Buti Barber Shop (el más completo de Modus Grid) con la estética de BarberFlowBR: calle, neón, grotesca, street y Brasil (negro asfalto, verde y amarillo neón, azul, cinta de calle, tipografías Anton y Space Grotesk incluidas en `public/fonts/`, logo y fotos propias). Todo lo demás funciona igual.

## Qué incluye
- `/reservar/` · turnos online (con turno o sin turno por orden de llegada), adicionales, promos, cancelación con aviso (más/menos de 1 hora), `Mis turnos`.
- `/gestion/` · panel con PIN: **Mi día, Agenda, Equipo, Clientes, Finanzas** (con PIN aparte), **Fidelidad** y **Ajustes** (horarios, servicios, productos, promos, bloqueos, equipo, seguridad, cancelaciones, copias de seguridad).
- `/cargar/` · carga rápida de turnos y cortes desde el celular. `/tarjeta/` · tarjeta de puntos del cliente.
- Avisos push (equipo y clientes), recordatorios por cron cada 10 minutos, caja diaria, gastos fijos, comisiones, stock de productos.

## Estructura
```
worker.js          Worker (API + D1 + migración desde la 1.0)
loyalty.js         Fidelización y avisos a clientes
finpin.js          PIN de Finanzas
schema.sql         Esquema de referencia (el Worker lo crea solo)
wrangler.toml      Worker, assets, D1 y cron
public/            Páginas, estilos, imágenes e íconos
public/theme-bf.css  Estética BarberFlowBR (colores neón, tipografía, formas, fondos)
public/fonts/        Anton y Space Grotesk (se sirven desde el propio Worker, sin Google)
```

## Cambiar la estética
Los colores y la tipografía salen de `public/theme-bf.css` (variables al principio). Los íconos de la app instalada son `public/icon-192.png`, `icon-512.png` y `apple-touch-icon.png`; las fotos de los servicios, `public/img/`.

## Migración desde la 1.0
Ver `MIGRACION.md`. Resumen: usa la **misma base D1**, crea las tablas nuevas (`bp_*`) al lado de las viejas (`bf_*`) y copia todo solo en el primer arranque. Las tablas viejas no se tocan.
