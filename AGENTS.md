# AGENTS.md — Contexto del proyecto (Sumichem CRM)

Este archivo documenta la arquitectura, convenciones y estado del repositorio para que cualquier agente/desarrollador pueda retomar el trabajo rápidamente. **Léelo completo antes de editar código.**

## 1. Qué es esta aplicación

CRM de ventas para **Sumichem** (distribuidora de químicos). Permite gestionar:

- **Clientes** y su ciclo de venta (etapas: inicial → calificado → propuesta → negociación → cerrado).
- **Oportunidades** en un Pipeline con drag & drop.
- **Reuniones** (con calendario y enlaces de Google Calendar).
- **Tickets** de soporte.
- **Pedidos** (con subtotal/impuestos/total, moneda USD/BS, tipo de pago contado/crédito, transporte, evidencia en PDF adjunta).
- **Metas** de ventas por vendedor.
- **Notificaciones** in-app + Pushover (nuevo pedido).
- **Registro de usuarios**: sección `/registro-usuarios` exclusiva del admin principal (Omar Contreras) para crear nuevos vendedores o administradores (backend + frontend gated).
- **Analítica**, **Descargas** (export XLSX) y **Panel admin**.
- **Productos**: carga masiva vía Excel y visualización desde Supabase Storage.
- **Marketing / Leads** (Fase 1): captura de leads desde Instagram (botón de acción → WhatsApp Business) y formulario web, zonas con vendedores asignados, asignación automática por zona, SLA 12h tras la asignación con reasignación automática, conversaciones/chat por lead con polling, dashboard de marketing (ver sección "Feature — Marketing / Leads").

Roles: `admin` y `vendedor`.

## 2. Estructura del repositorio (monorepo de 2 apps)

```
project-bolt-sb1-2tl6dqp7 - copia/
├── AGENTS.md               ← este archivo
├── project/                ← FRONTEND React + Vite + TypeScript
│   ├── src/
│   │   ├── App.tsx         ← Router (HashRouter) + QueryClient + rutas por rol
│   │   ├── main.tsx        ← entry point
│   │   ├── lib/supabase.ts ← cliente Supabase (auth + storage)
│   │   ├── context/        ← AuthProvider (sesión Supabase)
│   │   ├── hooks/          ← TODOS los datos (React Query) — ver §3.1
│   │   ├── pages/          ← páginas por módulo
│   │   ├── components/     ← layout, ui (Tailwind), forms
│   │   ├── constants/      ← etapas del pipeline, clasificación de cambios
│   │   ├── types/index.ts  ← interfaces y enums del dominio
│   │   └── utils/          ← helpers de cálculo/formateo por módulo
│   ├── supabase/migrations/← SQL canónico del schema (RLS, triggers, secuencias)
│   ├── dist/               ← build de producción (puede estar desactualizado)
│   ├── .env                ← VITE_BACKEND_URL, VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
│   └── package.json
└── backend/                ← BACKEND Express 5 + TypeORM + Postgres
    ├── src/
    │   ├── index.ts        ← bootstrap (DataSource + listen :3000)
    │   ├── server.ts       ← app Express (CORS, morgan, rutas, swagger, /health)
    │   ├── config/         ← dataBaseConfig.ts (TypeORM) y supabaseConfig.ts
    │   ├── controllers/    ← 18 controladores (12 módulos + zonas/leads/conversaciones + transporte)
    │   ├── routes/         ← 18 routers montados en routes/indexRoutes.ts
    │   ├── services/       ← 19 servicios (lógica de negocio)
    │   ├── repositories/   ← 17 repositorios (capa de datos TypeORM)
    │   ├── entities/       ← 18 entidades TypeORM (11 legacy + 6 marketing + transporte)
    │   ├── enums/          ← 15 enums
    │   ├── middlewares/    ← jwtHandler, errorHandler, asyncHandler, validarHMACMeta
    │   ├── dtos/           ← validación con class-validator
    │   ├── utils/          ← whatsapp/twilio, pushover, PDF, exports XLSX
    │   ├── worker/clean.ts ← cron de limpieza de evidencias (proceso separado)
    │   ├── worker/slaMonitor.ts ← cron de SLA de leads (arranca en index.ts)
    │   └── api/usuarios/[id].ts ← stub serverless Vercel (sin uso)
    ├── build/              ← salida de tsc (lo que corre en producción)
    ├── uploads/evidencias/ ← PDFs de evidencia de pedidos (ruta real en VPS)
    ├── exports/            ← XLSX generados
    ├── .env                ← TODAS las credenciales (ver §6.1 ⚠)
    └── package.json
```

## 3. Patrones y convenciones de código

### 3.1 Frontend: acceso a datos

- **No hay instancia central de axios ni interceptor.** Se usa `fetch()` inline con `import.meta.env.VITE_BACKEND_URL` y header `Authorization: Bearer ${session?.access_token}` (sesión obtenida de `useAuth()`). También hay un uso puntual de `axios` en `useNotificaciones.ts`.
- Todo el server-state va por **TanStack React Query v5** con un solo `QueryClient` en `App.tsx`.
- **Un solo hook agregador**: `src/hooks/useApi.ts` (~1000 líneas) contiene todas las queries/mutations. Sus sub-hooks aceptan un `vendedorId` **opcional**:
  - Sin argumento (modo vendedor): alcance = id del usuario autenticado (`currentUser.id`).
  - Con argumento (modo admin, ej. `VendedorPanel`): acota los datos al vendedor indicado.
  - `useSupabase.ts` y `useAdmin.ts` son **alias** de `useApi` (backward-compat, no editar la lógica ahí).
  - Al crear registros con `cliente_id`, el `vendedor_id` se resuelve: vendedorId explícito (admin) > dueño del cliente > usuario logueado (helper `resolverVendedorId`).
  - Patrón de mutación: `useMutation` + `onSuccess: () => queryClient.invalidateQueries({ queryKey: [...] })` + `react-toastify`.
- Auth: **Supabase Auth** (`lib/supabase.ts`, `context/AuthProvider.tsx`). El rol vive en `user_metadata.rol` y en la tabla `vendedores`. `ProtectedRoute` redirige por rol.

### 3.2 Backend: organización

- **Flujo por módulo**: `routes/` → `controllers/` (usa `asyncHandler`) → `services/` → `repositories/` → entidades TypeORM.
- Autenticación: `jwtHandler.ts` valida el JWT de Supabase (HS256 con `SUPABASE_JWT_SECRET`) y lo deja en `req.user`. Los controles de rol usan `req.user.user_metadata.rol`.
- Errores: clase `ApiError` + `errorHandler.ts` global (`{ success: false, message }`).
- CORS: allow-list estricto en `server.ts` (localhost:5173, crmsumichen.com, Vercel) con `credentials: true`.
- Cron de limpieza (`worker/clean.ts`) NO está conectado en `index.ts`: se ejecuta como proceso aparte. Variables: `RUN_CRON`, `CLEANUP_CRON`, `CLEANUP_DAYS`, `CLEANUP_TZ`.

### 3.3 Convenciones de estilo

- Código y comentarios en **español**.
- Frontend: Tailwind CSS para UI general; MUI v7 en algunos modales/formularios; react-hook-form + yup/zod para forms; react-toastify para toasts; lucide-react para iconos; recharts para gráficas; react-big-calendar para calendario.
- Backend: TypeScript commonjs, TypeORM con decoradores, class-validator en DTOs.
- **No hay tests.** `backend` script `test` es un stub que falla.

### 3.4 ⚠ Identidad del usuario (¡CRÍTICO para cualquier feature con roles/ids!)

Hay **DOS ids distintos** que NUNCA deben confundirse:

| Campo | Dónde vive | Qué es | Ejemplo |
|---|---|---|---|
| `supabase_id` | columna `vendedores.supabase_id` | el `auth.users.id` de Supabase = `sub` del JWT = `session.user.id` | `c0794db2-460a-4ec7-b89a-c1243c544b65` |
| `id` | columna `vendedores.id` (PK) | uuid propio del Postgres del VPS | otro uuid distinto |

- **`session.user.id` (frontend)** y **`decoded.sub` (backend)** son el `supabase_id`. Cuando `jwtHandler` lee el perfil por `supabase_id` y pone `req.user.id = decoded.sub`, `req.user.id` ES el `supabase_id`.
- **`GET /usuarios/:id`** recibe en la URL el `session.user.id` (supabase_id) y el repositorio busca con `findOneBy({ supabase_id: id })` → devuelve el objeto del perfil **`vendedores`** completo (con su `id` de DB y su `supabase_id`).
- ⚠ **Trampa en el frontend**: el `currentUser` de `useAuth()` NO es el objeto `User` de Supabase: en runtime es el JSON del perfil `vendedores` (viene de `useCurrentUser` → `GET /usuarios/:id`). Por eso `currentUser.id` = id de la tabla (no sirve para identificar a Omar) y el id que identifica a Omar es `currentUser.supabase_id`. `userData` (de `useUserData`) es un objeto **mapeado** que NO incluye `supabase_id`.
- Para identificar al admin principal (Omar) se usa `esAdminPrincipal(...supabaseIds)` pasando SIEMPRE `currentUser.supabase_id` (ver `constants/adminPrincipal.ts`).
- Regla práctica: si necesitas el `supabase_id` del usuario logueado en el frontend, usa `session.user.id` o `currentUser.supabase_id`, NUNCA `currentUser.id`.

## 4. Comandos

| Comando | Dónde | Descripción |
|---|---|---|
| `npm run dev` | `project/` | Levanta Vite (dev server, puerto 5173) |
| `npm run build` | `project/` | Build de producción (`dist/`) |
| `npm run lint` | `project/` | ESLint |
| `npm run dev` | `backend/` | `tsc -w` + `nodemon build/index.js` (puerto 3000) |
| `npm run build` | `backend/` | Compila TS → `build/` |
| `npm start` | `backend/` | Corre `node build/index.js` |

No hay script de test funcional ni de typecheck dedicado (el typecheck real es `tsc` en backend y `vite build`/`tsc` en frontend).

## 5. Base de datos

- **Schema gestionado por migraciones TypeORM** en `backend/src/database/migrations/` (compiladas a `build/database/migrations/`):
  - `1750000000000-BaselineSchema.ts` — baseline **idempotente** (todo con `IF NOT EXISTS`) del schema real de las entidades. En una DB existente no altera nada (solo registra la migración); en una DB nueva crea tablas, enums, secuencia `numero_seq` e índices.
  - ⚠ **El baseline NO incluye las 6 tablas del feature Marketing/Leads** (`zonas`, `vendedor_zona`, `leads`, `reasignaciones`, `conversaciones`, `mensajes`). ✅ **Resuelto**: migración nueva `1750000000001-MarketingLeadsSchema.ts` las crea (ver "Feature — Marketing / Leads").
  - `1787524208767-ActualizacionEntidades.ts` — migración creada por el usuario: agrega `productos_pedido.precio_base` y `productos_pedido.porcentaje_negociacion` (`numeric(12,4) NOT NULL DEFAULT 0`) y realinea índices/FKs de marketing (no toca el schema legacy).
  - `1787524209000-TransporteSchema.ts` — crea la tabla `transporte` (id uuid PK, nombre, cedula, marca, modelo, placa) y agrega `pedidos.transporte_id` (uuid NULL, FK → `transporte.id` ON DELETE SET NULL) + índice. Idempotente (`IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`).
  - ⚠ El SQL canónico de Supabase (`project/supabase/migrations/*.sql`) fue **realineado con las entidades en el Punto 10** (schema completo, RLS, triggers, `numero_seq`), pero **es solo referencia**: la app NO usa el Postgres de Supabase para datos (ver arquitectura arriba). La fuente de verdad del backend son las entidades + estas migraciones; el SQL de Supabase solo importaría si algún día el CRM corriera sobre el Postgres de Supabase.
- `synchronize: false` en `config/dataBaseConfig.ts` (⚠ ya NO auto-migra). `migrationsRun: true` por defecto (se desactiva con `RUN_MIGRATIONS=false`).
- El glob de migraciones apunta a `build/database/migrations/**/*.js` (código compilado), porque la app corre con `node build/index.js`.
- ⚠ **Arquitectura real (aclarada 18/08)**: los datos del CRM viven en el **Postgres propio** al que apunta `DATABASE_URL` (dev: `localhost`; producción: Postgres local en el VPS). **Supabase se usa SOLO para auth (JWT) y storage** (subir Excel de productos). Las evidencias de pedidos se guardan en disco del VPS, no en storage. Por lo tanto, las tablas del SQL de Supabase (`still_sky.sql`/`fierce_firefly.sql`) existen en el Postgres de Supabase pero **la app nunca las lee** — son legacy. El schema real = entidades + migración baseline en el Postgres propio. El perfil de cada usuario se crea vía `POST /usuarios` (con `supabase_id`), no por el trigger de Supabase.
- Entidades (18): `Vendedor`, `Cliente`, `Actividad`, `Reunion`, `Ticket`, `Oportunidad` (cliente_id único), `Pedido` (+ `ProductosPedido` eager, + `Transporte` en `transporte_detalle` eager), `Producto`, `Meta`, `Notificacion`, las 6 de marketing: `Zona`, `VendedorZona`, `Lead`, `Reasignacion`, `Conversacion`, `Mensaje`, y `Transporte` (conductor/vehículo del pedido).
- Relaciones típicas: Cliente/Ticket/Actividad/Reunion/Oportunidad/Pedido/Meta/Notificacion → `ManyToOne Vendedor`; Ticket/Actividad/Reunion/Oportunidad/Pedido → `ManyToOne Cliente`. Marketing: `Lead` → `Vendedor`/`Zona`/`Cliente`; `Conversacion` → `Lead` (única) y `Vendedor`; `Mensaje` → `Conversacion`; `Reasignacion` → `Lead` y `Vendedor`. Pedidos: `Pedido.transporte_detalle` → `OneToOne Transporte` (relación eager, FK `pedidos.transporte_id`).
- La secuencia `numero_seq` (pedidos) ahora se crea en la migración baseline (antes dependía de que existiera externamente).

## 6. Entorno y despliegue

### 6.1 ⚠ SEGURIDAD (crítico)

- ⚠ Los archivos `.env` (frontend y backend) **siguen conteniendo secretos de producción en el working tree** (DATABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_JWT_SECRET, TWILIO, META_TOKEN, PUSHOVER). Ambos `.gitignore` ya ignoran `.env` y se añadieron `.env.example` de referencia. Si el repo se hace público/sube a GitHub, **rotar TODAS las credenciales inmediatamente**.
- ✅ `backend/vercel.json` ya NO tiene `Access-Control-Allow-Origin: *` (alineado con el allow-list: `https://crmsumichen.com`, `credentials: true`).
- ✅ Endpoints protegidos con JWT (`verificarToken`): `GET/POST/PUT /productos*`, `GET /usuarios` (cualquier usuario autenticado), `GET /usuarios/:id` (propio perfil o admin), `PUT/DELETE /usuarios/:id` (solo admin), `POST /usuarios/registrar` (solo Omar), `GET /uploads/:fileName` (evidencias).
- ⚠ **Pendiente / intencional**: `POST /usuarios` sigue público a propósito (fallback del signup en `AuthProvider`). Revisar si se puede eliminar del frontend y protegerlo.

### 6.2 Variables de entorno necesarias

- **Frontend (`project/.env`)**: `VITE_BACKEND_URL` (prod: `https://crmsumichen.com/api`), `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- **Backend (`backend/.env`)**: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_KEY`/`SUPABASE_SERVICE_ROLE_KEY`/`SUPABASE_ANON_KEY`, `SUPABASE_JWT_SECRET`, Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_NUMBER`, `ADMIN_WHATSAPP_NUMBER`), Meta (`META_PHONE_ID`, `META_TOKEN`, `META_RECIPIENT`, `META_VERIFY_TOKEN` para el webhook, `META_APP_SECRET` para HMAC del webhook), Pushover (`PUSHOVER_USER`, `PUSHOVER_TOKEN`), y opcionales del worker (`RUN_CRON`, `CLEANUP_CRON`, `CLEANUP_DAYS`, `CLEANUP_TZ`, `SUPABASE_CLEANUP_BUCKET`). También: `PUBLIC_API_URL` (base para `evidencia_url`; prod `https://crmsumichen.com/api`, dev `http://localhost:3000`), `APP_PUBLIC_URL` (link del push), `EVIDENCIA_UPLOAD_PATH` (carpeta de evidencias; en dev apuntar a la carpeta local del backend). Del feature Marketing: `SLA_HOURS` (default 12), `RESEND_API_KEY` (pendiente, Fase 2). Del worker de recordatorios (Punto 17): `RECORDATORIO_MINUTOS` (default 60 = 1 hora antes de la actividad) y `RECORDATORIO_INTERVALO_MIN` (default 5).

### 6.3 Deploy

- Frontend y API en **VPS** (`https://crmsumichen.com`), API en puerto 3000; el proxy mapea `/api/*`.
- Evidencias de pedidos se escriben en disco VPS: `/var/www/crm-backend/uploads/evidencias` (ruta configurable con `EVIDENCIA_UPLOAD_PATH`; por defecto se resuelve relativo a `__dirname` → `backend/uploads/evidencias` en dev). La `evidencia_url` se arma con `PUBLIC_API_URL` (dev: `http://localhost:3000`, prod: `https://crmsumichen.com/api`).
- Swagger básico en `/api-docs` (solo `/usuarios` documentado).
- Existe build desactualizado en `project/dist/` y un `backend/src/api/` stub de Vercel sin uso.

## 7. Problemas y deuda técnica conocida

1. **Seguridad**: ⚠ `.env` con secretos en el repo (rotar si se publica). ✅ Endpoints de productos, usuarios y evidencias ya protegidos con JWT. ✅ `vercel.json` sin `Access-Control-Allow-Origin: *`. ⚠ Pendiente: `POST /usuarios` sigue público (fallback del signup) pero ya fuerza `rol = vendedor` (el rol del JWT ya no se usa para autorización). ✅ Nuevo `POST /usuarios/registrar` protegido (JWT + solo Omar) para crear vendedores/admins con rol elegido.
2. **`synchronize: false` + migraciones** ✅: se creó el baseline idempotente `1750000000000-BaselineSchema.ts` y se desactivó `synchronize`. ⚠ Verificar en producción que el arranque registra la migración sin errores (DB existente = no-op) y que una DB nueva queda funcional.
3. **Duplicación masiva** ✅: `useSupabase.ts` y `useAdmin.ts` ahora son **alias** del hook único `useApi.ts` (sub-hooks con `vendedorId` opcional). Pendiente solo la limpieza de imports de `useSupabase`/`useAdmin` si algún día se migra a `useApi` directo.
4. **Typos en nombres** ✅: se renombraron archivos e identificadores (ver Punto 4 en la bitácora). Quedan nombres raros en UI (ej. `menuVendedor`, `Analitica`, `DashboarVendedorModal`) pero son solo estéticos y no generan confusión en imports.
5. **Rutas sin verificación de rol consistente** ✅: `jwtHandler` ahora lee el rol autoritativo de la tabla `vendedores` en cada request (`req.user.rol`); los controladores lo usan en vez del rol auto-reportado del JWT. El signup público y el trigger de Supabase crean usuarios siempre como `vendedor`. El primer admin debe crearse/promoverse manualmente (SQL o `PUT /usuarios/:id` por un admin existente).
6. **`notificacionesRoutes.ts` reutilizaba el router de `actividadesRoutes.ts`** ✅: ahora crea su propio `Router()` (sin cambios de comportamiento).
7. Sin tests y sin CI. ✅ El repo ahora es git (remoto `origin` = `https://github.com/omarenriquecsn/sumichen-crm`, rama `main`; se limpiaron los `.git` anidados de `backend/` y `project/`). Backend ahora tiene `lint` (eslint 9 flat config + typescript-eslint, reglas relajadas para legacy) y `typecheck` (`tsc --noEmit`); el script `test` ya no falla (es un placeholder que sale 0).
8. `google calendar` ✅: feature ya implementada en el frontend — al crear una reunión se genera y abre el link de Google Calendar (`utils/googleCalendarLink.ts`, usado en `Reuniones.tsx`, `ReunionesModal.tsx`, `ClienteDetalle.tsx`, `ClienteDetalleModal.tsx`). Se actualizó la nota que lo marcaba como pendiente.
9. Importaciones a mitad de archivo ✅: movidos al inicio en `pedidosControllers.ts` (los imports de express, servicios y utils estaban después de `subirEvidencia`).
10. Schema canónico SQL de Supabase ✅: realineado con las entidades en el Punto 10 (`still_sky.sql` reescrito + trigger con `supabase_id`).
11. **Marketing / Leads (Fase 1)** ⚠: implementada y con los **5 fallos críticos corregidos** (migración, ids, HMAC, rate limiting, SLA) + el ownership de `enviarMensaje`. Quedan 2 menores 🟡 (`getLeadsPorVencerSLA` roto/muerto, import dinámico en SLA). Ver la sección "Feature — Marketing / Leads (Fase 1)". ⚠ Para usar en dev: aplicar la migración nueva compilando y arrancando el backend una vez.
12. **`router.use(verificarToken)` global en routers de marketing** ✅ (21/08): `zonasRoutes`, `leadsRoutes` y `conversacionesRoutes` usaban `router.use(verificarToken)` **sin ruta**, y al montarse en `/` dejaban el JWT global → bloqueaba `/health`, `/api-docs` y los endpoints públicos (`POST /leads/web`, webhook). Se acotó con `router.use('/zonas', ...)`, `router.use('/leads', ...)`, `router.use('/conversaciones', ...)`.
13. **Webhook WhatsApp entrante + envío saliente (Fase 2)** ✅ backend (21/08): ver `routes/whatsappWebhookRoutes.ts` + `services/whatsappWebhookServices.ts` + migración `1750000000002-WhatsappInboundSchema.ts` + `utils/sendWhatsapp.ts` + `services/conversacionesServices.ts`. Crea/actualiza lead por teléfono, dedupe por wamid, acumula pendientes, y el vendedor responde desde el chat enviando por la API de Meta. ⚠ Pendiente: token permanente de `META_TOKEN` (el actual expira ~24h) y verificación de negocio Meta en producción.
14. **Asignación de leads rota (500) por array en `where` de TypeORM** ✅ (21/08): `asignarLeadAutomatico` y `procesarSLAVencidos` usaban `estado: ['asignado', 'contactado', 'reasignado']` en `count()`. TypeORM serializa el array como literal Postgres `{"asignado",...}` que NO es válido para un enum → "la sintaxis de entrada no es válida para el enum leads_estado_enum" (500). Fix: usar `In([...])` de typeorm en ambas + en `getLeadsPorVencerSLA`. Verificado: `PUT /leads/:id/asignar` responde 200 y asigna al vendedor con menor carga de la zona.
15. **Rate limiter + Webhooks tras Cloudflare** ✅ (22/08): `keyGenerator` personalizado en `rateLimiter.ts` (primera IP de `X-Forwarded-For` + prefijo `ip:` para IPv6) corrige `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` y `ERR_ERL_KEY_GEN_IPV6` que rompían `POST /webhook/whatsapp` y `POST /leads/web`. Ver Punto 11.
16. **Cache de React Query en feature Marketing** ✅ (22/08): las mutaciones de leads/conversaciones ahora invalidan sus queries (`onSuccess` en `useApi.ts`) → el chat aparece al instante tras asignar un lead, sin recargar. Ver Punto 11.
17. **Filtro de fechas del dashboard marketing (off-by-one)** ✅ (22/08): `hasta` con formato `YYYY-MM-DD` se interpreta como fin del día (`parseHastaInclusive` en `leadsControllers.ts`) + fechas locales en el frontend. Ver Punto 11.
18. **Botón "Perder" de leads** ✅ (22/08): implementado end-to-end (`PUT /leads/:id/perder` + `usePerderLead` + `handlePerder`). Ver Punto 11.
19. ⚠ **Logging temporal en webhook**: `console.log('[WEBHOOK] payload recibido:')` en `whatsappWebhookServices.ts` (22/08, Punto 11) — quitar antes de desplegar a producción.
20. **Asistente de Bienvenida WhatsApp (22/08)** ✅: al llegar un lead de WhatsApp **sin vendedor**, el bot pregunta el **estado** (lista desde `zonas.estados`), mapea estado→zona, **auto-asigna** el vendedor con menor carga (`asignarLeadAutomatico`) y captura la **intención** en `tipo_web`. Config editable en `/marketing` (sección "Menú de Bienvenida"). Migración `1750000000003-MenuBienvenidaSchema.ts`. Ver "Feature — Asistente de Bienvenida WhatsApp".
21. **Reactivación de leads perdidos + resultado de conversación (22/08)** ✅: un lead `perdido` que vuelve a escribir se reactiva (con vendedor → `contactado`; sin vendedor → `nuevo` + reinicia asistente). En `/leads` y `/chat` hay acciones "Cliente" (registro manual con datos → `PUT /leads/:id/convertir` con `datos_cliente`) y "Perder". Botones Convertir/Reasignar ahora visibles también con estado `reasignado`. Ver "Feature — Resultados de conversación".
22. **Transporte externo en pedidos + precio_base/% negociación (24/08)** ✅: ver "Feature — Transporte y negociación en pedidos". Incluye la relación `Pedido.transporte_detalle → Transporte` (OneToOne eager, corregida la que estaba rota por `@JoinColumn` sin relación), el módulo `/transporte` (GET/PUT `/transporte/pedido/:pedidoId`, JWT) y el cálculo de `precio_unitario` en el frontend.
23. **PWA instalable + Web Push + Acceso biométrico (28/08)** ✅: ver "Feature — PWA instalable + Notificaciones push + Acceso biométrico". App instalable en Android/iOS/Windows con notificaciones push por dispositivo y login con huella/rostro (WebAuthn). ✅ **Los eventos de negocio que disparan push ya están cableados** (Punto 17): pedidos (nuevo/aprobado/cancelado), leads (asignado/reasignado/perdido/convertido/sin vendedor/SLA), mensajes de chat, tickets, inventario y recordatorios de actividades. Las preferencias por evento viven en `preferencias_notificaciones` y se respetan en `enviarPushAUsuario`/`enviarPushAAdmins`/`enviarPushATodos` (`backend/src/services/pushServices.ts`).
24. **Acciones Rápidas del cliente rediseñadas + "Llamar" desde PC → móvil (29/08)** ✅: ver Punto 24 en §8. La sección "Acciones Rápidas" del detalle de cliente (`ClienteDetalle.tsx` y `ClienteDetalleModal.tsx`) se extrajo a un componente compartido con rejilla 2×2 de tarjetas (Llamar, Email, WhatsApp, Agendar Reunión, Crear Pedido) y zona de administración separada por divisor. Se corrigió el bug visual: en móvil "Llamar"/"Enviar Email" iban envueltos en `<a>` con `<button>` anidado (HTML inválido) y no llenaban el ancho. El botón "Llamar" en PC abre un popover con **"Copiar número"** y **"Enviar a mi móvil"** (Web Push al teléfono del usuario; al tocar la notificación la app abre `?accion=llamar` con un botón "Llamar ahora" — gesto del usuario requerido por iOS — que lanza `tel:`). Se descartó `navigator.share` porque el panel de Windows sale vacío. Nuevo tile **WhatsApp** (`wa.me/58...`).

## 8. Progreso de la actualización (bitácora)

Sesión de mantenimiento: **Punto 1 (Seguridad)** ✅, **Punto 2 (Migraciones)** ✅, **Punto 3 (Refactor de hooks)** ✅, **Punto 4 (Typos)** ✅, **Punto 5 (Rol consistente)** ✅, **Punto 6 (Rutas)** ✅, **Punto 7 (Lint/typecheck/test)** ✅, **Punto 8 (Google Calendar)** ✅, **Punto 9 (Imports)** ✅, **Punto 10 (SQL alineado)** ✅ y **Punto 11 (Fixes WhatsApp + UX, 22/08)** ✅. Plus: **Feature "Registrar Usuarios"** ✅, **Feature "Marketing / Leads (Fase 1)"** ⚠ (compila; fallos críticos corregidos — ver sección del feature), **Feature "Transporte y negociación en pedidos" (24/08)** ✅ (ver Punto 12), **Punto 13 (Próximas Actividades + modal detalle + persistencia de listas, 27/08)** ✅, **Punto 14 (Descargas DB: fix reuniones + columnas nuevas + descargas de marketing, 28/08)** ✅, **Punto 15 (PWA instalable + Web Push + Acceso biométrico, 28/08)** ✅ (ver "Feature — PWA instalable + Notificaciones push + Acceso biométrico"), **Punto 16 (Editar perfil propio, 28/08)** ✅, **Punto 17 (Notificaciones push por evento + recordatorios, 28/08)** ✅ y **Punto 18 (Fix overflow de selects en móvil, 29/08)** ✅, **Punto 19 (Fix catálogo PDF del asistente, 29/08)** ✅, **Punto 20 (Fix lógica y diseño de Analítica + seed de datos de prueba, 29/08)** ✅, **Punto 21 (Vista móvil de Reuniones: tarjetas + filtro que cabía en pantalla, 29/08)** ✅, **Punto 22 (Modernización del calendario de reuniones, 29/08)** ✅, **Punto 23 (Vista móvil de Tickets: tarjetas, 29/08)** ✅ y **Punto 24 (Acciones Rápidas del cliente + "Llamar" desde PC al móvil, 29/08)** ✅ y **Punto 26 (Personalizar el menú lateral desde Configuración, 01/09)** ✅ y **Punto 27 (Firma en Configuración + correo al cliente vía Resend con adjuntos, 01/09)** ✅, **Punto 28 (Disponibilidad de productos según inventario diario, 02/09)** ✅, **Punto 29 (Lista de precios PDF → `precio_base` + catálogo WhatsApp, 02/09)** ✅, **Punto 30 (Proyección de ventas por cliente, 08/09)** ✅ y **Punto 31 (Envío de correo con la cuenta de Gmail del vendedor vía OAuth2, 14/09)** ✅ y **Punto 32 (Fix pantalla en blanco por Service Worker + ErrorBoundary, 14/09)** ✅ y **Punto 33 (Fix de tipos en `utils/pedidos.ts` + `currentUser.rol`, 14/09)** ✅ y **Punto 34 (Limpieza total de errores de `tsc` + warning de lint, 14/09)** ✅.

### Punto 1 — Seguridad ✅ (fase 1A, 1B y 1C completadas; build backend + build/lint frontend OK)

- **1A** `.env.example` de referencia en `project/` y `backend/` (los `.gitignore` ya cubrían `.env`). `backend/vercel.json` alineado al allow-list CORS de `server.ts`.
- **1B** Rutas protegidas con JWT en backend:
  - `productosRoutes.ts`: `verificarToken` en todos los endpoints (incl. `POST /productos/excel`).
  - `usuariosRoutes.ts`: `GET /usuarios` y `PUT/DELETE /usuarios/:id` con JWT + control `esAdmin` en el controlador; `GET /usuarios/:id` permite propio perfil o admin. `POST /usuarios` sigue público (fallback del signup, documentado en código).
  - `jwtHandler.ts`: se tipó `user_metadata.rol?: 'admin' | 'vendedor'`.
  - Frontend alineado: `useUserData.ts` y `useCurrentUser.ts` ahora envían `Authorization: Bearer` (token vía `supabase.auth.getSession()`); `ExcelProductos.tsx` envía el token al subir el Excel.
- **1C** `archivosRoutes.ts`: `GET /uploads/:fileName` ahora exige JWT. `PedidosDetail.tsx` y `PedidosDetailModal.tsx` abren la evidencia con `evidencia_url?access_token=<token>`.
  - 🔧 **Fix (18/08)**: el backend acepta el token también por query `?access_token=` (necesario porque `<a target="_blank">` no puede enviar headers). El frontend usa la URL con `?access_token=` en vez de la URL cruda (que devolvía `Acceso denegado`).
  - 🔧 **Fix 2 (18/08)**: se descartó el enfoque de blob URL (`useEvidencia.ts` eliminado) porque al abrir un blob en pestaña nueva el navegador descargaba el archivo en vez de mostrarlo. Ahora se abre la URL directa con el token por query, y `archivosControllers` sirve el PDF con `Content-Disposition: inline` para que se muestre en el visor.
  - 🔧 **Fix 3 (18/08)**: `pedidosControllers.ts` hardcodeaba `https://crmsumichen.com/api/uploads/...` y la ruta `/var/www/crm-backend/uploads/evidencias`. Ahora se usa `PUBLIC_API_URL` (base de `evidencia_url`), `EVIDENCIA_UPLOAD_PATH` (carpeta de evidencias) y `APP_PUBLIC_URL` (link del push). En `backend/.env` local se agregó `PUBLIC_API_URL=http://localhost:3000`.
  - 🔧 **Fix 4 (18/08) — login vendedor roto (403 + uuid inválido)**: el JWT de Supabase NO trae un claim `id`, la identidad vive en `sub`. `getUsuarioById` comparaba `req.user?.id === id` (siempre `undefined`) → 403 en `/usuarios/:id` → `currentUser`/`userData` fallaban → el frontend disparaba `/clientes/undefined` (500 "invalid input syntax for type uuid") y `/notificaciones/` (404). Fix: `jwtHandler.ts` normaliza `req.user.id = decoded.sub ?? decoded.id`. Además, `GET /usuarios` quedó **admin-only** en el Punto 1 y eso rompía las páginas de vendedor (usan `useVendedores()` en casi todas); se relajó a "cualquier usuario autenticado" (el JWT ya la protege).
- **Notas para test en producción**: verificar que el signup sigue funcionando (POST /usuarios público), que la subida de evidencias y su visualización funcionan con el token, y que admin/panel de vendedores carga la lista correctamente.

### Punto 2 — Migraciones ✅ (build backend OK)

- `config/dataBaseConfig.ts`: `synchronize: false` (⚠ ya no auto-migra), `migrationsRun` controlado por env (`RUN_MIGRATIONS !== 'false'`), glob de migraciones corregido a `build/database/migrations/**/*.js` (la app corre código compilado).
- Nueva `src/database/migrations/1750000000000-BaselineSchema.ts`: baseline **idempotente** del schema real de las entidades (tipos enum, tablas, `numero_seq`, índices, todo con `IF NOT EXISTS`). En DB existente es no-op y solo registra la migración; en DB nueva crea el schema completo.
- ⚠ **Pendiente de verificar**: 1) que al arrancar localmente se registre la migración sin errores (la DB local ya tiene el schema), 2) que una DB nueva quede funcional.

### Punto 3 — Refactor de hooks ✅ (build + lint + tsc frontend OK)

- Nuevo `src/hooks/useApi.ts`: hook **único** que agrupa todas las queries/mutations. Los sub-hooks aceptan un `vendedorId` **opcional** como alcance (modo vendedor = usuario logueado; modo admin = vendedor indicado, ej. `VendedorPanel`).
- `useSupabase.ts` y `useAdmin.ts` quedaron como **alias** de `useApi` (`export { useApi as useSupabase } from "./useApi"`), preservando la API pública → ningún import de las ~34 páginas cambió.
- Helper `resolverVendedorId`: prioridad vendedorId explícito (admin) > dueño del cliente > usuario logueado. Aplica en crear cliente/pedido/actividad/reunión/ticket/oportunidad.
- 🔧 **Fix (18/08)**: `resolverVendedorId` ya NO depende de `useVendedores()` (que dispara `GET /usuarios`, admin-only). El dueño del cliente se lee directamente de `cliente.vendedor_id`. Se eliminó el import y las 5 llamadas internas a `useVendedores` en los create hooks.
- **Fixes implícitos del refactor** (se unificó la lógica al patrón correcto):
  - `useAdmin().useCrearActividad` enviaba `{ actividadData, vendedor_id }` (objeto anidado = bug); ahora envía los campos de la actividad en el body.
  - `useAdmin().useCrearCliente`/`useActualizarCliente` usaban el `id` del alcance; ahora usan `clienteData.id` (mismo valor en la práctica).
  - `useEliminarActividad` eliminaba la reunión dos veces (bug); ahora una sola vez.
  - `useActualizarCliente` ahora aplica la lógica `etapa_venta → estado` también en modo admin (antes solo en vendedor).
  - `useCrearPedido` acepta `File | FileList` para la evidencia (antes variaba según el modo).
- ⚠ **Nota**: `useAdmin` solo lo usa `VendedorPanel` (solo hooks de lectura); los hooks de escritura de `useAdmin` eran código muerto, así que la unificación no cambió ninguna página admin en uso.

### Punto 4 — Typos en nombres ✅ (build backend + tsc/lint frontend OK)

