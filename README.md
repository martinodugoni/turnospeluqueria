# Turnos barbería

Este proyecto implementa por fases un sistema web de gestión de turnos para barbería. Incluye monorepo TypeScript, backend Express/PostgreSQL, pagos con Mercado Pago, notificaciones por outbox y un frontend React para el cliente.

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
En producción, `JWT_SECRET` debe ser un secreto único de al menos 32 caracteres, `DB_PASSWORD` no puede quedar con el valor local de ejemplo, y Mercado Pago necesita `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` y un `MP_NOTIFICATION_URL` público HTTPS. `FRONTEND_URL` también debe usar HTTPS.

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

## API implementada hasta la Fase 8

- `POST /api/auth/registro`: crea cuenta de cliente y establece cookie de sesión.
- `POST /api/auth/login`: inicia sesión; limitado a 10 intentos cada 15 minutos por IP.
- `POST /api/auth/logout`: elimina la cookie.
- `GET /api/auth/me`: devuelve el usuario autenticado.
- `GET /api/servicios`: devuelve servicios activos y monto de seña calculado.
- `GET /api/admin/config` y `PUT /api/admin/config`: leer y modificar configuración; requieren sesión de administrador.
- `GET /api/agenda/dias?servicio=ID&mes=YYYY-MM`: devuelve los días con horarios disponibles.
- `GET /api/agenda/horarios?servicio=ID&fecha=YYYY-MM-DD`: devuelve los horarios disponibles para el día.
- `POST /api/turnos`: requiere sesión, retiene el turno, crea una preferencia de Checkout Pro y responde `{ turno, initPoint }`. En caso de conflicto responde HTTP 409 con `Ese turno ya no está disponible`.
- `GET /api/turnos/mios`: devuelve los turnos del cliente autenticado, sus importes y si todavía puede cancelarlos.
- `POST /api/turnos/:id/cancelar`: cancela un turno propio respetando `horas_cancelacion` y reembolsa la seña por Mercado Pago.
- `POST /api/webhooks/mercadopago`: valida la firma del webhook y consulta el pago directamente en Mercado Pago antes de procesarlo.
- `GET/POST /api/admin/servicios`, `PUT/DELETE /api/admin/servicios/:id`: gestión de servicios; eliminar desactiva el servicio para preservar referencias históricas.
- `GET/POST /api/admin/horarios`, `PUT/DELETE /api/admin/horarios/:id`: gestión de tramos de atención, incluso tramos partidos por día.
- `GET/POST /api/admin/bloqueos`, `PUT/DELETE /api/admin/bloqueos/:id`: gestión de feriados, vacaciones y descansos.
- `GET /api/admin/turnos?desde=YYYY-MM-DD&hasta=YYYY-MM-DD&estado=...`: agenda filtrable, con rango limitado a 90 días.
- `GET /api/admin/notificaciones`: devuelve hasta 100 avisos de turnos y el total no leído; requiere administrador.
- `PATCH /api/admin/notificaciones/:id/leida`: marca como leído un aviso del administrador.
- `POST /api/admin/turnos/:id/cancelar`: permite al administrador cancelar un turno sin la restricción de plazo y reembolsa la seña cuando existe un pago aprobado.

El job de expiración se ejecuta cada minuto y el worker del outbox cada 30 segundos al iniciar el backend. La confirmación de pago encola en la misma transacción el email para el cliente, el email al administrador y el aviso visible para el administrador; el webhook nunca envía correos directamente. Las cancelaciones también encolan sus avisos en la transacción. Si el reembolso de una cancelación falla, el turno queda cancelado, el pago registra `refund_error` y una nueva solicitud de cancelación reintenta el reembolso con la misma clave idempotente de Mercado Pago. Los emails se envían con Resend, con reintentos automáticos hasta cinco intentos. Configura `RESEND_API_KEY` y `EMAIL_FROM` para habilitarlos. WhatsApp tiene una interfaz y un stub explícito, sin envío real configurado.

## Mercado Pago sandbox

1. Crea una aplicación de prueba en Mercado Pago y agrega el access token sandbox a `MP_ACCESS_TOKEN` en `backend/.env`.
2. Expón el puerto `4000` a internet con ngrok u otra herramienta de túnel, por ejemplo `ngrok http 4000`.
3. Copia la URL HTTPS pública del túnel seguida de `/api/webhooks/mercadopago` a `MP_NOTIFICATION_URL`.
4. Configura el mismo secreto de firma de la integración/webhook en `MP_WEBHOOK_SECRET`.
5. Mantén `MP_SUCCESS_URL`, `MP_FAILURE_URL` y `MP_PENDING_URL` apuntando a las pantallas del frontend. Ejecuta la aplicación y prueba el flujo con las cuentas sandbox de comprador.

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

## Frontend cliente

Con backend y base de datos activos, abre `http://localhost:5173`. El flujo incluye registro e inicio de sesión, selección de servicio, días y horarios disponibles, reserva con retención y cuenta regresiva, retorno desde Mercado Pago y consulta/cancelación de turnos. La disponibilidad horaria se actualiza automáticamente cada 30 segundos.

## Panel administrativo

Inicia sesión con una cuenta de rol `admin` y abre `/admin`. El panel incluye agenda semanal con filtro por estado, gestión de servicios (la eliminación los desactiva), horarios de atención con tramos partidos, bloqueos de fechas, configuración general y notificaciones. Los horarios superpuestos se rechazan y las acciones de cancelación solicitan reembolso cuando hay una seña aprobada. La API administrativa exige sesión y rol admin.

El scheduler y el worker se inician automáticamente junto al backend: expiración de holds cada minuto y procesamiento del outbox cada 30 segundos.

## Estado de fases

- Fase 1: estructura inicial, configuración y base local.
- Fase 2: autenticación, control de acceso, catálogo activo y configuración.
- Fase 3: agenda, disponibilidad, reserva con protección de concurrencia y expiración de retenciones.
- Fase 4: preferencias Checkout Pro, webhook firmado e idempotente y reembolsos.
- Fase 5: outbox transaccional, worker de Resend, aviso visible para administración y stub de WhatsApp.
- Fase 6: cancelaciones de cliente y administrador con notificaciones y reembolso de Mercado Pago.
- Fase 7: frontend cliente, reserva guiada, autenticación, retorno de pago y gestión de “Mis turnos”.
- Fase 8: panel admin con agenda, CRUD de servicios/horarios/bloqueos, configuración y notificaciones.
- Fase 9: cierre de documentación, validación y endurecimiento de configuración de producción.
- Proyecto completo. Para operación en producción, completa las variables de entorno seguras y ejecuta los tests de integración en una base PostgreSQL dedicada.
