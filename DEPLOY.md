# Puesta en marcha de BarberFlowBR 2.0

Es el mismo repo, el mismo Worker y la misma D1 de la 1.0: se reemplaza el contenido y se vuelve a publicar.

## 1. Antes de subir (1 minuto)
En Cloudflare → **D1** → tu base → anotá la hora actual (Time Travel permite volver a ese momento si hiciera falta).

## 2. Subir la 2.0 al repo
1. En el repo `barberflowbr` borrá lo viejo (`worker.js`, `wrangler.toml`, `catalogo/`, `logo.png`, `logo-circular.png`, `BarberFlowBR-v11-Cloudflare.zip`).
2. Subí **el contenido** de esta carpeta (no la carpeta): `wrangler.toml` tiene que quedar en la raíz, con `public/` al lado.
3. Cloudflare publica solo al hacer el push. `wrangler.toml` ya apunta a la D1 existente (`database_id`).

## 3. Primer arranque
Abrí `https://<tu-dominio>/gestion/`. En esa primera visita el Worker crea las tablas nuevas y migra todo (ver `MIGRACION.md`). Entrá como **Santi** con el PIN de siempre.

Chequeos rápidos: Clientes (cantidad), Agenda (turnos de los próximos días), Ajustes → Servicios y horarios, y una reserva de prueba desde `/reservar/`.

## 4. Avisos push
Los secrets `VAPID_PUBLIC`, `VAPID_PRIVATE` y `VAPID_SUBJECT` de la 1.0 siguen valiendo, así que los avisos de Santi y de los clientes siguen andando. Si el celular de Santi no recibe, en Mi día / Ajustes tocar **Activar avisos** y **Enviar aviso de prueba**.

## 5. Después de migrar
1. Finanzas → **Cambiar PIN** (arranca con 3001).
2. Ajustes → Seguridad: revisá la pregunta de seguridad.
3. Ajustes → Datos de la barbería: Instagram y logo (opcional).
4. Cuando todo esté bien, podés borrar el secret `SYNC_KEY` (ya no se usa).

## Si algo no anda
- *No entra al panel:* esperá un minuto tras el deploy; la primera visita crea las tablas.
- *Logs:* Worker → Logs (ya activados).
- *Volver atrás:* D1 → Time Travel a la hora anotada y publicar de nuevo el commit anterior.
