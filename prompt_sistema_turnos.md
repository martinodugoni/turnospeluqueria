# PROMPT PARA LA IA DEL IDE

Actuá como arquitecto y desarrollador full-stack senior. Quiero que construyas la estructura completa de un sistema web de **gestión de turnos para una barbería con un solo barbero**, con cobro de seña por Mercado Pago. Trabajá en **fases** (detalladas al final): al terminar cada fase, resumí lo hecho y esperá mi confirmación antes de seguir. Si algo es ambiguo, elegí la opción más simple y mantenible, y dejalo anotado en el README.

---

## 1. Descripción del producto

**Cliente:**
1. Se registra / inicia sesión con su usuario.
2. Ve la agenda (calendario con los días que tienen disponibilidad).
3. Elige un servicio (se muestra **nombre, duración y precio**).
4. Elige un día y el sistema le muestra los horarios libres para ese día y ese servicio.
5. Elige un horario y completa datos extra (por ejemplo, notas o teléfono).
6. El turno queda retenido en estado `esperandoConfirmacion` durante X minutos (por defecto 7, configurable). Durante ese tiempo nadie más puede tomarlo.
7. Se le muestra el precio del servicio y el monto de la seña, y paga la seña con **Mercado Pago (Checkout Pro)**.
8. Al aprobarse el pago, el turno pasa a `confirmado` y se envía:
   - un **mail de confirmación al cliente** (la interfaz de WhatsApp queda preparada, pero sin implementar),
   - una **notificación al administrador** con el texto exacto: `"[Nombre] confirmó turno para [día] y [hora]"`.
9. Si no paga dentro del tiempo de espera, el turno vuelve a quedar disponible.
10. Puede ver "Mis turnos" y **cancelar** hasta un límite de horas antes del turno (lo define el administrador). Si cancela a tiempo, se reembolsa la seña por la API de Mercado Pago.

**Administrador:**
- Configura: tiempo de espera de la retención, horas límite de cancelación, intervalo de la grilla, días máximos de anticipación.
- Gestiona servicios (nombre, descripción, duración, precio, tipo y valor de seña: fija o porcentual, activo/inactivo).
- Gestiona horarios de atención por día de la semana (permite tramos partidos, ej. 9-13 y 16-20) y bloqueos (feriados, vacaciones, descansos).
- Ve la agenda del día/semana, el detalle de cada turno y puede cancelarlo y reembolsarlo.
- Ve las notificaciones de nuevos turnos confirmados.

---

## 2. Stack obligatorio

- **Monorepo** con carpetas `/backend`, `/frontend`, `/db`.
- **Backend:** Node.js 20 + TypeScript + Express. Acceso a datos con `pg` (SQL directo, **sin ORM**, porque la lógica crítica vive en funciones SQL). Validación con Zod. Hasheo con bcrypt. Auth con JWT en cookie httpOnly.
- **Base de datos:** PostgreSQL 14+.
- **Frontend:** React + Vite + TypeScript + Tailwind CSS + React Router + TanStack Query. Todo responsive, mobile-first (los clientes van a entrar desde el celular).
- **Pagos:** SDK oficial `mercadopago` (Node), Checkout Pro.
- **Mail:** Resend (detrás de una interfaz `EmailProvider` para poder cambiarlo).
- **Tareas programadas:** `node-cron`.
- **Infra local:** `docker-compose.yml` con PostgreSQL, y un `.env.example` documentado para backend y frontend.
- **Calidad:** ESLint + Prettier, tests con Vitest.
- Fechas con `date-fns` / `date-fns-tz`. Zona horaria fija: `America/Argentina/Cordoba`. En la base todo se guarda en `TIMESTAMPTZ`.

---

## 3. Base de datos (IMPORTANTE)

El esquema ya está diseñado y está en el archivo **`/db/schema.sql`** (voy a copiarlo ahí antes de que empieces; si no lo ves, pedímelo). **No lo rediseñes.** Resumen de lo que contiene:

- Tablas: `usuarios`, `config` (fila única), `servicios`, `horarios_atencion`, `bloqueos`, `turnos`, `pagos`, `notificaciones` (outbox).
- `turnos.rango` es un `TSTZRANGE` y tiene una **restricción de exclusión** (`EXCLUDE USING gist`) que impide que dos turnos activos (`esperandoConfirmacion` / `confirmado`) se superpongan. Esa es la protección contra concurrencia.
- Funciones SQL que el backend debe usar:
  - `slots_disponibles(p_fecha DATE, p_servicio INT)` → horarios libres de un día.
  - `reservar_turno(p_usuario, p_servicio, p_inicio, p_extra)` → retiene el turno. Si hay conflicto, PostgreSQL lanza el error `23P01` (`exclusion_violation`) y el backend debe responder **HTTP 409** con el mensaje "Ese turno ya no está disponible".
  - `confirmar_turno(p_turno, p_mp_payment_id)` → devuelve la fila, o `NULL` si el turno ya no estaba esperando pago (en ese caso hay que **reembolsar automáticamente**).
  - `cancelar_turno(p_turno, p_usuario)` → valida el límite de cancelación.
