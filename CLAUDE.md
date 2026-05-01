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
| `print-agent/` + `print-agent-desktop/` | Local thermal-printer bridge (Node + Electron) | — |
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
E2E requires `.env.e2e` in `e2e/` with `E2E_BASE_URL_DASHBOARD`, `E2E_BASE_URL_PWA`, `E2E_API_BASE_URL`. Tests run sequentially (workers: 1) because they share DB state. The Dyno aggregator smoke (`aggregator-smoke.spec.js`) additionally reads `DYNO_WEBHOOK_SECRET`, `E2E_SWIGGY_RES_ID`, `E2E_SWIGGY_ITEM_ID` and auto-skips when the two IDs are unset.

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
- `ENCRYPTION_KEY` — 32+ char key for AES-256-GCM secret-at-rest (Dyno access tokens)
- `DYNO_BASE_URL` — Dyno aggregator middleware base URL (default `https://api.dyno-apis.com`)
- `DYNO_WEBHOOK_SECRET` — HMAC-SHA256 secret shared with Dyno for inbound webhook verification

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

### Dyno Aggregator Integration (`server/src/services/aggregator/` + `client/src/components/aggregator/`)

Interim Swiggy/Zomato connectivity via the **Dyno** aggregator middleware (until Urban Piper). Gated by the `aggregatorSync` plan feature and off by default.

**Design spec:** `docs/superpowers/specs/2026-04-17-dyno-aggregator-design.md`
**Implementation plan:** `docs/superpowers/plans/2026-04-17-dyno-aggregator-integration.md` (29 tasks)
**Rollout:** `docs/superpowers/rollout/2026-04-17-dyno-aggregator-rollout.md`

**Server architecture:**
- `services/aggregator/dynoClient.js` — HTTP client (axios) using per-restaurant AES-256-GCM-encrypted `accessToken`
- `services/aggregator/adapters/{swiggy,zomato}.js` — vendor-specific payload normalizers (`parseWebhook`, `mapOutgoingStatus`)
- `services/aggregator/matcher.js` — fuzzy item matcher (`normalize`, `scoreMatch`, `bestMatches`) for unmapped items
- `services/aggregator/queue.js` — in-memory retry queue with exponential backoff for outbound calls
- `services/aggregator/ring.js` — screen-targeted Socket.IO ring broadcaster (loops `aggregator:ring` every 3s until acknowledged, then `aggregator:ring_done`)
- `services/aggregator/sync.service.js` — `ingestOne(payload, deps)` — webhook → Order creation + ring + alerts
- `services/aggregator/autoSync.service.js` — optional auto-accept path (plan-feature `aggregatorAutoSync`)
- `middleware/dynoHmac.middleware.js` — raw-body `X-Dyno-Signature: sha256=<hex>` verifier (must run BEFORE `express.json()`)
- `middleware/secretCrypto.js` — `encryptSecret` / `decryptSecret` helpers using `ENCRYPTION_KEY`

**Models:**
- `Order` — new fields: `source` (`'dinein' | 'delivery' | 'swiggy' | 'zomato'`), `externalOrderId`, `externalVendor`, `externalMeta`
- `MenuItem` — new fields: `swiggyItemId`, `zomatoItemId`, `externalStock` (for bulk stock sync)
- `Restaurant` — new subdoc: `integrations.dyno` (`accessTokenEncrypted`, `swiggyResId`, `zomatoResId`, `lastSwiggyWebhookAt`, `lastZomatoWebhookAt`, `pausedUntil: { swiggy, zomato }`)
- `AggregatorAlert` (new model) — `{ restaurantId, vendor, type, payload, status: 'open'|'dismissed', createdAt }`. Types: `unmapped_item`, `parse_failed`, `duplicate_order`, `outbound_failed`.

**Routes:**

| Mount | Router file | Auth |
|-------|-------------|------|
| `POST /api/v1/webhooks/aggregator/dyno` | `routes/aggregator.webhook.routes.js` | HMAC only (pre-`express.json`) |
| `POST /api/v1/webhooks/aggregator/dyno/status` | same | HMAC only |
| `/api/v1/restaurants/:rid/aggregator/*` | `routes/aggregator.routes.js` | owner/manager + `aggregatorSync` feature |
| `/api/v1/superadmin/restaurants/:rid/aggregator/*` | `routes/superadmin.aggregator.routes.js` | superadmin only |

