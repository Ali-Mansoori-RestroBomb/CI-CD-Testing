# RestroBomb E2E Tests

End-to-end tests for the full flow: **Super Admin** → **Restaurant Owner** → **Staff (Manager, Kitchen)** → **Customer PWA**, using [Playwright](https://playwright.dev/).

## Prerequisites

- **Server** (API + Socket.io) running on port **5000** (default for `npm run dev` in server)
- **Client** (owner dashboard) running on port **5173**
- **Customer PWA** running on port **5174**
- **MongoDB** with superadmin seeded (run `npm run seed` in `server/`)

If your backend runs on a different port, set `E2E_API_BASE_URL` in `e2e/.env.e2e` (e.g. `E2E_API_BASE_URL=http://localhost:5000`).

## Quick start

1. Seed superadmin (if not already):

   ```bash
   cd server && npm run seed
   ```

   E2E superadmin credentials must match the server seed: default `tableos_admin` / `change-me` (override when seeding with `SUPERADMIN_USERNAME`, `SUPERADMIN_PASSWORD`).

2. Start all three apps (in separate terminals or use a process manager):

   ```bash
   cd server && npm run dev
   cd client && npm run dev
   cd customer-pwa && npm run dev
   ```

3. Run E2E tests from repo root:

   ```bash
   cd e2e && npm install && npm test
   ```

   Or from repo root with npx:

   ```bash
   npx playwright test --config=e2e/playwright.config.js
   ```

## Environment

Optional env vars (defaults work for local):

| Variable | Default | Description |
|----------|---------|-------------|
| `E2E_BASE_URL_DASHBOARD` | `http://localhost:5173` | Owner dashboard origin |
| `E2E_BASE_URL_PWA` | `http://localhost:5174` | Customer PWA origin |
| `E2E_API_BASE_URL` | `http://localhost:5000` | API origin (must match server port) |
| `E2E_SUPERADMIN_USERNAME` | `tableos_admin` | Superadmin login (must match seed) |
| `E2E_SUPERADMIN_PASSWORD` | `change-me` | Superadmin password (must match seed) |

Copy `.env.e2e.example` to `.env.e2e` and adjust if needed. Load with `dotenv` or export before running tests.

## What the test does

1. **Super Admin**: Logs in at `/superadmin/login`, creates a restaurant via API (with a known owner password), opens Restaurants, activates the plan for that restaurant.
2. **Owner**: Logs in at `/login`, completes onboarding (restaurant details, adds 1 table), goes to Menu and adds one item (“E2E Dish”), adds Manager then (as Manager) adds Kitchen staff. Fetches table `qrToken` via API for the PWA URL.
3. **Customer**: Opens PWA at `/r/:restaurantId/t/:tableToken`, skips “Who’s dining”, adds “E2E Dish” to cart, places order, captures order number.
4. **Kitchen**: Logs in as Kitchen, opens Kitchen display, finds the new order, updates status to Preparing then Ready.
5. **Customer**: Asserts PWA shows the status update (e.g. Ready/Served).
6. **Owner**: Goes to Tables, closes the table session. **Customer**: Asserts goodbye view (“Goodbye” / “Scan again to order”) on the PWA.

## Manual Test Case Documents

- **`TEST-CASES-FULL-PROJECT.md`** — Manual E2E test cases for the entire platform (auth, onboarding, menu, orders, kitchen, PWA, delivery, waitlist, analytics, inventory, etc.)
- **`TEST-CASES-PRICING-PLAN-GATING.md`** — Manual test cases for pricing tiers, plan gating, custom plans, and feature access

## Testing on Production

See **`README-PRODUCTION-TESTING.md`** for:
- Manual testing against production (recommended)
- Automated E2E against production (env config, CORS, cleanup)
- Staging best practices

## Scripts

- `npm test` – run E2E tests (headless)
- `npm run test:headed` – run with browser visible
- `npm run test:ui` – open Playwright UI

## CI

Run server, client, and customer-pwa (e.g. with `concurrently` or a single script), wait for `GET http://localhost:5000/api/v1/health` (or your `E2E_API_BASE_URL`) to return 200, seed the DB, then run `npx playwright test --config=e2e/playwright.config.js`. Use a dedicated MongoDB (e.g. CI service or in-memory) so tests don’t affect other environments.