- Armá un sistema simple de migraciones (por ejemplo, scripts SQL numerados + un runner) que aplique `schema.sql` y un `seed.sql` con un usuario admin, un cliente de prueba y los datos de ejemplo.

---

## 4. API del backend

Prefijo `/api`. Respuestas JSON consistentes y manejo de errores centralizado (middleware), con códigos HTTP correctos.

**Auth**
- `POST /auth/registro`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`

**Cliente**
- `GET /servicios` → servicios activos con `precio`, `duracion_min` y `monto_sena` calculado.
- `GET /agenda/dias?servicio=&mes=YYYY-MM` → días del mes que tienen al menos un horario libre.
- `GET /agenda/horarios?servicio=&fecha=YYYY-MM-DD` → usa `slots_disponibles`.
- `POST /turnos` → body: `servicioId`, `inicio`, `datosExtra`. Llama a `reservar_turno`, crea la preferencia de Mercado Pago y devuelve `{ turno, initPoint }`.
- `GET /turnos/mios` → turnos del usuario.
- `POST /turnos/:id/cancelar` → llama a `cancelar_turno` y reembolsa la seña por la API de MP.

**Pagos**
- `POST /webhooks/mercadopago` (ver sección 5).

**Admin** (middleware `requireAdmin`)
- `GET/PUT /admin/config`
- CRUD `/admin/servicios`
- CRUD `/admin/horarios`, CRUD `/admin/bloqueos`
- `GET /admin/turnos?desde=&hasta=&estado=`
- `POST /admin/turnos/:id/cancelar` (con reembolso)
- `GET /admin/notificaciones`

Seguridad: `helmet`, CORS restringido al frontend, rate limiting en login y reserva, validación de todo input con Zod, nunca exponer datos de otros usuarios.

---

## 5. Mercado Pago (puntos críticos)

1. **Preferencia:** un ítem "Seña de turno - {servicio}" con `unit_price = monto_sena`, `currency_id: 'ARS'`, `external_reference = turno.id`, `notification_url`, `back_urls` (success/failure/pending) con `auto_return: 'approved'`, y `expires: true` con `expiration_date_to = hold_expira_en`.
2. **Excluir medios de pago offline** (efectivo/Rapipago, cajero): `payment_methods.excluded_payment_types` con `ticket` y `atm`, para que la aprobación sea inmediata y el hold de 7 minutos tenga sentido.
3. **Webhook:**
   - Responder `200` rápido.
   - **Validar la firma** del header `x-signature` con el secret del webhook.
   - **No confiar en el body**: consultar el pago a la API de MP con el `id` recibido.
   - Si `status !== 'approved'`, ignorar.
   - **Idempotencia:** si el `mp_payment_id` ya existe en `pagos`, salir sin hacer nada (MP reenvía webhooks).
   - En una transacción: llamar a `confirmar_turno`; si devuelve fila → insertar en `pagos` y encolar notificaciones; si devuelve `NULL` → reembolsar el pago por API.
4. **Reembolsos:** servicio `refundPayment(paymentId, monto?)` reutilizado por la cancelación del cliente, la cancelación del admin y el caso del webhook tardío.
5. Usar credenciales de **sandbox** (usuarios de prueba) en desarrollo. Documentar en el README cómo exponer el webhook localmente (ngrok o similar).

---

## 6. Notificaciones

- **Nunca** enviar mails dentro del webhook. Insertar filas en la tabla `notificaciones` y procesarlas con un **worker** (cron cada 30 segundos) con reintentos (máx. 5) y estados `pendiente / enviado / error`.
- Al confirmarse un turno se encolan dos notificaciones:
  1. Mail al cliente: servicio, fecha, hora, precio total, seña pagada, saldo a pagar en el local, y política/plazo de cancelación.
  2. Notificación al admin (mail + visible en el panel) con el texto exacto: `"{nombre} confirmó turno para {día} y {hora}"` (formato de fecha legible en español, ej. "martes 21/10" y "17:30").
- Al cancelar, también se notifica al cliente y al admin.
- Crear la interfaz `WhatsAppProvider` con una implementación stub (solo loguea), lista para enchufar WhatsApp Cloud API más adelante.
- Plantillas de mail en HTML simple, en español.

---

## 7. Jobs programados

- Cada minuto: pasar a `expirado` los turnos `esperandoConfirmacion` con `hold_expira_en <= now()`.
- Cada 30 segundos: procesar la cola de notificaciones.
- Opcional (dejar comentado/desactivado): recordatorio 24 h antes del turno.

---

## 8. Frontend

Páginas:
- `/login` y `/registro`
- `/` Reservar, con un flujo guiado por pasos: **servicio (con precio) → día (calendario) → horario → datos extra + resumen (precio, seña, saldo) → pagar**.
- `/turno/ok`, `/turno/error`, `/turno/pendiente` (retorno desde Mercado Pago).
- `/mis-turnos` con botón cancelar, que se deshabilita pasado el plazo y muestra hasta cuándo se puede cancelar.
- `/admin` con: agenda (vista diaria/semanal), servicios, horarios y bloqueos, configuración, notificaciones.

Comportamientos obligatorios:
- Tras reservar, mostrar una **cuenta regresiva** con el tiempo restante de la retención. Si llega a cero, avisar y volver a la selección de horario.
- Si el backend responde 409, mostrar "Ese turno ya no está disponible" y refrescar los horarios automáticamente.
- Refrescar los horarios cada 30 segundos mientras el cliente está eligiendo.
- Mostrar los precios en formato ARS (`Intl.NumberFormat('es-AR')`).
- Rutas protegidas por rol (cliente / admin).
- Estados de carga, vacío y error en todas las pantallas.
- Diseño limpio y sobrio, con identidad de barbería (tonos oscuros), usable con una mano en el celular.

---

## 9. Estructura de carpetas esperada

```
/
├── docker-compose.yml
├── README.md
├── db/
│   ├── schema.sql
│   ├── seed.sql
│   └── migrate.ts
├── backend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── .env.example
│   └── src/
│       ├── index.ts
│       ├── config/          (env, db pool)
│       ├── middlewares/     (auth, requireAdmin, errorHandler, rateLimit)
│       ├── modules/
│       │   ├── auth/
│       │   ├── servicios/
│       │   ├── agenda/
│       │   ├── turnos/
│       │   ├── pagos/       (mercadopago, webhook, refunds)
│       │   ├── notificaciones/ (providers, templates, worker)
│       │   └── admin/
│       ├── jobs/            (expirarHolds, procesarNotificaciones)
│       └── utils/
└── frontend/
    ├── package.json
    ├── .env.example
    └── src/
        ├── main.tsx
        ├── api/
        ├── components/
        ├── hooks/
        ├── pages/
        └── routes/