- Archivos renombrados (se actualizaron todos sus imports):
  - `project/src/components/ui/SelectVendedot.tsx` → `SelectVendedor.tsx`
  - `project/src/utils/tikets.ts` → `tickets.ts`
  - `project/src/components/forms/CrearOportunida.tsx` → `CrearOportunidad.tsx`
  - `project/src/constants/typeCange.ts` → `typeChange.ts`
  - `backend/src/entities/Notificaiones.ts` → `Notificaciones.ts`
  - `backend/src/repositories/notificaionesRepository.ts` → `notificacionesRepository.ts`
  - `backend/src/enums/PrioridadTicketEnium.ts` → `PrioridadTicketEnum.ts`
- `queryClientet` → `queryClient` en `project/src/App.tsx`.
- Correcciones de enums (solo se usan como tipos TS, sin impacto runtime en datos existentes):
  - `DiasCreditoEnum`: `QUINCE = 5` → `QUINCE = 15` (bug: "quince" valía 5) y `TRWINTA` → `TREINTA`.
  - `PrioridadTicketEnum`: `URGENCTE` → `URGENTE`.
- Quedan nombres estéticos sin renombrar (no rompen nada): `menuVendedor.tsx`, `Analitica.tsx`, `DashboarVendedorModal.tsx`, `TicketDeatilModal.tsx`, `ClienteFom.tsx`, `AnaliticaModal.tsx`, `useOportunidadAccion.ts`, etc.

### Punto 5 — Rol consistente ✅ (build backend OK)

- **Problema**: el rol del JWT (`user_metadata.rol`) es auto-reportado en el signup; cualquier usuario podía crearse como `admin`.
- **Fix**: el rol AUTORITATIVO sale de la tabla `vendedores`:
  - `jwtHandler.ts` (ahora async): en cada request autenticado lee `vendedores.rol` por `supabase_id` y lo deja en `req.user.rol`. Fail-safe: si el perfil no existe o la DB falla, `rol` queda `undefined` → se trata como vendedor (nunca se otorga admin por error).
  - Los controladores usan `req.user.rol` en vez de `req.user.user_metadata.rol` (clientes, metas, actividades, pedidos, tickets, oportunidades, reuniones, usuarios/`esAdmin`).
  - `usuariosServices.createUsuariosService` fuerza `rol = RolesEnum.VENDEDOR` en el `POST /usuarios` público (ignora el `rol` del body).
  - Trigger `handle_new_user()` (migración SQL de Supabase): crea perfiles siempre con `rol = 'vendedor'` (ignora `raw_user_meta_data.rol`).
- El frontend ya era consistente: `ProtectedRoute` usa `userData.rol` (de `GET /usuarios/:id`, es decir la DB), no el claim del JWT.
- ⚠ **En producción (18/08)**: se verificó que los 4 admins ya tienen `rol = 'admin'` en el Postgres del VPS y que `supabase_id` está poblado en todos los perfiles → **no hizo falta ejecutar el trigger ni promover nada** (los SQL de Supabase son solo referencia; la app no lee ese Postgres).

### Punto 6 — Rutas de notificaciones desacopladas ✅ (build backend OK)

- `notificacionesRoutes.ts` importaba y reutilizaba el `router` de `actividadesRoutes.ts` (montaba las rutas de notificaciones sobre el router de actividades). Ahora crea su propio `Router()` con los mismos 4 endpoints (sin cambios de comportamiento).

### Punto 7 — Lint, typecheck y test del backend ✅ (lint/typecheck/build OK)

