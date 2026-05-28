# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**RestroBomb** (formerly TableOS) is a restaurant SaaS platform. Customers scan a table QR code, open the Customer PWA (no app install), order, and track live. The kitchen sees orders on a KDS in real time. Owners manage everything from the Dashboard.

Monorepo with 4 separate apps + AI brain microservice + E2E tests, all sharing one backend:

| Directory | App | Default Port |
|-----------|-----|-------------|
| `server/` | Node.js + Express API + Socket.IO | 5000 |
| `client/` | Owner/staff/superadmin dashboard (React + Vite + Tailwind + Zustand) | 5173 |
| `customer-pwa/` | Customer scan-to-order PWA (React + Vite + Tailwind, installable) | 5174 |
| `fleet-pwa/` | Rider delivery app (React + Vite + Tailwind) | 5175 |
| `sling-agentic-module/` | AI Brain (Python + FastAPI + LangGraph) | 8080 |
| `e2e/` | Playwright full-flow tests | — |
| `print-agent-desktop/` | Local thermal-printer bridge (Electron + noble for BT) — Windows EXE | — |
| `print-agent-android/` | Native Kotlin Android app — same `print:job` protocol over Bluetooth SPP/BLE | — |
| `website/` | Marketing site | — |
| `docs/` | Product docs + test cases | — |
| `tools/` | One-off scripts | — |

## Development Commands

### Server
```bash
cd server
npm run dev          # node --watch server.js (hot reload)
npm run dev:cluster  # cluster mode with hot reload
npm run seed         # create superadmin (run once after first deploy or DB reset)
npm run preflight    # deploy preflight check (env vars, routes, brainClient)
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

### Sling Brain (AI Microservice)
```bash
cd sling-agentic-module
source .venv/bin/activate
uvicorn src.app:app --host 0.0.0.0 --port 8080 --reload
```
Requires `.env` with `MONGODB_URI`, `DATABASE_URL` (Supabase Postgres), `ANTHROPIC_API_KEY`. See `sling-agentic-module/.env.example`.

### E2E Tests (Playwright)
```bash
cd e2e
npm test           # headless
npm run test:headed
npm run test:ui    # Playwright UI mode
```
E2E requires `.env.e2e` in `e2e/` with `E2E_BASE_URL_DASHBOARD`, `E2E_BASE_URL_PWA`, `E2E_API_BASE_URL`. Tests run sequentially (workers: 1) because they share DB state. The Dyno aggregator smoke (`aggregator-smoke.spec.js`) additionally reads `E2E_SWIGGY_RES_ID`, `E2E_SWIGGY_ITEM_ID` and auto-skips when the two IDs are unset.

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
- `BRAIN_URL` — Sling brain service URL (default `http://127.0.0.1:8080`)
- `PAYMENT_ENCRYPTION_KEY` — 64-char hex (32 bytes) AES-256-GCM key for secrets-at-rest. Used by Dyno token-in-path auth, payment-gateway credentials, and superadmin token rotation. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

**`sling-agentic-module/.env`**:
- `MONGODB_URI` — same MongoDB as server
- `DATABASE_URL` — Supabase Postgres connection string (for customer profiles, inventory alerts, training data)
- `ANTHROPIC_API_KEY` — Claude API key for LLM features
- `PRIMARY_MODEL` — default Claude model (e.g. `claude-haiku-4-5-20251001`)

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
- `brainClient.js` — HTTP proxy to Sling FastAPI (get/post/streamPost with per-endpoint timeouts: 5s default, 15s review/chat, 30s pricing, 60s inventory, 120s scan/churn/pulse)
- `brainBudget.js` — per-restaurant daily AI call limits by plan tier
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
- `stockMutator.service.js` — **single write path** for `Ingredient.currentStock`. Every stock mutation (orders, PO receive, daily stock, waste, stock-take, manual edit) routes through `updateIngredientStock(...)`. It bulk-writes ingredient deltas, appends `StockLog` rows with the source tag, runs `recomputeAvailability()` on affected MenuItems, emits `menu:availability_changed`, and queues aggregator sync. Do not `$set`/`$inc` `currentStock` anywhere else.

**Socket** (`src/sockets/order.socket.js`): emits `order:new` (kitchen), `order:updated` (customer tracking), `order:ready` (dashboard alert), `session:closed` (customer goodbye), `group:cart_updated` (group members), `menu:availability_changed` (customer PWA + dashboard + KDS when a dish auto-flips sold-out via the unified-inventory mutator). Redis adapter is available for cluster mode. Staff sockets can join screen-gated rooms via `screen:register`/`screen:deregister` — used by aggregator ring broadcasts to target `screen:${rid}:${screen}` (dashboard | kds | tablemap | orders).

**Plan-gating:** AI features (Mood Engine, Menu Chat, Weekly Digest), delivery, group ordering, waitlist, CSV import, full analytics, invoice PDF, web push are Growth+ only. Checked in controllers against `restaurant.plan.tier` and `restaurant.plan.isActive`.

