# Sumichem CRM

CRM de ventas para una distribuidora de químicos: clientes, pipeline de oportunidades, pedidos, inventario por lotes, cotizaciones en PDF y captación de leads por WhatsApp.

> Código publicado con autorización del cliente. Los datos, la marca y las credenciales no forman parte de este repositorio.

## Funcionalidades

- **Clientes y pipeline**: etapas de venta (inicial → calificado → propuesta → negociación → cerrado) con drag & drop.
- **Pedidos**: subtotal, impuestos, moneda USD/BS, contado/crédito, transporte y evidencias en PDF.
- **Inventario**: productos por lote, consumo FIFO, devoluciones y disponibilidad sincronizada.
- **Cotizaciones y listas de precios** en PDF.
- **Marketing / Leads**: captura desde Instagram y formulario web, asignación automática por zona, SLA de 12 h con reasignación y chat por lead.
- **Reuniones** con calendario y enlaces de Google Calendar.
- **Tickets**, **metas por vendedor**, **analítica** y exportación a Excel.
- **Roles** admin/vendedor, notificaciones push, PWA instalable y acceso biométrico (WebAuthn).
- **Respaldo diario** de base de datos y evidencias.

## Stack

| Capa | Tecnología |
|---|---|
| Backend | Node.js, TypeScript, Express 5, TypeORM |
| Base de datos | PostgreSQL |
| Frontend | React, Vite, TypeScript, TanStack Query, Tailwind CSS, MUI |
| Auth / Storage | Supabase |
| Integraciones | WhatsApp (Meta Cloud API / Twilio), Google Calendar, Pushover, Resend, ExcelJS, PDFKit |

## Arquitectura

```
┌─────────────────────┐        ┌──────────────────────────────┐
│  React + Vite (SPA) │──JWT──▶│  Express 5 + TypeORM         │
│  React Query        │        │  routes → controllers →      │
│  Supabase Auth      │        │  services → repositories     │
└─────────────────────┘        └──────────────┬───────────────┘
                                              │
                                   ┌──────────▼──────────┐
                                   │     PostgreSQL      │
                                   └─────────────────────┘
        Supabase se usa solo para auth y storage.
```

## Estructura

```
sumichen-crm/
├── backend/            # API Express + TypeORM
│   └── src/
│       ├── routes/ controllers/ services/ repositories/
│       ├── entities/ dtos/ middlewares/ utils/
│       └── worker/     # cron de SLA y limpieza
└── project/            # SPA React + Vite
    └── src/
        ├── pages/ components/ hooks/ context/
        └── supabase/migrations/   # SQL de referencia
```

## Puesta en marcha

Requisitos: Node.js 20+, PostgreSQL 15+ y un proyecto de Supabase (auth + storage).

### Backend

```bash
cd backend
cp .env.example .env      # completa tus valores
npm install
npm run dev               # API en http://localhost:3000
```

Las migraciones de TypeORM se ejecutan al arrancar (`RUN_MIGRATIONS=true`). Para producción:

```bash
npm run build
npm start
```

### Frontend

```bash
cd project
cp .env.example .env
npm install
npm run dev               # http://localhost:5173
```

### Variables de entorno

Solo se versionan los `.env.example`. Los nombres principales:

- **Backend**: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`, `PUBLIC_API_URL`, `APP_PUBLIC_URL`, `SLA_HOURS`, credenciales de WhatsApp/Meta, Pushover y Resend.
- **Frontend**: `VITE_BACKEND_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_VAPID_PUBLIC_KEY`.

Nunca subas `.env` al repositorio.

## Scripts

| Comando | Carpeta | Qué hace |
|---|---|---|
| `npm run dev` | `backend/` | Compila en watch y levanta nodemon en :3000 |
| `npm run build` / `npm start` | `backend/` | Compila y corre producción |
| `npm run dev` | `project/` | Vite en :5173 |
| `npm run build` / `npm run lint` | `project/` | Build y ESLint |

## Capturas

<!-- Agrega imágenes en docs/capturas/ y enlázalas aquí -->

## Autor

**Omar Contreras** — [GitHub](https://github.com/omarenriquecsn) · [LinkedIn](https://linkedin.com/in/omarenriquecs)