- `package.json`: nuevos scripts `lint` (`eslint .`), `typecheck` (`tsc --noEmit`) y el stub de `test` ya NO falla (placeholder que sale 0).
- `eslint.config.mjs` (flat config ESLint 9 + `typescript-eslint`, se instaló como devDependency). Reglas relajadas a propósito porque el código es legacy (no tenía lint previo): `no-explicit-any`, `no-unused-vars`, `no-empty-object-type`, `no-require-imports` y `no-namespace` en off.
- Fixes menores que exigió el lint: `asyncHandler` tipó `fn` con firma explícita en vez de `Function`; `exportPedidos.ts` usó `const` para `lastExportPath`.
- Resultado: `npm run lint` = 0 errores, `npm run typecheck` = 0 errores, `npm run build` OK, `npm test` sale 0.
- ⚠ Sigue sin haber tests reales ni CI. El repo ya es git (https://github.com/omarenriquecsn/sumichen-crm, rama `main`) pero no hay pipeline de CI configurado. El placeholder de `test` está documentado para que nadie crea que hay suite.

### Punto 8 — Google Calendar ✅ (sin cambios de código)

- La feature ya estaba implementada en el frontend: al crear una reunión se genera el link de Google Calendar con `utils/googleCalendarLink.ts` y se abre en pestaña nueva (con confirmación opcional de invitado). Usado en `Reuniones.tsx`, `ReunionesModal.tsx`, `ClienteDetalle.tsx` y `ClienteDetalleModal.tsx`. Solo se actualizó la nota en AGENTS.md que la marcaba como pendiente.

### Punto 9 — Imports a mitad de archivo ✅ (build backend OK)

- `pedidosControllers.ts`: los imports de express, servicios y utils estaban después de la definición de `subirEvidencia`. Se movieron al inicio del archivo (bloque único de imports).

### Punto 10 — SQL de Supabase realineado con las entidades ✅ (solo SQL de referencia, sin impacto runtime)

- `project/supabase/migrations/20250706223753_still_sky.sql` reescrito como **referencia canónica** alineada con las entidades TypeORM y con la migración baseline:
  - `vendedores`: agregado `supabase_id` (NOT NULL + índice único) y `monto_negociacion_mes`.
  - `clientes`: `rif` único NOT NULL, `sector`, `direccion_entrega`, `google_maps`, `estado_anterior`, `fecha_estado`; `fecha_creacion`/`fecha_actualizacion` como date. Se quitaron columnas legacy (`cargo`, `valor_potencial`, `probabilidad`, `codigo_postal`, `ultima_actividad`) y el UNIQUE de `email`.
  - `pedidos`: `numero` integer con `numero_seq` (se eliminó el trigger `generate_pedido_number` y `pedido_sequence` legacy), columnas `tipo_pago`, `dias_credito`, `moneda`, `transporte`, `evidencia_url`, estado `pendiente/procesado`.
  - `productos_pedido`: `producto_id` FK a `productos`, `total`; sin columnas legacy.
  - Nuevas tablas: `productos` y `notificaciones` (con RLS, políticas e índices).
  - `metas`: `mes` text, contadores `emails/tareas/llamadas/reuniones`.
  - `oportunidades`: `cliente_id` UNIQUE (1 cliente → 1 oportunidad).
  - RLS + políticas para todas las tablas (vendedor solo sus datos; admin todo; productos catálogo global; notificaciones por vendedor).
  - Triggers de `fecha_actualizacion` y de número de ticket (ticket_sequence) mantenidos.
- `20250706223850_fierce_firefly.sql` (trigger `handle_new_user`): ahora también graba `supabase_id = NEW.id` (el backend busca el perfil por esa columna en jwtHandler y `/usuarios/:id`).
- ⚠ **En producción (18/08)**: se verificó que los 4 admins ya tienen `rol = 'admin'` en el Postgres del VPS y que `supabase_id` está poblado en todos los perfiles → **no hizo falta ejecutar el trigger ni promover nada** (los SQL de Supabase son solo referencia; la app no lee ese Postgres).

### Punto 11 — Fixes WhatsApp + UX (22/08) ✅ (build/lint/tsc OK; flujo WhatsApp verificado de punta a punta)

Sesión enfocada en probar WhatsApp local (Cloudflare tunnel) y corregir bugs del feature Marketing.

- **Rate limiter roto tras Cloudflare** ✅: `express-rate-limit` lanzaba `ERR_ERL_UNEXPECTED_X_FORWARDED_FOR` (Cloudflare envía `X-Forwarded-For` con varias IPs y no había `trust proxy`) y `ERR_ERL_KEY_GEN_IPV6` (claves IPv6, ej. `::1` local). Fix en `backend/src/middlewares/rateLimiter.ts`: `keyGenerator` personalizado que extrae la primera IP de `X-Forwarded-For` y **prefija las claves IPv6** con `ip:` para saltar la validación. Aplica a `limiterPublico` y `limiterWebhook`. ⚠ Este bug hacía que `POST /webhook/whatsapp` devolviera 500 en vez de procesar el mensaje.
- **Flujo WhatsApp verificado en dev** ✅ (22/08): con túnel Cloudflare (`cloudflared tunnel --url http://localhost:3000`), webhook de Meta → backend: verificación de suscripción (GET 200 con `sumichem-test-verify`), recepción entrante (POST 200 crea/actualiza lead por teléfono + mensaje en `mensajes_pendientes`), y envío saliente por la API de Meta (HTTP 200 + wamid). El número de prueba `+1 555-143-3666` (phone_number_id `964389213422160`) **sí recibe mensajes entrantes** desde el teléfono real de Omar (`584125072254`); el número real `114880014860322` (+58 416-6440742) **NO** porque el WABA está con `account_review_status: PENDING` (modo prueba/sandbox → solo números de prueba pueden escribirle). ⚠ Para producción: completar la verificación de negocio (WABA a Live) y volver a poner `META_PHONE_ID` = número real.
- **Chat no aparecía tras asignar lead sin recargar** ✅: las mutaciones del feature Marketing no invalidaban la caché de React Query (solo el polling de 60s o un refresh manual refrescaba). Fix en `project/src/hooks/useApi.ts`: `onSuccess` con `queryClient.invalidateQueries` en `useAsignarLead`, `useReasignarLead`, `useConvertirLead`, `useAbrirConversacion`, `useEnviarMensaje`, `useCerrarConversacion` y `usePerderLead` (invalida `leads`, `lead`, `conversaciones`, `conversacion`, `conversacion-lead`, `historial-reasignaciones`, `mensajes` según aplica).
- **Dashboard marketing: filtrar fechas off-by-one** ✅: `new Date('YYYY-MM-DD')` cae a medianoche UTC, y el filtro `fecha_creacion <= hasta` excluía los leads creados más tarde ese mismo día (en Venezuela UTC-4 había que seleccionar "mañana" para ver "hoy"). Fix en `backend/src/controllers/leadsControllers.ts` (`parseHastaInclusive`: `hasta` con formato `YYYY-MM-DD` suma 1 día para incluir todo el día) + `project/src/pages/marketing/MarketingDashboard.tsx` (defaults de fechas y agrupado por día con **fecha local** vía helper `toLocalDateStr`, no UTC). Verificado en DB: `hasta=2026-08-22` antes traía 1 lead, ahora 2.
- **Botón "Perder" sin acción** ✅: tenía `// TODO: implementar marcar perdido`. Implementado end-to-end: `PUT /leads/:id/perder` (JWT) → `perderLeadService` (admin o vendedor dueño del lead; valida no convertido) → `marcarLeadPerdido` (estado `perdido` + `ultima_actividad_en`). Frontend: `usePerderLead` en `useApi.ts` y `handlePerder` en `Leads.tsx` (confirmación + toast + refetch). Ruta verificada (401 sin token).
- ⚠ **Pendiente**: quitar el `console.log('[WEBHOOK] payload recibido:')` temporal agregado en `backend/src/services/whatsappWebhookServices.ts` para depurar (no desplegarlo a producción).

### Feature — Asistente de Bienvenida WhatsApp ✅ (build/lint/tsc OK; flujo verificado end-to-end)

> **Resumen**: cuando un lead llega por WhatsApp **sin vendedor asignado**, el bot automáticamente pregunta el **estado** del cliente (lista dinámica de `zonas.estados`), lo mapea a la **zona**, **auto-asigna el vendedor con menor carga** de esa zona y luego captura la **intención** (`tipo_web`: cotización/información/soporte). La máquina de estados vive en `lead.metadata.paso_menu` (`estado` → `intencion` → `completado`). Configurable por el admin desde `/marketing`.

#### Flujo
1. **Primer mensaje** (lead `nuevo`, sin vendedor) → se guarda en `mensajes_pendientes` y el bot envía bienvenida + lista numerada de estados disponibles (solo de zonas activas con vendedores). `paso_menu='estado'`.
2. **Respuesta de estado** → match por número o nombre → `asignarLeadAutomatico(leadId, zona)` → crea la conversación y **siembra los pendientes** (`abrirConversacionParaLead`) → envía "Te atenderá {vendedor}. ¿Qué necesitas? 1..2..3" → `paso_menu='intencion'`.
3. **Respuesta de intención** → match → guarda `lead.tipo_web` → envía confirmación → `paso_menu='completado'`.
- Respuesta inválida → re-envía la pregunta del paso actual. Zona sin vendedores → `mensaje_sin_vendedor` y `paso_menu='completado'`. Lead ya asignado → flujo webhook normal (el asistente no interviene).

#### Backend
- **Migración** `1750000000003-MenuBienvenidaSchema.ts` (idempotente): crea `menu_bienvenida` (fila única: `activo`, textos con placeholders `{nombre}/{vendedor}/{zona}/{opciones}`, `opciones_intencion` jsonb), agrega `zonas.estados` (jsonb), siembra config default + mapeo de estados por zona (editable en `/zonas`).
- **Entidad** `MenuBienvenida.ts` (registrada en `dataBaseConfig`); `Zona.estados`.
- **Endpoints admin** (JWT + rol admin en el PUT): `GET /menu-bienvenida`, `PUT /menu-bienvenida` (`menuBienvenidaRoutes` montado en `indexRoutes`).
- **Asistente** `services/asistenteMenuServices.ts`: `procesarAsistente` (entry point), `enviarMenuEstados`, `procesarRespuestaEstado`, `procesarRespuestaIntencion`, `enviarSeguro` (envío no bloqueante si la API de Meta falla). Reusa `getZonas`, `asignarLeadAutomatico`, `abrirConversacionParaLead`.
- **Webhook** `whatsappWebhookServices.ts`: llama a `procesarAsistente` tras crear el lead, tras mensaje pendiente y tras mensaje en conversación.

#### Frontend
- `useApi.ts`: `useMenuBienvenida` (query) + `useActualizarMenuBienvenida` (mutation, invalida `["menu-bienvenida"]`).
- `MarketingDashboard.tsx`: sección "Menú de Bienvenida (WhatsApp)" con toggle activo, textos (welcome/pregunta estado/sin vendedor/pregunta intención/confirmación) y editor de `opciones_intencion`. La lista de estados NO se configura aquí (viene de `/zonas`).
- `Zonas.tsx`: campo "Estados cubiertos (separados por coma)" + columna con chips en la tabla.
- `types/index.ts`: `OpcionIntencion`, `MenuBienvenida`, `Zona.estados`.

#### Cómo probar
- Simular webhook `POST /webhook/whatsapp` con teléfono nuevo: msg1 "hola" → lead `nuevo` con `paso_menu='estado'` y `estados_disponibles` en metadata (el envío de Meta fallará para números ficticios pero no rompe el flujo, `enviarSeguro`). msg2 "1" → lead `asignado`, zona/vendedor puestos, conversación creada con pendientes sembrados, `paso_menu='intencion'`. msg3 "1" → `tipo_web='cotizacion'`, `paso_menu='completado'`. Verificado en DB (22/08): Anzoátegui → zona Oriente → Heidy Daza.

#### ⚠ Notas / deuda
- El mapeo de estados por zona es **seed editable**; estados sin zona no aparecen en el menú. Zonas duplicadas (Guarenas/Guatire/Maracay sin estados) quedan fuera hasta configurarlas.
- Los envíos de Meta dependen de `META_PHONE_ID`/`META_TOKEN` y de la ventana de 24h; el asistente no bloquea por eso.
- El estado del lead `nuevo` mientras no elige estado NO lo monitorea el SLA (solo asignado/reasignado; `contactado` se quitó en el Punto 38).

### Feature — Tipo de contacto en el asistente (Cliente/Proveedor/Busca trabajo) ✅ (30/08; build/lint/typecheck OK backend y frontend)

> **Resumen**: el asistente de bienvenida ahora arranca con una **primera pregunta de tipo de contacto** de 3 opciones antes del flujo de ventas: **1. Cliente**, **2. Proveedor**, **3. Busco trabajo**. Si elige **Cliente**, continúa con el flujo existente (estado → zona → intención). Si elige **Proveedor** o **Busco trabajo**, el lead se **asigna directamente al usuario configurado** (puede ser un **vendedor O un admin**) sin pregunta de estado ni zona, se abre la conversación y se le avisa por push. La máquina de estados pasa a `tipo` → `estado` → `intencion` → `completado`.

#### Backend
- **Migración** `1750000000005-TipoContactoSchema.ts` (idempotente): agrega `'proveedor'` y `'trabajo'` a `leads_tipo_web_enum` (patrón `DO $$ ADD VALUE IF NOT EXISTS`) y a `menu_bienvenida` las columnas `mensaje_tipo_contacto`, `vendedor_proveedores_id` (uuid FK `vendedores.id` ON DELETE SET NULL), `vendedor_trabajo_id`, `mensaje_proveedor`, `mensaje_trabajo`.
- **Entidad** `MenuBienvenida.ts`: 5 campos nuevos. `Lead.ts` `TipoWebEnum`: `PROVEEDOR`/`TRABAJO`.
- **`asistenteMenuServices.ts`**: nuevo paso `tipo` → `enviarMenuTipoContacto` (bienvenida + 3 opciones fijas vía `{opciones}`) y `procesarRespuestaTipoContacto` → opción 1 deriva a `enviarMenuEstados`; opciones 2/3 llaman `asignarTipoEspecial` (asignación directa + `abrirConversacionParaLead` + push `lead_asignado` al usuario configurado + confirmación con `{nombre}`/`{vendedor}`). `OPCIONES_TIPO` (fijas: Cliente/Proveedor/Busco trabajo).
- **`leadsRepository.ts`**: nuevo `asignarLeadAVendedor(leadId, vendedorId)` (asigna sin zona, estado `asignado`). `getLeadsSLAVencido` excluye `tipo_web IN ('proveedor','trabajo')` → el SLA por zona NO aplica a estos leads.
- **`menuBienvenidaServices.ts`**: valida los 5 campos nuevos (textos no vacíos, ids uuid o null).
- **`whatsappWebhookServices.ts`**: al reactivar un lead `perdido` sin vendedor también limpia `metadata.tipo_contacto`.
- ⚠ **`GET /usuarios?incluirAdmins=true`** (JWT): `getUsuariosService({ incluirAdmins })` devuelve **vendedores + admins** (el default sigue filtrando solo vendedores para no alterar el resto de la app). Se usa en el select del menú porque los proveedores/postulantes pueden atenderlos un admin.

#### Frontend
- `types/index.ts`: `TipoWeb` agrega `'proveedor' | 'trabajo'`; `MenuBienvenida` con los 5 campos.
- **`MarketingDashboard.tsx`**: sección "Primera pregunta — tipo de contacto" con textarea `mensaje_tipo_contacto` (`{opciones}`), 2 selects ("Usuario que recibe proveedores" / "postulantes de trabajo") poblados con **`useUsuariosTodos()`** (admins + vendedores, etiqueta `Admin`), y mensajes de confirmación `mensaje_proveedor`/`mensaje_trabajo`. Sección "Tipos de Solicitud" muestra conteos de cotización/proveedor/trabajo/catálogo.
- **Nuevo `hooks/useUsuariosTodos.ts`**: query `["usuarios-todos"]` → `GET /usuarios?incluirAdmins=true` (no contamina la caché de `["vendedores"]`).
- `Leads.tsx`: labels `proveedor`/`trabajo` ("Proveedor" / "Busca trabajo").

#### Cómo probar
- Simular webhook `POST /webhook/whatsapp` con teléfono nuevo: msg1 "hola" → menú de 3 opciones (`paso_menu='tipo'`). msg2 "2" → lead `tipo_web='proveedor'` asignado al usuario configurado + conversación + push + confirmación (`paso_menu='completado'`). msg2 "1" → deriva a `paso_menu='estado'` (flujo de ventas existente).
- En `/marketing` configurar los usuarios que reciben proveedores/postulantes (pueden ser admins) y probar el flujo completo.

#### ⚠ Notas / deuda
- Las 3 opciones del paso `tipo` son **fijas** (Cliente/Proveedor/Busco trabajo); el texto del mensaje sí es configurable. Si algún día se quieren etiquetas/acciones dinámicas, convertir `OPCIONES_TIPO` en un jsonb de `menu_bienvenida`.
- El SLA por zona no aplica a leads proveedor/trabajo (asignados a un usuario específico sin zona).
- Los leads proveedor/trabajo conservan el botón "Convertir a Cliente" (convierte igual; `tipo_web` no cambia).

### Feature — Resultados de conversación (22/08) ✅ (build/lint/tsc OK; reactivación verificada end-to-end)

> **Resumen**: cierra el ciclo del lead. (1) Un lead **perdido que vuelve a escribir se reactiva** automáticamente. (2) Desde la lista de chats y la página de leads, el vendedor/admin puede registrar el **resultado** de la conversación: **"Cliente"** (abre formulario manual que registra al cliente en DB con datos completos → luego puede crear un pedido) o **"Perder"** (lead `perdido`).

#### Reactivación de lead perdido (webhook)
- En `whatsappWebhookServices.procesarMensajeWhatsApp`: si el lead está `perdido` y vuelve a escribir:
  - Con vendedor → estado a `contactado`, el mensaje cae en su conversación.
  - Sin vendedor → estado a `nuevo`, se borra `metadata.paso_menu`/`estados_disponibles`/`intencion_seleccionada` para que el asistente de bienvenida pregunte de nuevo el tipo de contacto (Punto 30/08).

#### Conversión manual a cliente (formulario)
- Backend: `PUT /leads/:id/convertir` ahora acepta `{ datos_cliente: {...} }` (nombre, apellido, rif, email, telefono, empresa, direccion, ciudad, direccion_entrega, google_maps, sector, notas). `convertirLeadACliente(leadId, datos)` usa los datos manuales con fallback al lead. Si el lead no tiene vendedor, se asigna al vendedor del body o al admin (requiere vendedor → 400 si no).
- Frontend: nuevo `components/forms/ConvertirLeadModal.tsx` (formulario con datos precargados del lead). Se abre desde:
  - `Leads.tsx`: botón "Convertir" (ahora abre el modal; antes era `confirm` + convertir directo).
  - `ChatLista.tsx`: botón "Cliente" por conversación y por lead sin conversación.
- Tras registrar, toast "Cliente registrado. Ya puedes crear un pedido" (el cliente queda en `clientes` y con `lead.cliente_id` seteado → se puede crear pedido desde `/pedidos`).

#### Botones de resultado en lista de chats
- `ChatLista.tsx`: cada conversación (y cada "lead sin chat") tiene acciones "Cliente" (abre modal) y "Perder" (confirm → `PUT /leads/:id/perder`). Deshabilitadas si el lead ya está `convertido`/`perdido`.
- `Leads.tsx`: botones **Convertir** y **Reasignar** ahora visibles también para estado `reasignado` (antes se ocultaban tras una reasignación).
- Se quitó el `console.log('[WEBHOOK] payload recibido:')` temporal del webhook.

#### Cómo probar
- Reactivación: crear lead por webhook, marcarlo `perdido` (SQL o botón), enviar otro mensaje → estado `contactado` y mensaje en conversación (verificado 22/08).
- Convertir manual: en `/chat` pulsar "Cliente" → completar formulario → cliente creado + lead `convertido`. En `/leads` el botón "Convertir" abre el mismo modal (verificado el flujo con datos manuales en el endpoint; requiere JWT).

### Feature — Registro de usuarios (solo el admin principal) ✅ (build/lint/tsc frontend + backend OK)

> **Resumen del feature**: solo **Omar Contreras** (admin principal) puede crear nuevos usuarios (vendedor o admin) desde la sección **"Registrar Usuarios"** (`/registro-usuarios`), accesible solo desde el enlace del sidebar que él ve. El backend crea el usuario en **Supabase Auth** (admin API, con email confirmado) y su perfil en `vendedores` con el rol elegido.

#### Requisito funcional (del usuario)
- Solo Omar puede **ver** el enlace y **usar** la sección. Ni otros admins ni vendedores.
- El enlace va en el **sidebar debajo de "Descargas DB"** (fin de la lista del menú admin).

#### Cómo se identifica a Omar (⚠ leer §3.4)
- Omar se identifica por su **`supabase_id`**: `c0794db2-460a-4ec7-b89a-c1243c544b65` (= `auth.users.id` de Supabase = `session.user.id`).
- **NO** usar `currentUser.id` (es el id de la tabla `vendedores`, distinto). El campo correcto en frontend es `currentUser.supabase_id`.
- Constante declarada en **2 lugares** (mantener sincronizadas si cambia el usuario de Omar):
  1. Backend: `OMAR_SUPABASE_ID` en `backend/src/controllers/usuariosControllers.ts`.
  2. Frontend: `OMAR_SUPABASE_ID` en `project/src/constants/adminPrincipal.ts`.

#### Seguridad (doble capa)
- **Backend (autoritativo)**: `POST /usuarios/registrar` exige JWT válido (`verificarToken`) + control `esOmar` en el controlador: `req.user?.rol === 'admin' && req.user?.id === OMAR_SUPABASE_ID`. Cualquier otro usuario → `403`. Es imposible saltarse el gate del frontend.
- **Frontend (UX)**: `SoloOmarRoute` protege la ruta `/registro-usuarios` y el `Sidebar` oculta el enlace a quien no sea Omar.

#### Flujo completo (qué pasa al enviar el formulario)
1. `useRegistrarUsuario.ts` hace `POST /usuarios/registrar` con `Authorization: Bearer <session.access_token>` y el body `{ email, password, nombre, apellido, rol }`.
2. `usuariosControllers.registrarUsuario` valida `esOmar` (403 si no) y delega en el servicio.
3. `registrarUsuarioService`:
   - Valida campos obligatorios y password ≥ 6 caracteres.
   - Normaliza el rol: solo acepta `'vendedor'` o `'admin'` (cualquier otro valor → vendedor).
   - Crea el cliente de Supabase con **`SUPABASE_SERVICE_ROLE_KEY`** (permisos de admin API).
   - `supabase.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { nombre, apellido, rol } })` → el usuario queda habilitado para entrar (email confirmado).
   - Crea el perfil en `vendedores` con `{ nombre, apellido, rol, supabase_id: data.user.id, activo: true }` (vía repositorio `createUsuario`).
   - **Rollback**: si falla el perfil, borra el usuario de Auth (`admin.deleteUser`) para no dejar huérfanos y responde 500.
4. El frontend muestra toast de éxito/error y **invalida `['vendedores']`** (para que la lista del panel admin se refresque).

#### Archivos del feature
**Backend**
- `backend/src/controllers/usuariosControllers.ts`: `OMAR_SUPABASE_ID`, helper `esOmar(req)`, controlador `registrarUsuario`.
- `backend/src/services/usuariosServices.ts`: `registrarUsuarioService` (lógica de arriba; usa `createClient` de `@supabase/supabase-js` con la service role key).
- `backend/src/routes/usuariosRoutes.ts`: `POST /usuarios/registrar` con `verificarToken` + `asyncHandler`.

**Frontend**
- `project/src/constants/adminPrincipal.ts`: `OMAR_SUPABASE_ID` + helper `esAdminPrincipal(...supabaseIds)` → true si cualquiera de los ids coincide con Omar.
- `project/src/components/auth/SoloOmarRoute.tsx`: exige sesión + `userData.rol === 'admin'` + `esAdminPrincipal(currentUser.supabase_id, ...)`; si no, redirige a `/dashboard`. Espera a que `currentUser`/`userData` estén cargados (spinner).
- `project/src/pages/usuarios/RegistrarUsuarios.tsx` (ruta `/registro-usuarios`): formulario nombre/apellido/email/contraseña/confirmar-contraseña/rol con Tailwind + lucide-react, toasts con react-toastify.
- `project/src/hooks/useRegistrarUsuario.ts`: `useMutation` → `POST /usuarios/registrar` con Bearer token; `onSuccess` invalida `['vendedores']`.
- `project/src/components/layout/Sidebar.tsx`: array `adminPrincipalLink` (`UserPlus`) que solo se agrega al menú si `esAdminPrincipal(...)`; queda al final del menú admin (debajo de "Descargas DB").
- `project/src/App.tsx`: ruta `/registro-usuarios` envuelta en `<SoloOmarRoute>`.

#### Por qué se creó (contexto)
- `POST /usuarios` público siempre crea **vendedor** (Punto 5: el rol del body se ignora por seguridad). No servía para crear admins.
- La sección de Omar evita depender del signup público y permite elegir el rol al registrar.

#### Cómo probar
- **Con Omar**: ver el enlace en el sidebar (debajo de "Descargas DB"), entrar a `/registro-usuarios`, registrar un vendedor y un admin → toasts de éxito; el admin nuevo aparece en "Vendedores".
- **Con otro admin/vendedor**: NO ver el enlace; si entra directo a `#/registro-usuarios` → redirigido a `/dashboard`; aunque llame al endpoint con curl, recibe 403.
- **Registrar sin permisos** (`POST /usuarios/registrar` sin token o con token de vendedor) → 401/403.

#### ⚠ Notas / deuda técnica de este feature
- `UserData` (interfaz de `context/types.ts`) NO declara `supabase_id` aunque en runtime `currentUser` sí lo trae. Los casts `(currentUser as { supabase_id?: string })` son intencionales; si algún día se tipa bien, se pueden quitar.
- El email del usuario registrado es con `email_confirm: true` → puede iniciar sesión inmediatamente.
- El perfil en `vendedores` se crea SIEMPRE (sin depender del trigger `handle_new_user` de Supabase, que es legacy/no se usa).
- Si el usuario de Supabase de Omar cambiara algún día, actualizar las 2 constantes (backend + frontend).

### Feature — Marketing / Leads (Fase 1) ⚠ (backend + frontend compilan; revisión de flujo hecha con fallos detectados)

> **Resumen**: captura de leads (Instagram, web y WhatsApp), zonas con vendedores, asignación automática, SLA con reasignación y chat por lead. Fases acordadas: **F1** leads + zonas + asignación + SLA + dashboard básico (implementada), **F2** chat real + webhooks Meta/WhatsApp + historial admin (parcial: ✅ **webhook WhatsApp entrante implementado** — ver abajo; ⚠ falta envío saliente desde el CRM por la API de Meta), **F3** detección de "sin stock" por palabras clave + métricas avanzadas (pendiente).

#### Decisiones del usuario (contexto funcional)
- Instagram llega por **botón de acción → WhatsApp Business** (Meta Cloud API; verificación en progreso). Formulario web con **3 tipos de solicitud** sin nombres exactos aún → placeholders `cotizacion`/`informacion`/`soporte`.
- **WhatsApp Business API bidireccional** (vendedor escribe en CRM → backend envía por WA API → cliente responde → webhook a CRM).
- Las **zonas** se definen después (no bloquear avance); un vendedor puede tener varias zonas.
- **Asignación automática por zona** al crear el lead (vendedor con menor carga de leads activos).
- **Timer SLA 12h inicia tras la asignación**. Si vence → reasignar a otro vendedor de la misma zona; si no hay → email recordatorio al vendedor original vía **Resend** (`RESEND_API_KEY` pendiente).
- **Historial de reasignaciones** requerido (tabla `reasignaciones`).
- Detección de "sin stock" por **palabras clave** aproximadas (solo saber qué piden y no venden).
- Cuidado con seguridad: **HMAC** en webhooks, **rate limiting**, aislamiento de chats.

#### Entidades nuevas (6) — ⚠ NO tienen migración aún (ver fallos abajo)
`Zona`, `VendedorZona` (many-to-many vendedor↔zona), `Lead` (origen/tipo_web/canal/estado/datos_contacto jsonb/metadata/`asignado_en`/`ultima_actividad_en`), `Reasignacion` (motivo sla_vencido/manual_admin/vendedor_inactivo/sin_vendedor_zona), `Conversacion` (lead_id único, vendedor_id, estado abierta/cerrada/transferida, canal whatsapp/instagram/web_chat), `Mensaje` (remitente_tipo vendedor/lead/sistema, `detectado_sin_stock`). Registradas en `dataBaseConfig.ts` (`synchronize: false`).

#### Endpoints (backend)
- Públicos (sin JWT): `POST /leads/web` (formulario), `POST /leads/instagram` (HMAC), `POST /conversaciones/webhook/:leadId` (HMAC), **`GET /webhook/whatsapp` (verificación de suscripción Meta)** y **`POST /webhook/whatsapp` (mensaje entrante, HMAC)**.
- Con JWT: `GET/POST /zonas`, `PUT/DELETE /zonas/:id`, `POST/DELETE /zonas/:id/vendedores(/:vendedorId)`, `GET /zonas/:id/vendedores`; `GET /leads` (+filtros zona/estado/origen/desde/hasta/page/limit), `GET /leads/:id`, `GET /leads/:id/historial-reasignaciones`, `PUT /leads/:id/asignar` (admin), `PUT /leads/:id/reasignar` (admin), `PUT /leads/:id/convertir`, `POST /leads/procesar-sla` (admin); `GET /conversaciones`, `GET /conversaciones/:id`, `GET /conversaciones/lead/:leadId`, `POST /conversaciones/lead/:leadId/abrir`, `POST/GET /conversaciones/:id/mensajes`, `DELETE /conversaciones/:id` (cierra). Vendedor solo ve sus leads/conversaciones; admin todo.

#### Seguridad
- `middlewares/validarHMACMeta.ts`: valida `X-Hub-Signature-256` con `META_APP_SECRET`/`WHATSAPP_APP_SECRET`. ⚠ **Fallos de HMAC abajo**. Para el webhook entrante de WhatsApp hay que configurar `META_APP_SECRET` (App Secret de la Meta App); sin él el middleware omite la validación (solo apto para pruebas locales).
- Roles vía `req.user.rol` (Punto 5) en controladores (asignar/reasignar/procesar-sla = admin).

#### ⚠ Fallos detectados en la revisión de flujo (18/08/2026) — estado actual

> Los **5 críticos y 1 menor** ya fueron **corregidos** (ver abajo). Quedan 3 menores 🟡 pendientes (ítems 9, 10 y los selects placeholder ya resueltos en el 7).

1. **🔴 → ✅ RESUELTO — NO existía migración para las 6 tablas nuevas.** Se creó `1750000000001-MarketingLeadsSchema.ts` (idempotente, `IF NOT EXISTS`) que crea `zonas`, `vendedor_zona`, `leads`, `reasignaciones`, `conversaciones`, `mensajes` + enums/índices/FKs. ⚠ Para aplicar en dev: compilar (`npm run build`) y reiniciar backend con `RUN_MIGRATIONS` no-false (creará las tablas). En producción habrá que desplegar y arrancar una vez para que las cree.
2. **🔴 → ✅ RESUELTO — Confusión de ids (supabase_id vs id de tabla) en leads/conversaciones/mensajes.** `jwtHandler` ahora expone `req.user.vendedor_db_id` (id de tabla `vendedores.id`) al leer el perfil. Todos los filtros/ownership de vendedor en leads y conversaciones usan `reqUser.vendedor_db_id` (antes `reqUser.id` = supabase_id). `enviarMensaje`/`abrirConversacion` guardan `vendedor_db_id` como `remitente_id`/`vendedor_id` → el frontend `ChatVentana` (`esMio = msg.remitente_id === currentUser?.id`) ahora funciona. `recibirMensajeExternoService` ya guardaba `lead.vendedor_asignado_id` (id de tabla, correcto).
3. **🔴 → ✅ RESUELTO — HMAC Meta roto.** `server.ts` captura el body crudo (`express.json({ verify })` → `req.rawBody`) y `validarHMACMeta` firma `req.rawBody` (bytes exactos del request), no `JSON.stringify(req.body)`.
4. **🔴 → ✅ RESUELTO — Sin rate limiting.** Instalado `express-rate-limit`. Nuevo `middlewares/rateLimiter.ts` con `limiterPublico` (30 req/15min) para `POST /leads/web` y `limiterWebhook` (60 req/15min) para `POST /leads/instagram` y `POST /conversaciones/webhook/:leadId`.
5. **🔴 → ✅ RESUELTO — SLA excluía `reasignado`.** `getLeadsSLAVencido` ahora monitorea `['asignado','reasignado']` (⚠ `contactado` se quitó en el Punto 38: un lead ya atendido no se reasigna). Las consultas de carga (`asignarLeadAutomatico` y `procesarSLAVencidos`) siguen contando `contactado`/`reasignado` como activo para reparto justo.
6. **🟡 → ✅ RESUELTO — `useLeads` (frontend) no enviaba `desde`/`hasta`.** Ahora el hook acepta `desde`/`hasta` en los filtros, los agrega a los query params y su tipo de retorno es `LeadsResponse` (`{ data: Lead[], total, page, limit, totalPages }`). El `MarketingDashboard` los envía y el filtro de fechas funciona. (Resuelto con el tipado del dashboard.)
7. **🟡 → ✅ RESUELTO (21/08) — Selects de zonas/vendedores en `Leads.tsx` y `Zonas.tsx` eran placeholders** (opciones vacías con comentarios "vendrían de otro hook"). Se conectaron: `Zonas.tsx` usa `useVendedores` (lista de vendedores del backend) en el select de asignación y `useDesasignarVendedorZona` en el botón X de cada vendedor; `Leads.tsx` usa `useZonas` (select por lead para asignar + filtro por zona) y `useVendedores` en el modal de reasignar.
8. **🟡 → ✅ RESUELTO (menor) — `enviarMensajeService` no validaba ownership.** Ahora recibe `reqUser` y rechaza (403) si un vendedor escribe en una conversación ajena (aislamiento de chat, igual que `getMensajesService`).
9. **🟡 `getLeadsPorVencerSLA` (repo) está roto** (`asignado_en: new Date(...)` con `find` no soporta comparador `<`) — es código muerto, usar el QueryBuilder `getLeadsSLAVencido`. (Pendiente)
10. **🟡 `procesarSLAVencidos` usa `(await import('../config/dataBaseConfig'))`** dentro del loop para obtener `AppDataSource` — feo pero funciona; se puede importar arriba. (Pendiente)

#### Archivos del feature
**Backend**
- `entities/{Zona,VendedorZona,Lead,Reasignacion,Conversacion,Mensaje}.ts`; `entities/Vendedores.ts` (relación `zonas`); `config/dataBaseConfig.ts` (entidades registradas).
- `repositories/{zonas,leads,conversaciones,mensajes}Repository.ts`; `services/{zonas,leads,conversaciones}Services.ts`; `controllers/{zonas,leads,conversaciones}Controllers.ts`; `routes/{zonas,leads,conversaciones}Routes.ts` (montados en `indexRoutes.ts`).
- `middlewares/validarHMACMeta.ts`; `worker/slaMonitor.ts` (intervalo 15 min, `SLA_HOURS` default 12; arranca en `index.ts` con graceful shutdown).

**Frontend**
- `hooks/useApi.ts`: sub-hooks `useZonas`, `useCrearZona`, `useActualizarZona`, `useEliminarZona`, `useAsignarVendedorZona`, `useDesasignarVendedorZona`, `useVendedoresDeZona`, `useLeads`, `useLeadById`, `useCrearLeadWeb`, `useAsignarLead`, `useReasignarLead`, `useConvertirLead`, `useHistorialReasignaciones`, `useConversaciones` (polling 60s), `useConversacionById`, `useConversacionByLead`, `useAbrirConversacion`, `useEnviarMensaje`, `useMensajes` (polling 5s), `useCerrarConversacion`.
- `types/index.ts`: tipos `Zona`, `VendedorZona`, `Lead`, `Reasignacion`, `Conversacion`, `Mensaje` y unions.
- `pages/zonas/Zonas.tsx` (admin, `/zonas`), `pages/leads/Leads.tsx` (admin, `/leads`), `pages/chat/ChatLista.tsx` + `ChatVentana.tsx` (vendedor y admin, `/chat`, `/chat/:id`), `pages/marketing/MarketingDashboard.tsx` (admin, `/marketing`).
- `App.tsx` (rutas nuevas) y `components/layout/Sidebar.tsx` (enlaces "Mis Leads" y "Chats" para vendedor; "Zonas", "Todos los Leads", "Chats" y "Marketing" para admin).
- `pages/chat/ChatLista.tsx` **agrupado por vendedor** (21/08): si el usuario es admin, agrupa las conversaciones por vendedor (tarjeta por vendedor con conteo); si es vendedor, lista simple (el backend ya filtra por rol). El admin ve todas las conversaciones y puede abrir/responder cualquiera; el vendedor solo las suyas (403 en el backend si intenta ver ajenas — verificado).

#### Webhook entrante de WhatsApp (Fase 2) ✅ implementado (backend)

> **Flujo**: cliente escribe por WhatsApp al número de negocio → Meta Cloud API hace `POST` al webhook → backend **crea/actualiza el lead** según el teléfono y guarda el mensaje. Si el lead ya tiene vendedor asignado, el mensaje cae en su conversación; si no, se acumula en `metadata.mensajes_pendientes` y se siembra al abrir la conversación (`abrirConversacionParaLead`).

- **Endpoint**: `GET /webhook/whatsapp` (verificación de suscripción: `hub.mode`, `hub.verify_token` → `META_VERIFY_TOKEN`, `hub.challenge` → responde con el challenge en texto plano) y `POST /webhook/whatsapp` (payload real de Meta, validado con `validarHMACMeta`). Ambos públicos (sin JWT), el POST con `limiterWebhook`.
- **Migración nueva**: `1750000000002-WhatsappInboundSchema.ts` — agrega `'whatsapp'` a `leads_origen_enum` y `'whatsapp_mensaje'` a `leads_canal_entrada_enum` (idempotente, revisa `pg_enum`).
- **Servicio** `services/whatsappWebhookServices.ts`:
  - `verificarWebhookWhatsApp(query)`: valida `META_VERIFY_TOKEN` y devuelve el challenge.
  - `procesarWebhookWhatsApp(payload)`: itera `entry[].changes[].value.messages[]`, extrae `from` (teléfono), nombre del contacto y texto. Para cada mensaje:
    - **Dedupe**: si el `wamid` ya existe (en `mensajes.metadata.wamid` o en `lead.metadata.wamid/wamids`) se ignora (Meta reenvía el mismo webhook varias veces).
    - Sin lead → crea lead `origen='whatsapp'`, `canal_entrada='whatsapp_mensaje'`, `estado='nuevo'`, `datos_contacto={nombre, telefono, mensaje_inicial}`, `metadata={wamid, wamids[], phone_number_id, mensajes_pendientes[]}`.
    - Lead con vendedor asignado → asegura conversación (la crea si falta) y guarda el mensaje con `remitente_tipo='lead'`.
    - Lead sin vendedor → acumula en `metadata.mensajes_pendientes` y agrega el `wamid` a `metadata.wamids`.
- **Repos**: `getLeadByTelefono` en `leadsRepository.ts` (compara `datos_contacto->>'telefono'` normalizado a dígitos, últimos 10) y `mensajeExistePorWamid` en `mensajesRepository.ts`.
- **Envío saliente** ✅: `utils/sendWhatsapp.ts` exporta `sendWhatsAppText(to, body, phoneNumberId?)` (texto libre, API v19.0 de Meta; usa `META_PHONE_ID` por defecto o el `phone_number_id` guardado en `metadata` del lead al recibir el webhook). `enviarMensajeService` lo llama cuando `remitenteTipo='vendedor'` y `conv.canal='whatsapp'`: guarda en DB primero y luego intenta enviar por la API de Meta dentro de la ventana de 24h. Si falla (ventana cerrada, token inválido) NO rompe el flujo: guarda el error en `metadata.error_envio` del mensaje. El `wamid` de salida se guarda en `metadata.wamid_envio`.
- **Archivos**: `routes/whatsappWebhookRoutes.ts`, `controllers/whatsappWebhookControllers.ts`, `services/whatsappWebhookServices.ts`, migración `1750000000002-WhatsappInboundSchema.ts`, `repositories/leadsRepository.ts` y `repositories/mensajesRepository.ts` (helpers), `services/conversacionesServices.ts` (siembra de pendientes + envío saliente), `utils/sendWhatsapp.ts` (envío). Montado en `routes/indexRoutes.ts`.
- **Frontend**: `types/index.ts` (`OrigenLead`/`CanalEntrada` + `whatsapp`) y `pages/leads/Leads.tsx` (label + filtro "WhatsApp").
- **Env**: `META_VERIFY_TOKEN` (lo configuras tú y en Meta Dashboard) y `META_APP_SECRET` (App Secret de la Meta App, para HMAC; sin él se omite la validación → solo pruebas locales). Añadidas a `backend/.env.example`.
- **Zonas y vendedores (seeded en DB dev 21/08)**: 12 zonas creadas (`Centro Occidente`, `Llanos`, `Centro`, `Oriente`, `Miranda`, `Guarenas`, `Guatire`, `La Guaira`, `Guarico`, `Apure`, `Maracaibo`, `Maracay`) y asignaciones en `vendedor_zona`: Norangel Guedez → Centro Occidente/Llanos/Centro; Heidy Daza → Oriente; Carlos Araujo → Miranda/Guarenas/Guatire/La Guaira; Mairim Reyes → Guarico/Apure/Maracay; Yraiza Belisario → Maracay. ⚠ `Maracaibo` no tiene vendedor asignado (definir quién la atiende).

#### Cómo probar (tras crear la migración y corregir los fallos)
- Crear zona + asignarle vendedores → `POST /zonas` y `POST /zonas/:id/vendedores`.
- Crear lead web → `POST /leads/web` (sin token) → se asigna automáticamente al vendedor con menor carga de su zona.
- Con vendedor: ver sus leads en `/leads` (⚠ requiere fix #2 del id), abrir conversación y enviar mensajes desde `/chat`.
- Admin: ver todos los leads, reasignar manualmente, ver historial de reasignaciones, ejecutar SLA manual (`POST /leads/procesar-sla`), dashboard `/marketing`.
- Webhook WhatsApp: `GET /webhook/whatsapp?hub.mode=subscribe&hub.verify_token=<META_VERIFY_TOKEN>&hub.challenge=123` → responde `123`. `POST /webhook/whatsapp` con payload de Meta → crea/actualiza lead; repetir el mismo `id` (wamid) → `duplicado_ignorado`.

#### Pendiente Fase 2/3
- ⚠ **Token permanente o refresh de `META_TOKEN`**: el envío saliente usa el token actual que expira (~24h); para producción hay que usar un token permanente o renovarlo automáticamente.
- Verificación de negocio Meta (producción) para desplegar el webhook en `https://crmsumichen.com/api/webhook/whatsapp`.
- Email recordatorio por SLA vencido vía **Resend** (`RESEND_API_KEY`) cuando no hay vendedor disponible en la zona.
- Detección de "sin stock" por palabras clave (`detectado_sin_stock` ya existe en `Mensaje`).
- Definir los nombres reales de los 3 tipos de solicitud web (hoy placeholders).
- Definir vendedor para la zona `Maracaibo` (hoy sin asignar).

### Punto 12 — Transporte externo en pedidos + negociación de precio (24/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: (1) cuando el pedido es de **transporte externo**, se capturan los datos del conductor/vehículo (`transporte`: nombre, cédula, marca, modelo, placa) en el mismo `POST /pedidos`, se guardan en la tabla nueva `transporte` (asociada vía `pedidos.transporte_id`) y se pueden **editar después** desde el detalle del pedido. (2) `productos_pedido` ahora guarda `precio_base` y `porcentaje_negociacion`, y en el formulario de pedidos el **precio_unitario se calcula en el frontend**: `precio_base + precio_base * (porcentaje/100)` (porcentaje entero, ej. 10 = 10%).

#### Backend
- **Entidad** `Transporte` (renombrada de `Trasporte.ts` — typo — a `Transporte.ts`; import actualizado en `dataBaseConfig.ts` y `Pedidos.ts`). La relación rota de `Pedidos.ts` (`@JoinColumn` sin decorador de relación, rompía TypeORM en runtime) se corrigió a `@OneToOne(() => Transporte, t => t.pedido, { nullable: true, cascade: true, eager: true })` + `@JoinColumn({ name: 'transporte_id' })` en el campo `transporte_detalle?` (nombrado así para no chocar con el enum `transporte`).
- **Migración** `1787524209000-TransporteSchema.ts` (idempotente): crea la tabla `transporte` (id uuid PK, nombre, cedula, marca, modelo, placa) y `ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS transporte_id uuid` + índice + FK `ON DELETE SET NULL`.
- **Módulo `/transporte`**: `routes/transporteRoutes.ts` montado en `indexRoutes`, con:
  - `GET /transporte/pedido/:pedidoId` (JWT) → transporte del pedido o 404.
  - `PUT /transporte/pedido/:pedidoId` (JWT) → crea el transporte si el pedido no tiene, o lo actualiza.
  - Capa completa routes → controllers (`transporteControllers.ts`) → services (`transporteServices.ts`) → repositories (`transporteRepository.ts` con `getTransporteByPedidoId`, `createTransporte`, `updateTransporte`, `setPedidoTransporte`).
- **DTO `CrearPedidoDto`**: `Producto_pedido` ahora declara `precio_base` y `porcentaje_negociacion`; el DTO acepta el objeto opcional `transporte_detalle`.
- **`createPedidosService`**: si `transporte === 'externo'` y viene `transporte_detalle`, se crea/inserta el transporte vía cascade de la relación al guardar el pedido (guard extra: no crea si el transporte no es externo). Los `precio_base`/`porcentaje_negociacion` pasan tal cual a `createProductosPedido` (spread existente).

#### Frontend
- **Tipos**: `Transporte`, `Pedido.transporte_detalle?`, `formProducto` con `precio_base` + `porcentaje_negociacion`, `PedidoDb.transporte_detalle?`, `ProductoDb` con los 2 campos, `ProductoPedido` con `precio_base?`/`porcentaje_negociacion?`, `PedidoData.transporte_detalle?`.
- **`SelectProductos.tsx`**: cada producto seleccionado ahora tiene inputs **Precio Base ($)** y **% Negociación**; `precio_unitario` se recalcula automáticamente (`precio_base + precio_base * porcentaje/100`) y su input pasó a **solo lectura**. Se eliminó el `console.log(seleccion)` y el handler obsoleto `cambiarPrecio`.
- **`CrearPedido.tsx`**: cuando `transporte === 'externo'` se muestra el bloque "Datos del Transporte" (nombre, cédula, marca, modelo, placa) en el mismo formulario; se envía `transporte_detalle` solo si el transporte es externo.
- **`useApi.ts`**: `useCrearPedido` envía `precio_base`/`porcentaje_negociacion` por producto y `transporte_detalle` en el body (solo si externo). Nuevos hooks `useTransportePedido(pedidoId)` (query `GET /transporte/pedido/:id`) y `useGuardarTransporte()` (mutation `PUT /transporte/pedido/:id`, invalida `['transporte', pedidoId]` y `['pedidos']`). Exportados.
- **`PedidosDetail.tsx`**: la card "Transporte" de "Detalles Adicionales" ahora muestra los datos del conductor/vehículo si el pedido es externo y un botón **"Editar transporte"** (visible para admin o el vendedor dueño del pedido) que abre el modal.
- **Nuevo `components/forms/EditarTransporteModal.tsx`**: formulario de los 5 campos + `useGuardarTransporte`, con toasts y cierre al guardar.

#### Cómo probar
- Crear pedido con transporte `externo` → los 5 campos viajan en el body y se crea la fila en `transporte` (verificar en DB con `SELECT * FROM transporte`).
- Abrir el detalle de un pedido externo → ver los datos y editarlos con "Editar transporte" → se actualiza la fila.
- En el formulario, elegir un producto, cambiar `precio_base` y `% Negociación` → `precio_unitario` se recalcula en vivo; al guardar, `productos_pedido` guarda los 3 valores.

#### ⚠ Notas / deuda
- El botón "Editar" de la lista de pedidos (`Pedidos.tsx`) sigue sin acción (no es parte de esta feature; la edición de transporte se hace desde el detalle).
- `EditarPedido.tsx` no se tocó (no está conectado a ningún flujo); si algún día se activa, habría que replicar los campos de transporte y el calculador de precio.
- La migración `1787524208767-ActualizacionEntidades.ts` (creada por el usuario) agrega las columnas `precio_base`/`porcentaje_negociacion`; la nueva `1787524209000-TransporteSchema.ts` se ejecuta después y crea tabla/columna de transporte. Aplicar ambas compilando el backend y arrancando una vez.

### Punto 13 — Próximas Actividades + modal detalle + persistencia de listas (27/08) ✅ (build/lint OK frontend)

#### Feature — "Próximas Actividades" en el dashboard de vendedores
> Reemplaza el cuadro "Próximas Reuniones" por **"Próximas Actividades"**: mezcla las reuniones próximas con las actividades próximas (`llamada | email | reunion`) pendientes, ordenadas por fecha (ventana de 2 días, como el cuadro anterior).

- **`utils/actividades.ts`**: nuevos `ProximaActividadItem` (id, tipo, titulo, fecha, cliente_id, vendedor_id, **`origen: 'reunion' | 'actividad'`**), `obtenerActividadesProximas(actividades, dias = 2)` (filtra `!completado`, tipo `llamada|email|reunion`, `fecha` en `[hoy, hoy+2]`, ordena asc, corta a 4) y `obtenerProximasActividades(actividades, reuniones)` (une reuniones `origen:'reunion'` con actividades `origen:'actividad'`, ordena y corta a 6).
- **`DashboardVendedor.tsx`** y **`DashboarVendedorModal.tsx`**: el cuadro ahora usa `obtenerProximasActividades`, con ícono/color por tipo (`Calendar` azul para reunión/visita, `Phone` verde para llamada, `Mail` morado para correo), fecha formateada (`dddd a las HH:mm` para reuniones, `dddd DD/MM` para llamadas/correos) y columna empresa + vendedor (solo admin).
- ⚠ **Fix de duplicación (28/08)**: al crear una reunión, el backend (`backend/src/services/reunionesServices.ts` → `createReunionesService`) crea automáticamente una `Actividad` de tipo `reunion` con `id_tipo_actividad` = id de la reunión. Eso hacía que la misma reunión apareciera **2 veces** en el panel (una como `Reunion` y otra como su `Actividad` vinculada). Fix: `obtenerProximasActividades` excluye las actividades cuyo `id_tipo_actividad` coincida con el id de **cualquier** reunión (Set de ids). Las actividades tipo `reunion` creadas manualmente (sin `id_tipo_actividad`) siguen mostrándose.

#### Feature — Modal de detalle de actividad/reunión (abrir/leer/cerrar)
- **Nuevo `components/forms/ActividadDetalleModal.tsx`**: modal solo-lectura que recibe `{ item: { id, origen }, actividades, reuniones, clientes, vendedores, isOpen, onClose }`. Resuelve el registro (Actividad por id si `origen==='actividad'`, Reunión si `origen==='reunion'`), el cliente (empresa) y el vendedor (nombre). Muestra ícono por tipo, título, tipo, descripción, estado (actividad: completada/pendiente/vencida · reunión: estado), fechas (actividad: `fecha` y `fecha_vencimiento` · reunión: `fecha_inicio`–`fecha_fin`), ubicación si es reunión, empresa y vendedor. Cierre con botón X, botón "Cerrar" o clic fuera.
- **Wiring**: en `DashboardVendedor.tsx` y `DashboarVendedorModal.tsx`, las tarjetas de "Próximas Actividades" y "Actividades Recientes" son clicables (`cursor-pointer`, `onClick` → `setActividadSeleccionada({ id, origen })`) y renderizan el modal.

#### Feature — Persistencia del estado de vista de listas (pag/scroll)
> Al abrir el detalle de un cliente y volver a `/clientes`, se mantiene la página (y búsqueda/filtros). Al abrir el detalle de un pedido y volver a `/pedidos`, se restaura la posición de scroll donde estaba el pedido. Persistencia en `sessionStorage` (toda la sesión). Aplicado también a las variantes modal (`menuVendedor` móvil).

- **Nuevo `utils/vistaListas.ts`**: `guardarEstadoVista(clave, estado)` / `recuperarEstadoVista<T>(clave, defaults)` (sessionStorage JSON con try/catch), `getContenedorScroll()` (retorna `document.querySelector('main')` o `window`), `guardarScroll(clave)` / `restaurarScroll(clave)`.
- **`pages/clientes/Clientes.tsx`**: `page`, `searchTerm`, `filterEstado` y `soloNuevos` se inicializan desde `recuperarEstadoVista("clientes:vista", ...)` y se guardan en unmount (effect cleanup). Se agregó `paginaEfectiva = Math.min(page, Math.max(1, totalPages))` (clamp) usada en `slice`, contador y botones de paginación (evita página vacía si cambian los datos).
- **`pages/pedidos/Pedidos.tsx`**: `terminoBusqueda`/`filtroEstado` se restauran desde `recuperarEstadoVista("pedidos:vista", ...)`. El scroll se captura con un **listener** en el contenedor hacia `scrollTopRef` (porque al navegar el `main` del Layout se desmonta y leer el DOM en el cleanup daría 0) y se guarda en unmount junto con búsqueda/filtro. Se restaura **una sola vez** (ref flag) cuando los datos están listos (`hayPedidos`).
- **`pages/clientes/ClientesModal.tsx`** (clave `clientesModal:vista`): persiste `page`/`searchTerm`/`filterEstado`/`soloNuevos` + clamp de página (mismo patrón).
- **`pages/pedidos/PedidosModal.tsx`** (clave `pedidosModal:vista`): persiste `terminoBusqueda`/`filtroEstado`. No hace falta restaurar scroll en los modales: el detalle se abre como **modal anidado** (`setIsOpenDetalle`/`setPedidoSeleccionado`), así que la lista queda montada.

#### Feature — Filtros avanzados de clientes (RIF/ciudad/sector/buscar en notas)
- En `pages/clientes/Clientes.tsx` y `pages/clientes/ClientesModal.tsx`:
  - La búsqueda "Buscar..." ahora coincide con **RIF, empresa, contacto (nombre/apellido/email/teléfono) y ciudad** (antes solo nombre/apellido/empresa/email). Placeholder dinámico: "Buscar en notas del cliente..." si el check está activo, si no "Buscar por RIF, empresa, contacto o ciudad...".
  - Nuevo select **"Todos los sectores"** (opciones de `Object.values(CustomerSector)`) combinado con AND a los demás filtros.
  - Nuevo check **"Buscar solo en notas del cliente"**: si está activo, el término solo se compara contra `cliente.notas` (clientes sin notas no matchean un término no vacío); si está inactivo, busca por RIF/empresa/contacto/ciudad.
  - Ambos filtros se persisten en `sessionStorage` (`filterSector`, `buscarSoloNotas`) junto al resto del estado de vista (compatible con datos guardados previos por el merge de `recuperarEstadoVista`).
- ⚠ Nota: el código lo generó el modelo local `deepseek-coder:6.7b`; se corrigió un bug que generó (`notas?.includes(...) ?? true` hacía que clientes sin notas coincidieran con cualquier término).

#### Feature — Catálogo de productos en el asistente WhatsApp (27/08) ✅ (build/lint OK backend y frontend)
> En las opciones de intención del asistente ("Menú de Bienvenida" en `/marketing`) se eliminan **Información** y **Soporte**, quedando solo **Cotización** y **Catálogo**. El mensaje de confirmación ahora muestra el **nombre + teléfono del vendedor** asignado. Si el cliente elige **Catálogo**, el bot genera un **PDF** con los productos del inventario diario (Excel) y lo envía por WhatsApp como documento.

- **Backend**:
  - **Migración** `1750000000004-CatalogoTipoWebEnum.ts` (idempotente): agrega `'catalogo'` a `leads_tipo_web_enum` (patrón `DO $$ ADD VALUE IF NOT EXISTS`) y actualiza la fila `menu_bienvenida` existente (opciones `[{Cotización},{Catálogo}]` + `mensaje_confirmacion` con `{telefono_vendedor}`).
  - `entities/Lead.ts`: `TipoWebEnum.CATALOGO = 'catalogo'`. `entities/MenuBienvenida.ts`: `OpcionIntencion.tipo_web` incluye `'catalogo'` y defaults actualizados. `services/menuBienvenidaServices.ts`: `tiposValidos` incluye `'catalogo'`.
  - **`utils/catalogoProductos.ts`** (nuevo): `generarCatalogoPDF()` descarga `inventario.xlsx` del bucket `inventario` (Supabase Storage), lo parsea con `exceljs` (detecta la columna "Descripción": busca el encabezado en la fila 1; si no existe, **fallback a la columna 2**, porque el inventario real NO tiene fila de encabezado — la fila 1 ya es un producto) y arma un PDF con `pdfkit` (encabezado **SUMICHEM · RIF J-406007986 · Contacto 0424-4368661**, título "Catálogo de Productos", lista numerada nombre+descripción). Los nombres se **deduplican** (el inventario tiene una fila por lote; el catálogo muestra cada producto una sola vez).
  - **`utils/sendWhatsapp.ts`**: nueva `sendWhatsAppDocument(to, pdfBuffer, filename, caption?, phoneNumberId?)` (sube el PDF a `/media` de Meta → media_id → mensaje `type: 'document'`; usa `FormData` global de Node 22).
  - **`services/asistenteMenuServices.ts`**: `procesarRespuestaIntencion` reemplaza `{telefono_vendedor}` con `lead.vendedor_asignado.telefono`; si `tipo_web === 'catalogo'` genera y envía el PDF (no bloqueante, try/catch) tras la confirmación.
- **Frontend**: `types/index.ts` (`TipoWeb`/`OpcionIntencion` incluyen `'catalogo'`); `MarketingDashboard.tsx` el select de opciones pasa a Cotización/Catálogo y el hint de confirmación incluye `{telefono_vendedor}`.
- ⚠ Notas: la generación del catálogo requiere que exista `inventario/inventario.xlsx` en Supabase Storage (se sube con `POST /productos/excel`). Si el Excel no existe/falla, el asistente solo envía la confirmación (no rompe el flujo). Los textos siguen siendo editables en `/marketing`.
- 🔧 **Fix (29/08)** — "el PDF del catálogo no se creaba": el inventario real NO tiene fila de encabezado (la fila 1 ya es un producto) y la columna de código contiene fórmulas (`String(cell.value)` → `[object Object]`), así que `generarCatalogoPDF()` lanzaba `No se encontró la columna "Descripción"` y el asistente respondía "catálogo no disponible". Fix en `catalogoProductos.ts`: helper `textoCelda()` (resuelve celdas con fórmula/richText), fallback a columna 2 si no hay encabezado y **dedupe por nombre normalizado** (639 filas de lotes → 72 productos únicos). Verificado contra el inventario real: genera un PDF válido (build/lint/typecheck OK). Commit `90adda3`.

#### Notas / deuda
- El código de estos features se generó con el **modelo local** `deepseek-coder:6.7b` (vía Ollama) y se revisó/corrigió manualmente antes de aplicar (el modelo suele soltar typos y asumir imports/rutas que no existen; además propone a veces reemplazar `useState` por destructuración directa, lo que rompe los setters).
- La persistencia es por **sesión** (sessionStorage), no permanente entre pestañas/sesiones.
- `vistaListas` usa `document.querySelector('main')` (único Layout activo en las rutas principales); en contextos sin Layout (ej. `VendedorPanel` embebido) el fallback es `window`, así que el scroll se restaura sobre la ventana.

### Punto 14 — Descargas DB: fix reuniones + columnas nuevas + descargas de marketing (28/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: (1) las **reuniones ya NO aparecen** en la descarga de **actividades**. (2) El export de **pedidos** ahora incluye **Precio Base** y **% Negociación** de `productos_pedido`. (3) El export de **clientes** ahora incluye **Sector**, **Dirección de Entrega**, **Google Maps**, **Estado Anterior** y **Fecha de Cambio de Estado**. (4) Nuevas descargas de marketing: **Zonas**, **Leads** y **Chats** (historial completo, una fila por mensaje). (5) Cuando una tabla está vacía, el backend responde `404 { message: "No hay ... para exportar" }` y el frontend muestra ese mensaje en un toast (antes daba 500 + "Error al descargar el archivo").

#### Backend
- **`utils/exportActividades.ts`**: filtra `actividades.filter(a => a.tipo !== 'reunion')` — el backend crea una `Actividad` tipo `reunion` con `id_tipo_actividad` automáticamente al registrar cada reunión, y esa duplicación hacía que las reuniones aparecieran en actividades y en reuniones.
- **`utils/exportPedidos.ts`**: columnas `Precio Base` (`pp.precio_base`) y `% Negociación` (`pp.porcentaje_negociacion`) entre "Precio Unitario" y "Total por Producto".
- **`utils/exportClientes.ts`**: columnas `Sector` (`cliente.sector`), `Dirección de Entrega` (`direccion_entrega`), `Google Maps` (`google_maps`), `Estado Anterior` (`estado_anterior`) y `Fecha de Cambio de Estado` (`fecha_estado`, formateada `es-VE`).
- **Repos**: `zonasRepository.getZonasParaExport()` (TODAS las zonas, activas e inactivas, con `vendedores.vendedor`), `leadsRepository.getLeadsParaExport()` (todos con `vendedor_asignado`/`zona`/`cliente`, sin paginación) y `conversacionesRepository.getConversacionesParaExport()` (todas con `lead`/`vendedor`/`mensajes`). Services wrappers en `zonasServices`/`leadsServices`/`conversacionesServices`.
- **Utils nuevos** (guardan en `backend/exports/`):
  - `exportZonas.ts` → Nombre, Descripción, Estados (jsonb unidos por "; "), Vendedores asignados, Activa (Sí/No), fechas.
  - `exportLeads.ts` → Origen, Tipo de Solicitud (`tipo_web`), Canal de Entrada, Estado, Zona, Vendedor Asignado, Nombre, Teléfono, Email, Instagram, Mensaje Inicial, Cliente Convertido, Asignado En, Última Actividad En, fechas.
  - `exportChats.ts` → **historial completo** (una fila por mensaje): Conversación ID, Lead, Teléfono, Vendedor, Canal, Estado Conversación, Remitente (Lead/Vendedor/Sistema + nombre), Contenido, Tipo Mensaje, Sin Stock, Fecha. Conversaciones sin mensajes agregan una fila "Sin mensajes".
- **Controllers `descargasControllers.ts`**: helpers `esErrorSinDatos` (mensajes que empiezan con "No hay") y `manejarError` → responde **404** con el mensaje específico ("No hay X para exportar") cuando la tabla está vacía; en otros errores sigue con 500 genérico. Aplica a los 8 endpoints.
- **Rutas nuevas** (JWT, en `descargasRoutes.ts`): `GET /descargas/zonas`, `GET /descargas/leads`, `GET /descargas/chats`.

#### Frontend
- **`pages/descargas/DescargasDB.tsx`**: 3 tarjetas nuevas (Zonas `MapPin`, Leads `Target`, Chats `MessageSquare`). `handleDescargar` ahora lee el JSON de error y muestra `data.message` en el toast (ej. "No hay leads para exportar") cuando el backend responde 404/500 con mensaje.

#### Cómo probar
- Con la DB dev (metas/leads/chats vacíos): pulsar "Descargar" en Metas/Leads/Chats → toast informativo "No hay metas/leads/conversaciones para exportar" (ya no 500).
- Crear datos y descargar → el XLSX baja con las columnas nuevas.

#### ⚠ Notas / deuda
- Los endpoints `/descargas/*` solo exigen JWT (no rol admin en el backend); el gate admin sigue siendo solo del frontend (`session.user.user_metadata.rol`). No se tocó en esta sesión.
- `getLeadsParaExport`/`getConversacionesParaExport`/`getZonasParaExport` cargan TODOS los registros sin paginación: con volumenes muy grandes convendría revisar el tamaño del XLSX generado.

#### Actualización — Reuniones integradas al export de actividades (09/11)
- `utils/exportActividades.ts` ya no filtra las actividades `tipo === 'reunion'`: incluye todas y enriquece las reuniones con `Ubicación`, `Tipo de Reunión`, `Estado de Reunión`, `Enlace de Reunión` y `Fecha Fin` usando `id_tipo_actividad`. Las reuniones sin actividad vinculada se agregan como filas adicionales (sin duplicar).
- Columnas `Fecha` y `Hora` separadas (12h, zona `America/Caracas`), más `Mes` y `Año`, con AutoFilter y encabezado congelado.
- En `pages/descargas/DescargasDB.tsx` se eliminó la tarjeta "Reuniones"; queda "Actividades" como único descargable de ese grupo.

### Punto 15 — PWA instalable + Web Push + Acceso biométrico (28/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: (1) el CRM ahora es una **PWA instalable** en Android, iOS y Windows (manifest + service worker + iconos). (2) **Notificaciones push por dispositivo** (Web Push con VAPID): cada usuario instala la app y activa el permiso desde Configuración → "Notificaciones en este dispositivo"; el backend guarda la suscripción (`push_suscripciones`) y expone `enviarPushAUsuario`/`enviarPushAAdmins` listos para cablear eventos. (3) **Acceso biométrico (WebAuthn/passkey)**: el usuario registra su huella/rostro en Configuración → Seguridad y luego entra con "Entrar con huella" desde el Login (sin email/contraseña).

#### Feature — PWA instalable (manifest + service worker + iconos)
- **`project/public/`** (Vite lo copia a `dist/`):
  - `manifest.webmanifest`: name **Sumichem CRM**, short_name **Sumichem**, `start_url: "./"`, `scope: "./"`, `display: "standalone"`, `theme_color #2563eb`, `background_color #f3f4f6`, `lang: es`, iconos 192/512/maskable.
  - `sw.js`: service worker con `push` (muestra notificación), `notificationclick` (abre/enfoca la app en la ruta de `data.url`), y `fetch` **network-first** solo para recursos estáticos same-origin (app-shell). NO cachea la API.
  - `icons/`: `icon-192.png`, `icon-512.png`, `maskable-512.png`, `apple-touch-icon.png` (180) generados desde `icon-source.svg` (editable). Script: `backend/scripts/generarIconosPwa.js` (usa `sharp`). Para cambiar el logo: reemplazar el SVG y re-ejecutar.
- **`index.html`**: `<link rel="manifest">`, `theme-color`, metatags iOS (`apple-mobile-web-app-capable`, status-bar, title), `apple-touch-icon`, favicon PNG.
- **`src/lib/registrarServiceWorker.ts`**: registra `/sw.js` solo en `import.meta.env.PROD` (no interfiere con el dev/HMR). Llamado desde `main.tsx`.
- **Botón "Instalar app"** (hook `src/hooks/useInstalarApp.ts`): aparece **solo si la app NO está instalada** y es instalable:
  - Captura `beforeinstallprompt` (Chrome/Edge/Android/Windows: solo dispara si es instalable y no instalada) y `appinstalled`.
  - Se oculta si ya corre en modo `standalone` (`matchMedia('(display-mode: standalone)')` o `navigator.standalone`).
  - En **iOS** no hay `beforeinstallprompt`: el botón se muestra mientras no esté instalada y abre `InstalarAppModal` con los pasos de "Añadir a pantalla de inicio" (requiere iOS 16.4+ para push).
  - Ubicación: **`Sidebar.tsx`** (encima de "Cerrar Sesión", visible en todas las páginas tras el login) y en **Configuración → Notificaciones**.

#### Feature — Notificaciones push por dispositivo (Web Push)
- **Backend**:
  - Dep: `web-push` + `@types/web-push`. Llaves VAPID generadas con `backend/scripts/generarVapid.js` → `backend/.env` (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) y `project/.env` (`VITE_VAPID_PUBLIC_KEY`). Documentadas en ambos `.env.example`.
  - Entidad `PushSuscripcion` (tabla `push_suscripciones`): `vendedor_id` (FK `vendedores.id` = **id de tabla**), `endpoint` UNIQUE, `p256dh`, `auth`, `dispositivo`, fechas. Registrada en `dataBaseConfig.ts`.
  - Migración `1787524209200-PushSuscripcionSchema.ts` (idempotente). **Aplicada en dev** (tabla verificada en DB).
  - Módulo `/push` (JWT, patrón routes→controllers→services→repository):
    - `POST /push/suscripcion` (upsert por endpoint + `req.user.vendedor_db_id`), `DELETE /push/suscripcion` (body `{endpoint}`), `GET /push/suscripciones`, `POST /push/test`.
    - `services/pushServices.ts`: inicializa VAPID al arrancar; **`enviarPushAUsuario(vendedorDbId, {titulo, cuerpo, url, tag})`** y **`enviarPushAAdmins({...})`** quedan listos para los eventos de negocio (pedidos, mensajes de lead, asignación/SLA, etc.) — **aún no cableados**. Limpieza automática de suscripciones 404/410.
- **Frontend**:
  - `src/lib/push.ts`: `urlBase64ToUint8Array`, `soportaPush()`, `tipoEstadoPermiso()`, `suscribirPush()` (SW → `Notification.requestPermission()` → `pushManager.subscribe({applicationServerKey})` → `POST /push/suscripcion`), `desuscribirPush(endpoint)`, `listarSuscripciones()`, `enviarPushDePruebaFront()`.
  - `src/hooks/useNotificacionesPush.ts`: estado del permiso (`no_soportado`/`denegado`/`pendiente`/`activado`), `activar`, `desactivar(endpoint)`, `enviarPrueba`, y query `["push","suscripciones"]` (React Query).
  - UI en **Configuración → Notificaciones**: botón "Activar notificaciones", estado, botón "Enviar notificación de prueba", lista de dispositivos suscritos (con eliminar) y botón "Instalar app".

#### Feature — Acceso biométrico (WebAuthn / passkey)
- **Backend**:
  - Dep: `@simplewebauthn/server` (v13). Env: `RP_ID` (prod: `crmsumichen.com` | dev: `localhost`), `RP_ORIGIN` (origen del **frontend**), `RP_NAME`.
  - Entidad `CredencialBiometrica` (tabla `credenciales_biometricas`): `supabase_id`, `credential_id` UNIQUE, `public_key` (COSE base64url), `counter`, `dispositivo`. Migración `1787524209300-CredencialBiometricaSchema.ts` (idempotente, **aplicada en dev**).
  - Módulo `/auth/biometric`:
    - JWT: `POST /registrar/inicio`, `POST /registrar/completar`, `GET /credenciales`, `DELETE /credenciales/:id`.
    - Públicos: `POST /login/inicio`, `POST /login/completar`.
  - `services/biometricServices.ts`: challenges **en memoria** (TTL 5 min, un solo uso); `residentKey: 'required'` (passkeys descubribles → login sin email); verificación de registro/autenticación y actualización de `counter`.
  - **Emisión de sesión sin contraseña**: `verifyLogin` usa la service role → `supabase.auth.admin.getUserById(supabase_id)` → `supabase.auth.admin.generateLink({type:'magiclink'})` → devuelve `token_hash`; el frontend hace `supabase.auth.verifyOtp({type:'magiclink', token_hash, email})` → sesión normal (el resto de la app funciona sin cambios).
- **Frontend**:
  - `src/lib/biometric.ts`: `soportaBiometria()`, `registrarBiometrico()` (crea passkey en el dispositivo), `iniciarSesionBiometrica()` (get + verifyOtp), `listarCredenciales()`, `eliminarCredencial(id)`. Usa la API nativa `navigator.credentials` (sin librería del lado cliente).
  - **Login.tsx**: botón "Entrar con huella" (Fingerprint) bajo el formulario.
  - **Configuración → Seguridad**: sección "Acceso Biométrico" con botón "Registrar este dispositivo", lista de dispositivos registrados y eliminar.

#### Cómo probar
- **Instalación**: desplegar/probar sobre HTTPS (o `vite preview` en localhost) → en el Sidebar aparece "Instalar app" → instalar → el botón desaparece (ya instalada). En iOS: el botón muestra las instrucciones de "Añadir a pantalla de inicio".
- **Push**: instalar → Configuración → Notificaciones → "Activar notificaciones" (permiso del navegador) → "Enviar notificación de prueba" → debe llegar la notificación al dispositivo (incluso con la pestaña cerrada). Verificar la tabla `push_suscripciones`.
- **Biometría**: Configuración → Seguridad → "Registrar este dispositivo" (Windows Hello/Touch ID/Face ID/PIN) → cerrar sesión → en Login "Entrar con huella" → sesión iniciada.

#### ⚠ Notas / deuda
- **Eventos de negocio NO cableados aún**: `enviarPushAUsuario`/`enviarPushAAdmins` están listos; falta decidir qué eventos disparan push (nuevo pedido → admin, mensaje de lead → vendedor, lead asignado → vendedor, SLA → admin). Pendiente de la próxima sesión.
- **Deploy producción**: 1) copiar las llaves VAPID y `RP_ID`/`RP_ORIGIN` reales a los `.env` del VPS; 2) desplegar el frontend `dist/` completo (incluye `manifest.webmanifest`, `sw.js`, `icons/`); 3) el servidor web debe servir esos archivos desde la raíz con HTTPS y **no cachear `sw.js`**; 4) arrancar el backend una vez para aplicar las 2 migraciones nuevas.
- Los challenges de WebAuthn viven en memoria (única instancia del backend en el VPS): si hay varios procesos, hay que moverlos a Redis/DB.
- iOS: push requiere iOS 16.4+; instalación manual desde Safari.
- `useInstalarApp` usa `navigator.platform` (deprecado pero funcional) para detectar iPadOS.
- Las llaves VAPID generadas están en los `.env` locales (NUNCA comitear). Si se rotan, las suscripciones existentes siguen funcionando (el par de llaves se usa para firmar, no para identificar la suscripción).

