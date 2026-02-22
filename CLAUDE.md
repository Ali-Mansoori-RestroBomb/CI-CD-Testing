# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**RestroBomb** (formerly TableOS) is a restaurant SaaS platform. Customers scan a table QR code, open the Customer PWA (no app install), order, and track live. The kitchen sees orders on a KDS in real time. Owners manage everything from the Dashboard.

Monorepo with 4 separate apps + E2E tests, all sharing one backend:

| Directory | App | Default Port |
|-----------|-----|-------------|
| `server/` | Node.js + Express API + Socket.IO | 5000 |
| `client/` | Owner/staff/superadmin dashboard (React + Vite + Tailwind + Zustand) | 5173 |
| `customer-pwa/` | Customer scan-to-order PWA (React + Vite + Tailwind, installable) | 5174 |
| `fleet-pwa/` | Rider delivery app (React + Vite + Tailwind) | 5175 |
| `e2e/` | Playwright full-flow tests | — |

## Development Commands

### Server
```bash
cd server
npm run dev          # node --watch server.js (hot reload)
npm run dev:cluster  # cluster mode with hot reload
npm run seed         # create superadmin (run once after first deploy or DB reset)
npm start            # production
```

### Client (Dashboard)
```bash
cd client
npm run dev     # vite dev server
npm run build   # production build
npm run preview # preview production build
```

### Customer PWA
```bash
cd customer-pwa
npm run dev     # vite dev server
npm run build
```

### Fleet PWA
```bash
cd fleet-pwa
npm run dev
npm run build
```

### E2E Tests (Playwright)
```bash
cd e2e
npm test           # headless
npm run test:headed
npm run test:ui    # Playwright UI mode
```
E2E requires `.env.e2e` in `e2e/` with `E2E_BASE_URL_DASHBOARD`, `E2E_BASE_URL_PWA`, `E2E_API_BASE_URL`. Tests run sequentially (workers: 1) because they share DB state.

## Environment Variables

**`server/.env`** — copy from `.env.example`:
- `MONGODB_URI`, `JWT_SECRET` (min 32 chars), `PORT` (default 5000)
- `CLIENT_URL`, `PWA_URL` — CORS origins for dashboard and PWA
- `PWA_DOMAIN` — if set (e.g. `restrobomb.com`), any subdomain is allowed as a CORS origin
- `SUPERADMIN_USERNAME`, `SUPERADMIN_PASSWORD`
- `SMTP_*` — Nodemailer for credentials/invoice email
- `DO_SPACES_*` — Digital Ocean Spaces (S3-compatible) for image uploads
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL` — Web Push
- `CLAUDE_API_KEY` — Anthropic SDK for AI mood/chat/digest (Growth+ features)
- `CLAUDE_DAILY_MAX_CALLS` — optional in-memory daily cap on Claude API calls (resets on restart)

**`client/.env`** and **`customer-pwa/.env`**:
- `VITE_API_BASE_URL` — e.g. `http://localhost:5000/api/v1`
- `VITE_SOCKET_URL` — e.g. `http://localhost:5000`

## Architecture

### Server (`server/src/`)

`server.js` creates the HTTP server, attaches `socket.io`, connects to MongoDB, starts cron jobs, then imports Express `app`.

`src/app.js` wires Express middleware (Helmet, CORS, rate-limit) and mounts all routes under `/api/v1`. Key route groups:
- `/api/v1/public` — unauthenticated customer flows (resolve table, menu, place order, order status, review, waitlist)
- `/api/v1/auth` — owner/staff JWT login; `/api/v1/rider` — fleet rider auth
- `/api/v1/restaurants/*` — all authenticated owner/staff routes (menu, tables, orders, analytics, etc.)
- `/api/v1/superadmin` — platform admin routes

**Auth middleware** (`src/middleware/auth.middleware.js`): JWT decode → `req.user = { id, email, role, restaurantId }`. Pre-composed middleware exports: `requireOwner`, `requireSuperadmin`, `requireOwnerOrManager`, `requireKitchen`, `requireBilling`, etc.

**Roles:** `owner`, `manager`, `supervisor`, `kitchen`, `cashier`, `superadmin`. Riders use a separate JWT issued by `riderAuth.controller.js`.