**Brain proxy** (`src/services/brainClient.js`): HTTP client for Sling FastAPI. Methods: `get()`, `post()`, `streamPost()` (SSE). Returns `null` on failure → controllers return 503. Custom timeouts per endpoint (5s default, 120s for heavy operations like scan/pulse/churn).

**Brain routes** (`src/routes/brain.routes.js`): 22 endpoints under `/api/v1/restaurants/:rid/brain/*`. All require `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature`. Controller at `src/controllers/brain.controller.js`.

### Sling Brain (`sling-agentic-module/src/`)

Python FastAPI microservice running at port 8080 (internal only). Node.js proxies all brain requests via `brainClient.js`.

**App entry** (`src/app.py`): Registers 21 routers, initializes the LangGraph agent + MongoDB on startup, and wires SESSION_END hooks via `src/services/hooks.py`.

**Routes** (`src/routes/`): Each route file maps to one brain feature. Routes call orchestrators which do MongoDB aggregation + optional LLM augmentation.

**Orchestrators** (`src/orchestrator/`): Business logic layer. Key orchestrators:
- `pulse.py` — daily pulse (revenue, orders, alerts, predictions)
- `ask.py` + `ask_classifier.py` — "Ask Your Restaurant" (tier-1 orchestrator, tier-2 LangGraph agent)
- `menu_doctor.py` — star/puzzle/dog/workhorse quadrant analysis
- `inventory_alerts.py` — low-stock + near-expiry detection from MongoDB ingredients
- `inventory_scan.py` — full scan + Supabase persist
- `offer_engine.py` — expiring stock + slow items → discount suggestions
- `customer_nudge.py` — idle/first_add/pre_checkout/post_order nudges
- `churn.py` — customer churn risk scoring
- `prep_predictor.py` — daily prep quantity predictions
- `revenue_forecast.py`, `kitchen.py`, `staff_insights.py`, `complaint_patterns.py`, `pricing_suggestions.py`, `review_responder.py`, `brain_stats.py`

**Agent** (`src/agent/`): LangGraph-based agent for complex "Ask Your Restaurant" queries. Key modules:
- `graph.py`, `ask_graph.py`, `setup.py` — graph construction + lifecycle
- `coordinator.py` — splits multi-domain questions (e.g. orders + reviews) into sub-tasks run in parallel via `asyncio.gather`, then synthesizes + streams SSE
- `compaction.py` — reactive compaction: summarizes old messages via Haiku when history exceeds 75% of the context window (preserves last 6 turns)
- `trimming.py` — token counting + hard message trimming
- `memory.py` + `dream.py` — long-term store + background "dream" pruning (200 entries / 25KB per restaurant, 24h cooldown, triggered by SESSION_END hook)
- `risk_scorer.py` — dynamic LOW/MEDIUM/HIGH risk per tool+args (e.g. price change >50% upgrades MEDIUM→HIGH); drives whether a write action needs explicit confirmation
- `guardrails.py`, `audit.py`, `circuit_breaker.py`, `rag_audit.py` — safety + observability
- `knowledge_graph.py`, `profile_context.py` — context enrichment
- `nodes/` — graph nodes (router, chat, tools, response, supervision)
- `tools/` — tool registry + `parallel_executor.py` (fan-out) + `result_budget.py` (per-query result size cap); owner read/write tools in `src/tools/owner_tools.py`

**LLM** (`src/llm/`): Provider abstraction supporting Anthropic Claude. Rate limiter and guardrails included.

**Brain services** (`sling-agentic-module/src/services/`): `supabase_client.py` (pooled PG client), `hooks.py` (SESSION_END background hooks — triggers `dream`), `cost_tracker.py` (per-call LLM cost accounting), `audit_log.py`, `analytics.py`, `document_indexer.py` + `document_parser.py` (RAG), `enhanced_rag.py`, `entity_intelligence.py`, `training_data_service.py`.

**Storage**: MongoDB (primary data — orders, menu, staff, ingredients) + Supabase Postgres (customer profiles, churn scores, inventory alerts, training data, prep predictions, menu doctor reports).

**22 Brain Endpoints** (all under `/api/v1/restaurants/:rid/brain/`):

| Endpoint | Method | Feature |
|----------|--------|---------|
| `pulse` | GET | Daily pulse dashboard |
| `ask` | POST | Ask Your Restaurant (SSE stream) |
| `ask/confirm` | POST | Confirm write action from Ask |
| `menu-doctor` | GET | Menu quadrant analysis |
| `kitchen/bottlenecks` | GET | Kitchen bottleneck detection |
| `kitchen/sequence` | POST | Order cook sequence |
| `staff/insights` | GET | Staff performance analysis |
| `complaints/patterns` | GET | Complaint pattern analysis |
| `forecast` | GET | Revenue forecast (7-30 days) |
| `pricing/suggestions` | GET | Menu pricing suggestions |
| `churn` | GET | Customer churn report |
| `prep-today` | GET | Daily prep predictions |
| `inventory-alerts` | GET | Low stock + expiring alerts |
| `expected-stock` | GET | Per-ingredient expected-stock forecast (10-min cache). Powers unified inventory "Brain expected" column. Growth+ only. |
| `inventory/scan` | POST | Full inventory scan |
| `inventory/action` | POST | Dismiss/acknowledge alert |
| `offer-suggestions` | GET | AI offer suggestions |
| `offer-suggestions/activate` | POST | Activate an offer in MongoDB |
| `nudge` | POST | Customer nudge (4 triggers) |
| `reorder` | POST | Reorder suggestions |
| `review-response` | POST | AI review response |
| `stats` | GET | Brain usage statistics |