### Punto 16 — Editar perfil propio desde Configuración (28/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: el usuario autenticado puede actualizar su **propio perfil** (nombre, apellido, teléfono) desde Configuración → Perfil, sin que un admin tenga que hacerlo. El email NO es editable (vive en Supabase Auth).

- **Backend**:
  - `PUT /usuarios/perfil` (JWT) → `actualizarMiPerfilService`: busca al usuario por `supabase_id` (`req.user.id` = decoded.sub) y **solo** acepta `nombre`/`apellido`/`telefono`; cualquier otro campo del body se ignora por seguridad (rol/activo/supabase_id/email no se tocan).
  - ⚠ La ruta se declara **ANTES** de `/usuarios/:id` en `usuariosRoutes.ts` para que Express no interprete "perfil" como un `:id`.
  - Repositorio `updateUsuarioBySupabaseId` (busca por `supabase_id`, no por id de tabla).
- **Frontend**:
  - Nuevo hook `useActualizarPerfil.ts` → PUT `/usuarios/perfil` con Bearer token; invalida `userData`/`currentUser`/`vendedores`.
  - `Configuracion.tsx` tab Perfil: al "Guardar Cambios" se llama `useActualizarPerfil` + `refreshUserData()`.
- ⚠ Nota: `handleSeguridadChange` (cambiar contraseña) sigue usando `supabase.auth` y `perfilData.email` (pre-existente, sin cambios).

### Punto 17 — Notificaciones push por evento + recordatorios de actividades (28/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: los eventos de negocio ahora disparan **Web Push (PWA)** a los dispositivos donde el usuario instaló la app, y cada usuario decide qué notificaciones recibir desde Configuración → Notificaciones (toggles por evento, por cuenta). Se eliminan los toggles de email decorativos que no hacían nada. Se añade un worker que recuerda las actividades próximas.

#### Eventos cableados (13) — destinatarios y puntos
| Evento | Destinatario | Dónde |
|---|---|---|
| `pedido_nuevo` — nuevo pedido creado | Admins | `pedidosServices.createPedidosService` |
| `pedido_aprobado` — pedido confirmado (estado → `procesado`) | Vendedor dueño | `pedidosServices.updatePedidosService` |
| `pedido_cancelado` — pedido eliminado (se mantiene la eliminación) | Vendedor dueño + admins | `pedidosServices.deletePedidosService` |
| `lead_asignado` — "Dispones de 12 horas para atenderlo" | Vendedor asignado | `leadsServices.asignarLeadService` + `asistenteMenuServices.procesarRespuestaEstado` |
| `lead_reasignado` — reasignación manual o por SLA | Nuevo vendedor | `leadsServices.reasignarLeadService` + `procesarSLAVencidos` |
| `lead_perdido` | Admins | `leadsServices.perderLeadService` |
| `lead_nuevo_sin_asignar` — lead de WhatsApp sin vendedor | Admins | `whatsappWebhookServices` (rama `lead_creado`) |
| `sla_vencido_sin_vendedor` | Admins | `procesarSLAVencidos` (rama `sin_vendedor_zona`) |
| `lead_convertido` | Vendedor + admins | `leadsServices.convertirLeadService` |
| `ticket_nuevo` | Admins | `ticketsServices.createTicketsService` |
| `productos_actualizados` — inventario.xlsx subido a Supabase | Todos (admins + vendedores) | `productosControllers.subirInventario` |
| `actividad_proxima` — reunión/llamada/email | Vendedor dueño | `worker/recordatorios.ts` |
| `mensaje_nuevo` — mensaje del cliente en el chat | Vendedor de la conversación | `whatsappWebhookServices` + `conversacionesServices.recibirMensajeExternoService` |

#### Backend
- **Migración** `1787524209500-PreferenciasNotificacionesSchema.ts` (idempotente): tabla `preferencias_notificaciones` (PK `vendedor_id`+`evento`, FK CASCADE, `habilitado` default true; **si no hay fila el evento está habilitado**) + columnas `recordatorio_enviado`/`recordatorio_enviado_en` en `actividades`.
- **Entidad** `PreferenciaNotificacion` + **enum** `EventoNotificacionEnum` (los 13 keys estables, compartidos con el frontend) + **repositorio** (`obtenerPreferencias`, `obtenerPreferenciasDeVendedores`, `upsertPreferencias` batch con borrado de las que ya no están, `eventoHabilitado` default true).
- **Módulo** `GET/PUT /preferencias-notificaciones` (JWT) → `routes/preferenciasNotificacionesRoutes.ts` (montado en `indexRoutes`), controllers y services. El GET devuelve los 13 eventos con su estado (default true).
- **`pushServices.ts`**: `enviarPushAUsuario(vendedorDbId, payload, evento?)`, `enviarPushAAdmins(payload, evento?)` y nuevo **`enviarPushATodos(payload, evento?)`** (todos los vendedores activos). Si se pasa `evento`, se chequea la preferencia del usuario (en `enviarPushAAdmins`/`enviarPushATodos` se filtran los destinatarios que lo tienen deshabilitado en un solo query).
- **Worker `worker/recordatorios.ts`** (arranca en `index.ts` junto al SLA, graceful shutdown): cada `RECORDATORIO_INTERVALO_MIN` (default 5) busca actividades `!completado` tipo `llamada|email|reunion` con `fecha` en `[ahora, ahora+RECORDATORIO_MINUTOS]` y `recordatorio_enviado=false` → push `actividad_proxima` al vendedor + marca `recordatorio_enviado=true` (anti-duplicado). Las reuniones ya crean su `Actividad` (id_tipo_actividad), así que cubrir `actividades` es suficiente.
- **Env nuevo**: `RECORDATORIO_MINUTOS` (default 60) y `RECORDATORIO_INTERVALO_MIN` (default 5), documentados en `.env.example`.

#### Frontend
- **`constants/eventosNotificacion.ts`**: `CATEGORIAS_NOTIFICACIONES` (Pedidos/Leads/Chat/Catálogo/Agenda/Soporte) con los 13 eventos (etiqueta, descripción, icono lucide) y `EVENTOS_NOTIFICACIONES` (flat). Los valores `evento` deben coincidir con el enum del backend.
- **`lib/push.ts`**: `PreferenciaNotificacion`, `listarPreferencias()` y `guardarPreferencias(preferencias)` (GET/PUT con Bearer token).
- **`useNotificacionesPush.ts`**: nuevo hook `usePreferenciasNotificacion` (query `["push","preferencias"]`, `habilitado(evento)` con default true, `guardar(preferencias)` que refresca caché).
- **`Configuracion.tsx` tab Notificaciones**: se **eliminaron los 4 toggles de email decorativos** (`emailNuevosClientes`, `emailReuniones`, `emailTickets`, `resumenSemanal` — no hacían nada) y se reemplazaron por los toggles reales por evento agrupados por categoría. Cada cambio guarda automáticamente (toast de confirmación; con `prefsLocalesRef` para evitar carreras). Se mantiene intacta la sección "Notificaciones en este dispositivo" (activar/prueba/lista).

#### Cómo probar
- Suscribir un dispositivo (Configuración → Notificaciones → Activar). Desactivar un evento (ej. `pedido_nuevo`), dispararlo y verificar que NO llega; activarlo y verificar que llega (tabla `preferencias_notificaciones`).
- Eventos: crear/aprobar/cancelar pedido, asignar/reasignar/perder/convertir lead, subir `inventario.xlsx` (todos reciben), escribir mensaje de cliente en `/chat`, agendar una reunión/llamada a <1h (worker la avisa 1h antes).
- ⚠ La migración se aplica al arrancar el backend una vez (`npm run build` + reiniciar).

#### ⚠ Notas / deuda
- El "Cancelar pedido" sigue **eliminando** el pedido (decisión del usuario): el push `pedido_cancelado` se dispara al momento de borrar. No existe estado `cancelado` en `EstadoPedidoEnum`.
- El `url` de cada push apunta a rutas del HashRouter (`#/pedidos`, `#/chat/:id`, `#/leads`, `#/reuniones`, etc.); `sw.js` resuelve el hash contra el origen al hacer clic.
- Las preferencias son por **cuenta** (no por dispositivo). Se respetan en el backend en el momento del envío.
- El push de `pedido_nuevo` convive con el Pushover legacy (no se tocó).

### Punto 18 — Fix overflow de selects en móvil (29/08) ✅ (build/lint frontend OK)

> **Resumen**: en vista móvil, los `<select>` que vivían en filas flex horizontales conservaban su ancho intrínseco (los flex items no encogen sin `min-w-0`) y se salían de la pantalla. Se apilaron verticalmente a ancho completo en móvil (filas en desktop), sin tocar lógica ni estado.

- **`pages/marketing/MarketingDashboard.tsx`** (sección "Opciones de intención"): cada opción pasó de `flex items-center gap-2` a `flex flex-col sm:flex-row sm:items-center gap-2` con fondo sutil en móvil. El input de etiqueta → `w-full sm:flex-1 sm:min-w-0`; el `<select>` de tipo → `w-full sm:w-40 sm:shrink-0`; el botón de eliminar → `shrink-0 self-end sm:self-auto`.
- **`pages/clientes/Clientes.tsx`** y **`pages/clientes/ClientesModal.tsx`** (barra "Filtros"): el contenedor pasó de `flex items-center space-x-2` a `flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-0 sm:space-x-2`. El ícono `Filter` → `hidden sm:inline`; los selects "Todos los estados" y "Todos los sectores" → `w-full sm:w-auto sm:min-w-0`.
- ⚠ Nota: la persistencia de `filterSector`/`filterEstado` en `sessionStorage` (Punto 13) no se ve afectada (solo cambian clases Tailwind).

### Punto 19 — Fix catálogo PDF del asistente WhatsApp (29/08) ✅ (build/lint/typecheck OK backend)

> **Resumen**: el PDF del catálogo que envía el asistente cuando el cliente elige "Catálogo" **no se estaba creando**. La causa era `generarCatalogoPDF()` en `utils/catalogoProductos.ts`: asumía que la fila 1 del `inventario.xlsx` era el encabezado y buscaba una columna "Descripción"; el inventario real **no tiene fila de encabezado** (la fila 1 ya es un producto) y la columna de código contiene **fórmulas** (`String(cell.value)` → `[object Object]`), así que lanzaba `No se encontró la columna "Descripción"` y el asistente respondía "catálogo no disponible".

- **Causa raíz** (verificado 29/08): `inventario.xlsx` en el bucket `inventario` tiene 640 filas sin encabezado (col 1 = código con fórmulas, col 2 = descripción, cols 3-6 = globalca/wms/total/lote). La config `menu_bienvenida.opciones_intencion` ya tenía Catálogo y el enum `leads_tipo_web_enum` ya contenía `catalogo` → el flujo del chat sí llegaba a la rama de catálogo, pero `generarCatalogoPDF` fallaba antes de generar el buffer.
- **Fix** en `backend/src/utils/catalogoProductos.ts`:
  - Helper `textoCelda(cell)`: extrae el texto visible de celdas con fórmula (`v.result`), rich text (`v.text`/`v.richText`) u objetos; nunca devuelve `[object Object]`.
  - Detección de columna robusta: busca el encabezado normalizado que contenga `descripc` en la fila 1; si no aparece, **fallback a la columna 2** (formato real CODIGO | DESCRIPCION | GLOBALCA | WMS | TOTAL | LOTE, igual al `encabezado` de `Productos.tsx`).
  - **Dedupe por nombre normalizado**: el inventario tiene una fila por lote (639 filas); el catálogo muestra **72 productos únicos**.
- **Verificación**: `npm run build` + `typecheck` + `lint` OK; `generarCatalogoPDF()` contra el inventario real devuelve un PDF válido de ~4.9 KB (antes lanzaba el error). El envío a Meta (`sendWhatsAppDocument`) no se tocó y ya estaba OK (Node 22 con `FormData`/`Blob` globales verificado).
- ⚠ Para producción: desplegar el backend recompilado (`build/`). Para probar end-to-end se necesita una ventana de WhatsApp abierta (mensaje entrante → estado → "2" Catálogo).
- Commit: `90adda3`.

### Punto 20 — Fix lógica y diseño de Analítica + seed de datos de prueba (29/08) ✅ (build/lint/tsc OK frontend)

> **Resumen**: la página `/analitica` (vendedor) y el `AnaliticaModal` (admin en Vendedores) mostraban métricas inexactas: el "vs mes anterior" comparaba contra todo el histórico y contaba registros (no dinero), las barras de Ventas usaban escalas duras (`/50000`) o dividían entre 0 (`NaN`), el pipeline dividía un promedio por el total, las actividades usaban un hack `50/meta`, varios `cambio` eran strings literales que nunca renderizaban, y metas/actividades/recompras mezclaban unidades o meses. Se corrigió la lógica en las utils, se rediseñó el render (barras reales, estados vacíos, skeleton) y se creó un **seed SQL** de datos de prueba para visualizar la Analítica completa.

#### Correcciones de lógica (utils)

- **`utils/ventas.ts`**:
  - `calculoIncremento` (legacy) se **mantiene** exportado por compatibilidad con los dashboards (`DashboardAdmin`/`DashboardVendedor`/`DashboarVendedorModal`) pero deja de usarse en Analítica.
  - **Nuevos**: `incrementoEntreValores(actual, anterior)` (devuelve `null` sin base de comparación → se muestra "—"), `incrementoMensual(lista, getValor?)` (compara mes actual vs anterior con cruce de año; con `getValor` suma dinero, sin él cuenta registros), `tasaConversionMes(oportunidades, mes, anio)`, `incrementoConversionMensual(oportunidades)` (delta en **puntos porcentuales**).
  - `ventasPorMes`: filtra por **año actual** (antes contaba pedidos del mismo mes de años pasados).
  - `atras5meses`: reescrito con aritmética de índices → **siempre 5 meses** (Ene→Dic actual); rellena con 0 los meses del año anterior que faltan.
  - `recompras(pedidos, mes?, anio?)` reescrito: cuenta **clientes distintos con ≥2 pedidos procesados** en el periodo (antes contaba "órdenes extra": cliente con 3 pedidos sumaba 2). Nuevos helpers: `clientesRecurrentesMes` y `compradoresUnicosMes`.
- **`utils/clientes.ts`**: `clientesActualizadosMes` valida el **año** de `fecha_estado` (antes podía contar conversiones de años pasados); nuevo `clientesProspectosMesAnio(clientes, mes, anio)` para comparar prospectos mes a mes con cruce de año.
- **`utils/actividades.ts`** `actividadesPoCategoria`: `cantidad` = actividades **completadas del mes** de ese tipo (antes contaba creadas); `porcentaje` = `cantidad / meta * 100` (antes el hack `50/meta`). Retorna además `meta`; `porcentaje: null` si no hay meta (el render usa fallback relativo).
- **`utils/oportunidades.ts`** `clientePorEtapaAnalitica`: retorna `porcentaje` = **share** (`cantidad/total`) + `probabilidadPromedio` + `total` (antes `porcentaje` era el promedio de probabilidad y la barra lo dividía por el total → nunca se llenaba).
- **`hooks/useVentas.ts`**: `cifraVentasMes` filtra por año actual.

#### Render corregido (Analitica.tsx y AnaliticaModal.tsx — misma lógica)

- **Tarjetas (4)**: `cambio` ahora es número real (o `null` → "— vs mes anterior"); "Nuevos Prospectos" usa delta de **prospectos creados** (antes clientes activos, desalineado); "Tasa de Cierres" muestra `%` y delta en **puntos**; "Clientes Recurrentes" usa `recompras` mes a mes. Se eliminaron los strings literales tipo `"Number(incrementoClientes)"`.
- **Ventas Mensuales**: escala = **máximo de los 5 meses visibles** (nunca >100% ni NaN); la meta del mes se muestra como texto de referencia; etiquetas con `formatCurrencyCompacto`.
- **Pipeline por Etapas**: barra = share real (`cantidad/total`), texto secundario "prob. prom. X%".
- **Actividades por Tipo**: barra = `cantidad/meta*100` (o share relativo si no hay meta); muestra "meta: N".
- **Progreso de Metas**: `totalMetas()` uniforme (`llamadas+emails+reuniones+tareas`, antes el modal sumaba `ventas+clientes`); "Meta de Actividades" cuenta **completadas del mes** (antes de todos los meses → barra siempre llena); "Meta de Recompras" reemplaza el 20% inventado (`clientes.length*0.2`) por el ratio **recompras/compradores únicos**; si no hay metas → aviso "No hay metas configuradas para este mes".
- **Resumen de Rendimiento**: crecimiento real (o "—"), nuevos clientes y actividades completadas **del mes**.
- **UX**: skeleton de carga mientras cargan las queries y **estados vacíos** por sección ("Sin ventas...", "Sin oportunidades...", "Sin actividades completadas este mes", "No hay metas configuradas...").
- ⚠ La moneda NO se toca: el `total` del pedido siempre va en USD aunque el pago se registre en Bs (confirmado por el usuario).

#### Seed de datos de prueba (para visualizar la Analítica)

- **Nuevo `backend/scripts/seed_analitica.sql`** (idempotente, ejecutable con `psql` contra la DB dev `crm_local`): borra y recrea SOLO datos marcados (`empresa LIKE 'TEST-%'`, `notas='SEED-2026'`, `titulo LIKE 'TEST-%'`).
- Aplica a **Norangel Guedez** (`89a80c45-cd93-458a-8b9a-6646352f9cf7`), mes de prueba Agosto 2026: 1 meta (ventas 25k/clientes 20/llamadas 40/emails 25/reuniones 12/tareas 15), 28 clientes (12 prospectos repartidos Abr–Ago, 6 convertidos en Ago, 10 activos históricos), 30 pedidos procesados (Abr 3/May 4/Jun 5/Jul 6/Ago 12, ventas $4,630→$9,050→$12,100→$15,000→$25,000, 4 clientes recurrentes en Ago), 30 líneas de `productos_pedido` (productos reales), 28 actividades (22 completadas Ago) y 10 oportunidades (5 en Ago, 5 en Jul).
- **Cómo usar**: `& "C:\Program Files\PostgreSQL\18\bin\psql.exe" "postgres://postgres:postgres@localhost:5432/crm_local" -v ON_ERROR_STOP=1 -f backend/scripts/seed_analitica.sql`. Luego entrar a `/analitica` como Norangel. Re-ejecutar el mismo script borra y recrea (limpia).

### Punto 21 — Vista móvil de Reuniones: tarjetas + filtro que cabía en pantalla (29/08) ✅ (build/lint OK frontend)

> **Resumen**: en la página de reuniones (`/reuniones`) y en la variante modal (`ReunionesModal`, menú móvil del vendedor), el buscador + el `<select>` "Todas las reuniones" se salían de la pantalla en móvil (fila flex horizontal con ancho fijo `w-64`) y la lista era una `<table>` ancha con scroll horizontal. Se aplicó el mismo patrón que Clientes/Zonas/Leads: **tarjetas en móvil/tablet (`lg:hidden`) + tabla en desktop (`hidden lg:block`)**, y la barra de herramientas apila verticalmente en móvil.

- **Nuevo `project/src/components/ui/ReunionTarjeta.tsx`**: tarjeta móvil reutilizable (patrón `ClienteTarjeta`) con props `reunion`, `clienteEmpresa?`, `clienteTelefono?`, `onVer?`, `onEditar?`, `onCancelar?`. Muestra: icono de tipo (`Video`/`Phone`/`Users`/`Calendar`) en cuadro azul, título (`truncate`), descripción (`line-clamp-2`), badge de estado (`getEstadoColor`), filas con cliente (empresa + teléfono), fecha (`dddd D MMMM YYYY`), hora (`HH:mm a - HH:mm a`) y ubicación (`truncate`). Footer con acciones: "Ver" (azul, opcional), "Editar" (verde) y "Cancelar" (rojo, solo si `estado !== "cancelada"`, `ml-auto`).
- **`Reuniones.tsx`**:
  - Barra de herramientas: el bloque buscador+filtro pasa a `flex flex-col sm:flex-row gap-3 sm:gap-4 w-full sm:w-auto`; input a `w-full sm:w-64`; `<select>` a `w-full sm:w-auto`; icono `Filter` oculto en móvil (`hidden sm:inline`). La fila derecha (Lista/Calendario + "Nueva Reunión") agrega `flex-wrap w-full sm:w-auto justify-between sm:justify-start`.
  - Lista: dentro de `vistaActual === "lista"`, tarjetas en `grid grid-cols-1 gap-3 lg:hidden` + tabla envuelta en `hidden lg:block`. Estado vacío "No se encontraron reuniones." cuando no hay resultados.
- **`ReunionesModal.tsx`**: mismos fixes de barra y lista, con el botón "Ver" en las tarjetas que abre `ReunionesDetailModal` (replicando el comportamiento de la tabla actual).
- **Verificación**: `npm run lint` 0 errores y `npm run build` OK (solo warnings pre-existentes).
- ⚠ Nota: dentro de la tabla desktop la indentación quedó a nivel de la versión anterior (solo cosmético; no afecta compilación ni lint, reglas relajadas para legacy).

### Punto 22 — Modernización del calendario de reuniones (29/08) ✅ (build/lint OK frontend)

> **Resumen**: el calendario de reuniones (`Calendario.tsx`) se rediseñó por completo (aspecto moderno, toolbar personalizado, chips con color por estado e icono por tipo, leyenda, filtros) y se agregó funcionalidad: **crear desde un slot** (clic en día/hora → flujo de "Nueva Reunión" con fecha precargada), **drag & drop / redimensionar** para reprogramar en PC (addon `withDragAndDrop`, ya incluido en `react-big-calendar`) y **reprogramar por toques en móvil** (el drag HTML5 no funciona en táctil → botón "Editar / Reprogramar" en el modal de detalle que abre el formulario de edición con fecha/hora precargadas).

#### Aspecto moderno
- **Nuevo `project/src/pages/reuniones/calendario.css`**: overrides de `.rbc-*` — bordes redondeados, sombras suaves, cabeceras con fondo `gray-50`, celda "hoy" con número en círculo azul, fines de semana suaves (`#fafafa`), overlay "+N más" estilizado, scrollbar sutil.
- **Toolbar personalizado** (`components.toolbar`, componente `ToolbarCalendario`): `ChevronLeft/ChevronRight` + botón "Hoy" + título del mes en español + selector de vista segmentado (Mes/Semana/Día/Agenda) con el mismo patrón que Lista/Calendario.
- **Eventos como chips** (`components.event`, componente `EventoCalendario`): color por estado vía `eventPropGetter` (clases CSS `chip-programada` azul, `chip-completada` verde, `chip-cancelada` roja con `line-through`), icono lucide por tipo (presencial/virtual/telefónica), hora + título truncado. Las canceladas se ven tachadas.
- **Leyenda** de colores (Programada/Completada/Cancelada) + hint contextual por dispositivo.
- **Filtros internos** por estado y tipo (selects sobre los eventos cargados).
- Se quitó de `Reuniones.tsx`/`ReunionesModal.tsx` la caja gris con el icono gigante + título "Calendario" redundante; el calendario ahora ocupa todo el alto de la tarjeta.
- `moment.locale("es")` se establece a nivel de módulo (solo se usa moment en este componente).

#### Funcionalidad
- **Crear desde slot**: `selectable="ignoreEvents"` + `onSelectSlot` → prop `onSlotSelect(start)`. En los padres (`Reuniones.tsx`, `ReunionesModal.tsx`) se guarda `slotInicial` y se pasa `initialData={{ fecha_inicio, fecha_fin }}` al `CrearReunion` del flujo de creación (fecha + hora de inicio/fin precargadas, fin = inicio + 1h).
- **Drag & drop / resize en PC**: `withDragAndDrop(Calendar)` (tipos ya vienen en `@types/react-big-calendar`, no hace falta `.d.ts`). `onEventDrop`/`onEventResize` → `useActualizarReunion` con nuevas `fecha_inicio`/`fecha_fin` + toast ("Reunión reprogramada"). `draggableAccessor`/`resizableAccessor` excluyen las canceladas.
- **Móvil (drag HTML5 no soportado en táctil)**: helper `esDispositivoTactil()` (`matchMedia("(pointer: coarse)")`/`ontouchstart`/`maxTouchPoints`) → en táctil se desactiva el DnD (`draggableAccessor={() => false}`, `resizable={false}`) y el hint cambia a "Toca un evento para ver o reprogramar." `ReunionesDetailModal` recibe nueva prop opcional `onEditar` que muestra el botón **"Editar / Reprogramar"** (icono `Pencil`, oculto si `estado === "cancelada"` y si no se pasa la prop). Los padres la cablean con `onEditarReunion` → abre su modal `CrearReunion` con la fecha/hora de la reunión precargadas (misma mutación que el drag).
- **Fix id NaN**: los eventos usan `reunion.id` (uuid real) como id/key (antes `Number(uuid)` = `NaN` → keys duplicadas de React).
- **Otros**: semana inicia lunes + formato español (`culture="es"` + `formats` con moment), horas visibles 07:00–20:00 (`min`/`max`) en vistas día/semana, `longPressThreshold={30}`, estados de carga (spinner) y vacío ("No hay reuniones que mostrar con los filtros actuales").
- **Unificación**: `Calendario.tsx` ahora es el único componente (prop opcional `vendedorId` = patrón `useApi`); `CalendarioModal.tsx` **se eliminó** y `ReunionesModal.tsx` usa `<Calendario vendedorId={vendedor.id} />`.

#### Verificación
- `npm run lint` 0 errores y `npm run build` OK (solo warnings pre-existentes de chunk size / import dinámico).

#### ⚠ Notas / deuda
- El drag & drop sigue siendo HTML5 nativo: **solo funciona con mouse/PC** (limitación del addon). En táctil la alternativa es tocar → "Editar / Reprogramar". Si algún día se quiere drag táctil real, habría que reimplementarlo con `@dnd-kit` (instalado) o un backend táctil propio (mucho trabajo/riesgo; ver decisión en sesión).
- `ReunionesDetailModal` con `onEditar` es opcional y backward-compatible: en el listado de `ReunionesModal` (donde no se pasa) no aparece el botón.

### Punto 23 — Vista móvil de Tickets: tarjetas (29/08) ✅ (build/lint OK frontend)

> **Resumen**: en `/tickets` y en el `TicketsModal` (menú móvil del vendedor), la lista era una `<table>` ancha con scroll horizontal (`overflow-x-auto`) que se salía de la pantalla en móvil. Se aplicó el mismo patrón que Clientes/Zonas/Leads/Reuniones: **tarjetas en móvil/tablet (`lg:hidden`) + tabla en desktop (`hidden lg:block`)** y el buscador pasa a ancho completo en móvil.

- **Nuevo `project/src/components/ui/TicketTarjeta.tsx`**: tarjeta móvil reutilizable (patrón `ReunionTarjeta`) con props `ticket`, `clienteEmpresa?`, `clienteEmail?`, `clienteTelefono?`, `onVer?`, `onResolver?`. Muestra: icono de estado (`AlertCircle`/`Clock`/`CheckCircle`/`XCircle` coloreado) en cuadro azul, título (`truncate`), descripción (`line-clamp-2`), badge de estado (`getEstadoColor` + `replace("_"," ")`), filas con cliente (empresa + email/teléfono), badges de prioridad (`getPrioridadColor`) y categoría (`getCategoriaColor`), y fecha actualizada (`dayjs` "DD/MM/YYYY"). Footer con acciones: "Ver" (azul, opcional) y "Resolver" (verde, solo si `estado !== resuelto/cerrado`, `ml-auto`). Reutiliza `utilsTikets()` para los colores.
- **`Tickets.tsx`**: la lista ahora usa **tarjetas en `grid grid-cols-1 gap-3 lg:hidden`** + la tabla envuelta en `hidden lg:block`. En las tarjetas `onVer` → `navigate(`/tickets/${ticket.id}`)` (mismo comportamiento que la tabla) y `onResolver` → `prepararCancelacion(ticket.id)`. El input de búsqueda pasa de `w-64` fijo a `w-full sm:w-64` (los selects ya apilaban bien del Punto 18).
- **`TicketsModal.tsx`**: mismo cambio de lista, con `onVer` → `setTicketSeleccionado(ticket)` + `setIsOpenTicketDetail(true)` (abre el `TicketDetailModal` anidado, replicando el comportamiento actual de la tabla) y `onResolver` → `prepararCancelacion(ticket.id)`. Buscador a `w-full sm:w-64`.
- **Verificación**: `npm run lint` 0 errores y `npm run build` OK (solo warnings pre-existentes de chunk size / import dinámico).
- ⚠ Nota: sin cambios de lógica ni estado; solo clases Tailwind + el componente nuevo de tarjeta (mismo patrón del Punto 21).

### Punto 24 — Acciones Rápidas del cliente rediseñadas + "Llamar" desde PC al móvil (29/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: la sección "Acciones Rápidas" del detalle de cliente (`ClienteDetalle.tsx` y `ClienteDetalleModal.tsx`, que estaban duplicadas) se extrajo a un **componente compartido** `components/ui/AccionesRapidasCliente.tsx` con **rejilla 2×2 de tarjetas** (icono en círculo de color + etiqueta) y zona de **Administración** separada por divisor. Se corrigió el **bug visual**: en móvil "Llamar" y "Enviar Email" iban envueltos en `<a>` (inline) con `<button>` anidado (HTML inválido) y no llenaban el ancho. Además, el botón "Llamar" ahora permite **disparar la llamada desde el PC en el móvil** mediante Web Push (PWA).

#### Rediseño de la sección (visual)
- **Nuevo `components/ui/AccionesRapidasCliente.tsx`**: props `cliente`, `isMobile`, `esAdmin`, `onLlamar`, `onEmailMovil`, `onEmailDesktop`, `onAgendarReunion`, `onCrearPedido`, `onAsignarVendedor?`, `onEliminarDefinitivamente?`. Rejilla `grid grid-cols-2 gap-3` de tarjetas (funciona en móvil a ancho completo y en el sidebar de PC ~150px por tarjeta):
  - **Llamar** (azul, `Phone`): solo si hay teléfono. Móvil → `<a href="tel:">` + registra actividad "llamada". PC → botón que abre un **popover** (cierre por clic fuera/Escape) con "Copiar número" y "Enviar a mi móvil".
  - **Enviar Email** (verde, `Mail`): móvil → `mailto:` + registra actividad; PC → `abrirGmail()`.
  - **WhatsApp** (esmeralda, `MessageCircle`, **nuevo**): `<a href="wa.me/58...">` con saludo precargado; normaliza el teléfono a formato país (`0` → `58`; sin `58` → lo antepone).
  - **Agendar Reunión** (morado, `Calendar`) y **Crear Pedido** (naranja, `FileText`): abren sus modales.
  - Zona **Administración** (solo `esAdmin`, separada por `border-t`): "Asignar Vendedor" (outline azul) y "Eliminar Definitivamente" (outline rojo).
- Las tarjetas enlace son el propio `<a>` (flex), sin `<button>` anidado → ancho uniforme y HTML válido.
- `ClienteDetalle.tsx` y `ClienteDetalleModal.tsx`: el bloque duplicado se reemplazó por `<AccionesRapidasCliente .../>` (handlers intactos; solo se limpió el import huérfano `UserCheck`).

#### "Enviar a mi móvil" (llamada cross-device vía Web Push)
> Desde el PC, el vendedor puede disparar la llamada en su teléfono: envía un push a sus dispositivos (excluyendo el que origina), toca la notificación y la app abre "Llamar ahora" que lanza `tel:`.

- **Backend**:
  - `services/pushServices.ts`: `enviarLlamadaAlMovil(vendedorDbId, { telefono, nombre?, clienteId, endpointOrigen? })` — normaliza el teléfono a dígitos, lista las suscripciones del usuario y **excluye `endpointOrigen`** (la del PC que dispara); envía `{ titulo: "📞 Llamar a {nombre}", cuerpo: telefono, url: "./#/clientes/{clienteId}?accion=llamar&telefono=..." }` y devuelve `{ enviadas, total }`. No pasa por `preferencias_notificaciones` (acción manual, como el push de prueba).
  - `controllers/pushControllers.ts`: `enviarLlamadaController` (valida `telefono`/`clienteId`, usa `req.user.vendedor_db_id`).
  - `routes/pushRoutes.ts`: `POST /push/enviar-llamada` (JWT + asyncHandler).