**Services** (`src/services/`):
- `auth.service.js` — JWT sign/verify
- `cron.service.js` — complaint escalation (15 min), WhatsApp review nudge (15 min), weekly AI digest (Mon 8AM IST), mood presets refresh
- `digest.service.js` — Claude weekly digest generation
- `claudeBudget.js` — optional in-memory daily cap for Claude API calls
- `email.service.js` — Nodemailer
- `printer.service.js` — ESC/POS thermal receipt
- `invoice.service.js` — PDFKit GST-compliant invoice
- `qr.service.js` — QR code generation
- `push.service.js` — Web Push (VAPID)
- `groupCart.service.js` — shared cart for group orders
- `eta.service.js` — order ETA calculation

**Socket** (`src/sockets/order.socket.js`): emits `order:new` (kitchen), `order:updated` (customer tracking), `session:closed` (customer goodbye), `group:cart_updated` (group members). Redis adapter is available for cluster mode.

**Plan-gating:** AI features (Mood Engine, Menu Chat, Weekly Digest), delivery, group ordering, waitlist, CSV import, full analytics, invoice PDF, web push are Growth+ only. Checked in controllers against `restaurant.plan.tier` and `restaurant.plan.isActive`.

### Client Dashboard (`client/src/`)

- **State:** `store/authStore.js` (Zustand + `persist`) stores JWT and decoded user. Token is persisted in `localStorage` under key `tableos-auth`.
- **Routing:** `App.jsx` — owner routes under `OwnerLayout`, superadmin routes under `SuperadminLayout`, kitchen at `/kitchen`, landing at `/landing`.
- **API:** `src/api/` — axios instances with `Authorization: Bearer <token>` header injected from the store.
- **Pages:** `pages/owner/` (dashboard, menu, tables, table-map, take-order, orders, KDS, riders, reviews, complaints, analytics, staff, onboarding), `pages/superadmin/`, `pages/kitchen/`, `pages/LandingPage.jsx`.

### Customer PWA (`customer-pwa/src/`)

No auth — customers are identified by name/phone stored in `localStorage` (keyed per restaurant).

- **Routes:** `/r/:restaurantId/t/:tableToken/*` (dine-in), `/r/:restaurantId/delivery/*` (delivery), `/w/:restaurantId` (waitlist view). Both session route trees are lazy-loaded chunks via `SessionRoutes.jsx`.
- **LocalStorage keys** (managed by `orderStorage.js`): `tableos_order_`, `tableos_session_`, `tableos_table_session_id_`, `tableos_customer_` — all keyed by `restaurantId + tableToken`.
- **Socket:** `orderSocket.js` connects to the server on demand and listens for `order:updated` and `session:closed`.
- **API client:** `api.js` — axios pointing to `VITE_API_BASE_URL`; all calls hit `/api/v1/public/*`.
- **PWA:** `vite-plugin-pwa` in `vite.config.js`; installable via browser prompt (`InstallPrompt.jsx`).
- **Debug:** `debug.js` — lightweight logger gated by `localStorage.setItem('__rb_debug', '1')`.

### Fleet PWA (`fleet-pwa/src/`)

Rider app: login with phone + password → JWT → list delivery orders → update status. Hits the same API at `/api/v1/rider/*`.

## Data Model Quick Reference

All Mongoose models are in `server/src/models/`. Key relationships:
- `Order` → `TableSession` → `Table` → `Restaurant`
- `Order.orderNumber` is per-restaurant (format: `ORD-XXXX`)
- `TableSession.status`: `open` | `closed`
- `Order.status`: `received` → `preparing` → `ready` → `served` | `delivered`
- `MenuItem.priceVariants[]` — AC/non-AC, Half/Full, etc. (drives PWA pricing by table zone)
- `Group` — shared cart for group orders; `joinCode` (6-digit) and `joinLink`

## Key Patterns

- The server uses ES modules (`"type": "module"`) — use `import`/`export` throughout.
- The server uses `node --watch` for dev (no nodemon).
- All API responses follow `{ error: 'message' }` for errors; controllers throw or pass to the global error handler.
- Images are uploaded to Digital Ocean Spaces (S3-compatible); local `uploads/` folder is used as a fallback/static mount.
- CORS allows all `localhost:517x` ports automatically for dev; production origins are controlled by `CLIENT_URL`, `PWA_URL`, and `PWA_DOMAIN` env vars.
- Superadmin login at `/superadmin/login` (client); uses a separate JWT with role `superadmin`.