**Python-only** (not proxied via Node): `GET /brain/sessions/{restaurant_id}` and `DELETE /brain/sessions/{session_id}` live in `sling-agentic-module/src/routes/sessions.py`. If you need these over the public API, add them to `server/src/routes/brain.routes.js` + `brain.controller.js`.

### Dyno Aggregator Integration (`server/src/services/{dyno*,aggregator*}` + `client/src/components/aggregator/`)

Swiggy/Zomato connectivity via the **Dyno Windows/Android app** running on the merchant's counter PC. The app pushes events to + polls our 8-endpoint webhook server. We never call Dyno outbound. Gated by the `aggregatorSync` plan feature, off by default.

**Design spec:** `docs/superpowers/specs/2026-05-02-dyno-aggregator-rewrite-design.md`
**Implementation plan:** `docs/superpowers/plans/2026-05-02-dyno-aggregator-rewrite.md`

**Auth:** opaque encrypted token-in-path. Superadmin clicks "Rotate token" → server generates `{ token, sec }`, stores `sec` on `Restaurant.integrations.dyno.tokenSecret`, displays the URL `https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<token>/orders`. Operator pastes into Dyno's app. `verifyDynoToken` middleware decrypts via `PAYMENT_ENCRYPTION_KEY`, matches `sec` against the stored secret, sets `req.restaurant`. Returns 401 on invalid/revoked, 403 if integration disabled or plan feature off.

**The 9 endpoints** (8 webhook + 1 healthcheck) under `/api/v1/webhooks/aggregator/`:

| Method | Path | Direction | Purpose |
|---|---|---|---|
| `GET` | `/dyno/status` | public | Healthcheck (Dyno's app verifies URL) |
| `POST` | `/dyno/<T>/orders` | Dyno → us | Push new orders (vendor-adapter parses `data` blob) |
| `GET` | `/dyno/<T>/:rid/orders/status` | Dyno polls | Returns pending actions (codes 1, 3, 5) within 24h |
| `POST` | `/dyno/<T>/orders/:oid/status` | Dyno → us | Reports back (transitions: 1→2, 3→4, 5→6) |
| `POST` | `/dyno/<T>/:rid/orders/history` | Dyno → us | 40-order history dump (after we set `requestOrderHistory: true`) |
| `GET` | `/dyno/<T>/:rid/items` | Dyno polls | Returns pending DynoStockChange rows + `getAllItems` flag |
| `POST` | `/dyno/<T>/:rid/items` | Dyno → us | Full catalog snapshot (after we set `requestAllItems: true`) |
| `POST` | `/dyno/<T>/:rid/items/status` | Dyno → us | Item stock-change result; marks DynoStockChange processed |
| `POST` | `/dyno/<T>/:rid/categories/status` | Dyno → us | Category stock-change result |
| `POST` | `/dyno/<T>/errors` | Dyno → us | Dyno's app self-error log → AggregatorAlert(type='dyno_error') |

**Status code state machine** (per DAMS contract):
- 0 = new (just received)
- 1 = please-accept → 2 = accepted (Dyno confirms)
- 3 = please-ready → 4 = ready (Dyno confirms)
- 5 = please-reject → 6 = rejected (TBD pending Dyno confirmation; placeholder behaviour ships in Phase 1)

**Operator workflow** (no outbound HTTP from server):
- Operator clicks Accept on aggregator order → `setDynoTargetStatus(orderId, 1)` → `Order.dynoStatusCode = 1`. Dyno polls within seconds, sees code 1, drives Swiggy/Zomato to accept, POSTs back `{ statusCode: 2 }`. We flip `Order.status = 'received'`.
- Same pattern: Mark Ready (3 → 4), Reject (5 → 6, with `AggregatorAlert(type='reject_unconfirmed')` placeholder until Dyno confirms reject codes).
- Pending UI: while `dynoStatusCode ∈ {1, 3, 5}`, `<DynoSyncStatus order={order} />` renders `Sending Accept/Ready/Reject to Dyno…` indicator on order cards.
- Stale-pending detector cron (every 5 min) flags Orders stuck >5 min as `AggregatorAlert(type='sync_failed')` with 1-hour de-dup.

**Item availability sync:**
- Owner toggles `MenuItem.isAvailable` → if mapped to Swiggy/Zomato (`externalIds.swiggyItemId` / `zomatoItemId`), insert one `DynoStockChange` row per vendor.
- Dyno polls `GET /:rid/items`, drives the aggregator, POSTs back `/items/status` with `isProcessed: true`. Row clears.

**Models:**
- `Order` — added `dynoStatusCode` (0/1/2/3/4/5/6), `dynoStatusResponse` (Mixed), `dynoStatusUpdatedAt` (Date) + sparse compound index.
- `Restaurant.integrations.dyno` — added `tokenSecret`, `tokenIssuedAt`, `tokenLastUsedAt`, `requestOrderHistory`, `requestAllItems`.
- `AggregatorAlert` — enum extended with `'reject_unconfirmed'`, `'dyno_error'`.
- New: `DynoStockChange` (queue of pending stock changes), `DynoOrderHistory` (one snapshot per restaurant), `DynoCatalog` (one snapshot per restaurant + vendor).

**Removed in 2026-05-02 rewrite** (deprecated by the actual DAMS contract):
- `dynoClient.js` (no outbound API exists)
- `dynoSyncQueue.js` (queue for outbound calls that don't exist)
- `dynoHmac.middleware.js` (DAMS contract uses no body signing)
- `DYNO_BASE_URL`, `DYNO_WEBHOOK_SECRET` env vars

**Auth env var:** `PAYMENT_ENCRYPTION_KEY` (64 hex chars) — same key used by other secret-at-rest features.

**Known limitations:**
- Single-process polling response — fine for Phase 1; multi-process needs a shared cache layer.
- Reject codes 5/6 are placeholder until Dyno confirms their app handles them.
- No HTTP access logger in this project, so no token redaction needed yet — add when introducing morgan/pino.

### Client Dashboard (`client/src/`)

- **State:** `store/authStore.js` (Zustand + `persist`) stores JWT and decoded user. Token is persisted in `localStorage` under key `tableos-auth`.
- **Routing:** `App.jsx` — owner routes under `OwnerLayout`, superadmin routes under `SuperadminLayout`, kitchen at `/kitchen`, landing at `/landing`.
- **API:** `src/api/` — axios instances with `Authorization: Bearer <token>` header injected from the store.
- **Pages:** `pages/owner/` (dashboard, menu, tables, table-map, take-order, orders, KDS, riders, reviews, complaints, analytics, staff, onboarding), `pages/superadmin/`, `pages/kitchen/`, `pages/LandingPage.jsx`.
- **Fast POS** (`pages/owner/QsrPosPage.jsx`, route `/qsr-pos`, plan-gated on `fastPos`): counter POS used by both **cafe** and **qsr** segments. Responsive — desktop keeps a fixed `w-80` cart sidebar; mobile collapses into a sticky footer bar + slide-up cart sheet. Customer name/phone row sits directly under the tabs (above the category chips), gated by `restaurant.settings.fastPos.captureCustomer` (default `true`; owners toggle in Settings → Fast POS). Keyboard shortcuts 1–9/Tab/Enter/Esc/F1 bypass touch devices automatically (inputs skip the handler).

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
- `Order.status`: `received` → `preparing` → `ready` → `served` | `delivered` (plus `out_for_delivery`, `cancelled`, `pending_approval`, `rejected`, `payment_pending`; aggregator rejections set `cancelled`)
- `Order.source`: `dinein | delivery | swiggy | zomato` — `externalOrderId` / `externalVendor` link back to Dyno
- `Order.orderType`: `dine_in` | `delivery` | `counter`; `Order.tableType`: `dine_in` | `room` | `counter` (room service detection)
- `Order.paymentMethod`: `cash` | `upi` | `card` | `online` | `manual` | null
- `MenuItem.priceVariants[]` — AC/non-AC, Half/Full, etc. (drives PWA pricing by table zone)
- `MenuItem.availabilityMode`: `auto` | `manual` + `manualUnavailableUntil` — in `auto`, `isAvailable` is derived from Recipe BOM vs `Ingredient.currentStock` by the mutator's recompute. In `manual`, owner intent sticks until reset or `manualUnavailableUntil` passes (a 5-min cron auto-resets).
- `MenuItem.swiggyItemId` / `zomatoItemId` / `externalStock` — aggregator mapping + stock sync
- `Ingredient.currentStock` is the one source of truth for stock. `minimumStock` is the par level; `suggestedMinimumStock` / `suggestedMinimumStockAt` / `suggestedMinimumStockBasis` are written nightly by the Brain `par_suggester` orchestrator (Growth+). Owners click Accept to copy suggested → minimum.
- `StockLog` — append-only, signed `quantity`. Every `stockMutator` call writes one log per ingredient delta with `type` ∈ `purchase | consumption | waste | adjustment | production` and `referenceType` tagging the source.
- `Restaurant.flags.unifiedInventory` (Phase A backend — menu-bridge + mutator active), `Restaurant.flags.unifiedInventoryPage` (Phase D UI — replaces legacy `InventoryPage` + `DailyStockTab` with `UnifiedInventoryPage`).
- `Restaurant.integrations.dyno` — encrypted access token + per-vendor resIds, last webhook timestamps, `pausedUntil`
- `AggregatorAlert` — operator attention queue for unmapped_item / parse_failed / duplicate_order / outbound_failed
- `Group` — shared cart for group orders; `joinCode` (6-digit) and `joinLink`

### Unified Inventory Architecture

Single-mental-model inventory system (see `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md`). Shipped in 4 phases, all merged to main:

- **Phase A** — `stockMutator.service.js` is the one write path for `Ingredient.currentStock`. Writers: orders (`inventory.service.js:deductRecipeStock`), PO receive, daily stock patch + submit + reopen, waste, stock-take. Each call writes `StockLog` and runs `recomputeAvailability(restaurantId, ingredientIds)` — computes `maxServable = min(floor(currentStock / recipe.quantity))` per linked MenuItem, flips `isAvailable`, emits `menu:availability_changed` socket. Manual-mode dishes are skipped by recompute.
- **Phase B** — Brain "expected stock" forecast per ingredient. Node proxy `GET /brain/expected-stock` (10-min cache) → Python orchestrator `expected_stock.py` (opening + today's consumption + 4-week hourly pattern). Returns `confidence: high | medium | low | insufficient_data`.
- **Phase C** — Brain par suggester. Nightly job writes `Ingredient.suggestedMinimumStock` (formula: `avg_daily_usage × lead_time_days × 1.2 safety`). Owner clicks Accept → `POST /inventory/ingredients/:id/accept-suggested-par` copies to `minimumStock`. Bulk variant: `POST /inventory/accept-all-suggested-pars`.
- **Phase D** — `GET /inventory/unified?date=YYYY-MM-DD` returns everything (current / expected / par / suggested / register entry / linkedDishes with maxServable) in one payload. Consumed by `UnifiedInventoryPage.jsx` with tab views: `all · register · alerts · dashboard · ingredients · recipes · preparations · suppliers · stock-report · stock-take · purchase-orders · waste`. Legacy tabs (`InventoryPage.jsx`, `DailyStockTab.jsx`) still exist as sub-components re-exported into the unified page.

New menu-availability endpoints: `POST /menu/items/:id/availability` (manual override, optional `until`), `POST /menu/items/:id/availability/reset` (back to auto). Controller: `menuAvailability.controller.js`. Internal brain write-back: `PATCH /internal/restaurants/:rid/menu-items/:id/availability` (used by LangGraph owner tools).

### Dashboard Today's Report

`GET /restaurants/:rid/orders/today-summary` (`todayReport.controller.js`) — one `$facet` aggregation returns totals / pipeline / byChannel (dine-in/delivery/counter/room — `tableType === 'room'` wins over `orderType`) / byPayment (`manual` folds into `cash`, `null` → `unpaid`) / byTimeSlot / hourly[24] / topItems[5] / deliveryAvgMinutes. Auth `requireOwnerOrManager`, no plan gate (operational, not analytics). Timezone-aware via `dateRangeInTZ` (same helper used in `inventory.controller.js`). Rendered on `/dashboard` by `TodayReportCard.jsx` with segment-aware sub-layouts (restro MVP shipped; cafe/qsr/cloud_kitchen variants are Phase 2).

## Key Patterns

- The server uses ES modules (`"type": "module"`) — use `import`/`export` throughout.
- The server uses `node --watch` for dev (no nodemon).
- All API responses follow `{ error: 'message' }` for errors; controllers throw or pass to the global error handler.
- Images are uploaded to Digital Ocean Spaces (S3-compatible); local `uploads/` folder is used as a fallback/static mount.
- CORS allows all `localhost:517x` ports automatically for dev; production origins are controlled by `CLIENT_URL`, `PWA_URL`, and `PWA_DOMAIN` env vars.
- Superadmin login at `/superadmin/login` (client); uses a separate JWT with role `superadmin`.
- Auth uses httpOnly cookies (`rb_auth`) alongside `Authorization: Bearer` headers for brain endpoints.
- Brain endpoints use plan-feature gating (`requirePlanFeature`) — features like `brainAsk`, `menuMatrix`, `inventory`, `deadHourOffers`, `repeatCustomer`, `digest`, `brainExpectedStock`, `brainSuggestedPar`, `aggregatorSync`.
- Any code that mutates `Ingredient.currentStock` MUST call `updateIngredientStock` from `stockMutator.service.js`. Direct `$set`/`$inc` on `currentStock` outside the mutator breaks menu availability, StockLog, aggregator sync, and the brain forecast loop. Grep for `currentStock` outside `stockMutator.service.js` + `models/` should only match reads.
- **KOT (Kitchen Order Tickets):** Every `printOrderReceipt` call site also calls `printOrderKOT(order, restaurant, { triggeredBy })` from `server/src/services/kot.service.js`. Both functions queue a `PrintJob` (with `printerKey: 'bill'` for receipts, `'kot'` for KOTs) whenever `settings.printerType !== 'none'`. The print agent (EXE or Android app) drains the queue and routes by `printerKey` to the right physical printer. Browser-side `KotReprintMenu` / "Print bill" buttons remain as manual fallback. Slips have no prices, double-height item names, station tags via `[STATIONNAME]`, and special instructions in inverse text. The `Order.kotPrints[]` array is the audit trail. Toggle: `Restaurant.settings.kot.enabled` (default `true`). Manual reprint endpoint: `POST /restaurants/:rid/orders/print { orderId, type: 'kot', kotSequence? }`. Bluetooth raw-bytes endpoint: `GET /orders/:id/receipt-escpos?type=kot`. Test print: `POST /restaurants/me/settings/test-print?type=kot`.
- Supabase migrations are in `sling-agentic-module/supabase/migrations/` (6 migration files).
- **Webhook middleware ordering:** raw-body routers (e.g. `aggregator.webhook.routes.js`) MUST mount in `app.js` BEFORE `express.json()` — otherwise JSON parsing consumes the buffer and HMAC verification fails.
- **Secret-at-rest:** use `encryptSecret` / `decryptSecret` from `server/src/utils/encryption.js` for any third-party access token stored on a `Restaurant` document. Requires `PAYMENT_ENCRYPTION_KEY` to be exactly 64 hex chars (32 bytes).
- **Print agent unification (Phase 1, 2026-05-06 spec):** Every receipt and KOT queues to `PrintJob` with a `printerKey` (`bill`, `kot`, or custom station). `print:job` socket event fires to `restaurant:${rid}` room. The desktop EXE (Windows V1, `print-agent-desktop/`) or Android app (Phase 2) connects with an `agentToken`, drains the queue, and dispatches to the right physical printer via `printerRouter.routeAndPrint`. Drivers: `printers/bluetooth.js` (noble), `printers/windowsQueue.js`, `printers/lan.js`. First-to-ack wins (Mongo conditional update on `status: 'pending'`). Pending jobs auto-expire after 1 hour. Three printer modes: `agent` (default, silent), `bluetooth` (browser-side Web Bluetooth manual), `browser_print` (`window.print()` dialog). Endpoint: `GET /restaurants/me/print-agent/status` drives the dashboard's `<AgentStatusPill>`. **Deploy step:** before deploying this feature, run `cd server && node src/scripts/migrate-printer-types.js` once to migrate any restaurants on legacy `printerType` values (`lan/usb/local/network/browser`) to the new enum (`agent/browser_print/bluetooth`). Idempotent; safe to re-run.
- **Multi-device pairing + Phase 2 server foundation (2026-05-21 spec):** Replaces the single `printAgentToken` field with `Restaurant.printAgents[]` array (subdoc: `token`, `agentId`, `deviceLabel`, `platform: 'windows'|'android'`, `version`, `printerKeys`, `lastSeenAt`, `createdAt`). Sparse multikey index on `printAgents.token`. The single `printAgentToken` field stays for one release as a deprecated read-only fallback — search `TODO(print-agent-v2)` for removal sites.
  - **Pairing endpoints (new):**
    - `POST /restaurants/me/print-agent/pair/start` (owner) → creates a `PairingSession` (10-min TTL, partial-filter unique index on `shortCode` when `status: 'pending'`); returns `{ pairingId, shortCode: 'XXX-YYY' (Crockford base32, no 0/O/1/I/L), qrPayload, expiresAt }`. The QR payload encodes `{ v:1, url, code }`; `url` falls back to `https://api.restrobomb.com` and emits a warn in non-production if env unset (`PUBLIC_API_BASE_URL`/`API_BASE_URL`).
    - `POST /print-agent/pair/claim` (unauthenticated, rate-limited 5/min/IP) → consumes the short code via atomic `findOneAndUpdate({ status: 'pending' })` (race-safe — only one caller wins), returns `{ token, serverUrl }`, pushes a new entry to `printAgents[]`. Idempotent on same `agentId` (retry returns the same token without duplicate entry).
    - `GET /print-agent/version` (unauthenticated) → returns `{ windows, android }` version + CDN URL from env vars `PRINT_AGENT_{WINDOWS|ANDROID}_{VERSION|URL}`.
    - `DELETE /restaurants/me/print-agent/:agentId` (owner) — pulls a paired device from `printAgents[]` so its next socket op fails auth and the app returns to its pair screen.
  - **Socket auth:** the `agentToken` handshake now looks up via `$or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }]`. Matched token stashed on `socket.data.agentToken`.
  - **`agent:hello`:** updates the specific `printAgents.$` subdoc that matches the connecting token (`agentId`, `version`, `printerKeys`, `lastSeenAt`). Falls back to the legacy `printAgentStatus` subdoc only when no array entry matched.
  - **`getPrintAgentStatus` response shape:** `{ agents: [{ agentId, deviceLabel, platform, version, printerKeys, lastSeenAt, connected }], anyConnected, totalAgents }`. Each `connected` derives from `lastSeenAt` within 90s. Legacy `printAgentStatus` surfaces as a single `'Legacy EXE'` entry only when `printAgents[]` is empty.
  - **Legacy gates dropped:** the three `printerType === 'lan'` checks in `printOrderEscpos`, `testPrint`, and `postPrintInvoice` are gone. All three controllers now queue via `queuePrintJob` regardless of transport. After the prior printer-type migration, restaurants with `printerType: 'agent'` use these endpoints normally.
  - **Decommissioned and deleted:** `printPdfToNetwork` function (PDF-over-HTTP); HTTP-poll relay endpoints (`/me/print-jobs` GET+PATCH, `/me/print-relay-keys/*` POST+GET+DELETE); `PrintRelayKey` model; `authenticateRestaurantOrPrintRelay` middleware + `requireRestaurantOrPrintRelay` export.
  - **Deploy step:** after pulling this code, run `cd server && node src/scripts/migrate-print-agents.js` once. Idempotent. Populates `printAgents[]` from the legacy `printAgentToken` field for every existing restaurant.
- **Dashboard pairing UI (2026-05-21):** Replaces the previous `window.prompt(token)` flow that mobile Safari would silently swallow.
  - **Components:** `PairNewDeviceModal` (QR via `qrcode.react` + 6-char code + countdown + agent-arrival polling at 3s + success flip), `PairedDevicesList` (per-device status pills + revoke buttons, polls `/print-agent/status` every 15s), revamped `PrinterModeSelector` (legacy-enum warning banner + paired-devices list embedded under Agent mode), aggregate `AgentStatusPill` showing "N agents connected" / "M of N offline" / "Legacy printer mode — click to fix".
  - **`printDispatcher` service** (`client/src/services/printDispatcher.js`): single entry point for manual "Print X" clicks. Decides between agent-queue (POST to server), Web Bluetooth one-shot, or `window.print()` based on `printerType` + live agent connectivity. Never leaves the operator stuck — every click results in either a silent queue, a one-click pair-and-print, or a system dialog.
  - **API helpers** (`client/src/api/printAgent.js`): wraps the three pairing endpoints (`startPairing`, `getAgentStatus`, `revokeAgent`).
  - **Fixed audit issues** (per `docs/audit-2026-05-21-printing-end-to-end.md`): 4.4 (`KotReprintMenu` branching now uses `restaurant` prop + `dispatchPrint`), 4.5 (`billPrinterReady` predicate), 6.1 (`PrinterModeSelector` legacy-enum handling), 6.2 (`window.prompt` deleted), 6.3 (hardcoded EXE download URL replaced with link to `/print-agent/version`), 6.4 (stale legacy-enum branches across `TableMapPage`, `OnboardingWizard`, plus stale UI text), 6.5 (aggregate status pill).
  - **Onboarding wizard printer step:** simplified — 4-radio picker (Agent / Web Bluetooth / Browser print / Skip), under Agent mode a "Pair a printer device" button opens the modal. Drops the old 5-option select + `printerUrl`/`lanPrinterIp`/`lanPrinterPort` state and PATCH fields.
  - **Dependencies:** adds `qrcode.react ^3.1.0` (~5KB) to `client/package.json`.
- **Windows EXE pairing + bug fixes (2026-05-22):** EXE consumes the dashboard's pair codes via a new local-server endpoint and persists the cloud-issued token to its config file.
  - **New setup-wizard step:** `POST /api/claim-pairing-code { code, serverUrl }` on the local 19100 server proxies to the cloud's `/api/v1/print-agent/pair/claim`. Strips hyphens, sends `agentId` + `platform: 'windows'` + `appVersion`. On 200, persists `agentToken` + `serverUrl` to `config.json`. The legacy paste-long-token path stays as an "Advanced" collapsible (`POST /api/save-token`) for one release. Wizard steps restructured: `step-pair` is the new primary first step; `step-discover` and `step-assign` follow; the legacy 4-section flow is preserved inside a hidden `legacy-sections` div.
  - **Config migration:** legacy `config.printer = { type, name, ip, port }` is auto-migrated to `config.printers.bill` on first launch using a legacy→transport map (`windows/usb → usb`, `bluetooth/ble → bluetooth`, `lan → lan`). Idempotent. Persists `printers` so later launches skip the migration path.
  - **BT driver re-discovers on cache miss:** previously, every EXE restart threw "not in noble cache" until the operator re-ran discovery. Now a missing peripheral triggers an 8-second targeted BLE scan filtered by deviceId (`rediscoverPeripheral`).
  - **BT keep-alive (5 min):** connection stays open after print via `_connectionCache` map; idle timer resets on every print; `closeAllBluetoothConnections()` runs at the top of `main.js shutdown()`. Cuts overhead from ~3s/print to <100ms. Write failures drop the cached connection so the next print reconnects fresh.
  - **Windows `copy /b` stderr capture:** `stdio: ['ignore', 'pipe', 'pipe']` instead of `'ignore'`. Failure errors now carry the printer-driver text ("system cannot find the printer", etc.) instead of a bare non-zero exit code. Available as `.stderr` + `.exitCode` properties on the thrown Error.
  - **Env overrides:** `RESTROBOMB_SERVER_URL` (operator-facing default-server fallback in `DEFAULT_CONFIG`), `RESTROBOMB_AGENT_DIR_OVERRIDE` (test config-dir override), `RESTROBOMB_SETUP_PORT` (wizard listen port override, default 19100), `RESTROBOMB_DEFAULT_SERVER_URL` (test default-server alias).
  - **Driver test seams:** `printToBluetooth(deviceId, bytes, { nobleOverride })`, `printToWindowsQueue(name, bytes, { runSyncOverride, fsOverride })`, `routeAndPrint(..., overrides)` — all accept optional injection objects so tests don't need real hardware.
  - **Closes audit issues:** 5.1, 5.2, 5.3, 5.4, 5.5.
  - **Distribute step:** build the new installer via `cd print-agent-desktop && npm run build:exe && npm run build:setup`. Upload the installer to DO Spaces and update `PRINT_AGENT_WINDOWS_URL` env var on the cloud server so `GET /print-agent/version` returns the new download URL.
- **Android print agent (2026-05-26):** Native Kotlin app at `print-agent-android/`. Same Socket.IO + `agentToken` + `print:job`/`print:ack` protocol as the Windows EXE.
  - **Pairing:** Scan QR or type 6-char code → `POST /api/v1/print-agent/pair/claim` → persist token + serverUrl to encrypted DataStore (`PrefsStore`). `agentId` is a stable UUID generated on first call.
  - **BT strategy:** Try Classic SPP first (UUID `00001101-0000-1000-8000-00805F9B34FB`); fall back to BLE GATT (writable characteristic discovery) if SDP fails. 5-min keep-alive cache by MAC mirrors the EXE's `_connectionCache`; idle eviction is lazy at next print; write failure drops the cache entry.
  - **Foreground service** (`PrintAgentService extends LifecycleService`, `foregroundServiceType="connectedDevice"`) owns `SocketIoClient` + `JobQueueManager` + `BtPrinterClient`. Persistent notification reflects connection state. Auto-starts on `BOOT_COMPLETED` via `BootCompletedReceiver` when an `AgentConfig` is persisted.
  - **Job queue:** FIFO `Channel<PrintJob>`, one print at a time. Decodes base64 payload, prints, emits `print:ack` with `{ jobId, status, agentId, error? }`. Keeps last 20 results in `JobQueueManager.recent` → `StatusBus.recent` → StatusFragment list.
  - **Status screen:** `StatusFragment` reads from `status/StatusBus` (process-wide `object` singleton with `MutableStateFlow<ConnState>`, `MutableStateFlow<PrinterConfig?>`, `MutableStateFlow<List<RecentPrint>>`, `MutableStateFlow<UpdateInfo?>` + `Channel<Unit>` for reconnect requests + `var btClient: BtPrinterClient?` so test-print shares the service's connection cache).
  - **Auto-update:** `UpdateChecker` polls `/api/v1/print-agent/version` on every `ConnState.Connected`, compares dotted-int semver against `BuildConfig.VERSION_NAME`, surfaces an "Update available — tap to install" banner that fires `Intent.ACTION_VIEW` on the APK URL. (V2 will use `ACTION_INSTALL_PACKAGE` + FileProvider for silent install.)
  - **Permissions (manifest):** `BLUETOOTH_CONNECT`/`BLUETOOTH_SCAN` (Android 12+), legacy `BLUETOOTH`/`BLUETOOTH_ADMIN`/`ACCESS_FINE_LOCATION` (max-sdk-30), `CAMERA` (QR), `FOREGROUND_SERVICE_CONNECTED_DEVICE`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `REQUEST_INSTALL_PACKAGES`. Runtime requests in `ChoosePrinterFragment` (BT permission gate) and `MainActivity` (`POST_NOTIFICATIONS` on Android 13+).
  - **Stack:** Kotlin 2.0 + AGP 8.5 + Gradle 8.7 · Min SDK 24 / Target SDK 34 · Material 3 · Coroutines · Socket.IO Java client 2.1.0 · ZXing Embedded · DataStore Preferences · `io.mockk` + JUnit 4 + `kotlinx-coroutines-test` for 43 unit tests across 7 classes · ServerSocket-based fake HTTP for `PairingApi` + `UpdateChecker` tests (avoids `com.sun.net.httpserver` module-path issues).
  - **Build:** `cd print-agent-android && ./gradlew :app:assembleRelease`. Requires `keystore.properties` + signing keystore on the build machine (template: `keystore.properties.example`). Debug builds work without keystore.
  - **Distribute step (operator):** generate keystore once via `keytool -genkey -v -keystore restrobomb-print-agent.keystore -alias restrobomb-print-agent -keyalg RSA -keysize 2048 -validity 10000`; build APK; upload to DO Spaces; set `PRINT_AGENT_ANDROID_VERSION` + `PRINT_AGENT_ANDROID_URL` env vars on the cloud server so `GET /print-agent/version` advertises the new download. See `docs/RUNBOOK-android-print-agent-pilot.md` (Task 16).
  - **SDK setup:** local builds need Android SDK + cmdline-tools. Easiest path on macOS: `brew install --cask android-commandlinetools` (use `arch -arm64` on Apple Silicon), then `sdkmanager --licenses` (pipe `yes`) + `sdkmanager "platforms;android-34" "build-tools;34.0.0" "platform-tools"`. Wire via `echo "sdk.dir=/opt/homebrew/share/android-commandlinetools" > print-agent-android/local.properties`.