- **Frontend**:
  - `lib/push.ts`: `enviarLlamadaMovilFront({ telefono, clienteId, nombre? })` — obtiene el endpoint de la suscripción local (`pushManager.getSubscription()`, puede ser `undefined` si el PC no está suscrito) y hace el POST.
  - `AccionesRapidasCliente.tsx`: opción "Enviar a mi móvil" (icono `Smartphone`, estado "Enviando..." mientras dura). Toast de éxito con nº de dispositivos o error claro si `enviadas === 0` ("No encontramos tu móvil con la app...").
  - **Nuevo `components/ui/LlamarDesdePush.tsx`** (montado dentro de `<Router>` en `App.tsx`): lee `useSearchParams`; si `accion === "llamar"` muestra un modal con "Llamar a {número}" y botón **"Llamar ahora"** que ejecuta `window.location.href = "tel:..."` y limpia el query (`setSearchParams({}, { replace: true })`). El botón es necesario porque **iOS bloquea `tel:` sin gesto directo del usuario** en la página.
- `sw.js` **sin cambios**: su `notificationclick` ya navega a la URL con el hash (`./#/clientes/:id?accion=llamar...`).
- Se **eliminó "Compartir a mi móvil"** (`navigator.share`): en Windows el panel de compartición del sistema sale **vacío** (no hay apps de share registradas).

#### Verificación
- `npm run lint` 0 errores y `npm run build` OK (frontend, solo warnings pre-existentes); `npm run typecheck` + `npm run build` + `npm run lint` OK (backend).

#### Cómo probar end-to-end
1. Teléfono: app instalada (PWA) + sesión iniciada + notificaciones activas (Configuración → Notificaciones → "Activar"). Verificar que aparece en `push_suscripciones`.
2. PC: detalle de cliente → "Llamar" → "Enviar a mi móvil" → toast de éxito.
3. Teléfono: tocar la notificación "📞 Llamar a ..." → la app abre con el modal "Llamar al cliente" → "Llamar ahora" → marcador.

#### ⚠ Notas / deuda
- Requiere que el mismo usuario esté logueado y suscrito en el móvil; si no hay dispositivo (o solo está el PC), `enviadas === 0` y el toast lo explica.
- El tile "WhatsApp" usa `wa.me` (enlace externo); el **chat vía API de Meta desde el detalle del cliente** (conversación ligada a `clientes`, `sendWhatsAppText` dentro de la ventana de 24h y webhook enrutando respuestas) queda anotado como feature futuro para otra sesión.
- iOS: la llamada necesita el gesto del botón "Llamar ahora"; push requiere iOS 16.4+.

### Punto 25 — Menú de tipo de contacto en el asistente de WhatsApp (30/08) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: el asistente de bienvenida arranca ahora con una **primera pregunta de tipo de contacto**: **1. Cliente**, **2. Proveedor**, **3. Busco trabajo**. Cliente → continúa el flujo de ventas existente (estado → zona → intención). Proveedor / Busco trabajo → asignación **directa al usuario configurado** (vendedor **o admin**) sin pregunta de estado/zona, abriendo conversación y avisando por push. Ver "Feature — Tipo de contacto en el asistente (Cliente/Proveedor/Busca trabajo)" en §8.

#### Backend
- **Migración** `1750000000005-TipoContactoSchema.ts` (idempotente): agrega `proveedor`/`trabajo` a `leads_tipo_web_enum` + columnas nuevas en `menu_bienvenida` (`mensaje_tipo_contacto`, `vendedor_proveedores_id`, `vendedor_trabajo_id`, `mensaje_proveedor`, `mensaje_trabajo`).
- **Entidades**: `MenuBienvenida.ts` (5 campos) y `Lead.ts` (`TipoWebEnum.PROVEEDOR`/`TRABAJO`).
- **`asistenteMenuServices.ts`**: paso `tipo` con `OPCIONES_TIPO` fijas; `enviarMenuTipoContacto` y `procesarRespuestaTipoContacto`; opciones 2/3 → `asignarTipoEspecial` (asignación directa + conversación + push `lead_asignado` + confirmación).
- **`leadsRepository.ts`**: `asignarLeadAVendedor` (sin zona) y `getLeadsSLAVencido` excluye proveedor/trabajo.
- **`usuariosServices.ts`/`usuariosControllers.ts`**: `GET /usuarios?incluirAdmins=true` devuelve admins + vendedores (default intacto).
- **`whatsappWebhookServices.ts`**: limpia `tipo_contacto` al reactivar lead perdido sin vendedor.

#### Frontend
- **`MarketingDashboard.tsx`**: sección "Primera pregunta — tipo de contacto" (textarea + 2 selects con **`useUsuariosTodos()`** que incluye admins + confirmaciones proveedor/trabajo). Sección "Tipos de Solicitud" con conteos de cotización/proveedor/trabajo/catálogo.
- **Nuevo `hooks/useUsuariosTodos.ts`** (`GET /usuarios?incluirAdmins=true`, queryKey `["usuarios-todos"]`).
- **`types/index.ts`**: `TipoWeb` y `MenuBienvenida` ampliados. `Leads.tsx`: labels proveedor/trabajo.

#### Cómo probar
- Webhook simulado: msg1 "hola" → menú de 3 opciones (`paso_menu='tipo'`); msg2 "2" → lead `proveedor` asignado al usuario configurado + conversación + push; msg2 "1" → deriva a `paso_menu='estado'`. En `/marketing` se configuran los usuarios receptores (pueden ser admins).

#### ⚠ Notas / deuda
- Opciones fijas (no configurables); solo el texto del mensaje es editable.
- SLA por zona no aplica a proveedor/trabajo.
- Requiere recompilar/desplegar el backend para aplicar la migración y el cambio del endpoint `?incluirAdmins=true`.

### Punto 26 — Personalizar el menú lateral (sidebar) desde Configuración (01/09) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: nueva pestaña **"Menú lateral"** en `/configuracion` donde **cada usuario** (admin o vendedor) decide qué secciones quiere ver en su propio sidebar. Lo que se desactiva desaparece del menú lateral de esa cuenta (la ruta sigue siendo accesible por URL, decisión del usuario). "Configuración" **nunca** se puede ocultar para que nadie quede atrapado sin acceso a la configuración. Default: todo visible (los usuarios existentes no cambian su menú).

#### Backend
- **Migración** `1787524210000-SidebarPreferenciasSchema.ts` (idempotente): `ALTER TABLE vendedores ADD COLUMN IF NOT EXISTS sidebar_oculto jsonb NOT NULL DEFAULT '[]'::jsonb`. Se aplica al arrancar el backend (`migrationsRun`).
- **Entidad** `Vendedores.ts`: `@Column({ type: 'jsonb', nullable: false, default: () => "'[]'::jsonb" }) sidebar_oculto: string[]`.
- **`actualizarMiPerfilService`** (`usuariosServices.ts`): acepta `sidebar_oculto` (valida que sea array de strings, normaliza trims y deduplica; permite vacío). Se reutiliza `PUT /usuarios/perfil` (endpoint de auto-perfil, JWT). El `GET /usuarios/:id` ya devuelve la entidad completa → el campo llega solo, sin cambios de controlador.

#### Frontend
- **Nuevo `constants/menuSidebar.ts`**: `MenuLink`, `vendedorLinks`, `adminLinks`, `adminPrincipalLink` y `obtenerLinksMenu(rol, esOmar)` — única fuente de verdad del menú (se movió desde `Sidebar.tsx`, que ahora lo importa; comportamiento idéntico).
- **Tipos**: `UserData.sidebar_oculto?: string[]` (`context/types.ts`), `Vendedor.sidebar_oculto?: string[]` (`types/index.ts`), y mapeo en `useUserData.ts` (`sidebar_oculto: usuarioDB.sidebar_oculto ?? []`).
- **Nuevo `hooks/useActualizarSidebar.ts`**: mutation → `PUT /usuarios/perfil` con `{ sidebar_oculto }`; invalida `["userData"]`/`["currentUser"]`.
- **`Sidebar.tsx`**: filtra los links con `userData.sidebar_oculto` (Set de rutas); `/configuracion` siempre visible.
- **`Configuracion.tsx`**: pestaña **"Menú lateral"** (icono `LayoutGrid`) con toggle switch por ítem (mismo estilo que Notificaciones), auto-guardado al tocar cada toggle (patrón ref anti-carreras como `handleToggleEvento`), toast de confirmación, "siempre visible" en Configuración y spinner "Guardando...". Disponible para todos los usuarios (cada uno personaliza el suyo).

#### Cómo probar
- Loguear como vendedor y como admin → `/configuracion` → "Menú lateral" → desactivar/activar secciones → el sidebar se actualiza al instante (invalidación de `userData`) y persiste al recargar (columna `vendedores.sidebar_oculto`). Verificar en DB con `SELECT sidebar_oculto FROM vendedores;`.
- Intentar ocultar "Configuración" → el toggle está deshabilitado.

#### ⚠ Notas / deuda
- La sección **solo oculta el menú lateral**; las rutas no se bloquean (decisión del usuario). Si algún día se quiere bloquear la URL, habría que añadir lógica en el router.
- Fuera de alcance: el menú rápido móvil de `VendedorPanel` (`menuVendedor.tsx`) y los accesos del dashboard (solo aplica al `Sidebar`).
- La migración se aplica compilando y arrancando el backend una vez.

### Punto 35 — Crear pedido "Automático" desde una cotización PDF (15/09) ✅ (build/lint/typecheck OK backend y frontend; parseo y endpoint verificados end-to-end)

> **Resumen**: al pulsar **"Nuevo Pedido"** ahora se pregunta **Manual** (flujo actual: `SelectCliente` → `CrearPedido`) o **Automático**: se sube el **PDF de la cotización** del ERP, el backend lo **parsea en memoria** (sin guardarlo) y **precarga el formulario** con cliente, productos, precios, pago, fecha, exento/IVA, transporte y moneda. El usuario luego edita/agrega productos, elige transporte y guarda con el flujo normal. El PDF **no se persiste** en ningún lado.

#### Formato del PDF (ERP Sumichem)
Una página: cabecera con RIF/nombre/dirección del cliente, cotización, fechas emisión/entrega, `Condic. Pago` (CONTADO/CRÉDITO), `Transporte`, y tabla `Código | Modelo | Descripción | Alm. | Cantidad | Unid. | Precio Unitario | % Desc. | %I.V.A. | I.V.A. | Neto`. El PDF trae el **precio unitario final** (no el `precio_base`).

#### Reglas de negocio
- **% de negociación y moneda salen del NOMBRE del archivo** (últimos 2 caracteres): si son `00` → `moneda = usd` y `% = 0`; si son `> 0` → `moneda = bs` y ese número es el `%` (ej. `... 18.pdf` → 18% y bs).
- **Precio base despejado**: `base = precio_unitario / (1 + %/100)` (inverso de la fórmula del formulario), redondeado a **2 decimales** (es lo que se muestra en el pedido; `SelectProductos` también redondea a 2 decimales al agregar/editar el base).
- **Match del cliente por RIF normalizado** (solo letras/dígitos, mayúsculas) contra `clientes`. Si no coincide → aviso y cae al selector manual de cliente.
- **Match de productos por código** (`productos.descripcion`) normalizado (mayúsculas sin espacios). Los códigos sin coincidencia se avisan y se omiten. Los que **sí existen pero están sin stock** (`productos.disponible === false`) también se **excluyen** y se avisan por separado (toast "Productos sin stock hoy, no precargados").
- Si algún producto no es exento → `impuestos = 0.16` (IVA); si todos exentos → `0`. Se precargan `tipo_pago`, `fecha_entrega` y `transporte` (`CLIENTE` → externo, `INTERNO/SUMICHEM` → interno). `notas` = `Cotización N° {n}`.

#### Backend
- **`utils/cotizacionPdf.ts`** (nuevo, basado en `listaPreciosPdf.ts`, reusa `pdfjs-dist`): `parsearCotizacionPdf(buffer, nombreArchivo)` extrae cabecera y productos. Los campos se leen con **tokens planos + ventana vertical** (±5px) y **bandas de x calibradas** al layout real (el baseline varía ~2.8px dentro de una fila y el valor de la descripción arranca a la izquierda de su encabezado, por eso no sirve agrupar filas ni usar la cabecera). Cantidad en formato `4,200.00` y precio `2.42000` (coma = miles, punto = decimal). Detecta el `R.I.F.` del cliente (el del margen `x < 20`, no el de Sumichem). `parsearSufijoNombreArchivo` deriva `%`/moneda. `normalizarRif` exportado.
- **`controllers/pedidosControllers.ts`**: `parsearCotizacion` (multer memory `single('file')`, valida `.pdf`, 400 claro si falla; **no escribe nada**).
- **`routes/pedidosRoutes.ts`**: `POST /pedidos/parsear-cotizacion` (JWT), declarada antes de `POST /pedidos`.
- Sin migración ni cambios de schema.

#### Frontend
- **`types/index.ts`**: `ProductoCotizacion` y `CotizacionParseada`.
- **`hooks/useApi.ts`**: `useParsearCotizacion()` (POST con FormData + Bearer; expone el mensaje de error del backend).
- **`utils/pedidos.ts`**: `normalizarRif`, `normalizarCodigoProducto`, `precioBaseDesdeUnitario` y `construirPedidoDesdeCotizacion(data, clientes, catalogo)` (devuelve `{ clienteId, clienteEncontrado, pedidoInicial, codigosSinMatch, codigosSinStock, productosCargados }`). Lógica compartida por página y modal móvil.
- **`components/forms/TipoCreacionPedidoModal.tsx`** (nuevo): elección Manual / Automático.
- **`components/forms/CargarCotizacionModal.tsx`** (nuevo): sube el PDF, lo parsea y devuelve los datos.
- **`components/forms/CrearPedido.tsx`**: prop opcional `initialData?: Partial<Pedido> & { productos?: formProducto[] }`; inicializa `formData`, `transporte_detalle` y `productosSeleccionados`.
- **`components/ui/SelectProductos.tsx`**: prop opcional `seleccionInicial?: formProducto[]`.
- **`pages/pedidos/Pedidos.tsx`** y **`pages/pedidos/PedidosModal.tsx`**: "Nuevo Pedido" → modal Manual/Automático; el handler `handleCotizacionParseada` construye el pedido inicial y abre `CrearPedido` precargado (o cae al selector manual si el cliente no existe / no hay productos).

#### Cómo probar / verificado
- Parseo del PDF real `COTIZACION 1719 INVERSIONES 2300 08-09-2026 18.pdf`: RIF `J-29466662-0`, `INVERSIONES 2300, C.A`, `MP10053 · Acido Acetico Tote 1050 kg · 4200 kg · $2.42 · exento`, `%18`, `bs`, entrega `2026-09-08`, pago `contado`, transporte `externo`.
- Endpoint verificado con JWT firmado local: `POST /pedidos/parsear-cotizacion` → **200** con el JSON correcto. Sin token → **401**. `MP10053` existe en `productos` (base catálogo 2.05; base despejada 2.42/1.18 = 2.0508 → **2.05** con el redondeo a 2 decimales).
- ⚠ En dev el cliente `J294666620` no existe en `clientes` → cae al selector manual (comportamiento esperado); en producción debe existir para el match.

#### ⚠ Notas / deuda
- Las **bandas de x están calibradas** al layout actual del ERP. Si cambia el formato del PDF (columnas, varias páginas con otro orden), hay que recalibrar `BANDAS` y `DY_FILA` en `cotizacionPdf.ts`.
- Si el nombre del archivo no termina en 2 dígitos, el parser asume `% = 0` y `usd` (sin aviso al usuario).
- El PDF **no se adjunta** como evidencia del pedido (decisión del usuario: solo llenar el formulario).
- Fuera de alcance: auto-crear el cliente si el RIF no existe (se optó por el fallback manual) y el flujo automático desde `ClienteDetalle`/`ClienteDetalleModal`.

### Punto 36 — Evidencias múltiples por pedido (17/09) ✅ (build/lint/typecheck OK backend y frontend; migración aplicada en dev)

> **Resumen**: los clientes reportaban que "solo podían cargar una evidencia". El código **sí aceptaba varios** (`<input multiple>` + `upload.array('files')`), pero el backend fusionaba todo en un único PDF (un solo link "Ver Orden de Compra"), fallaba en lote si un archivo no se podía convertir (HEIC/WebP/Word/Excel sin LibreOffice) y en móvil el `accept="image/*,application/pdf"` desactiva la selección múltiple. Se rediseñó a **evidencias múltiples por pedido**: tabla nueva `pedido_evidencias`, se guarda el **archivo original sin convertir** (cualquier tipo: imagen, PDF, Excel, Word…) y se ven en un **visor integrado**.

#### Backend
- **Migración** `1787524217000-PedidoEvidenciasSchema.ts` (idempotente): tabla `pedido_evidencias` (`id` uuid PK, `pedido_id` FK → `pedidos` ON DELETE CASCADE, `nombre_original`, `archivo_nombre`, `mime`, `tamano` integer, `url`, `subido_por_id` FK → `vendedores` ON DELETE SET NULL, `fecha_creacion`) + índice `pedido_id`. ⚠ Se eligió el timestamp `1787524217000` porque ya existían migraciones `...15000`/`...16000`.
- **Entidad** `PedidoEvidencia.ts` + registro en `dataBaseConfig.ts` + `@OneToMany` `evidencias` en `Pedidos.ts` (NO eager).
- **Módulo** routes→controller→service→repository: `POST /pedidos/:id/evidencias` (multer memoryStorage, `limits: { fileSize: 25MB, files: 10 }`, `upload.array('files')`, **try/catch por archivo** → responde `{ evidencias, fallidos }`), `GET /pedidos/:id/evidencias`, `DELETE /pedidos/:id/evidencias/:evidenciaId` (**solo admin**: el vendedor no puede eliminar evidencias de un pedido ya creado).
- **Eliminar/cancelar pedido** (`DELETE /pedidos/:id`, `deletePedido`): **solo admin** (`req.user.rol !== 'admin'` → 403). La UI ya ocultaba el botón a vendedores en las 4 vistas.
- **`errorHandler.ts`**: mapea `MulterError` a 400 con mensaje claro (tamaño/cantidad).
- **`archivosControllers.ts`**: ahora sirve con `Content-Type` real (por extensión), respeta `EVIDENCIA_UPLOAD_PATH` vía `getEvidenciasDir()` (antes hardcodeaba la carpeta) y usa `inline` para PDF/imagen/texto y `attachment` para el resto. El token sigue aceptándose por header (blob) o query (legacy).
- **Limpieza**: `deletePedidosService` borra los archivos de `pedido_evidencias` antes de eliminar el pedido (las filas caen por CASCADE); `worker/limpiezaDb.ts` también los incluye al purgar pedidos antiguos.
- **Legacy intacto**: `pedidos.evidencia_url` y `POST /pedidos/:id/evidencia` (PDF fusionado) se conservan; el detalle sigue mostrando "Ver Orden de Compra" si existe.

#### Frontend
- **`CrearPedido.tsx`**: se quitó el `accept` restrictivo (permite cualquier tipo y la multi-selección en móvil), los archivos se acumulan entre selecciones sin duplicados, se listan con nombre/tamaño y se pueden quitar. `utils/pedidos.ts` dejó de estrechar a `FileList`.
- **`hooks/useApi.ts`**: `useEvidenciasPedido`, `useSubirEvidencias`, `useEliminarEvidencia`; `useCrearPedido` sube al endpoint nuevo.
- **Nuevo `components/ui/EvidenciaViewerModal.tsx`**: visor integrado. Descarga cada archivo con `Authorization: Bearer` → `Blob` → `objectURL` (el token NO va en la URL) y muestra: **PDF** en `<iframe>`, **imagen** en `<img>`, **Excel** en tabla (SheetJS `xlsx`, ya instalado) y **Word/otros** con botón de descarga. Navegación anterior/siguiente (botones y flechas), descarga, cierre con Escape/clic fuera.
- **`PedidosDetail.tsx` y `PedidosDetailModal.tsx`**: sección "Evidencias (N)" con fila por archivo (nombre, tamaño, fecha), acciones **Ver** (abre el visor), **Descargar** y **Eliminar** (**solo admin**); se conserva el link legacy.
- **`utils/pedidos.ts`**: helper `formatearTamanoArchivo`.

#### Cómo probar
- Crear un pedido adjuntando **varios archivos mezclados** (imagen + PDF + Excel) → se guardan todos (ver `SELECT * FROM pedido_evidencias`), cada uno con su URL.
- En el detalle: "Ver" abre el visor con cada tipo; Excel se ve como tabla; Word se descarga; "Eliminar" borra fila + archivo.
- Un archivo inválido no tumba la subida (se reporta en `fallidos`).

#### ⚠ Notas / deuda
- Límite por defecto: **10 archivos, 25 MB cada uno** (multer). Ajustable en `pedidoEvidenciasControllers.ts`.
- El visor usa `xlsx` (SheetJS) para Excel; `.xls`/`.xlsx`/`.csv`. Los `.doc/.docx` no se previsualizan (se descargan).
- Al re-subir ya no se generan PDFs huérfanos fusionados; el PDF legacy antiguo sigue en disco hasta que se borre el pedido (limpieza lo recoge).
- En producción: recompilar/desplegar el backend (aplica la migración al arrancar) y subir el `dist/` del frontend.

## 9. Punto de partida sugerido para la próxima actualización

- Los 10 puntos de esta sesión + el **feature "Registrar Usuarios"** están completos y verificados (build/lint/tsc en frontend y backend). En producción (18/08) ya se verificó que los 4 admins tienen `rol='admin'` y `supabase_id` poblado en el Postgres del VPS → **no requiere acciones manuales de SQL**. Supabase se usa solo para auth + storage, así que los SQL de migración no se aplican a producción (legacy).
- **Punto 12 / Feature "Transporte y negociación en pedidos"** ✅ (24/08): transporte externo con datos de conductor/vehículo capturados en el `POST /pedidos` y editables desde el detalle (`GET/PUT /transporte/pedido/:pedidoId`, JWT), más `precio_base`/`porcentaje_negociacion` en `productos_pedido` con cálculo de `precio_unitario` en el frontend. Ver Punto 12 en §8. ⚠ **Para aplicar la migración en dev**: compilar el backend (`npm run build`) y arrancar una vez (crea la tabla `transporte` y `pedidos.transporte_id`; no toca las columnas ya migradas).
- **Punto 13 / Features del dashboard + persistencia de listas** ✅ (27/08): cuadro "Próximas Actividades" (mezcla reuniones + actividades de los próximos 2 días con íconos por tipo), modal de detalle `ActividadDetalleModal` clicable desde "Próximas Actividades" y "Actividades Recientes" de `DashboardVendedor`/`DashboarVendedorModal`, fix de duplicación de reuniones (el backend crea una Actividad vinculada por `id_tipo_actividad`, ahora excluida), persistencia del estado de vista de listas en `sessionStorage` (`utils/vistaListas.ts`: clientes conserva página+búsqueda+filtros, pedidos conserva scroll+búsqueda+filtro, incluidas las variantes modal), **filtros avanzados de clientes** (búsqueda por RIF/empresa/contacto/ciudad, select de sector y check "buscar solo en notas") y **catálogo de productos en el asistente WhatsApp** (opción Catálogo → PDF con el inventario diario, migración `1750000000004`, `utils/catalogoProductos.ts`, `sendWhatsAppDocument`). Ver Punto 13 en §8.
- **Punto 14 / Descargas DB** ✅ (28/08): fix de reuniones duplicadas en el export de actividades, columnas nuevas en pedidos (Precio Base, % Negociación) y clientes (Sector, Dirección de Entrega, Google Maps, Estado Anterior, Fecha de Cambio de Estado), 3 descargas nuevas de marketing (Zonas, Leads, Chats) y aviso "No hay X para exportar" en toast cuando la tabla está vacía (404 con mensaje) en vez de error genérico. Ver Punto 14 en §8.
- **Punto 15 / PWA + Web Push + Biometría** ✅ (28/08): el CRM es ahora una **PWA instalable** (Android/iOS/Windows) con botón "Instalar app" en el Sidebar (visible solo si no está instalada), **notificaciones push por dispositivo** (Web Push con VAPID; suscripciones en `push_suscripciones`; UI en Configuración → Notificaciones con prueba de punta a punta) y **acceso biométrico** (WebAuthn/passkey: registro en Configuración → Seguridad y "Entrar con huella" en el Login). Migraciones `1787524209200` y `1787524209300` **aplicadas en dev**. Ver Punto 15 en §8.
- **Punto 16 / Editar perfil propio** ✅ (28/08): `PUT /usuarios/perfil` (JWT, declarado antes de `/usuarios/:id`) permite al usuario autenticado actualizar nombre/apellido/teléfono desde Configuración → Perfil (email no editable; campos no permitidos se ignoran). Ver Punto 16 en §8.
- **Punto 17 / Notificaciones push por evento** ✅ (28/08): los **13 eventos de negocio ya disparan Web Push** a los dispositivos donde se instaló la app (pedidos nuevo/aprobado/cancelado, leads asignado/reasignado/perdido/convertido/sin vendedor/SLA, mensajes de chat, tickets, inventario actualizado y recordatorios de actividad próxima). Cada usuario elige qué recibir desde Configuración → Notificaciones (toggles por evento, guardados en `preferencias_notificaciones`; default habilitado). Migración `1787524209500` se aplica al arrancar el backend. Env nuevos `RECORDATORIO_MINUTOS` (default 60) y `RECORDATORIO_INTERVALO_MIN` (default 5). Ver Punto 17 en §8.
- **Punto 18 / Fix overflow de selects en móvil** ✅ (29/08): selects que se salían de la pantalla en móvil. En `MarketingDashboard.tsx` (opciones de intención) y `Clientes.tsx`/`ClientesModal.tsx` (barra de filtros) las filas flex ahora apilan verticalmente en móvil a ancho completo (`flex-col sm:flex-row`) con los selects a `w-full sm:w-auto`, mientras que en desktop mantienen el aspecto en fila. Sin cambios de lógica ni estado. Ver Punto 18 en §8.
- **Punto 19 / Fix catálogo PDF del asistente** ✅ (29/08): el PDF del catálogo no se generaba porque `generarCatalogoPDF()` asumía encabezado en la fila 1; el `inventario.xlsx` real **no tiene fila de encabezado** (la fila 1 ya es un producto) y la columna de código son fórmulas (`[object Object]`). Fix en `utils/catalogoProductos.ts`: helper `textoCelda()`, **fallback a columna 2** (DESCRIPCION) y **dedupe por nombre** (639 filas de lotes → 72 productos únicos). `generarCatalogoPDF()` verificado contra el inventario real (PDF válido ~4.9 KB; antes lanzaba el error y el asistente respondía "catálogo no disponible"). Ver Punto 19 en §8.
- **Punto 20 / Fix de Analítica + seed de datos** ✅ (29/08): la página `/analitica` y el `AnaliticaModal` ahora muestran la realidad: incrementos **mes vs mes** con dinero real (`incrementoMensual`), barras de Ventas escaladas al máximo visible (sin `/50000` ni `NaN`), Pipeline con **share real** por etapa, Actividades con `cantidad/meta` real (completadas del mes), tarjetas con `cambio` numérico real, `totalMetas()` uniforme, "Meta de Actividades" del mes actual y "Meta de Recompras" = recompras/compradores únicos (se quitó el 20% inventado). Diseño con skeleton y estados vacíos. Nuevo **seed** `backend/scripts/seed_analitica.sql` (idempotente, solo datos `TEST-`) que carga metas/clientes/pedidos/actividades/oportunidades para Norangel Guedez en Ago 2026. Ver Punto 20 en §8.
- **Punto 21 / Vista móvil de Reuniones** ✅ (29/08): en `/reuniones` y `ReunionesModal` el buscador + el filtro "Todas las reuniones" se salían de la pantalla en móvil y la lista era una tabla ancha con scroll horizontal. Fix: **nuevo `components/ui/ReunionTarjeta.tsx`** (patrón `ClienteTarjeta`, con acciones Ver/Editar/Cancelar) y la lista ahora usa **tarjetas en móvil/tablet (`lg:hidden`) + tabla en desktop (`hidden lg:block`)**, mismo patrón que Clientes/Zonas/Leads. La barra de herramientas apila verticalmente en móvil (input y select a `w-full sm:w-auto`). Sin cambios de lógica ni estado. Ver Punto 21 en §8.
- **Punto 22 / Modernización del calendario de reuniones** ✅ (29/08): `Calendario.tsx` rediseñado (toolbar personalizado, chips con color por estado + icono por tipo, leyenda, filtros por estado/tipo, `calendario.css` con overrides de `.rbc-*`), **crear desde slot** (clic en día/hora abre "Nueva Reunión" con fecha/hora precargadas), **drag & drop en PC** (`withDragAndDrop` → `useActualizarReunion`) y **reprogramar por toques en móvil** (drag HTML5 no soportado en táctil → botón "Editar / Reprogramar" en `ReunionesDetailModal`, prop opcional `onEditar`). Se eliminó `CalendarioModal.tsx` (unificado con prop `vendedorId`) y se corrigió el id NaN de los eventos (ahora uuid real). Ver Punto 22 en §8.
- **Punto 23 / Vista móvil de Tickets** ✅ (29/08): en `/tickets` y `TicketsModal` la lista era una tabla ancha con scroll horizontal en móvil. Fix: **nuevo `components/ui/TicketTarjeta.tsx`** (patrón `ReunionTarjeta`, con acciones Ver/Resolver) y la lista ahora usa **tarjetas en móvil/tablet (`lg:hidden`) + tabla en desktop (`hidden lg:block`)**, mismo patrón que Clientes/Zonas/Leads/Reuniones. El buscador pasa a `w-full sm:w-64`. En `Tickets.tsx` el "Ver" navega a `/tickets/:id`; en `TicketsModal` abre el `TicketDetailModal` anidado. Sin cambios de lógica ni estado. Ver Punto 23 en §8.
- **Punto 24 / Acciones Rápidas del cliente + "Llamar" desde PC al móvil** ✅ (29/08): la sección "Acciones Rápidas" del detalle de cliente (`ClienteDetalle.tsx` y `ClienteDetalleModal.tsx`) se extrajo a **`components/ui/AccionesRapidasCliente.tsx`** con **rejilla 2×2 de tarjetas** (Llamar azul, Email verde, **WhatsApp nuevo** esmeralda `wa.me/58...`, Reunión morado, Pedido naranja) y zona de **Administración** separada por divisor (Asignar Vendedor / Eliminar Definitivamente). Se corrigió el bug visual de "Llamar"/"Enviar Email" en móvil (eran `<a>` con `<button>` anidado que no llenaban el ancho). El botón "Llamar" en PC abre un **popover** con "Copiar número" y **"Enviar a mi móvil"**: este envía un **Web Push** al teléfono del usuario (`POST /push/enviar-llamada`, excluye el dispositivo que dispara) y al tocar la notificación la app abre `?accion=llamar` → `components/ui/LlamarDesdePush.tsx` (montado en `App.tsx`) muestra "Llamar ahora" que lanza `tel:` (gesto requerido por iOS). Se eliminó `navigator.share` (panel de Windows vacío). Ver Punto 24 en §8.
- **Punto 25 / Menú de tipo de contacto en el asistente de WhatsApp** ✅ (30/08): el asistente de bienvenida ahora arranca preguntando **"¿Cliente, Proveedor o Busco trabajo?"**. Cliente → flujo existente (estado → zona → intención). Proveedor/Trabajo → asignación **directa al usuario configurado** (vendedor **o admin**) con conversación + push + confirmación. Config en `/marketing` (sección "Primera pregunta — tipo de contacto": texto + 2 selects poblados con **`useUsuariosTodos()`** que incluye admins). Migración `1750000000005-TipoContactoSchema.ts` (enums `proveedor`/`trabajo` + 5 columnas en `menu_bienvenida`), `asignarLeadAVendedor` en `leadsRepository`, SLA por zona excluye proveedor/trabajo, y `GET /usuarios?incluirAdmins=true`. Ver Punto 25 en §8.
- **Punto 26 / Personalizar el menú lateral desde Configuración** ✅ (01/09): nueva pestaña **"Menú lateral"** en `/configuracion` donde **cada usuario** (admin o vendedor) activa/desactiva las secciones de su propio sidebar (lo oculto no se muestra en el menú; la ruta sigue accesible por URL; "Configuración" siempre visible). Default todo visible → los usuarios existentes no cambian. Se guarda en `vendedores.sidebar_oculto` (jsonb) vía `PUT /usuarios/perfil` (validado en `actualizarMiPerfilService`). Menú centralizado en `constants/menuSidebar.ts` (`obtenerLinksMenu`), `Sidebar.tsx` filtra con `userData.sidebar_oculto`, y nuevo `hooks/useActualizarSidebar.ts`. Migración `1787524210000-SidebarPreferenciasSchema.ts` (idempotente) se aplica al arrancar el backend. Ver Punto 26 en §8.
- **Punto 31 / Envío de correo con la cuenta de Gmail del vendedor (OAuth2)** ✅ (14/09): cada vendedor conecta su propia cuenta de Gmail desde **Configuración → Perfil** ("Conectar con Google") y sus correos salen desde esa cuenta (quedan en "Enviados") usando la **API de Gmail**; si no hay cuenta conectada se usa **Resend** como respaldo. Migración `1787524214000-GoogleOAuthSchema.ts` (4 columnas en `vendedores`; los tokens con `select:false` para no exponerse por API) **aplicada en dev**. Nuevos: `utils/googleOAuth.ts`, `services/googleAuthServices.ts`, `services/gmailServices.ts`, módulo `/auth/google` (url/status/callback público/delete) y `hooks/useGoogleAuth.ts`. Deps `googleapis` + `nodemailer`. Env: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`, `GOOGLE_STATE_SECRET`, `FRONTEND_URL`. ⚠ Para probar: registrar el redirect en Google Cloud y completar las credenciales en `backend/.env`. Ver Punto 31 en §8.
- **Punto 32 / Fix pantalla en blanco por Service Worker + ErrorBoundary** ✅ (14/09): el handler `fetch` del SW devolvía `index.html` para cualquier recurso que fallara (incluidos `.js`/`.css`) → tras un deploy el bundle viejo fallaba y el navegador intentaba ejecutar HTML como JS → pantalla en blanco persistente. Fix: **se eliminó el handler `fetch`/caché del `sw.js`** (el CRM es online-first; solo quedan `push`/`notificationclick` y la limpieza de cachés en `activate`) y se añadió un **`ErrorBoundary`** en `main.tsx` con botón **"Reparar y recargar"** (desregistra SW + borra cachés). `dist/sw.js` verificado sin handler de `fetch`. Deploy: subir el `dist/` nuevo (auto-repara clientes rotos) y servir `sw.js` con `Cache-Control: no-cache`. Ver Punto 32 en §8.
- **Punto 33 / Fix de tipos en `utils/pedidos.ts` + `currentUser.rol`** ✅ (14/09): se corrigieron los 5 errores de `tsc` en `src/utils/pedidos.ts` (+1 en `types/index.ts`) sin cambios de runtime. `Pedido.transporte_detalle` ahora es `Transporte | Partial<Transporte>` (arregla el TS2430 de `PedidoData` y los TS2322 al pasar `pedidoData`), y `AuthContextType.currentUser` se tipó como `User & { rol?; supabase_id? }` (es el perfil de `vendedores` en runtime) + se ampliaron las props `vendedor` en los modales. Total de errores `tsc`: 48 → 19 (los 19 restantes son pre-existentes y ajenos). Ver Punto 33 en §8.
- **Punto 34 / Limpieza total de errores de `tsc` + warning de lint** ✅ (14/09): se eliminaron los 19 errores pre-existentes que quedaban (`Uint8Array<ArrayBuffer>` en `lib/biometric.ts`/`lib/push.ts`, `m.clientes` en `Analitica*`, formatter de recharts en `DashboardVendedor`, comparación muerta en `ActividadDetalleModal`, y `withDragAndDrop<CalendarioEvento>` + cast de `resource` en `Calendario.tsx`) y el único warning de lint (`ChatLista.tsx` con `useMemo`). Resultado: **`tsc` 0 errores, `lint` 0 problemas, `build` OK**. Ver Punto 34 en §8.
- **Feature "Marketing / Leads (Fase 1)"**: backend + frontend **compilan** (build/lint/typecheck OK) y los **5 fallos críticos + 4 menores ya están corregidos** (migración `1750000000001-MarketingLeadsSchema.ts`, ids `vendedor_db_id`, HMAC raw body, rate limiting, SLA con `reasignado`, ownership de `enviarMensaje`, el filtro de fechas del dashboard con `useLeads` tipado a `LeadsResponse`, los selects de zonas/vendedores conectados en `Leads.tsx`/`Zonas.tsx`, y el array-en-where de TypeORM corregido con `In()`). Queda **1 menor 🟡** (import dinámico en `procesarSLAVencidos`). ⚠ **Para probar en dev**: compilar backend (`npm run build`) y reiniciar (aplica la migración nueva creando las tablas). En producción habrá que desplegar y arrancar una vez.
- **Feature "Webhook WhatsApp entrante + envío saliente (Fase 2)"** ✅ backend implementado y probado en dev (build/lint/typecheck OK): verificación `GET /webhook/whatsapp`, recepción `POST /webhook/whatsapp` con HMAC, creación/actualización de lead por teléfono, dedupe por wamid, acumulación de pendientes en `metadata.mensajes_pendientes` y siembra al abrir conversación. El vendedor responde desde `/chat` y el backend envía por la API de Meta (`sendWhatsAppText`) dentro de la ventana de 24h. Migración `1750000000002-WhatsappInboundSchema.ts` aplicada en dev (enums `whatsapp`/`whatsapp_mensaje` verificados en DB). Zonas y asignación de vendedores sembradas en DB dev (12 zonas, 5 vendedores; ver sección del feature). ⚠ Para producción: configurar `META_VERIFY_TOKEN`, `META_APP_SECRET` y un `META_TOKEN` permanente en el `.env` del VPS, desplegar y arrancar una vez para que corra la migración, y registrar el webhook en Meta Dashboard (ver sección del feature).
- **Punto 11 (22/08)** ✅: flujo WhatsApp verificado de punta a punta con túnel Cloudflare (rate limiter arreglado, verificación de suscripción + recepción + envío OK), cache de React Query del feature Marketing invalidada tras mutaciones (chat aparece sin recargar), filtro de fechas del dashboard marketing corregido (off-by-one UTC → fecha local + `hasta` inclusivo), y botón "Perder" de leads implementado end-to-end. ⚠ Pendiente: quitar el `console.log('[WEBHOOK] payload recibido:')` temporal, `META_APP_SECRET` vacío (HMAC omitido), `META_PHONE_ID` apuntando al número de prueba `964389213422160` y WABA `PENDING` (modo prueba; los teléfonos reales solo podrán escribirle al número real `114880014860322` tras aprobar la verificación de negocio). Ver Punto 11 en §8.
- **Feature "Asistente de Bienvenida WhatsApp"** ✅ (22/08): implementado y verificado end-to-end (build/lint/tsc OK). El bot pregunta el estado a leads de WhatsApp sin vendedor, auto-asigna por zona y captura la intención (`tipo_web`). Config editable en `/marketing` (sección "Menú de Bienvenida"); estados por zona editables en `/zonas`. Migración `1750000000003-MenuBienvenidaSchema.ts` ya aplicada en dev (tabla `menu_bienvenida` + `zonas.estados` verificados en DB). Ver "Feature — Asistente de Bienvenida WhatsApp" en §8. ⚠ El seed de estados→zonas es editable y zonas sin estados (Guarenas/Guatire/Maracay) quedan fuera del menú hasta configurarlas.
- **Feature "Resultados de conversación"** ✅ (22/08): lead `perdido` se reactiva al volver a escribir; acciones "Cliente" (formulario manual `ConvertirLeadModal`) y "Perder" en `/chat` y `/leads`; botones Convertir/Reasignar visibles con estado `reasignado`. `PUT /leads/:id/convertir` acepta `datos_cliente`. Ver "Feature — Resultados de conversación" en §8.
- ⚠ **Pendiente de deploy**: el endpoint `POST /usuarios/registrar` (backend) y el frontend con el enlace "Registrar Usuarios" necesitan desplegarse en el VPS para estar en producción.
- Pendiente opcional: rotar credenciales de los `.env` si el repo se publica.
- Próximas mejoras candidatas: tests reales + CI (el repo ya está en GitHub en `https://github.com/omarenriquecsn/sumichen-crm`), limpiar imports de `useSupabase`/`useAdmin` migrando a `useApi`, evaluar el `POST /usuarios` público (hoy fallback del signup), escribir tests.
- Confirmar con el usuario el **alcance** de la próxima actualización (nuevo módulo, fix, refactor, deploy).
- Schema de datos: ya se eligió **migraciones TypeORM** (baseline idempotente). Para cambios futuros de schema: crear una migración nueva en `src/database/migrations/`, NO editar el baseline.
- Para cualquier cambio de API: seguir el patrón routes → controllers → services → repositories → entity.
- Para cambios de UI: mantener Tailwind + MUI y el patrón de hooks agregadores + React Query.
- **Punto 37 / Respaldo diario (DB + evidencias) a Supabase Storage + correo** ✅ (18/09): `ejecutarBackup()` en `services/backupServices.ts` corre dentro de `crm-clean` a las **03:30**; sube el `pg_dump` a `backups/db/` (retención **7 diarios + 4 semanales**), lo adjunta por correo (Resend) y hace **espejo incremental** de las evidencias a `backups/evidencias/`. Restore con `node build/scripts/restoreBackup.js --list` / `[fecha] --yes`. Env `BACKUP_*`. Ver Punto 37 en §8.
- **Punto 40 / CC/CCO manual al enviar correo a clientes** ✅ (25/09): el modal "Nuevo mensaje" ahora tiene campos **CC** y **CCO** funcionales (texto libre separado por comas); el backend los valida y los envía por Gmail (`cc`/`bcc`) o Resend (`cc`/`bcc`). **Sin tabla de contactos ni migración** (decisión del usuario). Ver Punto 40 en §8.
- **Punto 49 / Metas por mes: la asignación nueva sustituye a la anterior** ✅ (06/10): `POST /metas` pasó a ser un **upsert por `(vendedor_id, mes, ano)`** (`metasServices.createMetasService` + `getMetaPorVendedorMesAnio`): reasignar el mismo mes **actualiza** la meta existente en vez de duplicarla. Migración `1787524227000-MetasUnicasSchema.ts` limpia duplicados y crea el índice `UNIQUE uq_metas_vendedor_mes_ano`. El formulario (`metasForm.tsx`) precarga los valores del mes y `Vendedores.tsx` le pasa las metas. Commit `e6f1433`, desplegado y **verificado en producción** (índice presente, 0 duplicados). Ver Punto 49 en §8.
### Punto 27 � Firma en Configuraci�n + correo al cliente v�a Resend con adjuntos (01/09) ? (build/lint/typecheck OK backend y frontend)