**Owner endpoints** (gated on `aggregatorSync`): `POST /connect`, `POST /test/:vendor`, `GET /catalog/:vendor`, `PATCH /menu/bulk-external-ids`, `GET /status`, `POST /pause`, `POST /resume`, `GET /alerts`, `POST /alerts/:id/dismiss`, `POST /sync/:vendor` (manual poll).

**Superadmin endpoints**: `POST /aggregator/token` (save encrypted token), `POST /aggregator/feature` (toggle `aggregatorSync`), `GET /superadmin/aggregator/health` (connected restaurants + 24h alert counts).

**Cron** (`cron.service.js`): adds `aggregatorReconcile` (every 5 min) — polls active Dyno-connected restaurants for missed webhooks.

**Socket events** (in addition to core events):
- `order:new_aggregator` — full order payload + plays ring sound on registered staff screens
- `aggregator:ring` — countdown tick (`{ orderId, secondsLeft }`) while awaiting accept/reject
- `aggregator:ring_done` — clears ring UI

**Client integration:**
- `hooks/useAudioUnlock.js` — localStorage-backed one-time audio unlock (browsers block autoplay without gesture)
- `hooks/useAggregatorRing.js` — REUSES shared `useSocket()`; registers `screen` on connect; handles ring events
- `components/aggregator/AudioUnlockBanner.jsx` — bottom-right prompt when unlock missing
- `components/aggregator/AggregatorRingModal.jsx` — full-screen ring overlay. Accept PATCHes `status: 'received'`, Reject PATCHes `status: 'cancelled'`
- `components/aggregator/AggregatorAlertBanner.jsx` — dashboard alert pill (grouped by type)
- `components/aggregator/ItemMappingWizard.jsx` — per-vendor bulk-map menu items; also exports `MappingWizardBody` for inline (non-modal) embedding
- `pages/owner/AggregatorHubPage.jsx` at `/aggregator` — unified hub with Overview / Item mapping / Alerts / Recent orders / Settings tabs (URL-driven via `?view=`); `/settings/integrations/dyno` redirects here. Tab components live in `components/aggregator/hub/`
- `pages/superadmin/DynoHealthPage.jsx` at `/superadmin/aggregator/health` — connected restaurants + last webhook timestamps
- `components/superadmin/DynoIntegrationPanel.jsx` — embedded in `RestaurantDetailPage` Overview tab (token save + feature toggle)
- Pages that render the ring modal (register screen): `Dashboard` (`screen='dashboard'`), `KitchenDisplay` (`screen='kds'`, rendered in all 3 return branches), `TableMapPage` (`screen='tablemap'`), `OrdersPage` (`screen='orders'`)

**Known limitations:**
- Ring service is single-process — do not run `server/npm run dev:cluster` in production until the Redis-leased version is built
- Audio unlock is per browser tab; owners need one click before the first ring plays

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
- **KOT (Kitchen Order Tickets):** Every `printOrderReceipt` call site also calls `printOrderKOT(order, restaurant, { triggeredBy })` from `server/src/services/kot.service.js`. KOTs auto-print only when `settings.printerType === 'lan'` (mirrors today's bill behaviour); Bluetooth/relay prints are click-driven via the `KotReprintMenu` component on `OrdersPage` and `BillManagementModal`. Slips have no prices, double-height item names, station tags via `[STATIONNAME]`, and special instructions in inverse text. The `Order.kotPrints[]` array is the audit trail and the source for manual reprints. Toggle: `Restaurant.settings.kot.enabled` (default `true`). Manual reprint endpoint: `POST /restaurants/:rid/orders/print { orderId, type: 'kot', kotSequence? }` (uses `forceEnabled: true` to bypass the toggle). Bluetooth raw-bytes endpoint: `GET /orders/:id/receipt-escpos?type=kot`. Test print: `POST /restaurants/me/settings/test-print?type=kot`.
- Supabase migrations are in `sling-agentic-module/supabase/migrations/` (6 migration files).
- **Webhook middleware ordering:** raw-body routers (e.g. `aggregator.webhook.routes.js`) MUST mount in `app.js` BEFORE `express.json()` — otherwise JSON parsing consumes the buffer and HMAC verification fails.
- **Secret-at-rest:** use `encryptSecret` / `decryptSecret` from `middleware/secretCrypto.js` for any third-party access token stored on a `Restaurant` document. Requires `ENCRYPTION_KEY` ≥ 32 chars.