```

Cada módulo del backend con la separación `routes → controller → service → repository`.

---

## 10. Tests (mínimos pero obligatorios)

- **Test de concurrencia:** lanzar 20 llamadas simultáneas a `reservar_turno` para el mismo horario y verificar que **exactamente 1 tiene éxito** y las otras 19 fallan con conflicto.
- Test de superposición: con un turno de 60 min ya reservado, intentar reservar uno de 30 min dentro de ese rango y verificar que falla.
- Test de expiración: un hold vencido libera el horario.
- Test del webhook: idempotencia (mismo `payment_id` dos veces) y caso de turno ya no válido → dispara reembolso.
- Test de cancelación dentro y fuera de plazo.

---

## 11. Fases de trabajo

1. **Fase 1 - Base:** estructura del monorepo, docker-compose, migraciones, seed, conexión a la base, configuración de TypeScript/ESLint, `.env.example`.
2. **Fase 2 - Auth y catálogo:** registro/login/logout, middlewares, endpoints de servicios y config.
3. **Fase 3 - Agenda y reserva:** `agenda/dias`, `agenda/horarios`, `POST /turnos` con manejo del 409, job de expiración y test de concurrencia.
4. **Fase 4 - Mercado Pago:** preferencia, webhook con firma e idempotencia, reembolsos.
5. **Fase 5 - Notificaciones:** outbox, worker, mails, aviso al admin, stub de WhatsApp.
6. **Fase 6 - Cancelación** del cliente y del admin con reembolso.
7. **Fase 7 - Frontend cliente:** flujo de reserva completo, "Mis turnos", cuenta regresiva.
8. **Fase 8 - Panel admin:** agenda, servicios, horarios, bloqueos, configuración, notificaciones.
9. **Fase 9 - Cierre:** README completo (instalación, variables de entorno, sandbox de MP, cómo correr tests y jobs), revisión de seguridad y limpieza.

**Empezá ahora por la Fase 1.** Al terminarla, listá los archivos creados, cómo ejecutarla y qué sigue.