> **Resumen**: (1) cada vendedor/admin sube desde **Configuraci�n ? Perfil** una **imagen de firma/logo �nica** (subir otra la sustituye; se identifica por el id de la tabla endedores). (2) El bot�n **"Enviar Email"** del detalle de cliente ya NO abre Gmail/mailto (cuerpo de texto plano que no renderiza im�genes): ahora abre un **modal de redacci�n estilo Gmail** (ComponerCorreoModal) con editor enriquecido (Quill) y **adjuntos**, y el backend env�a el correo **desde el servidor v�a Resend** con cuerpo HTML que incrusta la firma del vendedor como <img> en el pie (por eso s� se ve la imagen).

#### Backend
- **Dep**: 
esend (SDK oficial).
- **services/correosServices.ts**: enviarCorreoCliente({ vendedorDbId, to, asunto, cuerpoHtml, adjuntos }) � lee el perfil por 
eq.user.vendedor_db_id, arma el rom "Nombre Apellido" <nombre.apellido@RESEND_DOMAIN> (normalizado: min�sculas, sin tildes/espacios ? puntos), a�ade el pie HTML con irma_url (<img>), convierte adjuntos a base64 y env�a v�a 
esend.emails.send. L�mites: 10 adjuntos m�x, 10 MB por archivo. Errores claros (ApiError) para dominio sin verificar, API key faltante o adjuntos muy grandes.
- **M�dulo /correos**: POST /correos/enviar (JWT + multer upload.array('adjuntos', 10)) ? correosControllers.ts (enviarCorreo) ? correosRoutes.ts (montado en indexRoutes). Body: 	o, sunto, cuerpo (HTML del editor), files en djuntos[].
- **Env**: RESEND_API_KEY (obligatoria) y RESEND_DOMAIN (default entas.crmsumichen.com). Documentados en .env.example y placeholders vac�os en .env.

#### Frontend
- **Dep**: 
eact-quill (editor enriquecido) + quill.snow.css.
- **components/forms/ComponerCorreoModal.tsx**: modal estilo Gmail � header "Nuevo mensaje" con ?, campo **Para** (chips azul con cliente.email), **Asunto**, **cuerpo Quill** (negrita/cursiva/subrayado/listas/enlaces), **adjuntos** (bot�n ??, lista con nombre/tama�o y quitar, hasta 10 archivos/10 MB), footer con **Enviar** (spinner) y hint de firma. Recibe { cliente, firmaUrl, open, onClose, onEnviado }. Pre-carga el saludo "Estimado(a) {nombre}�" al abrir.
- **hooks/useEnviarCorreo.ts**: mutation ? POST /correos/enviar con FormData (to/asunto/cuerpo/adjuntos) + Bearer; invalida ["actividades"].
- **utils/firma.ts**: generarPieCorreoHtml/rmarCuerpoConFirma ahora devuelven HTML (<img>) en vez de texto.
- **components/ui/AccionesRapidasCliente.tsx**: se elimina el mailto: m�vil y el bot�n desktop abre el modal; props onEmailMovil/onEmailDesktop/irmaUrl ? **onEnviarEmail** (�nico).
- **ClienteDetalle.tsx** y **ClienteDetalleModal.tsx**: abren el ComponerCorreoModal con cliente + irmaUrl (en el modal resuelta desde useVendedores por endedor.id); en onEnviado registran la actividad tipo email (como antes). Se elimin� el uso de brirGmail/mailto para enviar.

#### C�mo probar
- Configuraci�n ? Perfil ? "Imagen de firma (pie de correo)": subir una imagen (se ve el preview), subir otra (sustituye), eliminar.
- Detalle de cliente ? "Enviar Email" ? modal Gmail: escribir, adjuntar un archivo y enviar ? toast de �xito; revisar la bandeja del destinatario (la firma aparece como imagen en el pie). Sin RESEND_API_KEY el backend responde error claro.
- Verificar que la actividad tipo email se registra tras el env�o.

#### ? Notas / deuda
- Requiere **dominio verificado** en Resend (entas.crmsumichen.com) y RESEND_API_KEY en ackend/.env (no configurada a�n � hay placeholder).
- El rom usa el nombre/apellido del vendedor autenticado; admins tambi�n pueden enviar (su perfil tiene 
ombre/pellido).
- Gmail/mailto ya no se usan para el env�o; brirGmail queda en utils/pedidos.ts como c�digo legacy sin uso (no se elimin� para no romper otros imports).

### Punto 28 — Disponibilidad de productos (productos.disponible) según el inventario diario ✅ (build/lint/typecheck OK backend y frontend; sync verificado en dev)

> **Resumen**: la tabla `productos` gana la columna `disponible` (boolean). Al subir el inventario diario (`inventario.xlsx`) vía `POST /productos/excel` —ahora SOLO admin (403 para vendedores)—, el backend recalcula la disponibilidad de TODOS los productos: la col 1 (código) se cruza con `productos.descripcion` y la col 5 (TOTAL) define el stock. Un producto queda `disponible = true` si AL MENOS una de sus filas (lotes) tiene TOTAL > 0; si no aparece en el archivo o tiene 0 → `disponible = false`. Los formularios CrearPedido/EditarPedido solo ofrecen productos disponibles.

#### Detalle
- **Migración** `1787524212000-ProductoDisponibleSchema.ts` (idempotente): `ALTER TABLE productos ADD COLUMN IF NOT EXISTS disponible boolean NOT NULL DEFAULT true`. Aplicada en dev.
- **Entidad** `Productos.ts`: `@Column({ type: 'boolean', default: true }) disponible: boolean;`.
- **`utils/inventarioDisponibilidad.ts`** (nuevo): `sincronizarDisponibilidadDesdeInventario(buffer)` — parsea el xlsx (ExcelJS, helper `textoCelda` para celdas con fórmula/richText), normaliza códigos (trim + mayúsculas + sin espacios + recorta la variante tras el guion: `MP10052-1` ≡ `MP10052`), detecta y salta el encabezado si el archivo lo trae, arma el Set de códigos con stock y actualiza `disponible` por producto (solo actualiza los que cambian). Devuelve `{ total, disponibles, noDisponibles }`.
- **Repositorio** `productosRepository.ts`: método `actualizarDisponible(id, disponible)`.
- **Controller `subirInventario`** (`productosControllers.ts`): gate `req.user?.rol !== 'admin' → 403`; tras el upload a Supabase Storage sincroniza la disponibilidad con el buffer subido (si falla responde error claro indicando que el archivo sí quedó subido); la respuesta incluye el resumen `sincronizacion`.
- **Frontend**: `Producto.disponible?: boolean` en `types/index.ts`; en `CrearPedido.tsx` y `EditarPedido.tsx` se filtra `p.disponible !== false` antes de pasarlos al `SelectorDeProductos`, con aviso "No hay productos disponibles en el inventario hoy" si la lista queda vacía.

#### Cómo probar / verificado en dev
- Subir el inventario por `/excel` (solo admin) → se actualizan los flags. El sync ya se ejecutó contra el inventario actual: 77 productos → **55 disponibles / 22 no disponibles** (estos últimos: ME10102/103/104, MP10251/54/59/60, MP10502, MP10822/23/24/36, MP20007/21, MP21000, MP30000/01/03/04, MP90000/03, S000013).
- Crear/editar un pedido → el selector solo muestra los disponibles.
- Un vendedor que intente `POST /productos/excel` recibe 403.

#### ⚠ Notas / deuda
- Refresco completo: un producto ausente del inventario del día pasa a no disponible. Incluye `S000013` (parece código de servicio/generic), que quedaría oculto de pedidos; si debe poder venderse siempre, hay que añadirlo a una whitelist o tratarlo aparte.
- La subida del inventario queda restringida a admin (el enlace `/excel` ya era solo del menú admin; no hay página de subida para vendedores).
- Si al desplegar se quiere el estado correcto sin esperar la subida del día, basta re-subir el mismo archivo o llamar a `sincronizarDisponibilidadDesdeInventario` una vez.
- La página `/productos` (ExcelViewer) sigue mostrando el invÁrea de Inventariosin cambios.

### Punto 29 — Lista de precios PDF (Área de Ventas) → `precio_base` + catálogo WhatsApp de cliente (02/09) ✅ (build/lint/typecheck OK backend y frontend; parseo y actualización verificados end-to-end en dev)

> **Resumen**: en `ExcelProductos` ahora hay **2 áreas**: **"Área de Edmary — Cargar Productos en almacén"** (inventario Excel, ya existente) y **"Área de Ventas — Cargar productos con precio base"** (nuevo input PDF). El PDF de Mayerlin (ej. "LISTA SUMICHEM INTERNACIONAL USD dd-mm-yyyy.pdf") es una tabla de 1 página con columnas `Codigo · Producto · Presentación · Procedencia · Precio OFERTA ESPECIAL $/kg · Disponibilidad`. Al subirlo: (1) se guarda SIEMPRE como `lista_precios.pdf` en `uploads/productos` (se sustituye cada vez); (2) se actualiza `productos.precio_base` con la columna **"Precio OFERTA ESPECIAL $/kg"** matcheando el **código** con `productos.descripcion` (solo los que aparecen con precio; el resto conserva su precio); (3) el **catálogo de WhatsApp** (opción "Catálogo" del asistente) ya NO se genera desde `inventario.xlsx` de Supabase: ahora se genera desde este PDF mostrando al cliente **solo Código · Producto · Presentación** (se ocultan las columnas internas Procedencia, Precio OFERTA ESPECIAL $/kg y Disponibilidad). `disponible` sigue manejándose solo con el inventario Excel.

#### Backend
- **Dependencia** `pdfjs-dist` (^6.3.289, ESM). Se carga con `import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs'))` (TS en commonjs lo emite como `require`, que en Node 22 soporta ESM; no hay declaraciones de tipos en ese subpath).
- **Nuevo `utils/listaPreciosPdf.ts`**:
  - `NOMBRE_LISTA = 'lista_precios.pdf'`, `getCarpetaProductos()` (`PRODUCTOS_UPLOAD_PATH` o `__dirname/../../uploads/productos`), `getRutaListaPrecios()` y `leerListaPreciosDesdeDisco()`.
  - `parsearListaPrecios(buffer): Promise<FilaListaPrecios[]>` → `{ codigo, producto, presentacion, precioOfertaKg, disponibilidad }`. Extrae texto con pdfjs (`getTextContent`), convierte y a origen-arriba, agrupa por fila (tolerancia 2.5px en y) y asigna tokens a columnas por **bandas fijas de x** (calibradas con el layout real del PDF exportado: código <98, producto <299.5, presentación <384, procedencia <432, precio <476, resto disponibilidad). Descarta cabecera (y<97), filas sin código y sin producto+presentación, y notas al pie. Precio con formato es-VE (`,` decimal, `.` miles).
- **`repositories/productosRepository.ts`**: `actualizarPrecioBase(id, precio)`.
- **`services/productosServices.ts`**: `aplicarPreciosListaService(filas)` → devuelve `{ totalProductos, filasEnLista, conPrecio, actualizados, sinCambio, codigosSinCoincidencia }`. Normaliza código (mayúsculas, sin espacios, recorta variante `-1` como `inventarioDisponibilidad`), matchea contra `productos.descripcion`, solo actualiza si cambia y lleva un mapa `precioAplicado` por id para no re-escribir códigos duplicados del PDF. Un código con dos filas de precio distinto (MP10020 granel/tambor) → gana la última.
- **`controllers/productosControllers.ts`**: `subirListaPrecios = [upload.single('file'), …]` → gate admin 403 → valida extensión `.pdf` → guarda el buffer en `uploads/productos/lista_precios.pdf` (mkdir + sustitución) → `parsearListaPrecios` + `aplicarPreciosListaService` → responde `{ message, nombre:'lista_precios.pdf', resumen }`. Si el parseo falla, responde 500 aclarando que el archivo sí quedó guardado.
- **`routes/productosRoutes.ts`**: `POST /productos/lista-precios` (JWT).
- **`utils/catalogoProductos.ts`** (reescrito): `generarCataÁrea de Inventariora lee `lista_precios.pdf` del disco y arma el PDF de cliente con pdfkit **multi-página** (cabecera SUMICHEM/RIF/contacto, encabezado de columnas por página, filas con salto automático) con **Código · Producto · Presentación**, dedupe de filas idénticas. Se eliminó la lectura de `inventario.xlsx` de Supabase Storage.
- `backend/.env.example`: `PRODUCTOS_UPLOAD_PATH` documentado.

#### Frontend
- **`ExcelProductos.tsx`**: 2 tarjetas separadas. Bloque 1 "Área de Edmary — Cargar Productos en almacén" (excel, igual). Bloque 2 "Área de Ventas — Cargar productos con precio base" (`accept=".pdf"`, campo `filePrecios` → `POST /productos/lista-precios`). Toast de éxito con `actualizados/sinCambio` del resumen y aviso si ningún código coincidió; códigos sin coincidencia a `console.warn`.

#### Cómo probar / verificado en dev
- Parsea el PDF real (1 página): 65 filas, 52 códigos únicos, 12 filas sin precio (las de disponibilidad "Tránsito" no traen precio) y 2 filas sin código (Nonilfenol 4 Moles, PEAD 4454).
- Endpoint/DB: primer run actualizó 35 precios de 77 productos (MP10052=2.05, MP10000=1.75, etc.); re-run reporta `sinCambio`. Productos ausentes del PDF (S000013, ME10102…) y "Tránsito" conservan su valor.
- Catálogo generado desde `lista_precios.pdf`: PDF válido de 2 páginas sin INDIA/CHINA/OFERTA/$/kg/Stock (columnas internas ocultas).
- En dev ya quedó creado `backend/uploads/productos/lista_precios.pdf` (copia del PDF de 01/09 para pruebas). ⚠ Es dato de runtime, no fuente.

#### ⚠ Notas / deuda
- El parseo usa **bandas de x fijas** calibradas con el layout del PDF exportado desde Excel (una sola página). Si el día cambia el formato de la lista (columnas distintas, varias páginas, otra herramienta de export), habrá que recalibrar `X_*`/`Y_DATOS_MIN`.
- El PDF puede traer el mismo código duplicado (misma presentación) o el mismo código con dos presentaciones distintas que en `productos` es una sola fila (MP10020) → gana el último precio del PDF.
- La subida queda restringida a admin (igual que el inventario Excel).
- Deploy: recompilar y arrancar el backend; copiar el PDF nuevo por el endpoint (no requiere migración: `precio_base` ya existía).

### Punto 30 - Proyeccion de ventas por cliente (RIF + proyeccion por Excel) 08/09 (build/lint/typecheck OK backend y frontend)

> **Resumen**: cada cliente puede tener una **proyeccion de venta** (`clientes.proyeccion_venta`, numeric nullable). Se carga con un Excel de 2 columnas (RIF | proyeccion) desde la lista de clientes. El **% alcanzado NO se guarda**: se calcula en vivo = **ventas del MES ACTUAL** del cliente / proyeccion * 100 (pedidos `procesado`/`devuelto_parcial` creados este mes, a **precio base neto**: `Σ precio_base * (cantidad - cantidad_devuelta)`). En el detalle del cliente (pagina y modal) se muestra en "Resumen de Ventas" una barra de progreso (oculta si no hay proyeccion o es <= 0). El export de clientes de Descarga DB incluye "Proyeccion de Ventas ($)" y "Porcentaje Alcanzado (%)".
>
> 🔧 **Fix (03/10)**: el export usaba el **historico completo** (`pedido.total - total_devuelto`). Se alineo con la ficha: **mes actual** + **precio base neto**. Se corrigio en ambos lados (`utils/exportClientes.ts` y `components/ui/ProyeccionVentas.tsx`) para que el `%` coincida.

#### Backend
- **Migracion** `1787524213000-ProyeccionVentaSchema.ts` (idempotente): `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS proyeccion_venta numeric(14,2)`.
- **Entidad** `Clientes.ts`: campo `proyeccion_venta?: number`. **Repo** `clientesRepository.actualizarProyeccion(id, valor)`.
- **Endpoint** `POST /clientes/proyecciones` (JWT + multer `file`): cualquier usuario autenticado puede cargarlo. Solo actualiza `proyeccion_venta`; un **vendedor solo afecta a sus propios clientes** (`vendedor_db_id`) y los ajenos se reportan en `sinPermiso`; el **admin** actualiza todos. Respuesta `{ message, nombre, resumen: { totalFilas, coincidencias, actualizados, sinCambio, sinCoincidencia[], sinPermiso[] } }`.
- **Util** `utils/proyeccionesExcel.ts`: `parsearProyeccionesExcel(buffer)` (ExcelJS, helper `textoCelda`, salta fila de encabezado RIF/PROYEC/EMPRESA, normaliza RIF mayusculas sin guiones/espacios y parsea numeros es-VE con $/./,).
- **Service** `aplicarProyeccionesService(filas, rol, vendedorDbId)`. **Seguridad**: `updateClientesService` ahora elimina `proyeccion_venta` del body -> la edicion generica de clientes NUNCA toca la proyeccion (solo el endpoint del Excel).
- **Export clientes** (`utils/exportClientes.ts`): suma las ventas del **mes actual** por cliente a **precio base neto** (pedidos `procesado`/`devuelto_parcial` creados este mes, `Σ precio_base * (cantidad - cantidad_devuelta)`) y agrega columnas `Proyeccion de Ventas ($)` (o "Sin proyeccion") y `Porcentaje Alcanzado (%)` (2 decimales, vacio sin proyeccion).

#### Frontend
- `types/index.ts`: `Cliente.proyeccion_venta?: number | null`.
- `hooks/useSubirProyecciones.ts`: mutation a `POST /clientes/proyecciones` con FormData + Bearer; invalida `["clientes"]`.
- `components/forms/CargarProyeccionesModal.tsx`: modal de subida .xlsx/.xls con instrucciones y toasts de resumen (actualizadas/sin cambio/RIF sin coincidencia/sin permiso).
- `pages/clientes/Clientes.tsx`: boton **"Cargar Proyecciones"** (icono Upload) debajo de "+ Nuevo Cliente". En movil los 2 botones apilan a ancho completo (`flex flex-col sm:flex-row w-full sm:w-auto`); en desktop quedan en fila en el toolbar.
- `components/ui/ProyeccionVentas.tsx`: barra (Target) con `ventasProcesadas/proyeccion` (**ventas del mes actual** a precio base neto), texto "Vendido (completado) este mes: $X de $Y - Z%", relleno azul (<100%) o verde (>=100%), ancho capado al 100%; retorna null si proyeccion null/<=0.
- `ClienteDetalle.tsx` y `ClienteDetalleModal.tsx`: se inserta `<ProyeccionVentas>` en la card "Resumen de Ventas".

#### Como probar
- Subir Excel por el boton de la lista (admin: todos; vendedor: solo sus RIF) -> toasts + `proyeccion_venta` en DB.
- Detalle de cliente: barra presente con proyeccion > 0; ausente si es null/0.
- Descarga DB > Clientes: el XLSX trae las 2 columnas nuevas.

### Punto 31 — Envío de correo con la cuenta de Gmail del vendedor (OAuth2) (14/09) ✅ (build/lint/typecheck OK backend y frontend; migración aplicada en dev)

> **Resumen**: cada vendedor puede **conectar su propia cuenta de Gmail** (ej. `norangel.guedez.sumichemint@gmail.com`) desde **Configuración → Perfil**. Cuando la conecta, los correos que envía al cliente (modal "Enviar Email" del detalle de cliente) salen **desde esa cuenta** usando la **API de Gmail**, por lo que quedan guardados en su carpeta **"Enviados"**. Si el vendedor NO conectó una cuenta, se mantiene el envío por **Resend** (dominio verificado) como respaldo. Se usa la API de Gmail (no SMTP) precisamente para que el correo quede en "Enviados".

#### Backend
- **Dependencias**: `googleapis` (OAuth2 + Gmail API) y `nodemailer` (+ `@types/nodemailer`, solo para `MailComposer`, que arma el MIME con HTML, adjuntos y firma inline por CID).
- **Migración** `1787524214000-GoogleOAuthSchema.ts` (idempotente): agrega a `vendedores` las columnas `google_email` (varchar), `google_refresh_token` (text), `google_access_token` (text) y `google_token_expiry` (timestamptz). **Aplicada en dev**.
- **Entidad `Vendedores.ts`**: 4 campos nuevos. Los 3 tokens van con **`select: false`** para que NUNCA se serialicen en las respuestas de la API (`GET /usuarios` y `GET /usuarios/:id` devuelven la entidad completa); solo se leen explícitamente con QueryBuilder (`getUsuarioConGoogleByIdDb` / `...BySupabaseId` en `usuariosRepository.ts`).
- **`utils/googleOAuth.ts`**: `SCOPES` (`gmail.send` + `userinfo.email` + `openid`), `getGoogleCredentials`, `googleConfigurado`, `getRedirectUri` (default `PUBLIC_API_URL + /auth/google/callback`), `getFrontendUrl` (`FRONTEND_URL` → `APP_PUBLIC_URL` → `RP_ORIGIN` → `https://crmsumichen.com`), `crearOAuthClient` y `firmarState`/`verificarState` (JWT de 15 min que identifica al vendedor y evita CSRF).
- **`services/googleAuthServices.ts`**: `generarUrlAutorizacionService` (`access_type=offline` + `prompt='select_account consent'` para recibir `refresh_token` y permitir cambiar de cuenta), `procesarCallbackService` (intercambia `code`, obtiene el email con `userinfo.get` y guarda tokens), `estadoGoogleService`, `desconectarGoogleService` (revoca en Google + limpia columnas) y `getCuentaGmailVendedor`.
- **`services/gmailServices.ts`**: `enviarCorreoConGmail(...)` arma el MIME con `MailComposer` (firma inline por `cid` + adjuntos) y lo envía con `gmail.users.messages.send({ raw: base64url })`. Errores claros si el token dejó de ser válido.
- **`services/correosServices.ts`**: `enviarCorreoCliente` ahora lee el perfil con `getUsuarioConGoogleByIdDb` y, **si hay `google_refresh_token` + `google_email`, envía por Gmail**; si no, usa Resend (la validación de `RESEND_API_KEY` se movió al branch de Resend, ya que con Gmail no hace falta).
- **Módulo `/auth/google`** (`routes/googleAuthRoutes.ts` montado en `indexRoutes.ts`):
  - `GET /auth/google/url` (JWT) → devuelve `{ url }` de consentimiento (el frontend navega; una redirección completa no puede llevar el header `Authorization`).
  - `GET /auth/google/callback` (**público**) → Google vuelve aquí con `code`+`state`; guarda tokens y redirige a `FRONTEND_URL/#/configuracion?google=success|error`.
  - `GET /auth/google/status` (JWT) → `{ configurado, conectado, email }`.
  - `DELETE /auth/google` (JWT) → desconecta la cuenta.
- **Env nuevos** (`.env` y `.env.example`): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URL`, `GOOGLE_STATE_SECRET` (opcional; si vacío usa `SUPABASE_JWT_SECRET`) y `FRONTEND_URL`.

#### Frontend
- **`hooks/useGoogleAuth.ts`** (nuevo): `useGoogleStatus` (query `["google-status"]`), `useConectarGoogle` (pide la URL y navega) y `useDesconectarGoogle` (invalida el estado).
- **`pages/configuracion/Configuracion.tsx`** (pestaña Perfil): tarjeta **"Cuenta de correo (Gmail)"** con botón "Conectar con Google", estado conectado (muestra el email + botón "Desconectar") y aviso si faltan credenciales en el backend. Al volver con `?google=success|error` muestra un toast y limpia el query (`useSearchParams`).
- **Tipos**: `UserData.google_email` (`context/types.ts`) + mapeo en `useUserData.ts`.

#### Cómo probar
1. Configuración → Perfil → "Conectar con Google" → iniciar sesión con la cuenta del vendedor y aceptar permisos.
2. Volver a la app (toast "¡Gmail conectado correctamente!"); verificar `SELECT google_email FROM vendedores WHERE ...`.
3. Detalle de cliente → "Enviar Email" → enviar → el correo debe salir desde la cuenta del vendedor y aparecer en su Gmail → "Enviados".
4. "Desconectar" y repetir → el envío vuelve a Resend.

#### ⚠ Notas / deuda
- **Configuración en Google Cloud** (una sola vez): crear el proyecto, habilitar **Gmail API**, configurar la pantalla de consentimiento y agregar los correos de los vendedores como **usuarios de prueba** (apps en modo Testing con cuentas `@gmail.com`). En "Credenciales" (Aplicación web) registrar el redirect EXACTO: dev `http://localhost:3000/auth/google/callback`, prod `https://crmsumichen.com/api/auth/google/callback`. Luego completar `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` en `backend/.env`.
- **Cambiar de correo**: el vendedor pulsa "Desconectar" y vuelve a "Conectar con Google"; `prompt='select_account'` fuerza el selector de cuentas de Google.
- El flujo no crea costo (API de Gmail gratuita, sujeta a cuotas). Requiere que cada vendedor tenga su cuenta de Google activa.
- Los tokens se guardan en texto plano en la DB (`select:false` solo evita exponerlos por API). Si en el futuro se quiere cifrado en reposo, añadir cifrado con una clave del `.env`.
- Para desplegar: recompilar y arrancar el backend (aplica la migración), configurar las 5 variables de Google en el `.env` del VPS y registrar el redirect de producción en Google Cloud.

### Punto 32 — Fix pantalla en blanco por Service Worker + ErrorBoundary (14/09) ✅ (lint + build OK frontend; `sw.js` verificado en `dist/`)

> **Resumen**: en producción la app se quedaba **en blanco** de forma intermitente. Causa raíz: el handler `fetch` del service worker (`public/sw.js`) devolvía `index.html` como fallback para **cualquier** recurso estático que fallara (incluidos `.js`/`.css`). Tras un deploy, el `index.html` cacheado referenciaba chunks con hash ya eliminados → la petición del `.js` fallaba → el SW respondía con HTML → el navegador intentaba ejecutar HTML como JavaScript → React nunca montaba. Como el SW quedaba instalado, el problema persistía hasta limpiar datos del sitio.

#### Cambios
- **`project/public/sw.js` reescrito**: se **eliminó por completo el handler `fetch`/de caché**. El CRM es *online-first* (los datos viven en la BD/API), así que el caché del app-shell no aportaba valor y era el 100% del problema. El SW ahora solo: `install` → `skipWaiting()`; `activate` → borra **todas** las cachés antiguas y `clients.claim()` (auto-repara clientes rotos); y los handlers `push`/`notificationclick`/`notificationclose` (sin cambios, Web Push intacto). Sin `respondWith`, es imposible responder con contenido equivocado.
- **Nuevo `project/src/components/ErrorBoundary.tsx`**: ErrorBoundary de React con botón **"Reparar y recargar"** que desregistra los service workers (`navigator.serviceWorker.getRegistrations()` → `unregister()`) y borra todas las cachés (`caches.keys()` → `delete()`) antes de recargar, además de "Solo recargar". Evita la pantalla en blanco sin mensaje.
- **`project/src/main.tsx`**: `<App />` envuelto en `<ErrorBoundary>`.

#### Deploy / operación
- Subir el `dist/` nuevo (incluye el `sw.js` corregido). Los clientes rotos se **auto-reparan**: al abrir, el navegador descarga el SW nuevo, que purga las cachés viejas; a la siguiente recarga la app vuelve a funcionar.
- En el VPS, servir `sw.js` con `Cache-Control: no-cache` para que las actualizaciones del SW lleguen rápido.

#### ⚠ Notas / deuda
- Se perdió el (poco útil) caché offline del app-shell: sin red la app ya no muestra el shell. Para el CRM (online-first) no aporta; si algún día se necesita modo offline real, migrar a `vite-plugin-pwa`/Workbox (que versiona el precache con hashes y hace el fallback de navegación correcto).
- `tsc --noEmit -p tsconfig.app.json` reporta errores **pre-existentes** en `src/utils/pedidos.ts` (no relacionados con este cambio); el script `build` del proyecto solo corre `vite build`, por lo que no bloquean el despliegue.

### Punto 33 — Fix de tipos en `utils/pedidos.ts` + `currentUser.rol` (14/09) ✅ (tsc de esos archivos limpio; lint + build OK)

> **Resumen**: `tsc --noEmit` reportaba 5 errores en `src/utils/pedidos.ts` (y 1 relacionado en `types/index.ts`). Se corrigieron sin cambios de runtime (solo tipos), bajando el total de errores de `tsc` de 48 a 19 (los 19 restantes son pre-existentes y ajenos: `Calendario.tsx`, `lib/biometric.ts`, `lib/push.ts`, `Analitica*`, recharts, etc.).

#### Cambios
- **`types/index.ts`**: `Pedido.transporte_detalle?: Transporte` → `Transporte | Partial<Transporte>`. Esto corrige el error TS2430 (`PedidoData` incorrectly extends `Pedido`, que redeclara el campo como `Partial<Transporte>`) y los dos TS2322 de `utils/pedidos.ts` (líneas 77 y 110) al pasar `pedidoData: Partial<Pedido>`.
- **`context/types.ts`**: `AuthContextType.currentUser` pasa de `User | null | undefined` a `(User & { rol?: "vendedor" | "admin"; supabase_id?: string }) | null | undefined`. En runtime `currentUser` es el perfil de `vendedores` (trae `rol`/`supabase_id`), no el `User` crudo de Supabase; el tipo ahora refleja eso y elimina los TS2551 de `currentUser.rol` en todo el frontend. **No se usó `user_metadata.rol`** a propósito (el rol autoritativo es el de la tabla, no el claim del JWT).
- **`utils/pedidos.ts`**: el parámetro `currentUser` de `abrirGmail` (tipo inline `User`) se amplió con `& { rol?: "vendedor" | "admin" }` (esa función es legacy/sin uso, pero el tipo estaba mal).
- **Modales con `currentUser = vendedor` (prop)**: se amplió el tipo de la prop `vendedor` con `& { rol?: "vendedor" | "admin" }` en `PedidosModal.tsx`, `PedidosDetailModal.tsx`, `ClienteDetalleModal.tsx` y `DashboarVendedorModal.tsx` (misma causa: la prop se tipaba como `User` sin `rol`).

