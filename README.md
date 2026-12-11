# TableOS

Restaurant SaaS: table-linked QR ordering, kitchen display, and owner dashboard. MERN stack.

- **server** — Node + Express API
- **client** — Owner dashboard, superadmin, kitchen (React + Vite)
- **customer-pwa** — Separate PWA that opens when customers scan the table QR (React + Vite + Tailwind, installable)

## Phase 1 scope

- Monorepo: `/server` (Node + Express), `/client` (React + Vite)
- MongoDB schemas: Restaurant, Table, Menu, MenuItem, Order, Rider, Review, Complaint, Lead, Admin
- JWT auth: owner register/login, superadmin login (roles: owner, kitchen, superadmin)
- Restaurant onboarding: GET/PATCH /restaurants/me, tables CRUD, bulk table create, QR PDF download
- Client: owner register, owner login, superadmin login, onboarding wizard (details → tables → download QR PDF), dashboard placeholder

## Setup

### Prerequisites

- Node 20+
- MongoDB (local or Atlas)

### Server

```bash
cd server
cp .env.example .env
# Edit .env: MONGODB_URI, JWT_SECRET (min 32 chars), CLIENT_URL, SUPERADMIN_USERNAME, SUPERADMIN_PASSWORD
npm install
npm run seed   # Creates superadmin user (run once)
npm run dev
```

API: `http://localhost:5000`. Health: `GET /api/v1/health`.

### Client

```bash
cd client
cp .env.example .env
# Set VITE_API_BASE_URL=http://localhost:5000/api/v1
npm install
npm run dev
```

App: `http://localhost:5173`.

### Customer PWA (scan-to-order)

Separate app for the barcode-scanned customer experience. Deploy it to the URL you use in table QR codes.

```bash
cd customer-pwa
cp .env.example .env
# Set VITE_API_BASE_URL to your API (e.g. http://localhost:5000/api/v1)
npm install
npm run dev
```

Runs at `http://localhost:5174`. Open `/r/:restaurantId/t/:tableToken` (e.g. from a QR) to load the menu. See [customer-pwa/README.md](customer-pwa/README.md).

### Seed superadmin

From `server/`: `npm run seed`. Creates one Admin with `SUPERADMIN_USERNAME` and `SUPERADMIN_PASSWORD` from `.env`. Run after first deploy or when resetting DB.

## Acceptance (Phase 1)

- Health: `GET /api/v1/health` returns `{ status: 'ok', db: 'connected' }` when DB is up
- Register: POST `/api/v1/auth/register` → 201 + JWT; then GET `/api/v1/restaurants/me` with Bearer token returns restaurant (no `owner.passwordHash`)
- Login: POST `/api/v1/auth/login` (owner) and POST `/api/v1/auth/superadmin/login` (superadmin) return JWT
- Onboarding: add tables via POST `/api/v1/restaurants/:id/tables/bulk` with `{ count }`, PATCH `/api/v1/restaurants/me`, GET `/api/v1/restaurants/:id/tables`, GET `/api/v1/restaurants/:id/tables/qr-pdf` returns PDF attachment
- Protected routes return 401 without token; owner cannot access superadmin-only routes
