# Turnos peluquería

Sistema web de turnos para peluquerías, con varios locales en la misma instalación: cada local tiene su link de reservas (`/mi-local`), sus profesionales con horarios propios y su propia cuenta de Mercado Pago para cobrar la seña. Incluye monorepo TypeScript, backend Express/PostgreSQL, pagos con Mercado Pago, notificaciones por outbox y un frontend React para el cliente.

## Decisiones de diseño

- Se eligió un monorepo con workspaces de npm para mantener el backend y frontend acoplados pero organizados.
- Se utilizó PostgreSQL 14 con `pg` y SQL directo, cumpliendo con la restricción del enunciado.
- La base de datos se modela con `TIMESTAMPTZ` y rangos temporales para evitar superposiciones.
- Se usa `docker-compose.yml` como infraestructura local mínima para arrancar la base de datos rápidamente.
- El frontend usa React, Vite, React Router y React Query; las llamadas a la API incluyen las cookies de sesión `httpOnly`.

## Estructura del proyecto

```
.
├── backend/
├── db/
├── frontend/
├── docker-compose.yml
├── package.json
├── README.md
└── .gitignore
```

## Requerimientos

- Node.js 20+
- Docker Desktop / Docker Engine
- npm

## Cómo correr la base local

```bash
npm install
docker compose up -d postgres
npm run db:migrate
```

En Windows PowerShell puedes copiar las variables de entorno así:

```powershell
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env
```

## Variables de entorno

Copia los ejemplos y ajusta los valores según tu entorno. `VITE_API_URL` apunta al prefijo de la API y por defecto es `http://localhost:4000/api`.
En producción, `JWT_SECRET` debe ser un secreto único de al menos 32 caracteres, `DB_PASSWORD` no puede quedar con el valor local de ejemplo, y Mercado Pago necesita `MP_CLIENT_ID`, `MP_CLIENT_SECRET`, `MP_OAUTH_REDIRECT_URL`, `TOKEN_ENCRYPTION_KEY`, `MP_WEBHOOK_SECRET` y un `MP_NOTIFICATION_URL` público HTTPS. `FRONTEND_URL` también debe usar HTTPS.

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

El `JWT_SECRET` de ejemplo sirve solo para desarrollo local. En producción debe reemplazarse por un secreto propio de al menos 32 caracteres; el backend valida este requisito al iniciar. `npm run db:migrate` solo carga datos demo con `NODE_ENV=development` o `test`; si la variable falta o es `production`, aplica el esquema pero omite las credenciales conocidas del seed. En un despliegue real, provisiona al menos una cuenta admin mediante un proceso controlado y una contraseña con hash bcrypt.

## Ejecutar en desarrollo

Con PostgreSQL levantado y las migraciones aplicadas, abre dos terminales en la raíz del proyecto:

```bash
npm --workspace backend run dev
```

```bash
npm --workspace frontend run dev
```

El backend queda en `http://localhost:4000` y Vite en `http://localhost:5173`.

## Migraciones

`npm run db:migrate` aplica en orden los archivos de `db/migrations/` y registra cuáles ya corrieron, así que se puede correr cada vez que se actualiza el código. `002_multi_local.sql` convierte una base existente: todos los datos viejos quedan en un local llamado `mi-peluqueria`, con un profesional que hereda los horarios.

## API

Públicas:

- `POST /api/auth/registro`, `/login`, `/logout`, `GET /api/auth/me`.
- `POST /api/auth/recuperar` (manda un link por email, siempre responde OK) y `POST /api/auth/restablecer` (`{ token, password }`, el link vence en una hora y sirve una vez).
- `POST /api/negocios`: alta de un local con su primer administrador (`{ negocio: { nombre, slug, ... }, admin: { nombre, email, password } }`).
- `GET /api/negocios/:slug`: datos públicos del local, servicios y profesionales.
- `GET /api/negocios/:slug/agenda/dias?servicio=ID&mes=YYYY-MM[&profesional=ID]` y `.../agenda/horarios?servicio=ID&fecha=YYYY-MM-DD[&profesional=ID]`. Sin profesional, busca en cualquiera que haga el servicio.
- `POST /api/negocios/:slug/turnos`: `{ servicioId, profesionalId | null, inicio, datosExtra: { telefono, notas, whatsapp }, origen?, cliente? }`. Con sesión de cliente reserva a su nombre; sin sesión hay que mandar `cliente: { nombre, email, telefono? }` y se crea (o reutiliza) una cuenta de invitado sin contraseña. Si `profesionalId` es null asigna al profesional libre con menos turnos ese día. Devuelve `tokenGestion`. 409 si el horario ya no está.
- `POST /api/negocios/:slug/lista-espera`: `{ servicioId, profesionalId?, fecha, nombre, email, telefono? }`.
- `GET /api/turnos/mios`, `POST /api/turnos/:id/cancelar` y `POST /api/turnos/:id/reprogramar` (`{ inicio, profesionalId? }`).
- Link de gestión que va en los emails (sin sesión): `GET /api/turnos/gestion/:token`, `POST .../cancelar` y `POST .../reprogramar`.
- `POST /api/webhooks/mercadopago?negocio=ID` y `GET /api/mercadopago/oauth/callback`.