#### Verificación
- `npx tsc --noEmit -p tsconfig.app.json`: **0 errores en `src/utils/pedidos.ts` y `src/types/index.ts`** y **0 errores de `Property 'rol'`** en todo el frontend.
- `npm run lint` 0 errores (solo 1 warning pre-existente en `ChatLista.tsx`) y `npm run build` OK.
- ⚠ Los 19 errores restantes de `tsc` son pre-existentes y ajenos a este arreglo; el `build` no los bloquea porque solo corre `vite build`.

### Punto 34 — Limpieza total de errores de `tsc` + warning de lint (14/09) ✅ (`tsc` 0 errores, `lint` 0 problemas, `build` OK)

> **Resumen**: se eliminaron los **19 errores pre-existentes** que quedaban tras el Punto 33, dejando `npx tsc --noEmit -p tsconfig.app.json` en **0 errores** y `npm run lint` en **0 problemas** (se quitó también el único warning). Solo cambios de tipos/robustez, sin cambios de comportamiento.

#### Fixes
- **`lib/biometric.ts` y `lib/push.ts`** (7 errores): `Uint8Array` se infiere como `Uint8Array<ArrayBufferLike>`, que ya no es asignable a `BufferSource` (TS 5.7+ exige `ArrayBuffer`). Se tipó el retorno de `base64UrlToUint8Array` / `urlBase64ToUint8Array` como `Uint8Array<ArrayBuffer>` y se casteó `pubKeyCredParams as PublicKeyCredentialParameters[]`.
- **`pages/analitica/Analitica.tsx` y `AnaliticaModal.tsx`** (2): `m.clientes` es `number | undefined` → `(m.clientes ?? 0) > 0`.
- **`pages/dashboard/DashboardVendedor.tsx`** (1): el `formatter` del `<Tooltip>` de recharts se tipó `(value)` (sin `: number`) y se usa `Number(value).toLocaleString(...)`, que satisface el tipo `Formatter` de recharts.
- **`components/forms/ActividadDetalleModal.tsx`** (1): se quitó la comparación muerta `estado === "resuelto"` (el estado solo es `programada|completada|cancelada|pendiente`; "resuelto" es de tickets).
- **`pages/reuniones/Calendario.tsx`** (8): el componente DnD ahora se instancia con el genérico del evento: `withDragAndDrop<CalendarioEvento>(Calendar)`, lo que alinea `events`, `components`, `onSelectEvent`, `onEventDrop` y `onEventResize` (antes el evento se tipaba como `object`). El `resource` se castea a `ReunionCalendario` (el backend sí devuelve `fecha_creacion`/`fecha_actualizacion`).
- **`pages/chat/ChatLista.tsx`** (1 warning): `conversacionesFiltradas` se envolvió en `React.useMemo(..., [conversaciones, search])` para estabilizar la dependencia de `gruposPorVendedor`.

#### Verificación
- `npx tsc --noEmit -p tsconfig.app.json` → **exit 0 (0 errores)**.
- `npm run lint` → **0 problemas**.
- `npm run build` → OK (solo warnings de tamaño de chunk, pre-existentes).

### Punto 37 — Respaldo diario (DB + evidencias) a Supabase Storage + correo (18/09) ✅ (build/lint/typecheck OK backend; probado end-to-end en dev)

> **Resumen**: nuevo respaldo automático diario que corre dentro del worker `crm-clean`. Cada día a las **03:30** hace `pg_dump -Fc` de la DB y lo sube al bucket privado `backups` de Supabase, lo **adjunta por correo** a `MAINTENANCE_EMAIL` (Resend) y hace un **espejo incremental** de las evidencias de pedidos a `backups/evidencias/`. Retención de dumps: **7 diarios + 4 semanales**. Sin cifrado (decisión del usuario). Diseñado para no depender de la limpieza: corre siempre (aunque no haya filas que borrar).

#### Contexto / por qué
- La DB es diminuta (~7 MB; dump ~266 KB) y el folder de evidencias ~132 MB acotado por la limpieza.
- El `pg_dump` de `worker/limpiezaDb.ts` era **local** (mismo disco) y **solo se generaba cuando había filas que borrar** → no servía como política de respaldo.
- El backup cubre los archivos (evidencias) que el dump de la DB NO incluye (solo guarda las filas de `pedido_evidencias`).

#### Backend
- **Nuevo `services/backupServices.ts`** → `ejecutarBackup()`:
  1. Sale si `BACKUP_ENABLED === 'false'` o si Supabase no está configurado.
  2. Asegura el bucket (`getBucket` → `createBucket` privado si falta).
  3. `pg_dump -Fc` a un temporal (`os.tmpdir()`), sube a `backups/db/sumichem-YYYY-MM-DD.dump` (`upsert`).
  4. Domingos: además `backups/db/sumichem-weekly-YYYY-WNN.dump`.
  5. Correo con el dump adjunto (`enviarCorreoMantenimiento`, ya existente; remitente `mantenimiento@RESEND_DOMAIN`).
  6. Retención: lista `db/`, conserva los N diarios + M semanales más recientes y borra el resto (lotes de 100).
  7. **Espejo** de evidencias: lista recursiva local + remota, sube nuevos/cambiados (nombre+tamaño) y borra remotos que ya no están en local. **Guarda**: si el local queda vacío con remotos existentes, aborta el borrado (evita que un fallo de montaje/disco borre el backup).
  8. Cada sección con try/catch; un fallo no tumba las demás. Devuelve un resumen.
- **`worker/clean.ts`**: nuevo `cron.schedule(BACKUP_CRON || '30 3 * * *')` que llama `ejecutarBackup()`. Soporte `--backup-once` (ejecuta y sale) para pruebas: `node build/worker/clean.js --backup-once` (o `npm run backup`).
- **`config/supabaseConfig.ts`**: `getSupabaseClient` ahora es exportado.
- **Nuevo `src/scripts/restoreBackup.ts`** (compila a `build/scripts/restoreBackup.js`): CLI de restore (`--list`, `[YYYY-MM-DD]`, `--yes`, `--no-evidencias`).
- **`package.json`**: scripts `backup` y `restore`.

#### Env nuevas (`.env` + `.env.example`)
`BACKUP_ENABLED=true`, `BACKUP_CRON=30 3 * * *`, `BACKUP_TZ=UTC`, `BACKUP_BUCKET=backups`, `BACKUP_TO=` (vacío → `MAINTENANCE_EMAIL`), `BACKUP_DB_RETENTION_DAILY=7`, `BACKUP_DB_RETENTION_WEEKLY=4`, `BACKUP_EVIDENCIAS=true`.
⚠ `BACKUP_BUCKET` NO debe ser el bucket de evidencias: `crm-clean` lo purga a los `CLEANUP_DAYS`.

#### Cómo probar / verificado en dev (18/09)
- `node build/worker/clean.js --backup-once` → subió `db/sumichem-2026-09-18.dump` (266202 bytes), envió el correo y espejó 9 evidencias. Verificado en Supabase (bucket `backups`): `db/` + `evidencias/`.
- `node build/scripts/restoreBackup.js --list` → lista el dump disponible.

#### Restore (procedimiento)
Desde `backend/` en el VPS:
```bash
node build/scripts/restoreBackup.js --list              # ver dumps disponibles
node build/scripts/restoreBackup.js 2026-09-18 --yes    # restaura DB + evidencias
# o solo la DB:  node build/scripts/restoreBackup.js 2026-09-18 --yes --no-evidencias
pm2 restart crm-server
```
Equivalente manual (si el script no está disponible): descargar el `.dump` del bucket `backups/db/`, luego
`pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" sumichem-YYYY-MM-DD.dump`
y copiar `backups/evidencias/` a `EVIDENCIA_UPLOAD_PATH`. ⚠ Un backup no probado no es backup: conviene hacer un restore de prueba.

#### ⚠ Notas / deuda
- El backup corre dentro de `crm-clean`: si ese worker se cae, no hay backup ni limpieza (el correo diario sirve de alarma).
- El espejo borra en Supabase lo que ya no está en local (decisión del usuario); la guarda evita el borrado si el folder local queda vacío.
- Sin cifrado: el dump va a un bucket privado y al correo.
- Requiere `pg_dump`/`pg_restore` en el PATH del VPS (ya instalados).
- Los `BACKUP_*` tienen defaults, así que funciona sin añadirlos al `.env` del VPS; `RESEND_API_KEY` y `MAINTENANCE_EMAIL` ya estaban.
- Al desplegar, el espejo borrará de `backups/evidencias/` los archivos de dev que subió la prueba (no existen en el folder local del servidor) y subirá los reales.
- Deploy: `.\deploy.ps1` (no requiere cambios; `crm-clean` ya está en `$Pm2Workers`).

### Punto 38 — Un lead ya atendido (`contactado`) deja de reasignarse por SLA (22/09) ✅ (build/lint/typecheck OK backend)

> **Resumen**: al tocar "Atender por WhatsApp" el lead pasa a `contactado` (atendido), pero el worker SLA seguía vigilándolo y lo reasignaba a las 12h sin actividad. Ese botón **no reasigna**; la reasignación la hacía `getLeadsSLAVencido`, que incluía `contactado` en los estados elegibles. Se quitó `contactado`: en cuanto un vendedor atiende un lead, deja de ser candidato a reasignación por SLA. Solo se reasignan los que siguen `asignado` (nunca atendidos) o `reasignado`.

#### Cambios (solo backend, sin migración)
- **`repositories/leadsRepository.ts` → `getLeadsSLAVencido`**: estados elegibles pasan de `['asignado', 'contactado', 'reasignado']` a `['asignado', 'reasignado']` (+ comentario explicando que `contactado` queda excluido a propósito).
- **`repositories/leadsRepository.ts` → `getLeadsPorVencerSLA`** (código muerto): alineado a `['asignado', 'reasignado']` por consistencia.

#### Decisiones / efectos
- Los **conteos de carga** de `asignarLeadAutomatico` y `procesarSLAVencidos` **se mantienen** con `contactado`: un lead atendido sigue contando como trabajo activo del vendedor para el reparto de nuevos leads.
- Un lead `contactado` ya no se reasigna aunque el vendedor lo abandone; solo sale del flujo si se **convierte** o se marca **perdido**.
- `contactarLeadService` no se tocó: sigue marcando `contactado` la primera vez. El early-return para `contactado`/`calificado` ya no afecta al SLA (ese estado quedó fuera del monitor).

#### Verificación
- `npm run build`, `npm run typecheck` y `npm run lint` en `backend/` → OK (0 errores).
- Deploy: recompilar/desplegar el backend (`npm run build`). No requiere migración.

### Punto 39 — Origen por palabras clave + campañas publicitarias por palabra clave (22/09) ✅ (build/lint/typecheck OK backend y frontend; migración pendiente de aplicar en dev)

> **Resumen**: al crearse un lead **por WhatsApp** (primer mensaje) se detecta el **origen real** y la **palabra clave de campaña**. Origen (prioridad Instagram > Web > Desconocido): contiene "instagram" → `instagram`; si no, contiene "https"/"www"/"web" (esta última con límite de palabra) → `web`; si no → **`desconocido`** (valor nuevo del enum). La **palabra clave** se busca entre las campañas activas configuradas por el admin y se guarda en `leads.palabra_clave`. El dashboard de marketing (`/marketing`) tiene una sección de **campañas publicitarias** (alta/edición/activar/eliminar), **cuadros contadores por palabra clave** y un **gráfico de barras "Leads por Palabra Clave"**.

#### Decisiones (confirmadas con el usuario)
- Config en **tabla dedicada `campanas`** (no jsonb en menu_bienvenida).
- Prioridad `Instagram > Web > Desconocido`.
- Detección **solo en WhatsApp entrante** (web/Instagram ya llegan con origen fijo).
- Se evalúa **solo en el primer mensaje** del lead (al crearse), nunca se sobrescribe.
- `whatsapp` queda como valor legacy para datos históricos; los leads nuevos de WhatsApp pasan a `instagram`/`web`/`desconocido`.

#### Backend
- **Migración** `1787524220000-CampanasKeywordsSchema.ts` (idempotente): agrega `'desconocido'` a `leads_origen_enum` (check en `pg_enum`), `leads.palabra_clave varchar(255)` e índice, y crea la tabla `campanas` (`id`, `palabra_clave` UNIQUE, `descripcion`, `activa`, fechas) + índice. ⚠ **Aplicar en dev** compilando (`npm run build`) y arrancando el backend una vez.
- **Entidad** `Campana.ts`; registrada en `dataBaseConfig.ts`. `Lead.ts`: `OrigenLeadEnum.DESCONOCIDO` + columna `palabra_clave`.
- **Módulo `/campanas`** (routes→controller→service→repository): `GET /campanas` (JWT), `POST/PUT/DELETE /campanas/:id` (solo admin con `esAdmin`). Valida palabra no vacía y unicidad.
- **Util** `utils/deteccionCampanas.ts`: `normalizarTexto` (minúsculas + sin tildes), `detectarOrigenPorPalabras(texto)` y `detectarPalabraClave(texto, campanas)` (prioriza la palabra más larga).
- **Webhook** `services/whatsappWebhookServices.ts`: en la rama de **lead nuevo** calcula `origen` y `palabraClave` (cargando `getCampanas({activa:true})`) y los guarda en `createLead`. El resto del flujo (asistente, push, mensajes) no cambia.
- **Filtro** `palabra_clave` en `repositories/leadsRepository.getLeads` + `controllers/leadsControllers.getLeads` (query param).
- **Export** `utils/exportLeads.ts`: nueva columna "Palabra Clave".

#### Frontend
- **`types/index.ts`**: `OrigenLead` agrega `'desconocido'`; `Lead.palabra_clave`; nueva interfaz `Campana`.
- **`hooks/useApi.ts`**: `useCampanas`, `useCrearCampana`, `useActualizarCampana`, `useEliminarCampana` (query `["campanas"]`, invalidan al mutar); filtro `palabra_clave` en `useLeads`. Exportados.
- **`pages/marketing/MarketingDashboard.tsx`**: sección "Campañas publicitarias — Palabras clave" (agregar + editar con guardar por fila + toggle activa + eliminar), cuadros contadores "Leads por Campaña (Palabra clave)" (incluye "Sin palabra clave") y gráfico de barras "Leads por Palabra Clave". "Leads por Origen" ahora usa `ORIGEN_META` (Instagram/Web/WhatsApp/Desconocido con color propio).
- **`pages/leads/Leads.tsx`**: label `desconocido`, badge "Campaña: X" en tarjeta y tabla, y select de filtro "Todas las campañas" (poblado con `useCampanas`).

#### Cómo probar
- Aplicar la migración (compilar + arrancar backend). En `/marketing` crear una campaña (ej. `promo verano`).
- Simular `POST /webhook/whatsapp` con teléfono nuevo cuyo primer mensaje contenga la palabra clave → verificar `origen` y `palabra_clave` en `leads`; otro teléfono sin palabras → `origen = desconocido`.
- En `/leads` filtrar por campaña; en `/marketing` ver contadores y gráfico.

#### ⚠ Notas / deuda
- La detección es por **texto del mensaje**; aún no se leen los `referral` de Click-to-WhatsApp de Meta (mejora futura).
- `web` se detecta con límite de palabra para no capturar "webinar"; `https`/`www` son subcadena.
- Solo se evalúa al crear el lead: un lead existente que luego mencione una campaña no se re-atribuye.

### Punto 40 — CC/CCO manual al enviar correo a clientes (sin tabla de contactos) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: el modal "Nuevo mensaje" (`ComponerCorreoModal`) ahora tiene campos **CC** y **CCO** funcionales (antes solo eran etiquetas decorativas "C"/"CCO"). El vendedor escribe los correos a mano, separados por coma o punto y coma. Las copias se envían de verdad por **Gmail API** (`cc`/`bcc` del `MailComposer`) o por **Resend** (`cc`/`bcc`). **No se creó tabla de contactos ni migración**: decisión del usuario (todo manual).

#### Backend (3 archivos)
- **`controllers/correosControllers.ts`**: lee `cc` y `cco` del body y los pasa a `enviarCorreoCliente`.
- **`services/correosServices.ts`**: `EnviarCorreoParams` con `cc?`/`cco?`; helper `parsearDestinatarios(texto, etiqueta)` (separa por `,`/`;`, recorta, valida con `REGEX_EMAIL`, tope `LIMITE_COPIAS = 20` por campo; lanza `ApiError 400` con mensaje claro si hay correo inválido o se supera el tope). En la rama **Resend** agrega `cc`/`bcc` solo si hay destinatarios; en la rama **Gmail** pasa `cc`/`cco`.
- **`services/gmailServices.ts`**: `EnviarCorreoGmailParams` con `cc?: string[]`/`cco?: string[]`; agrega `cc`/`bcc` al `MailComposer` solo si hay destinatarios.

#### Frontend (2 archivos)
- **`hooks/useEnviarCorreo.ts`**: `EnviarCorreoArgs` con `cc?`/`cco?`; se hacen `append` al `FormData` solo si vienen con valor.
- **`components/forms/ComponerCorreoModal.tsx`**: filas **CC** ("correo1@x.com, correo2@y.com") y **CCO** ("Copia oculta (separa con comas)") debajo de "Para"; estado `cc`/`cco`; se envían en `handleEnviar` y se limpian tras el envío exitoso. Sin selector de contactos (manual).

#### Cómo probar
- En el detalle de un cliente → "Enviar Email" → escribir uno o varios correos en CC (y CCO) separados por comas → enviar.
- Verificar que las copias llegan y que en Gmail el correo queda en "Enviados". Probar un correo inválido en CC → el backend responde 400 con el mensaje.
- No requiere migración. Deploy: recompilar/reiniciar backend y subir `dist/` del frontend.

#### ⚠ Notas / deuda
- No existe **agenda de contactos** (se evaluó y se descartó): ella escribe los correos manualmente cada vez.
- El campo "Para" sigue fijo a `cliente.email`; solo se habilitaron CC/CCO.
- Límite de 20 destinatarios por campo (backend).

### Punto 41 — Inventario por lotes/almacenes + devoluciones + edición de pedidos ⏸️ (18/09, EN STANDBY hasta tener el Excel real)

> **Estado**: implementado y compilando (backend + frontend; `tsc`/`lint`/`build` OK) en la rama **`feature/inventario-lotes-almacenes-devoluciones`**, que vive en un **`git worktree`** aparte (`E:\Documentos\escritorio\sumichem\sumichem-inventario`). **NO se ha mergeado ni desplegado**: `main` y la BD de producción quedan intactos hasta tener el Excel con la columna `FECHA` y la información requerida. La migración `1787524219000-InventarioLotesSchema.ts` no existe en `main`, así que no se aplica.

> **Resumen**: el CRM pasa de un booleano de disponibilidad a **stock real por lotes y almacenes**. El inventario diario (Excel) ahora **solo registra entradas** (crea lotes); los pedidos **descuentan stock FIFO** por almacén al crearse, lo reponen al cancelarse y las **devoluciones** (total/parcial) reponen los kg y ajustan las ventas. Incluye **edición de pedidos pendientes**.

#### Modelo de datos
- **Enums nuevos**: `AlmacenEnum { globalca, wms }`, `MovimientoInventarioTipoEnum { entrada, reserva, salida, liberacion, devolucion, ajuste }`, `DevolucionTipoEnum { total, parcial }`. `EstadoPedidoEnum` agrega `devuelto` y `devuelto_parcial`.
- **Tablas nuevas** (`1787524219000-InventarioLotesSchema.ts`): `lotes` (producto_id, almacen, codigo_lote, **fecha_ingreso**, cantidad_inicial/actual; `UNIQUE(producto_id, almacen, codigo_lote)` + índice FIFO), `movimientos_inventario` (ledger auditable; `pedido_id ON DELETE SET NULL`), `devoluciones` (cabecera) y `devoluciones_detalle`.
- **Columnas**: `productos_pedido.almacen` y `productos_pedido.cantidad_devuelta`; `pedidos.total_devuelto`.
- `productos.disponible` ahora es **derivado** del stock real (suma de lotes), no del Excel.

#### Flujos
- **Entrada (Excel)** — `POST /productos/excel` (solo admin): `utils/ingresosInventario.ts` parsea `CODIGO, DESCRIPCION, GLOBALCA, WMS, TOTAL, LOTE, FECHA`. Un lote por (producto, almacén, código); **el lote nunca se reutiliza** (duplicado = reportado, no se crea). Si el código no existe, **crea el producto** (`nombre=DESCRIPCION`, `descripcion=CODIGO`, `unidad_medida='kg'`, `precio_base=0`). Reemplaza a `inventarioDisponibilidad.ts` (eliminado).
- **Crear pedido** — transacción: cada línea lleva `almacen`; consume FIFO (`fecha_ingreso ASC`) y crea movimientos `RESERVA`. Stock insuficiente → 400.
- **Confirmar** (`procesado`): movimientos `RESERVA` → `SALIDA`.
- **Cancelar/eliminar**: `restaurarStockPedido()` repone el neto y borra.
- **Editar** — `PUT /pedidos/:id/editar` (solo `pendiente`, admin o dueño): repone lo reservado y reconsume las líneas nuevas.
- **Devolución** — `POST /pedidos/:id/devoluciones`: valida kg pendientes por línea, repone a **los lotes originales** (movimientos `SALIDA`), actualiza `cantidad_devuelta`/`total_devuelto` y pasa a `devuelto`/`devuelto_parcial`. `GET` devuelve el historial. Push `pedido_devuelto`.

#### Ventas netas (Fase 5)
- Helpers `esPedidoVenta(p)` (`procesado` | `devuelto_parcial`) y `montoNetoPedido(p)` (`total - total_devuelto`) en `utils/pedidos.ts`.
- Actualizados: `utils/panelAdmin.ts`, `utils/ventas.ts`, `hooks/useVentas.ts`, `components/ui/ProyeccionVentas.tsx`, `pages/dashboard/DashboardAdmin.tsx`, `backend/utils/exportClientes.ts` y `backend/worker/limpiezaDb.ts` (purga también `devuelto`/`devuelto_parcial`).

#### Cómo activar (cuando llegue el Excel)
1. Respaldo de BD (worker Punto 37) y respaldar la base actual.
2. En el worktree: `npm run build` (backend) y `npx vite build`/`npm run build` (frontend); arrancar el backend una vez para aplicar la migración.
3. Subir el Excel con la columna `FECHA` (cabecera `CODIGO, DESCRIPCION, GLOBALCA, WMS, TOTAL, LOTE, FECHA`).
4. Probar flujo completo y, al aprobar, `git merge` a `main` y `.\deploy.ps1`.

#### ⚠ Notas / deuda
- El parser asume columnas en el orden estándar si no hay encabezado; si cambia el layout, recalibrar en `utils/ingresosInventario.ts`.
- Los pedidos legacy (creados antes de esta feature) no tienen `almacen` en sus líneas; no se pueden editar/devolver hasta ese punto.
- `deploy.ps1` **no está versionado** (línea 44 del `.gitignore`): se le añadió una **guarda de rama** local (aborta si no estás en `main`, salvo `-AllowBranch`) para no publicar el feature por accidente. El worktree no lo incluye.
- La primera carga del Excel inicializa los lotes existentes; a partir de ahí el Excel solo debe traer **mercancía nueva**.

### Punto 42 — Logística: vencimiento de lote, kardex/ajustes e instrumentos retornables ⏸️ (19/09, EN STANDBY)

> **Estado**: implementado y verificado en compilación (backend + frontend; `tsc`/`lint`/`build` OK) en la misma rama `feature/inventario-lotes-almacenes-devoluciones` (worktree aparte). **No mergeado ni desplegado.** Se probó el arranque del backend contra un **clon de la BD local** (`crm_local_test`), aplicando las migraciones nuevas.

> **Resumen**: (1) los lotes ahora tienen **fecha de vencimiento** (Excel + edición manual); (2) hay **kardex** de inventario y **ajustes manuales** con motivo categorizado; (3) se añadió el manejo de **instrumentos retornables** (paletas, tambores, baritanques, carboyas) con **4 estados + dañado**, control por **tipo y almacén**, y una sección **Logística** que centraliza panel de alertas, productos (lista/tarjetas + modal), kardex e instrumentos.

#### Vencimiento de lote
- `lotes.fecha_vencimiento` (date, nullable), migración `1787524223000-LoteVencimientoSchema.ts`.
- El parser del Excel lee la columna `VENCIMIENTO` (fallback posición 8) además de `FECHA`. Editable con `PUT /inventario/lotes/:id/vencimiento` (admin).
- El consumo sigue **FIFO por `fecha_ingreso`**; el vencimiento es informativo y se resalta en la UI (vencido/por vencer). Un ajuste puede justificar un lote vencido.

#### Kardex + ajustes manuales
- `MotivoAjusteEnum { conteo_fisico, merma, dano, vencimiento, correccion, otro }`; se agregaron `ajuste_positivo`/`ajuste_negativo` a `movimiento_inventario_tipo_enum` y `movimientos_inventario.motivo_categoria`. Migración `1787524221000-AjusteInventarioSchema.ts`.
- `POST /inventario/ajustes` (admin): ajuste **siempre sobre un lote existente** (entrada/salida) con motivo + nota. `GET /inventario/kardex` y `GET /inventario/lotes`.

#### Instrumentos retornables
- Tablas `tipos_instrumento` (catálogo configurable, seed Paleta/Tambor/Baritanque/Carboya), `instrumento_stock` por `(tipo, almacén)` (`cantidad_total`/`cantidad_disponible`), `movimientos_instrumento` (kardex) y `pedido_instrumentos` (línea con contadores por estado). Migración `1787524222000-InstrumentosSchema.ts`.
- **Estados**: `en_almacen`, `en_transito`, `en_cliente` (con el cliente), `donado` y `danado` (terminales, no vuelven al conteo).
- Flujo: al **crear** el pedido los instrumentos pasan de almacén a `en_transito` (movimiento `prestamo`); el paso a `en_cliente` es **manual** desde el detalle/Logística (`entregar`); devolución → `en_almacen`; **donado/dañado** desde cliente o almacén. Cancelar/editar el pedido libera y reconsume.
- **El almacén del instrumento lo elige el usuario** en el formulario de pedido (GLOBALCA o WMS), independientemente de los almacenes de las líneas de producto. `SelectInstrumentos` exige la selección del almacén, muestra el disponible de ese almacén y **avisa/bloquea si no hay instrumentos disponibles** en el almacén elegido.
- Endpoints en `routes/instrumentosRoutes.ts` (`/instrumentos/*` y `/pedidos/:id/instrumentos*`), admin para catálogo/movimientos.
- **Lista de clientes con cantidad** de instrumentos: `GET /instrumentos/clientes`.

#### Sección Logística (admin, `/logistica`)
- **Panel**: lotes vencidos/por vencer, pedidos en tránsito y resumen de instrumentos.
- **Productos**: vista **lista/tarjetas**, con **modal** de lotes (vencimiento editable) y **ajuste manual**.
- **Kardex**: historial de movimientos con filtro por producto.
- **Instrumentos**: existencias por tipo/almacén, clientes con cantidades, entradas/bajas/ajustes y kardex.
- Enlace "Logística" en el sidebar admin (`constants/menuSidebar.ts`).

#### Bug corregido
- El seed de `tipos_instrumento` fallaba en Postgres por inferencia de tipo del parámetro (`$1` usado en columnas varchar y en `NOT EXISTS`). Fix: castear `$1::varchar` en ambos usos.

#### Clon de la BD local para pruebas (hecho)
- Se clonó `crm_local` → **`crm_local_test`** con `pg_dump -Fc` + `pg_restore` (sin tocar la original).
- En el worktree se crearon `backend/.env` y `project/.env` (copiados del proyecto, **ignorados por git**) apuntando `DATABASE_URL` a `crm_local_test`.
- Al arrancar el backend del worktree, se aplicaron las 4 migraciones del feature sobre el clon; `SELECT nombre FROM tipos_instrumento` devuelve los 4 tipos. El servidor responde en `:3000`.

#### Cómo activar (cuando llegue el Excel)
1. Respaldo de BD y confirmar el Excel con cabecera `CODIGO, DESCRIPCION, GLOBALCA, WMS, TOTAL, LOTE, FECHA, VENCIMIENTO`.
2. `npm run build` (backend) y `npm run build` (frontend); arrancar el backend una vez para aplicar las migraciones.
3. Cargar el Excel (entradas), cargar el conteo inicial de instrumentos en **Logística → Instrumentos → Entrada**.
4. Probar flujo completo; al aprobar, `git merge` a `main` y `.\deploy.ps1`.

#### ⚠ Notas / deuda
- Los pedidos legacy no tienen `almacen` en sus líneas ni instrumentos; no se pueden editar/devolver hasta ese punto.
- El paso `en_transito → en_cliente` es manual (decisión del usuario).
- La sección Logística es solo para admin.
- **Merge con `main` (26/09)**: la rama se actualizó con `main` (campañas/palabras clave, CC/CCO, chat solo admin, etc.). Como `main` creó `1787524220000-CampanasKeywordsSchema.ts`, la migración de vencimiento se renombró de `1787524220000-LoteVencimientoSchema.ts` a **`1787524223000-LoteVencimientoSchema.ts`** (clase y `name` incluidos) para evitar colisión de timestamp. Sigue en STANDBY: no se ha mergeado a `main` ni desplegado.
### Procedimiento de activación a producción — Feature Inventario (lotes/almacenes/devoluciones) ⏸️

> Camino para llevar esta rama (`feature/inventario-lotes-almacenes-devoluciones`) a producción el día que se decida. **Orden estricto: esquema → datos (Excel) → correcciones.** Commits de esta sesión en la rama: `a7aff04` (catálogo completo + nombres desde el Excel) y `2808b24` (crear producto con unidad/disponible/stock inicial).

**Fase 0 — Verificar producción (solo lectura).** Correr la reconciliación contra la BD de producción (`45.148.29.252/crmdb`) para confirmar duplicados y nombres → `Reconciliacion_Produccion.xlsx`. Con eso se ajusta el mapeo de fusión (puede diferir de la BD de prueba).

**Fase 1 — Scripts versionados.** En `backend/src/scripts/` (compilan a `build/scripts/`):
- `fusionarDuplicados.ts` (idempotente; `--dry-run` por defecto, `--apply` ejecuta) leyendo `mapeosDuplicados.json`.
- `aplicarNombres.ts` (opcional, excepciones "revisar").
Commit en la rama.

**Fase 2 — Respaldo.** `pg_dump -Fc` de producción (o el backup diario del Punto 37).

**Fase 3 — Deploy.** En el worktree principal (`main`), que es donde vive `deploy.ps1`:
1. `git merge feature/inventario-lotes-almacenes-devoluciones` (resolver conflictos).
2. `.\deploy.ps1` → build y reinicio de `crm-server`; las migraciones se aplican solas (`migrationsRun`) y crean `lotes`, `movimientos_inventario`, `devoluciones`, `devoluciones_detalle`, instrumentos, etc.

**Fase 4 — Cargar inventario.** En la app (producción) como admin: `Excel de Productos` → subir el Excel. Crea lotes, crea los productos faltantes y actualiza `nombre` de códigos con un solo producto.

**Fase 5 — Fusionar duplicados.** En el VPS: `node build/scripts/fusionarDuplicados.js --apply`.

**Fase 6 — Verificar.** 0 códigos duplicados, pedidos/líneas intactos, total kg correcto, `disponible` recalculado.

**⚠ Advertencias**
- La subida renombra **todos** los códigos de un solo producto (no respeta las excepciones "revisar" hechas a mano); si se quieren conservar, corregirlas aparte.
- Activar la feature cambia el flujo de pedidos: consumen **stock FIFO** y exigen **almacén** por línea; se habilitan devoluciones e instrumentos en Logística.
- `deploy.ps1` no está versionado y solo existe en el worktree `main`; tiene guarda de rama (aborta si no estás en `main`).

### Punto 43 — Fix preferencias de notificación por usuario + errores push (401/400/403) + 500 de tickets ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: se corrigieron 3 fallos detectados en producción.
> (A) **Las preferencias de notificación se contaminaban entre usuarios** en equipos compartidos (PWA/PC de oficina): al iniciar sesión otro usuario veía/copiaba la config del anterior. El backend siempre fue correcto (filtra por `vendedor_id`); el problema era el **frontend**, que no aislaba la caché ni el estado local por usuario.
> (B) Los logs de PM2 mostraban `❌ Error enviando push: 401/400/403` de forma recurrente: **suscripciones muertas** (clave VAPID rotada/desalineada o keys vacías) que nunca se limpiaban (solo se borraban en 404/410).
> (C) `GET /tickets/:id` devolvía **500 "No hay tickets disponibles"** cuando un vendedor no tenía tickets (el frontend espera un array).

#### (A) Preferencias por usuario
- **`project/src/hooks/useNotificacionesPush.ts`**: `usePreferenciasNotificacion` ahora usa `queryKey: ["push","preferencias", userId]` (`currentUser.supabase_id`/`session.user.id`) y `enabled: !!userId`. Antes la key era global.
- **`project/src/context/AuthProvider.tsx`** (`signOut`): `queryClient.removeQueries({ queryKey: ["push","preferencias"] })` (antes la caché sobrevivía al cambio de cuenta).
- **`project/src/pages/configuracion/Configuracion.tsx`**: nuevo efecto (antes del de sincronización) que resetea `prefsLocales`/`prefsLocalesRef` a `{}` cuando cambia el id del usuario; el efecto de sync rellena desde las preferencias frescas de la cuenta actual.
- **`backend/src/repositories/preferenciasNotificacionRepository.ts`**: guardas `if (!vendedorDbId) return []` en `obtenerPreferenciasRepository` y `upsertPreferenciasRepository`; `obtenerPreferenciasDeVendedoresRepository` filtra ids nulos. (Evita el footgun de TypeORM: un `where` con `undefined` abarcaría TODOS los usuarios; el controller ya devolvía 401.)

#### (B) Errores push 401/400/403 — auto-curación y limpieza
- **`backend/src/services/pushServices.ts`**:
  - `enviarASuscripcion` devuelve `ResultadoEnvio { ok, endpoint, statusCode, borrar, vapid }`; ahora trata **404/410/401/403/400** como suscripción inservible (antes solo 404/410).
  - `procesarResultados` cuenta los envíos y **elimina** las suscripciones inservibles, con **salvaguarda**: si el par VAPID del servidor es inválido, NO borra las que fallaron por 401/403 (evita vaciar la tabla por mala configuración). Log con `statusCode` + host del endpoint.
  - **Auto-chequeo del par VAPID al arrancar** (`verificarParVapid`): deriva la pública desde `VAPID_PRIVATE_KEY` (ECDH P-256, `createECDH('prime256v1')`, atajo `scripts/generarVapid.js`) y la compara con `VAPID_PUBLIC_KEY`; log ✅/❌. **Verificado con las llaves locales: par válido.**
- **`project/src/lib/push.ts`**:
  - Nuevo `suscripcionConClaveActual(sub, vapidKey)`: compara `sub.options.applicationServerKey` con `VITE_VAPID_PUBLIC_KEY`.
  - `suscribirPush` y `sincronizarSuscripcionExistente`: si la suscripción existente se creó con **otra** clave VAPID → `unsubscribe()` y **re-suscribir** con la actual (auto-curación tras rotar llaves).
  - `guardarSuscripcionEnBackend`: **rechaza** suscripciones con `p256dh`/`auth` vacíos (causa de los 400).
- **`backend/src/controllers/pushControllers.ts`**: ya validaba `endpoint`/`p256dh`/`auth` (400) — sin cambios.

#### (C) Tickets 500
- **`backend/src/controllers/ticketsControllers.ts`**: `getTickets` y `getTicketsByVendedor` devuelven **200 `[]`** en vez de lanzar `ApiError('No hay tickets disponibles', 500)`.

#### Cómo probar
- **Preferencias**: en el mismo navegador, usuario A cambia toggles → logout → usuario B entra en `/configuracion` → B ve **sus** valores y al togglear NO copia los de A.
- **Push**: arrancar el backend y ver el log `✅ VAPID: par de claves válido.`; los envíos con 401/400/403 limpian la suscripción (salvo par VAPID inválido) y dejan de repetirse. El frontend re-suscribe solo si detecta clave distinta.
- **Tickets**: `GET /tickets/:id` de un vendedor sin tickets → **200 `[]`** (sin 500).

#### ⚠ Notas / deuda
- **Diagnóstico pendiente en el VPS (operativo)**: si los 401/403 persisten, revisar que el `.env` del backend tenga un **par VAPID válido** y que su pública coincida con la del build del frontend (`VITE_VAPID_PUBLIC_KEY`). Si las llaves se rotaron: limpiar `push_suscripciones` y que los usuarios reactiven (el auto-heal del frontend también lo resuelve).
- El chequeo VAPID solo detecta pública/privada desalineadas; no valida contra las suscripciones ya guardadas (la entidad `PushSuscripcion` no almacena la clave usada).
- Para **deploy**: recompilar/reiniciar el backend (`npm run build` + `pm2 restart crm-server`) y subir el `dist/` del frontend. Sin migraciones.

### Punto 44 — Catálogo completo, nombres desde el Excel, fusión de duplicados y Crear Producto con stock inicial ✅ (29/09, en la rama `feature/inventario-lotes-almacenes-devoluciones`)

> **Resumen**: se cargó el inventario real (`INVENTARIO 25-09 completo.xlsx`) en la BD de prueba, se completó el catálogo, se corrigieron nombres cruzados, se fusionaron los 7 códigos duplicados (sin afectar pedidos) y se completó la página **Crear Producto** con unidad, disponible y stock inicial. **No desplegado a producción** (ver "Procedimiento de activación a producción").

**Commits:** `a7aff04` (catálogo + nombres), `2808b24` (Crear Producto + stock inicial).

#### Código
- `utils/ingresosInventario.ts`: acepta encabezado `NOMBRE` (alias `DESCRIPCION`) y ya no descarta filas sin lote/fecha/stock (sirven para dar de alta el catálogo).
- `services/inventarioServices.ts`: al subir, **actualiza `nombre` por código** (omite códigos con >1 producto) y reporta `nombresActualizados`/`nombresOmitidosPorDuplicado`; nueva `registrarLoteInicial()`.
- `services/productosServices.ts` + `controllers/productosControllers.ts`: `POST /productos` valida nombre/código y acepta `stock_inicial` (crea lote + movimiento `ENTRADA`).
- `hooks/useApi.ts` (`useCrearProducto`): acepta `stock_inicial` e invalida `["productos"]`/`["inventario"]`.
- `components/forms/AgregarProducto.tsx`: inputs Unidad de medida (KG), toggle Disponible y sección Stock inicial (almacén, cantidad, lote, fecha ingreso/vencimiento).
- `pages/productos/Productos.tsx`: encabezado del visor `NOMBRE`.

#### Datos (en `crm_local_test`)
- Carga del Excel: 258 filas → **124 productos creados** + **120 lotes**.
- **67 nombres corregidos** (excluyendo los 7 duplicados y los "revisar").
- **7 códigos duplicados fusionados** (MP10500, MP10750, MP10764, MP10803 dentro del código; ME10052→MP10836, MP10833→MP10880, MP10902→MP10780), reapuntando pedidos/lotes/movimientos.
- Estado final: **214 productos, 120 lotes, 120 movimientos, 206 pedidos, 258 líneas**, **0 códigos duplicados**, total **823.257,66 kg**.

#### Pendiente
- Productos "revisar" no-duplicados y basura (`ME10103`, `MP10570`, `MP10510`, `PRUEBA`, `S/L`, `S000013`…).
- Aplicar todo esto a producción (Fases 0–6 del procedimiento de activación).

#### Artefactos (no versionados)
`Reconciliacion_Productos.xlsx`, `INVENTARIO 25-09 completo (transformado).xlsx`.

### Punto 45 — Pase a produccion del Inventario + Logistica exclusiva de Omar + reconciliacion real (30/09-01/10) ✅

> **Resumen**: se desplego la rama de inventario a produccion con `deployInventario.ps1`, se cargo el inventario real y se reconciliaron TODOS los duplicados de produccion (categorias A y B). Logistica quedo exclusiva del admin principal (Omar).

**Deploy**
- `deployInventario.ps1` (**NO versionado**, en `.gitignore`): copia de `deploy.ps1` con guarda para `feature/inventario-lotes-almacenes-devoluciones`; incluye en `build/scripts/` los JSON `mapeosDuplicados.json`, `nombresExcepciones.json` y `recodificaciones.json`; despliega backend+frontend (migraciones al reiniciar).
- Respaldo manual previo: `pg_dump -Fc` en el VPS (`~/backups/crmdb-pre-inventario-20261001-012922.dump`, 693 KB) + copia local en `%TEMP%\opencode`. Rollback: `pg_restore --clean --if-exists` o los `build.bak-*/dist.bak-*` del servidor.
- Migraciones aplicadas en prod; ⚠ `ConfirmacionVendedorSchema` corre 2 veces (renombrada 19000→19250) pero es idempotente.

**Logistica exclusiva de Omar**
- `App.tsx`: `/logistica` envuelto en `<SoloOmarRoute>` (antes `ProtectedRoute requiredRole="admin"`).
- `menuSidebar.ts`: `obtenerLinksMenu` oculta `/logistica` a admins que no son Omar (mantiene su posicion en el menu).
- ⚠ Sin gating backend: los endpoints (`/inventario/*`, `/instrumentos/*`) los comparte el flujo de pedidos; gatearlos romperia la creacion de pedidos.

**Carga del inventario**
- `INVENTARIO 25-09 completo (transformado).xlsx` (unico con `FECHA`). Resultado: 232 productos, 120 lotes, 823.257,66 kg.

**Reconciliacion de duplicados (produccion real)**
- **Categoria A (fusion, 10 fusiones):** `fusionarDuplicados.ts` + `mapeosDuplicados.json`. 232→222 productos, stock intacto.
- **Categoria B (reubicar stock + fusionar legacy + renombrar):** `recodificarProductos.ts` extendido (`reubicaciones` con `mover_lotes_a`/`fusionar_en`/`nuevo_codigo`, y `renombrados`). 222→215 productos.
  - Eritorbato MP10750 (7.220,75) ← EDTA legacy; EDTA→MP10763. `SL`→MP10750.
  - EDTA-2Na MP10764 (47,70) ← ENVOPLAST (recodificado `MP10764X`, sin stock).
  - Metabisulfito MP10860 (14.425) ← MNDA; MNDA→MP10540.
  - PEAD 5502 ME10022 ← BAYSTAR 5505. Resina PET ME10052 ← SILICA→MP10836.
  - Lauril MP10261 ← LAVAPLATOS→MP90001. Hidroxido de Magnesio S/N-1 (1.324,75) ← stock del registro S/N; SILICATO→MP10833 Zeolita.
- Verificado: **0 codigos duplicados**, 120 lotes, **823.257,66 kg**, nombres = Excel.
- Commits: `ac1a04f`, `0d27ad6`, `0ef15ee`, `7bb4d73` (rama subida a `origin`).

**Pendiente / recomendado**
- **Merge de la rama a `main`** cuando se valide (para que el proximo deploy desde `main` no revierta el inventario).
- Productos "revisar"/basura (`PRUEBA`, `S/L`, `ME10103`, …) y codigos no listados en el Excel.

### Punto 46 — El Excel es la verdad: sincronizacion por lote + reset unico (01/10) ✅

> **Resumen**: la carga del inventario (`POST /productos/excel`, solo admin) dejo de ser "solo entradas": ahora el Excel es la **verdad de los lotes que lista**. Los lotes existentes se **actualizan** (cantidad/fechas), los nuevos se crean y los del producto que no aparecen en el Excel se **ponen en 0**. Los productos que no vienen en el Excel **no se tocan**. Ademas se hizo un **reset unico** de lotes/movimientos (se mantienen los productos) para arrancar con el nuevo documento.

**Nuevo comportamiento (`services/inventarioServices.ts` → `sincronizarInventarioDesdeExcel`)**
- Reemplaza a `registrarIngresosDesdeInventario`. Por cada producto presente: se crea si falta y se actualiza el `nombre`.
- Upsert por `(producto + almacen + codigo de lote)`:
  - lote nuevo con cantidad > 0 → **crear** (+ movimiento `ENTRADA`);
  - lote existente con cambios → **actualizar** `cantidad_inicial`, `cantidad_actual`, `fecha_ingreso`, `fecha_vencimiento` (+ movimiento `AJUSTE_POSITIVO`/`AJUSTE_NEGATIVO`, motivo `conteo_fisico`);
  - lote del producto que **no** viene en el Excel → `cantidad_actual = 0` (+ ajuste negativo).
- Producto **ausente** del Excel → sin cambios (sus lotes se conservan).
- `utils/ingresosInventario.ts`: el parser ahora devuelve **ambos almacenes** (aunque la cantidad sea 0) para poder cerrar lotes.
- `repositories/lotesRepository.ts`: `updateLoteDatos` (cantidad + fechas).
- `controllers/productosControllers.ts`: usa el servicio nuevo y devuelve `{ message, fileName, resumen }`.
- `components/forms/ExcelProductos.tsx`: toast con resumen (creados / actualizados / en cero / sin cambio).
- ⚠ **Sin reservas**: sobrescribe `cantidad_actual` "tal cual" el Excel. Si algun dia hay pedidos pendientes (stock reservado), habra que decidir si el Excel es fisico (respetar reservas) o ya disponible.

**Reset unico (`scripts/resetInventario.ts`)**
- Borra `movimientos_inventario` y `lotes`; **mantiene** `productos` y `pedidos`.
- Guarda: aborta si hay movimientos con `pedido_id` (salvo `--forzar`).
- Uso: `node build/scripts/resetInventario.js` (dry-run) / `--apply`.
- Ejecutado en produccion (01/10): 120 lotes + 122 movimientos eliminados → **215 productos, 0 lotes, 0 movimientos, 0 disponibles**. Queda listo para cargar el Excel nuevo.

**Commits**: `6e4f3b3` (rama subida a `origin`).

**Fix fechas (01/10)**: la columna `FECHA` del Excel venia como **formula** (ej. `VLOOKUP`) cuyo `result` es un `Date`; `parsearFechaExcel` lo convertia a texto (`String(Date)`) y no lo reconocia → devolvia `null` y los lotes se creaban sin fecha. Fix en `utils/ingresosInventario.ts`: `parsearFechaExcel` ahora desenvuelve `{formula, result}` y maneja `result` como `Date`/numero/texto (y `textoCelda` tambien resuelve `result` Date). Commit `9623c3d`. Se recargo `INVENTARIO CRM 30-09.xlsx` (116 filas, 122 lotes, **835.280,84 kg**); re-ejecutar la sincronizacion reporta `sinCambio: 232` → la BD coincide con el Excel en cantidad/fecha/vencimiento.

### Punto 47 — Pagina Productos en modo solo-lectura (01/10) ✅

> **Resumen**: la pagina `/productos` ya **no muestra el Excel**. Ahora reutiliza la misma vista de la pestaña "Productos" de Logistica, pero en **solo lectura** (cantidad por almacen, lotes y fechas; sin "Ajuste manual" ni edicion de vencimiento). Ademas, primero se listan los productos **con stock** y los que estan en **0 al final**.

- `pages/logistica/ProductosLogistica.tsx`: nuevo prop `readonly?: boolean` (oculta el boton "Ajuste manual", el editor de vencimiento y el `AjusteInventarioModal`). El listado se ordena: disponibles primero, luego por nombre.
- `pages/productos/Productos.tsx`: reescrito; ahora renderiza `<Layout title="Productos"><ProductosLogistica readonly /></Layout>`. Se elimino el visor del `inventario.xlsx` de Supabase (y `ExportExcel`).
- `App.tsx`: la ruta `/productos` usa `<Productos />` (antes `ExcelViewer`).
- **Logistica → Kardex**: se agrego un **buscador de texto** (producto, codigo, lote, tipo, almacen o motivo) junto al selector de producto.
- Commits: `17b1b8d` (rama subida a `origin`).

### Punto 48 — Nuevas descargas DB: Productos, Instrumentos y Kardex (03/10) ✅ (build/lint/typecheck OK backend y frontend)

> **Resumen**: el modulo **Descargas de Base de Datos** (`/descargas`) suma 3 exportables nuevos, siguiendo el mismo patron routes -> controller -> service -> util ExcelJS de los existentes. No hubo migracion ni cambios de entidades.

- **Productos** (`GET /descargas/productos`, `productos.xlsx`): `utils/exportProductos.ts` usa `getStockProductos()`; columnas Codigo (`descripcion`), Nombre, Unidad, Precio Base ($), Disponible (Si/No) y Stock GLOBALCA/WMS/Total. Ordena primero los que tienen stock y al final los que estan en 0.
- **Instrumentos** (`GET /descargas/instrumentos`, `instrumentos.xlsx`): `utils/exportInstrumentos.ts` usa `getStockInstrumentosService()` y `getInstrumentosPorClienteService()`; 3 hojas: "Stock por almacen" (instrumento, almacen, total, disponible), "En clientes" (cliente, en cliente, en transito) y "Detalle por cliente" (cliente, instrumento, en cliente, en transito).
- **Kardex** (`GET /descargas/kardex`, `kardex.xlsx`): `utils/exportKardex.ts` usa `getKardexParaExportService()` (inventario) + `getMovimientosInstrumentoParaExportService()` (instrumentos); 2 hojas: "Inventario" (fecha, codigo, producto, lote, almacen, tipo, cantidad, saldo, motivo, observacion) e "Instrumentos" (fecha, instrumento, almacen, cliente, tipo, cantidad, saldo, observacion).
- **Sin tope de 1000**: `getMovimientos` y `getMovimientosInstrumento` ahora aceptan un flag `sinLimite` (default `false`, comportamiento intacto); los servicios de export lo usan para no truncar el kardex. Nuevos: `getKardexParaExportService` (inventarioServices) y `getMovimientosInstrumentoParaExportService` (instrumentosServices).
- **Frontend**: `DescargasDB.tsx` agrega 3 tarjetas con iconos `Package` (Productos), `Container` (Instrumentos) y `ScrollText` (Kardex); keys `productos`/`instrumentos`/`kardex`.
- Si la tabla esta vacia, el util lanza `No hay ... para exportar` y el controller responde 404 con el mensaje (el toast del frontend lo muestra); mismo contrato que los descargables previos.
- **Deploy**: recompilar/reiniciar el backend (`npm run build` + `pm2 restart crm-server`) y subir el `dist/` del frontend. No requiere migracion.

### Punto 49 — Metas por mes: la asignación nueva sustituye a la anterior (06/10) ✅ (build/lint/typecheck OK backend y frontend; verificado en dev y producción)

> **Resumen**: antes, cada "Asignar Metas" **insertaba una fila nueva** aunque ya existiera una meta de ese mes → el mismo vendedor podía tener N metas del mismo mes, y los consumidores (`.find(...)`) tomaban una cualquiera (a menudo la más antigua). Ahora `POST /metas` es un **upsert por `(vendedor_id, mes, ano)`**: si ya existe la meta del mes, la **actualiza** (la sustituye); si no, la crea. El formulario **precarga** los valores existentes del mes elegido para que sea una edición real.

#### Backend
- **Migración** `1787524227000-MetasUnicasSchema.ts` (idempotente): borra duplicados del mismo `(vendedor_id, mes, ano)` conservando el más reciente (`(fecha_actualizacion, id)` mayor) y crea `CREATE UNIQUE INDEX IF NOT EXISTS uq_metas_vendedor_mes_ano ON metas (vendedor_id, mes, ano)`. `down` elimina el índice.
- **Entidad** `Metas.ts`: `@Unique('uq_metas_vendedor_mes_ano', ['vendedor_id', 'mes', 'ano'])`.
- **`metasRepository.ts`**: nuevo `getMetaPorVendedorMesAnio(vendedorId, mes, ano)` (devuelve la más reciente).
- **`metasServices.createMetasService`**: upsert — valida `vendedor_id` y `mes`, `ano` por defecto = año actual; si existe meta del mes → `updateMeta(existente.id, {...metaData})`; si no → `createMeta`. Se eliminó la llamada muerta a `getPedidosByVendedorService` (y el import sin uso de `clientesServices`).

#### Frontend
- `metasForm.tsx`: nueva prop `metas?: Meta[]`; un `useEffect` precarga la meta existente de ese vendedor/mes (la más reciente por `fecha_creacion/actualizacion`) y muestra el aviso "Ya existe una meta de ese mes... se sustituirá por estos valores". Sin meta existente, arranca en ceros.
- `Vendedores.tsx`: pasa `metas={Array.isArray(metas) ? metas : []}` al `MetasForm`.
- `useMetas.ts` (`usePostMetas`): `onSuccess` invalida la clave prefijo `["metas"]` (antes invalidaba `["metas", vendedorId]`, que no coincidía con la query `["metas"]` de `useGetMetas`).

#### Verificación (dev)
- `createMetasService` 1.ª vez → **1 fila** (`objetivo_ventas=100`); 2.ª vez mismo mes con otros valores → **sigue 1 fila** (`555`). El listado devuelve `555`. Limpieza de duplicados probada (2→1 conservando el más reciente) en transacción con rollback.

#### Deploy
- Commit `e6f1433` → `origin/main`; `.\deploy.ps1` OK. **Producción verificada** por SSH: índice `uq_metas_vendedor_mes_ano` presente, migración `MetasUnicasSchema1787524227000` registrada como la última y **0 duplicados** en `metas`.

### Punto 50 — Select de clientes del pedido manual: virtualizado con react-window (08/10) ✅ (tsc/lint/build OK frontend; desplegado a producción)

> **Resumen**: el `<select>` de cliente del flujo **Nuevo Pedido → Manual** (`SelectCliente`) se volvía **muy lento** porque **react-select no virtualiza**: montaba **todas** las opciones (cientos/miles de clientes, sobre todo para admin que ve todos) como nodos DOM en cada apertura/búsqueda. Se reemplazó el `MenuList` por uno **virtualizado con `react-window`** (`FixedSizeList`), de modo que solo se renderizan las filas visibles (~10 nodos) sin importar cuántos clientes haya. Mismo fix, por consistencia, en `SelectProductos` y `SelectVendedor`. No se tocó backend, tipos ni el modelo de datos (la página sigue cargando la lista completa, necesaria para lookups de la tabla y el match de cotizaciones).

#### Archivos
- **`components/ui/VirtualMenuList.tsx`** (nuevo): `MenuList` genérico para react-select. Fila `ROW_HEIGHT = 35`, altura `maxHeight || 320`, `initialScrollOffset` según la opción seleccionada y `scrollToItem` sincronizado con `focusedOption` (navegación con teclado). Uso: `components={{ MenuList: VirtualMenuList }} maxMenuHeight={320}`.
- **`components/ui/SelectCliente.tsx`**: usa `VirtualMenuList`, `maxMenuHeight={320}`, `options` memoizadas (`useMemo`, antes se rearmaba el array en cada render) y ya no muestra el spinner interno si llega `clientesProp` (evita parpadeo). Sigue mostrando todos los clientes (activos e inactivos); default `label = empresa ?? ""`.
- **`components/ui/SelectProductos.tsx`**: `VirtualMenuList` + `maxMenuHeight={320}` y `options` memoizadas.
- **`components/ui/SelectVendedor.tsx`**: `VirtualMenuList` + `maxMenuHeight={320}`.
- **`project/package.json`**: nueva dependencia `react-window@^1.8.11` (+ `@types/react-window@^1.8.8` dev). Se usa react-window **v1.x** (API compatible con react-select v5).

#### Decisión (con el usuario)
- Enfoque elegido: **virtualizar** (cambio mínimo y seguro, mantiene búsqueda local) en vez de búsqueda en servidor (`AsyncSelect`), porque la página reutiliza la lista completa de clientes en otros puntos.
- El selector **mantiene todos los clientes** (no se filtra por estado inactivo).

#### Verificación / Deploy
- `npx tsc --noEmit -p tsconfig.app.json` → 0 errores; `npm run lint` → 0 problemas; `npm run build` OK (solo warnings pre-existentes de chunk/dynamic import).
- Commit `cc6be9b` → `origin/main`; `.\deploy.ps1 -OnlyFrontend` (solo frontend, el backend no cambió) → `DEPLOY OK`, `Backend OK`, `https://crmsumichen.com -> HTTP 200`; el bundle nuevo (`index-BTEK63CF.js`) reemplazó al anterior.
- ⚠ La validación fue estática (tipos/lint/build) + patrón estándar de virtualización de react-select; **falta confirmar en producción** abriendo **Nuevo Pedido → Manual** que el desplegable abre fluido y selecciona el cliente correcto.

### Punto 51 — Venta de un pedido cuenta en el MES DE APROBACIÓN (08/10) ✅ (typecheck/lint/build OK backend y frontend; probado en dev)

> **Resumen**: antes, todos los cálculos de ventas por mes usaban `pedido.fecha_creacion`. Ahora el mes de una venta es el **mes en que el pedido pasó a `procesado`** (aprobado). Se agregó `pedidos.fecha_aprobacion` (se sella al aprobar) y todos los cálculos usan el helper `fechaVentaPedido(p)` = `fecha_aprobacion ?? fecha_creacion` (fallback para pedidos históricos, que quedan con la columna en NULL).

#### Decisiones (confirmadas con el usuario)
- **Históricos**: sin backfill. Los pedidos ya aprobados quedan con `fecha_aprobacion = NULL` → caen a `fecha_creacion` (no se alteran cifras pasadas). Solo los aprobados desde el cambio usan la fecha real.
- **Devoluciones**: la venta **neta** cuenta en el **mes de aprobación** (una devolución posterior ajusta retroactivamente ese mes; una devolución total sigue excluida por `esPedidoVenta`).

#### Backend
- **Migración** `1787524228000-FechaAprobacionPedidoSchema.ts` (idempotente): `ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS fecha_aprobacion timestamptz`. **Aplicada en dev**.
- **Entidad** `Pedidos.ts`: columna `fecha_aprobacion?: Date` (nullable).
- **`pedidosServices.updatePedidosService`**: al detectar la transición `pendiente → procesado` sella `fecha_aprobacion = new Date()`; si el pedido deja de estar `procesado` la limpia (`null`). Se reutiliza la condición para las reservas de inventario y el push `pedido_aprobado`.
- **`devolucionesServices`** NO toca `fecha_aprobacion` (la devolución se sigue contando en el mes de aprobación).
- **`exportClientes.ts`**: el % de la proyección usa `fecha_aprobacion ?? fecha_creacion`.
- **`exportPedidos.ts`**: nueva columna "Fecha de Aprobación".

#### Frontend
- **`types/index.ts`**: `Pedido.fecha_aprobacion?: Date | string | null`.
- **`utils/pedidos.ts`**: helper `fechaVentaPedido` (+ fix del bug de `ultimaCompra`, que usaba `prev.fecha_creacion` dos veces).
- **`utils/ventas.ts`**: `ventasPorMes` y `pedidosProcesadosDe` usan `fechaVentaPedido`; `incrementoMensual` acepta un accessor opcional `getFecha` (default `fecha_creacion`) para no romper su uso con clientes/oportunidades.
- **`hooks/useVentas.ts`** (`cifraVentasMes`, `cifraVentasBaseMes`), **`utils/panelAdmin.ts`**, **`pages/dashboard/DashboardAdmin.tsx`** (`pedidosMes`), **`components/ui/ProyeccionVentas.tsx`** y **`Analitica.tsx`/`AnaliticaModal.tsx`** (pasan `fechaVentaPedido` a `incrementoMensual`): migrados a `fechaVentaPedido`.
- No se tocó `calculoIncremento` (legacy genérico, se usa con clientes/oportunidades) ni los "Creado: …" de las listas (siguen mostrando la fecha de creación).

#### Pruebas realizadas
- **Lógica (script `project/scripts/testFechaAprobacion.ts`)** — 10 grupos de casos, todos OK: prioridad de `fecha_aprobacion`, fallback a `fecha_creacion` (null/undefined), caso principal (creado mes pasado / aprobado este mes → cuenta en aprobación, no en creación), mismo mes, histórico sin fecha, pendiente no cuenta, devolución parcial (neto en el mes de aprobación), devolución total (excluida), agregado de varios y `incrementoMensual` con accessor. Ejecutar: `npx esbuild scripts/testFechaAprobacion.ts --bundle --platform=node --format=cjs --outfile=%TEMP%/t.cjs --log-level=error; node %TEMP%/t.cjs`.
- **Integración (`backend/scripts/verificarFechaAprobacion.ts`)** — contra `crm_local`: columna creada; 206 históricos con `fecha_aprobacion` NULL (sin backfill); al aprobar un pedido de prueba se sella la fecha y **no cambia** `fecha_creacion`; el mes de venta es el de aprobación; al revertir a `pendiente` se limpia. Limpia su propio pedido de prueba (try/finally). Ejecutar: `node build/scripts/verificarFechaAprobacion.js` (solo lectura) / `... --apply` (incluye el ciclo completo).
- `npm run typecheck` + `npm run lint` + `npm run build` OK en backend; `npx tsc --noEmit -p tsconfig.app.json` + `npm run lint` + `npm run build` OK en frontend.

#### ⚠ Notas / deuda
- Un pedido creado y aprobado en meses distintos cambia de mes respecto a antes (es el objetivo). Los pedidos históricos mantienen su mes (fallback).
- Los pedidos legacy aprobados **no** quedan con fecha de aprobación; si se quiere "corregir" su mes habría que backfillear a mano (no recomendado: no hay dato real).
- `calculoIncremento(ventasCerradas)` de `DashboardAdmin` (tarjeta de incremento legacy) sigue usando `fecha_creacion`, por ser un helper genérico; no mide el mes de venta real.
- Deploy: `.\deploy.ps1` (backend + frontend; la migración corre sola al reiniciar).

### Punto 52 — Fix de desplegables (clientes/productos) que se superponían en móvil (14/10) ✅ (tsc/lint/build OK frontend)

> **Resumen**: en móvil, las opciones de los `<Select>` de **clientes**, **productos** y **vendedores** se **superponían** unas con otras y el texto se veía **aglomerado**. Causa: `VirtualMenuList` (Punto 50) virtualiza con `react-window` `FixedSizeList` con una altura de fila **fija** (`ROW_HEIGHT = 35`); en pantallas estrechas las etiquetas largas (`empresa`/`nombre`) hacen *wrap* a 2-3 líneas, superan los 35 px y, como la posición de cada fila está fijada (`top = índice * 35`), una opción se monta sobre la siguiente. Fix (enfoque híbrido): en móvil **no se virtualiza** (menú estándar de react-select → cada fila crece según su contenido, texto completo) y en escritorio se mantiene la virtualización (con `ROW_HEIGHT = 38` y `overflow: hidden` en el wrapper como blindaje).

#### Cambios (solo `project/src/components/ui/VirtualMenuList.tsx`)
- Hook `useEsMovil()` con `matchMedia("(max-width: 639px)")` + listener de `resize` (breakpoint `sm` de Tailwind).
- **Móvil**: devuelve el markup estándar del `MenuList` (usa `innerProps`, `innerRef` y `getStyles("menuList", props)`), sin `react-window`.
- **Escritorio**: `FixedSizeList` con `itemSize = 38` (antes 35) y cada fila envuelta en `overflow: hidden`.
- Los 3 selects (`SelectCliente`, `SelectProductos`, `SelectVendedor`) **no cambian**: ya usan `components={{ MenuList: VirtualMenuList }}`.
- Sin backend ni migraciones.

#### Verificación
- `npx tsc --noEmit -p tsconfig.app.json` → 0 errores; `npm run lint` → 0 problemas; `npm run build` OK (solo warnings pre-existentes).
- Pendiente prueba manual en DevTools (móvil): **Nuevo Pedido → Manual** (select de cliente y de productos) confirmar filas sin solape ni texto aglomerado.
- Deploy: `npm run build` + subir `project/dist/` (o `.\deploy.ps1 -OnlyFrontend`).

### Punto 53 — Flujo fuera de horario (noches/fines de semana/feriados) + SLA en horas laborales (03/11) ✅ (build/lint/typecheck OK backend y frontend; flujo probado end-to-end con backend + Vite)

> **Resumen**: el asistente ahora atiende **fuera de horario** (antes de las 8:00, después de las 17:00, sábados, domingos y feriados) sin asignar de inmediato: pregunta tipo de contacto y estado como siempre y, al responder el estado, retiene el lead con la zona guardada y responde "un asesor se comunicará el próximo día hábil". El próximo día hábil a las 8:00 un worker asigna por zona (o al usuario configurado si es proveedor/trabajo), abre la conversación y avisa al vendedor por push. El flujo de fin de semana quedó **unificado** con este comportamiento. El SLA pasó de 12h de reloj a **siguiente día hábil a la misma hora**, fijo desde la asignación (no se reinicia con actividad) y saltando feriados. Un lead `contactado` (clic en "Atender por WhatsApp") sigue sin reasignarse nunca.

#### Backend
- **Migración** `1787524229000-HorarioLaboralSchema.ts` (idempotente): tabla `dias_no_laborables` (`fecha` única, `descripcion`, `recurrente_anual`), seed de feriados fijos de Venezuela + móviles 2026, columna `leads.sla_vence_en` (+ índice) y backfill de leads activos con `calcularVencimientoSLA`. ⚠ **Grace de despliegue**: a los leads activos existentes el backfill les calcula el vencimiento desde el momento del deploy (no desde su asignación original) para evitar una ola de reasignaciones masivas al estrenar el nuevo SLA; los leads nuevos usan su propia fecha. También actualiza el texto por defecto de `menu_bienvenida.mensaje_fin_semana`.
- **Utilidades**: `utils/horarioLaboralBase.ts` (puro, sin DB: `esFueraDeHorario`, `calcularVencimientoSLA`, `fechaLocalAUtc`, `esDiaHabilPorFecha`) y `utils/horarioLaboral.ts` (carga feriados con caché de 60 s, `esFueraDeHorarioAhora`, `esDiaHabilAhora`, `calcularVencimientoSLAActual`, `invalidarCacheDiasNoLaborables`). Horario por env `HORARIO_INICIO` (8) y `HORARIO_FIN` (17), zona `WEEKEND_TZ`.
- **Feriados**: entidad `DiaNoLaborable` + repositorio + módulo `GET/POST/DELETE /dias-no-laborables` (GET con JWT, POST/DELETE solo admin). Los `recurrente_anual` se guardan con año de referencia 2000 y se comparan por `MM-DD`.
- **Asistente** (`asistenteMenuServices.ts`): `retenerFueraDeHorario` guarda `paso_menu='fuera_horario'`, `fuera_horario_respondido`, `estado_seleccionado`, `zona_id_pendiente`, `zona_seleccionada` (cliente) o `tipo_contacto`/`vendedor_destino_id` (proveedor/trabajo) y envía el mensaje una vez por día. `procesarRespuestaEstado` retiene en vez de asignar si está fuera de horario; `procesarAsistente` reanuda de inmediato si el cliente escribe en horario laboral antes del worker. Se eliminó el corte previo de fin de semana; los leads legado con `paso_menu='fin_semana'` se reenvían al menú el próximo día hábil.
- **Worker** `worker/reanudacionMonitor.ts` (reemplaza a `finSemanaMonitor.ts`, arranca en `index.ts`): entre 8:00 y 17:00 de un día hábil asigna los leads retenidos con `asignarLeadRetenido` (`services/leadsRetenidosServices.ts`): cliente por zona con menor carga, proveedor/trabajo al usuario configurado; abre conversación y envía push. Si no hay zona/vendedor avisa a los admins **una vez por día** y deja el lead para reintento.
- **SLA**: `leadsRepository` calcula `sla_vence_en` en `asignarLeadAutomatico`, `asignarLeadAVendedor` y `reasignarLead`, y lo limpia al marcar `contactado`/`perdido` o desasignar. `getLeadsSLAVencido` filtra solo por `sla_vence_en < now()` (ya no usa `asignado_en`/`ultima_actividad_en`), por lo que el vencimiento **no se reinicia con mensajes del cliente**. `procesarSLAVencidos` ya no tiene el corte de fin de semana. Los pushes cambiaron de "12 horas" a "próximo día hábil".
- **Fix de robustez** `utils/sendWhatsapp.ts`: las llamadas HTTP a Meta (`axios`) ahora tienen `timeout: 10000`. Sin esto, un webhook podía quedar colgado esperando a `graph.facebook.com` cuando el token/red falla (la prueba con token inválido lo reprodujo).

#### Frontend
- `types/index.ts`: `Lead.sla_vence_en` y `DiaNoLaborable`.
- `hooks/useApi.ts`: `useDiasNoLaborables`, `useCrearDiaNoLaborable`, `useEliminarDiaNoLaborable` (invalidan `["dias-no-laborables"]`).
- `pages/marketing/MarketingDashboard.tsx`: la sección de fin de semana pasa a **"Atención fuera de horario (noches, fines de semana y feriados)"** con el nuevo texto de ayuda; nueva sección **"Días no laborables (feriados)"** para agregar/eliminar fechas exactas o recurrentes.
- `pages/leads/Leads.tsx`: badge **"Retenido — se asigna al abrir"** en tarjeta y tabla para `metadata.paso_menu='fuera_horario'`.
- `.env.example`: `HORARIO_INICIO=8`, `HORARIO_FIN=17`, `REANUDACION_CHECK_MIN=15` (con alias legado `FIN_SEMANA_*`).

#### Comportamiento resultante
- Lunes 16:00 asignado → vence martes 16:00. Viernes 16:00 → lunes 16:00. Viernes 18:00 → lunes 17:00. Sábado 14:00 → lunes 14:00. Lunes 07:00 → martes 08:00. Los feriados se saltan.
- Fuera de horario el cliente responde tipo + estado y recibe el mensaje de horario; **no** se crea conversación ni se asigna vendedor hasta el próximo día hábil.
- `contactado` sigue fuera del SLA: el botón "Atender desde tu WhatsApp" es la única señal fiable (los vendedores usan su número privado).

#### Verificación
- `npm run build` + `npm run typecheck` + `npm run lint` OK en backend; `npx tsc --noEmit -p tsconfig.app.json` + `npm run lint` + `npm run build` OK en frontend.
- Helper probado con `node`: lunes/viernes/sábado, antes/después de horario y feriados recurrentes/exactos.
- Migración aplicada en la DB dev `crm_local`: 13 feriados sembrados (9 recurrentes), `sla_vence_en` creado y texto del menú actualizado. Con un lead temporal se verificó que `getLeadsRetenidos` lo detecta, que `asignarLeadAutomatico` calcula `sla_vence_en`, que `getLeadsSLAVencido` lo incluye al vencer y lo excluye al pasar a `contactado`.
- CRUD de feriados probado contra `crm_local` (crear, listar y eliminar).
- **Prueba end-to-end (03/11)** con backend + Vite levantados y webhook simulado (HMAC), Meta/push deshabilitados para no enviar mensajes reales; se verificó: cliente fuera de horario (tipo→estado→retención, acumulación de pendientes, sin conversación), asignación matutina (conversación + siembra de pendientes + SLA), `contactado` sin reasignación, proveedor fuera de horario (retención + asignación al usuario configurado), SLA reasignando a otro vendedor de Maracay, feriado de hoy reteniendo en horario laboral, cliente en horario laboral asignado al instante y continuando a intención (`tipo_web=cotizacion`), proveedor en horario laboral asignado al instante. Todos los casos pasaron y los datos de prueba se limpiaron; suscripciones push y menú restaurados.
- ⚠ Para aplicar la migración en otros entornos: `npm run build` + reiniciar el backend (o desplegar). Revisar/ajustar los feriados móviles de cada año desde `/marketing`.

#### Deploy a producción (03/11/2026, 20:17 hora local)
- Desplegado desde `main` (`c0ac6da`) con `.\deploy.ps1` (backend + frontend; `deploy.ps1 -DryRun` previo OK). Tag de respaldo: `backup/main-pre-horario-laboral-20261103`.
- Respaldo de BD previo en el VPS: `~/backups/crmdb-pre-horario-20261104-001355.dump` (1.2 MB). Backups de deploy: `backend/build.bak-20261103-201657` y `project/dist.bak-20261103-201657`.
- Migración `HorarioLaboralSchema1787524229000` aplicada; 13 feriados (9 recurrentes); `leads.sla_vence_en` creado; texto de `menu_bienvenida` actualizado.
- Grace inicial: los **60 leads activos** quedaron con `sla_vence_en = 2026-11-04 21:00 UTC` (mié 17:00 local) y **0 reasignaciones** en los primeros minutos. A partir de ahí el SLA corre normal.
- Verificado: `crm-server` online, `[Reanudacion] Iniciado` en logs, `/health` y `https://crmsumichen.com` HTTP 200, bundle nuevo `index-CVi8vHoU.js`, `/api/dias-no-laborables` responde 401 sin token y `/api/health` 200.
- Rollback: `git switch -c rollback-horario backup/main-pre-horario-laboral-20261103` + `.\deploy.ps1 -AllowBranch`; el esquema nuevo es aditivo y no necesita revertirse.