Administración (sesión de admin, todo queda limitado a su local):

- `GET/PUT /api/admin/negocio`, `POST /api/admin/mercadopago/conectar` y `/desconectar`.
- `/api/admin/config`, `/servicios`, `/profesionales`, `/horarios` (por profesional), `/bloqueos` (rango de fecha y hora, para todo el local o un profesional).
- `GET /api/admin/turnos?desde&hasta&estado&profesional`, `POST /api/admin/turnos/:id/cancelar`, `POST /api/admin/turnos/:id/reprogramar` (sin plazo ni límite), `PATCH /api/admin/turnos/:id/estado` (`completado` o `ausente`, solo turnos confirmados que ya empezaron).
- `GET /api/admin/notificaciones` y `PATCH /api/admin/notificaciones/:id/leida`.
- `GET /api/admin/lista-espera` y `DELETE /api/admin/lista-espera/:id`.
- `GET /api/admin/clientes?q`, `GET /api/admin/clientes/:id` (ficha con historial) y `PUT /api/admin/clientes/:id/notas`.
- `GET /api/admin/reportes?desde&hasta` (hasta un año): ingresos, señas, ticket promedio, faltas, clientes nuevos y desgloses por servicio, profesional, canal, día y hora.
- `GET /api/admin/suscripcion`, `POST /api/admin/suscripcion/iniciar` (devuelve el link de Mercado Pago) y `POST /api/admin/suscripcion/cancelar`.
- `POST /api/webhooks/suscripciones`: avisos de Mercado Pago sobre el abono de los locales.

El job de expiración se ejecuta cada minuto y el worker del outbox cada 30 segundos al iniciar el backend. La confirmación de pago encola en la misma transacción el email para el cliente, el email al administrador y el aviso visible para el administrador; el webhook nunca envía correos directamente. Las cancelaciones también encolan sus avisos en la transacción. Si el reembolso de una cancelación falla, el turno queda cancelado, el pago registra `refund_error` y una nueva solicitud de cancelación reintenta el reembolso con la misma clave idempotente de Mercado Pago. Los emails se envían con Resend, con reintentos automáticos hasta cinco intentos. Configura `RESEND_API_KEY` y `EMAIL_FROM` para habilitarlos. Otros jobs: recordatorios cada 5 minutos (según `horas_recordatorio` de cada local) y lista de espera cada 2 minutos (avisa por email a todos los anotados para ese día cuando aparece un horario libre).

## WhatsApp

Los recordatorios salen por WhatsApp Cloud API (Meta) a los clientes que dejaron su celular y marcaron la casilla al reservar. Sin configurar, salen solo por email.

1. Creá una app en developers.facebook.com con el producto WhatsApp y un número de la empresa. Copiá el token permanente en `WHATSAPP_TOKEN` y el ID del número en `WHATSAPP_PHONE_NUMBER_ID`.
2. Creá y hacé aprobar una plantilla de categoría "Utilidad" en español con cinco variables, por ejemplo: `Hola {{1}}, te esperamos en {{2}} para {{3}} el {{4}}. Si no podés venir, avisanos acá: {{5}}`. Poné su nombre en `WHATSAPP_TEMPLATE_RECORDATORIO` y su idioma en `WHATSAPP_TEMPLATE_LANG` (por defecto `es_AR`).

Los celulares argentinos de 10 dígitos se pasan solos al formato `549...`.

## Abono de los locales

Cada local nuevo arranca con una prueba gratis (`SUBSCRIPTION_TRIAL_DAYS`, 14 días por defecto; los locales que ya existían reciben 30). Después paga un abono mensual con débito automático de Mercado Pago, que se cobra en la cuenta de la plataforma.

1. Poné el precio en pesos en `SUBSCRIPTION_PRICE_ARS` y el access token de la cuenta de la plataforma en `SUBSCRIPTION_MP_ACCESS_TOKEN`.
2. Cargá en `SUBSCRIPTION_NOTIFICATION_URL` la URL pública del backend seguida de `/api/webhooks/suscripciones`, y su secreto de firma en `SUBSCRIPTION_WEBHOOK_SECRET` (si falta, se usa `MP_WEBHOOK_SECRET`).
3. El local entra a **Plan** en el panel y toca **Activar plan**. Cada cobro aprobado suma un mes de reservas, más 3 días de gracia por si el cobro se demora.

Si `SUBSCRIPTION_PRICE_ARS` es 0 o falta el token, el abono queda apagado y todos los locales reciben reservas sin límite. Con el abono encendido, un local con la prueba y el período pagado vencidos deja de tomar reservas online: su página lo explica y ofrece escribirle por WhatsApp. Los turnos ya tomados no se tocan.

## Mercado Pago

Cada local cobra en su propia cuenta. Para eso:

1. Creá una aplicación en el panel de desarrolladores de Mercado Pago y copiá su Client ID y Client Secret en `MP_CLIENT_ID` y `MP_CLIENT_SECRET`.
2. En la aplicación, cargá como URL de redirección la misma que `MP_OAUTH_REDIRECT_URL` (termina en `/api/mercadopago/oauth/callback`).
3. Generá `TOKEN_ENCRYPTION_KEY` con `openssl rand -base64 32`. Los tokens de cada local se guardan cifrados y se renuevan solos todas las noches.
4. Exponé el backend con HTTPS (por ejemplo `ngrok http 4000`) y poné en `MP_NOTIFICATION_URL` esa URL seguida de `/api/webhooks/mercadopago`, con `MP_WEBHOOK_SECRET` igual al secreto de firma.
5. El administrador de cada local entra a **Mi local** en el panel y toca **Conectar Mercado Pago**.

En desarrollo, si un local no conectó su cuenta, se usa `MP_ACCESS_TOKEN` como cuenta de prueba. En producción un local sin Mercado Pago conectado no puede tomar reservas.

Los medios offline `ticket` y `atm` se excluyen para que el pago se resuelva durante el período de retención. Los pagos aprobados se verifican consultando la API de Mercado Pago; notificaciones tardías, pagos con monto incorrecto y pagos asociados a un turno inválido se reembolsan. Los reembolsos usan clave de idempotencia por pago para que los webhooks repetidos puedan reintentar con seguridad.

## Pruebas PostgreSQL

Ejecuta las pruebas unitarias del backend con:

```powershell
npm --workspace backend test
```

Las pruebas de integración de concurrencia y superposición necesitan una base PostgreSQL **dedicada a pruebas**, con el esquema aplicado. Configura sus credenciales mediante `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` y `DB_PASSWORD`, luego ejecuta:

```powershell
$env:RUN_DB_INTEGRATION_TESTS = 'true'
npm --workspace backend run test:db
```

Las pruebas insertan y limpian sus propios turnos, pagos, servicios, usuarios, avisos y horarios, e incluyen idempotencia del pago/outbox y el caso tardío con reembolso. No ejecutes estas pruebas contra una base con datos importantes.
También cubren cancelación fuera del plazo (sin modificar el turno) y dentro del plazo (cancelación/reembolso con avisos idempotentes).

Las cookies son `httpOnly`; para solicitudes del navegador que las usan, el cliente debe enviar credenciales (`credentials: 'include'`). El seed de desarrollo crea estas cuentas:

| Rol | Correo | Contraseña |
|---|---|---|
| Administrador | `admin@turnos.test` | `Admin123!` |
| Cliente | `cliente@turnos.test` | `Cliente123!` |

## Frontend

- `/`: presentación y alta de locales (`/registrar-negocio`).
- `/:slug`: reserva del cliente en ese local, eligiendo servicio, profesional (o “Cualquiera”), día y horario.
- `/:slug?origen=instagram|google|qr|whatsapp`: el mismo link marcado por canal; la agenda muestra de dónde llegó cada reserva. También acepta `servicio`, `fecha` y `profesional` para abrir con eso elegido.
- `/turno/gestionar?token=...`: el link de los emails para ver, cancelar o cambiar el horario sin cuenta.
- `/mis-turnos`: turnos del cliente en todos los locales, con cancelación y cambio de horario.
- `/recuperar` y `/restablecer`: recuperación de contraseña.
- `/admin`: panel del local con agenda (filtro por profesional y botones Atendido / No vino), profesionales, servicios, horarios por profesional, bloqueos por rango de horas, Mi local (datos, links por canal, QR para imprimir y Mercado Pago), reglas, lista de espera, plan y avisos. Desde la agenda se puede mover un turno a otro horario, y cada turno muestra las notas del cliente y si faltó antes.
- `/admin` → **Clientes**: buscador, ficha con visitas, faltas, cancelaciones, lo gastado, historial y notas privadas.
- `/admin` → **Reportes**: números del período elegido, barras por servicio, profesional, canal, día y hora, y descarga de los turnos en CSV.

El seed de desarrollo crea el local `peluqueria-demo` (abrí `http://localhost:5173/peluqueria-demo`) con Ana y Bruno como profesionales.

El scheduler y el worker se inician automáticamente junto al backend: expiración de holds cada minuto y procesamiento del outbox cada 30 segundos.

## Estado

- Base original: reservas con seña, webhook firmado, reembolsos, cancelaciones, avisos por email y panel admin.
- Fase 1 (rama `fase-1-multi-local`): varios locales con link propio, varios profesionales con horarios propios, Mercado Pago por local, bloqueos por rango de horas, recuperación de contraseña, marcar ausentes y corrección de fallas.
- Fase 2 (rama `fase-2-reservas`): reservar sin cuenta, link para gestionar el turno, cambio de horario (cliente y local), recordatorios por email y WhatsApp, lista de espera, links por canal y QR.
- Fase 3 (rama `fase-3-negocio`): abono mensual de los locales con prueba gratis, ficha de clientes con notas y reportes.
