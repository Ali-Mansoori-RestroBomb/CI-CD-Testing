# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**RestroBomb** (formerly TableOS) is a restaurant SaaS platform. Customers scan a table QR code, open the Customer PWA (no app install), order, and track live. The kitchen sees orders on a KDS in real time. Owners manage everything from the Dashboard.

Monorepo with multiple apps + AI brain microservice + E2E tests, all sharing one backend:

| Directory | App | Default Port |
|-----------|-----|-------------|
| `server/` | Node.js + Express API + Socket.IO | 5000 |
| `client/` | Owner/staff/superadmin dashboard (React + Vite + Tailwind + Zustand) | 5173 |
| `customer-pwa/` | Customer scan-to-order PWA (React + Vite + Tailwind, installable) | 5174 |
| `fleet-pwa/` | Rider delivery app (React + Vite + Tailwind) | 5175 |
| `cms-app/` | Website CMS for the SEO team (React + Vite + Tailwind), served at cms.restrobomb.com | 5176 |
| `sling-agentic-module/` | AI Brain (Python + FastAPI + LangGraph) | 8080 |
| `e2e/` | Playwright full-flow tests | — |
| `print-agent-desktop/` | Local thermal-printer bridge (Electron + noble for BT) — Windows EXE | — |
| `print-agent-android/` | Native Kotlin Android app — same `print:job` protocol over BT SPP/BLE | — |
| `website/` | Marketing site | — |
| `docs/` | Product docs + test cases (see `docs/superpowers/specs/` + `plans/`) | — |
| `tools/` | One-off scripts | — |

## Development Commands

### Server
```bash
cd server
npm run dev          # node --watch server.js (hot reload, no nodemon)
npm run dev:cluster  # cluster mode with hot reload
npm run seed         # create superadmin (run once after first deploy or DB reset)
npm run preflight    # deploy preflight check (env vars, routes, brainClient)
npm start            # production
```

### Client / Customer PWA / Fleet PWA
```bash
cd client          # or customer-pwa, fleet-pwa, cms-app
npm run dev        # vite dev server
npm run build      # production build
npm run preview    # client only — preview production build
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
Requires `.env.e2e` in `e2e/` with `E2E_BASE_URL_DASHBOARD`, `E2E_BASE_URL_PWA`, `E2E_API_BASE_URL`. Tests run sequentially (`workers: 1`) — they share DB state. The Dyno aggregator smoke (`aggregator-smoke.spec.js`) also reads `E2E_SWIGGY_RES_ID`, `E2E_SWIGGY_ITEM_ID` and auto-skips when unset.

## Environment Variables

**`server/.env`** (copy from `.env.example`):
- `MONGODB_URI`, `JWT_SECRET` (min 32 chars), `PORT` (default 5000)
- `CLIENT_URL`, `PWA_URL` — CORS origins for dashboard and PWA
- `PWA_DOMAIN` — if set (e.g. `restrobomb.com`), any subdomain is allowed as a CORS origin
- `SUPERADMIN_USERNAME`, `SUPERADMIN_PASSWORD`
- `SMTP_*` — Nodemailer for credentials/invoice email
- `DO_SPACES_*` — Digital Ocean Spaces (S3-compatible) for image uploads
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL` — Web Push
- `CLAUDE_API_KEY` — Anthropic SDK for AI mood/chat/digest (Growth+ features)
- `CLAUDE_DAILY_MAX_CALLS` — optional in-memory daily cap on Claude API calls
- `BRAIN_URL` — Sling brain service URL (default `http://127.0.0.1:8080`)
- `WHATSAPP_AUTH_KEY_ROWS` — WhatsApp instances whose signal keys live in `WhatsappAuthKey` rows: `all` or a comma list of instance keys (`platform`, `restaurant_<id>`). Unset, keys stay on `WhatsappAuthState.keys`, and each key change rewrites that record (up to 7.7 MB) into the oplog, which was most of the Atlas disk. Listing an instance moves its keys on next link, keeping the old copy; removing it moves the newest keys back. Change with `pm2 reload <app> --update-env`.
- `PAYMENT_ENCRYPTION_KEY` — **64-char hex (32 bytes)** AES-256-GCM key for secrets-at-rest. Used by Dyno token-in-path auth, payment-gateway credentials, superadmin token rotation. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- `PRINT_AGENT_{WINDOWS|ANDROID}_{VERSION|URL}` — drives `GET /print-agent/version`
- `PUBLIC_API_BASE_URL` / `API_BASE_URL` — embedded in pairing QR payload (falls back to `https://api.restrobomb.com`)
- `DASHBOARD_BUNDLE_DIR` — where the built dashboard lives on this server (default `../client/dist`); the offline hub (print-agent-desktop) downloads it from `GET /print-agent/dashboard-bundle/*` while online and serves it from the counter PC's LAN during an outage
- `MENU_EXTRACTION_ENABLED` — photo → menu extraction superadmin routes (default off → 404)
- `SUPPORT_HOURS` — support chat hours shown to owners, `"HH:MM-HH:MM <IANA tz>"` (default `09:00-21:00 Asia/Kolkata`; informational, never blocks sending); `SUPPORT_STALE_MINUTES` — minutes an unclaimed chat waits before the stale flag (default 10); `SUPPORT_ALERT_EMAIL` — optional recipient of the stale-chat email (needs SMTP)

**`sling-agentic-module/.env`**: `MONGODB_URI` (same as server), `DATABASE_URL` (Supabase PG), `ANTHROPIC_API_KEY`, `PRIMARY_MODEL` (e.g. `claude-haiku-4-5-20251001`).

**`client/.env`** and **`customer-pwa/.env`**: `VITE_API_BASE_URL` (e.g. `http://localhost:5000/api/v1`), `VITE_SOCKET_URL` (e.g. `http://localhost:5000`).

## Architecture

### Server (`server/src/`)

`server.js` creates the HTTP server, attaches `socket.io`, connects to MongoDB, starts cron jobs, then imports Express `app`.

`src/app.js` wires Express middleware (Helmet, CORS, rate-limit) and mounts all routes under `/api/v1`:
- `/public` — unauthenticated customer flows (resolve table, menu, place order, status, review, waitlist)
- `/auth` — owner/staff JWT login; `/rider` — fleet rider auth
- `/restaurants/*` — all authenticated owner/staff routes
- `/superadmin` — platform admin routes
- `/webhooks/aggregator/dyno/*` — Dyno → us (raw-body, see Gotchas)

**Auth middleware** (`src/middleware/auth.middleware.js`): JWT decode → `req.user = { id, email, role, restaurantId }`. Pre-composed exports: `requireOwner`, `requireSuperadmin`, `requireOwnerOrManager`, `requireKitchen`, `requireBilling`, etc.

**Roles:** `owner`, `manager`, `supervisor`, `kitchen`, `cashier`, `superadmin`. Riders use a separate JWT via `riderAuth.controller.js`.

**Key services** (`src/services/`):
- `brainClient.js` — HTTP proxy to Sling FastAPI (`get`/`post`/`streamPost` SSE). Returns `null` on failure → controllers return 503. Custom per-endpoint timeouts (5s default, 15s review/chat, 30s pricing, 60s inventory, 120s scan/churn/pulse).
- `brainBudget.js` — per-restaurant daily AI call limits by plan tier
- `cron.service.js` — complaint escalation (15 min), WhatsApp review nudge (15 min), weekly AI digest (Mon 8AM IST), mood presets refresh
- `digest.service.js`, `email.service.js`, `printer.service.js` (ESC/POS), `invoice.service.js` (PDFKit GST), `qr.service.js`, `push.service.js` (Web Push), `groupCart.service.js`, `eta.service.js`
- `kot.service.js` — Kitchen Order Tickets (see Gotchas)
- **`stockMutator.service.js` — single write path for `Ingredient.currentStock`** (see Gotchas — this rule is non-negotiable)

**Socket** (`src/sockets/order.socket.js`): emits `order:new` (kitchen), `order:updated` (customer), `order:ready` (dashboard), `session:closed` (customer), `group:cart_updated` (group members), `menu:availability_changed` (PWA + dashboard + KDS when auto-flip via mutator). Redis adapter available for cluster mode. Staff sockets join screen-gated rooms via `screen:register`/`screen:deregister` — used by aggregator ring broadcasts to target `screen:${rid}:${screen}` (`dashboard|kds|tablemap|orders`).

**Plan-gating:** AI features (Mood Engine, Menu Chat, Weekly Digest), delivery, group ordering, waitlist, CSV import, full analytics, invoice PDF, web push are Growth+ only. Checked via `requireActivePlan` + `requirePlanFeature` against `restaurant.plan.tier` and `restaurant.plan.isActive`. Plan-feature keys include: `brainAsk`, `menuMatrix`, `inventory`, `deadHourOffers`, `repeatCustomer`, `digest`, `brainExpectedStock`, `brainSuggestedPar`, `aggregatorSync`, `fastPos`.

**Brain routes** (`src/routes/brain.routes.js`): ~22 endpoints under `/api/v1/restaurants/:rid/brain/*` (pulse, ask, ask/confirm, menu-doctor, kitchen/bottlenecks, kitchen/sequence, staff/insights, complaints/patterns, forecast, pricing/suggestions, churn, prep-today, inventory-alerts, expected-stock, inventory/scan, inventory/action, offer-suggestions, offer-suggestions/activate, nudge, reorder, review-response, stats). All require `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature`. Controller: `brain.controller.js`. **Python-only** (not proxied): `GET /brain/sessions/{rid}` and `DELETE /brain/sessions/{sid}` in `sling-agentic-module/src/routes/sessions.py`.

### Sling Brain (`sling-agentic-module/src/`)

Python FastAPI at port 8080 (internal). Node proxies via `brainClient.js`.

- **`app.py`** — registers routers, initializes LangGraph agent + MongoDB on startup, wires SESSION_END hooks (`services/hooks.py`)
- **`routes/`** — one file per brain feature, calls orchestrators
- **`orchestrator/`** — business logic (MongoDB aggregation + optional LLM augmentation). Examples: `pulse`, `ask` + `ask_classifier`, `menu_doctor`, `inventory_alerts`, `inventory_scan`, `offer_engine`, `customer_nudge`, `churn`, `prep_predictor`, `revenue_forecast`, `kitchen`, `staff_insights`, `complaint_patterns`, `pricing_suggestions`, `review_responder`, `expected_stock`, `par_suggester`
- **`agent/`** — LangGraph for "Ask Your Restaurant":
  - `graph.py`, `ask_graph.py`, `setup.py` — graph construction + lifecycle
  - `coordinator.py` — splits multi-domain questions, runs sub-tasks in parallel via `asyncio.gather`, streams synthesis as SSE
  - `compaction.py` — reactive summarization via Haiku when history exceeds 75% of context window (preserves last 6 turns); `trimming.py` — token counting + hard trim
  - `memory.py` + `dream.py` — long-term store + background pruning (200 entries / 25KB per restaurant, 24h cooldown, SESSION_END-triggered)
  - `risk_scorer.py` — dynamic LOW/MEDIUM/HIGH per tool+args (e.g. price change >50% upgrades MEDIUM→HIGH); drives confirmation requirement
  - `guardrails.py`, `audit.py`, `circuit_breaker.py`, `rag_audit.py`, `knowledge_graph.py`, `profile_context.py`
  - `nodes/` (router/chat/tools/response/supervision), `tools/` (registry + `parallel_executor.py` + `result_budget.py`; owner read/write in `src/tools/owner_tools.py`)
- **`llm/`** — provider abstraction (Anthropic Claude), rate limiter, guardrails
- **`services/`** — `supabase_client.py` (pooled PG), `hooks.py`, `cost_tracker.py`, `audit_log.py`, `analytics.py`, `document_indexer.py` + `document_parser.py` (RAG), `enhanced_rag.py`, `entity_intelligence.py`, `training_data_service.py`

**Storage**: MongoDB (orders, menu, staff, ingredients) + Supabase Postgres (customer profiles, churn, inventory alerts, training data, prep predictions, menu doctor reports). Supabase migrations in `sling-agentic-module/supabase/migrations/`.

### Dyno Aggregator Integration (`server/src/services/{dyno*,aggregator*}` + `client/src/components/aggregator/`)

Swiggy/Zomato connectivity via the **Dyno Windows/Android app** running on the merchant's counter PC. The app pushes events to + polls our webhook server. **We never call Dyno outbound.** Gated by `aggregatorSync` plan feature, off by default. Spec: `docs/superpowers/specs/2026-05-02-dyno-aggregator-rewrite-design.md`.

**Auth:** opaque encrypted token-in-path. Superadmin "Rotate token" → server generates `{ token, sec }`, stores `sec` on `Restaurant.integrations.dyno.tokenSecret`, displays URL `https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<token>/orders`. `verifyDynoToken` middleware decrypts via `PAYMENT_ENCRYPTION_KEY`, matches `sec`, sets `req.restaurant`. 401 invalid/revoked, 403 if integration disabled or plan feature off.

**Endpoints** under `/api/v1/webhooks/aggregator/dyno/`:
- `GET /status` (public healthcheck)
- `POST /<T>/orders` (Dyno → us, new orders), `GET /<T>/:rid/orders/status` (Dyno polls pending codes 1/3/5 within 24h), `POST /<T>/orders/:oid/status` (Dyno reports back), `POST /<T>/:rid/orders/history` (after we set `requestOrderHistory: true`)
- `GET /<T>/:rid/items` (Dyno polls pending `DynoStockChange` rows + `getAllItems` flag), `POST /<T>/:rid/items` (full catalog snapshot when `requestAllItems: true`), `POST /<T>/:rid/items/status`, `POST /<T>/:rid/categories/status`
- `POST /<T>/errors` (Dyno self-error log → `AggregatorAlert(type='dyno_error')`)

**Status code state machine** (per DAMS contract): `0` new → `1` please-accept → `2` accepted · `3` please-ready → `4` ready · `5` please-reject → `6` rejected (5/6 placeholder pending Dyno confirmation).

**Operator workflow** (zero outbound HTTP): Accept click → `setDynoTargetStatus(orderId, 1)` → `Order.dynoStatusCode = 1`. Dyno polls within seconds, drives Swiggy/Zomato, POSTs back `{ statusCode: 2 }`. We flip `Order.status = 'received'`. Same pattern for Mark Ready (3→4) and Reject (5→6, `AggregatorAlert(type='reject_unconfirmed')` placeholder). While `dynoStatusCode ∈ {1,3,5}`, `<DynoSyncStatus>` shows pending indicator. Stale-pending cron (5 min) flags Orders stuck >5 min as `AggregatorAlert(type='sync_failed')` with 1-hour de-dup.

**Item availability sync:** Owner toggles `MenuItem.isAvailable` → if mapped (`externalIds.swiggyItemId`/`zomatoItemId`), insert one `DynoStockChange` row per vendor. Dyno polls `/items`, drives the aggregator, POSTs back `/items/status` with `isProcessed: true`. (Note: `enqueueAggregatorAvailabilitySync` in `stockMutator.service.js` is currently a no-op stub — stock-driven availability does not yet sync.)

**Models:** `Order` adds `dynoStatusCode/Response/UpdatedAt` + sparse compound index. `Restaurant.integrations.dyno` adds `tokenSecret`, `tokenIssuedAt`, `tokenLastUsedAt`, `requestOrderHistory`, `requestAllItems`. `AggregatorAlert` enum includes `reject_unconfirmed`, `dyno_error`. New collections: `DynoStockChange`, `DynoOrderHistory`, `DynoCatalog`.

### Client Dashboard (`client/src/`)
- **State:** `store/authStore.js` (Zustand + `persist`) — JWT + decoded user in `localStorage` under key `tableos-auth`
- **Routing:** `App.jsx` — `OwnerLayout`, `SuperadminLayout`, `/kitchen`, `/landing`
- **API:** `src/api/` — axios with `Authorization: Bearer <token>` from the store
- **Pages:** `pages/owner/` (dashboard, menu, tables, table-map, take-order, orders, KDS, riders, reviews, complaints, analytics, staff, onboarding), `pages/superadmin/`, `pages/kitchen/`
- **Fast POS** (`QsrPosPage.jsx`, `/qsr-pos`, gated on `fastPos`): counter POS for **cafe** and **qsr** segments. Desktop `w-80` cart sidebar; mobile collapses to sticky footer + slide-up sheet. Customer name/phone row under tabs, gated by `restaurant.settings.fastPos.captureCustomer` (default `true`). Keyboard shortcuts 1–9/Tab/Enter/Esc/F1 skip touch devices and inputs.

### Customer PWA (`customer-pwa/src/`)
**Kiosk screen lock** (`kiosk/useKioskScreenLock.js`, `flags.kioskScreenLock`, default off, exposed as `screenLock` on the public kiosk-config): full screen on the first tap and again on the next tap if someone leaves, back button held, Esc needs a long hold where Keyboard Lock exists, and the exit PIN releases it. `holdsScreen` keeps it to `mode === 'tablet'`, never a customer's phone. A web page cannot stop Home or the app switcher; that needs a device-level lock. Set an exit PIN before turning it on: with no PIN set, the pad refuses every entry.
No auth — customers identified by name/phone in `localStorage` (per-restaurant).
- **Routes:** `/r/:restaurantId/t/:tableToken/*` (dine-in), `/r/:restaurantId/delivery/*` (delivery), `/w/:restaurantId` (waitlist). Both session route trees lazy-loaded via `SessionRoutes.jsx`.
- **LocalStorage** (via `orderStorage.js`): `tableos_order_`, `tableos_session_`, `tableos_table_session_id_`, `tableos_customer_` — keyed by `restaurantId + tableToken`
- **Socket:** `orderSocket.js` listens for `order:updated` and `session:closed`
- **API:** `api.js` axios → `VITE_API_BASE_URL`, hits `/api/v1/public/*`
- **PWA:** `vite-plugin-pwa` in `vite.config.js`; installable via `InstallPrompt.jsx`
- **Debug:** `debug.js` — logger gated by `localStorage.setItem('__rb_debug', '1')`

**Category icon row** (`CategoryIconGrid.jsx`, `flags.categoryIcons`, default off): full category names on up to two lines in same-size tiles, with drawn icons instead of emoji. The public menu sends `settings.categoryIcons` (name → icon key, `{}` when nothing is picked) only with the flag on, and its presence is what switches the row. Owners change an icon from the dashboard Menu page (`PUT /:rid/menu/category-icon`, one category per call, 404 while the flag is off); a category with no pick gets one guessed from its name. Stored as `settings.categoryIcons: [{ category, icon }]` (a list, because a Map key cannot hold "St. Patrick"). The icon keys live in `server/src/utils/categoryIcons.js` and the drawings in two identical files, `customer-pwa/src/components/menu/categoryIcons.jsx` and `client/src/components/menu/categoryIcons.jsx`; `server/src/utils/categoryIcons.test.js` fails if the three drift.

**Allergens & nutrition** (`flags.allergensNutrition`, default off): `MenuItem.allergens` holds KEYS from `server/src/utils/dishInfo.js` `ALLERGEN_KEYS` (14 standard allergens; `normalizeAllergens` maps "Dairy"/"Nuts"/"Wheat"... on every write, CSV import included, and keeps a value outside the list as written rather than dropping it), plus `allergenNote` ("may contain") and `nutrition` (`servingSize`, `calories`, `protein`, `carbs`, `fat`, `sugar`, `fibre`, `sodium`; `normalizeNutrition` 400s on a negative or absurd value). `getPublicMenu` strips all three unless the flag is on. PWA: `DishInfoLine` on the dish card, `DishInfoPanel` in `ItemDetailSheet` (dine-in and delivery share both). Dashboard: an "Allergens & nutrition" section in `MenuItemDrawer` (`AllergenNutritionFields.jsx`) replaces the free-text allergens box only with the flag on. Labels live in two identical files (`customer-pwa/src/utils/dishInfo.js`, `client/src/components/menu/dishInfo.js`); `server/src/utils/dishInfo.keys.test.js` fails if they drift from the server keys.

### Fleet PWA (`fleet-pwa/src/`)
Rider app: phone+password → JWT → delivery orders → update status. API at `/api/v1/rider/*`.

## Data Model Quick Reference

All Mongoose models in `server/src/models/`. Key relationships:
- `Order` → `TableSession` → `Table` → `Restaurant`
- `Order.orderNumber` per-restaurant (format: `ORD-XXXX`)
- `TableSession.status`: `open | closed`
- `Order.status`: `received → preparing → ready → served | delivered` (plus `out_for_delivery`, `cancelled`, `pending_approval`, `rejected`, `payment_pending`; aggregator rejections → `cancelled`)
- `Order.source`: `dinein | delivery | swiggy | zomato` — `externalOrderId`/`externalVendor` link to Dyno
- `Order.orderType`: `dine_in | delivery | counter`; `Order.tableType`: `dine_in | room | counter` (`tableType === 'room'` wins for room service detection)
- `Order.paymentMethod`: `cash | upi | card | online | manual | null`
- `MenuItem.priceVariants[]` — AC/non-AC, Half/Full (drives PWA pricing by zone)
- `MenuItem.availabilityMode`: `auto | manual` + `manualUnavailableUntil`. In `auto`, `isAvailable` is derived from Recipe BOM vs `Ingredient.currentStock` by the mutator. In `manual`, owner intent sticks until reset or `manualUnavailableUntil` passes (5-min cron auto-resets).
- `MenuItem.swiggyItemId | zomatoItemId | externalStock` — aggregator mapping + stock sync
- `Ingredient.currentStock` — **one source of truth.** `minimumStock` is the par level; `suggestedMinimumStock` / `suggestedMinimumStockAt` / `suggestedMinimumStockBasis` written nightly by Brain `par_suggester` (Growth+). Owner clicks Accept to copy suggested → minimum.
- `StockLog` — append-only, signed `quantity`. Every `stockMutator` call writes one log per ingredient delta with `type ∈ {purchase, consumption, waste, adjustment, production}` and `referenceType` tagging the source.
- `Restaurant.flags.unifiedInventory` (Phase A backend), `unifiedInventoryPage` (Phase D UI replaces legacy `InventoryPage` + `DailyStockTab` with `UnifiedInventoryPage`)
- `Restaurant.integrations.dyno` — encrypted token + per-vendor resIds, last webhook timestamps, `pausedUntil`
- `Restaurant.printAgents[]` — paired print devices (subdoc: `token`, `agentId`, `deviceLabel`, `platform: 'windows'|'android'`, `version`, `printerKeys`, `lastSeenAt`, `createdAt`). Legacy `printAgentToken` field remains as deprecated fallback — search `TODO(print-agent-v2)` for removal sites.
- **Chain owners** (spec `2026-10-04-issue-2-multi-owner-chains-design.md`) are `GroupMember` rows with `isOwner: true` — **immutable**, set only by `services/groupOwner.service.js:createOwnerRow` (superadmin `/superadmin/groups/:id/owners*`, `createGroup`, the migration, seed scripts). `RestaurantGroup.owner` is deprecated (`TODO(multi-owner-cleanup)`). Every chain token carries `chainTier: 'owner'|'member'`; **`isChainOwner(req.user)` is the only owner test** — never `role`, never "no `groupMemberId`" (owner branch tokens carry one). Executive handlers filter `EXECUTIVES_ONLY`, so an owner id is 404 on `/…/members/:mid` — one owner can never edit, reset or deactivate another. Deactivating a chain's last active owner is 409 `LAST_OWNER` unless the chain itself is inactive. Deploy: run `cd server && node src/scripts/migrate-group-owners.js` once right after deploy (owners cannot sign in until it runs), then `… --check` (exit 1 if an active chain has no active owner). The migration skips and reports a chain whose legacy owner email is already used by a restaurant owner, staff member or chain member (status `collision`), and isolates per-chain errors. The migration also drops an owner phone already used elsewhere (`created_without_phone` — that owner signs in by email only). Rolling back to the previous release is only safe for chains and owners that existed before deploy (post-deploy chains have no embedded owner; post-deploy co-owners would sign in as tickless executives).
- `AggregatorAlert` — operator attention queue (`unmapped_item | parse_failed | duplicate_order | outbound_failed | sync_failed | reject_unconfirmed | dyno_error`)
- `Group` — shared cart for group orders; `joinCode` (6-digit) + `joinLink`

### Supplier credit (udhaar) and purchase ledger

Spec: `docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md`. Behind `Restaurant.flags.supplierCredit` (default off).

- A **credit bill** is an `Expense { type:'expense', paymentMode:'credit' }`; `Expense.credit { paidAmount, status }` is **server-maintained only** by `services/supplierCredit/supplierCredit.service.js` — never set it from a request.
- **`SupplierPayment`** is money paid (outlet: `restaurantId+supplierId`; head office: `groupId+chainSupplierId`) with `allocations[]` to bills and `unallocated` = advance. Void, never delete. A payment is a money movement, **never an expense** — it must not appear in P&L or expense totals.
- **Every cash computation** (drawer close, current shift, daily report, cash position, `computeCashFlow`, chain cash) subtracts supplier payments via `supplierCashOut` — add a new cash computation and it must too. Not flag-gated on purpose.
- `SupplierPayment` writes are guarded by a monotonic `rev` counter (every service write `$inc`s it; conditional writes filter on the read `rev`) — never write a payment doc outside `supplierCredit.service.js`.
- Non-owner credit entries are always `pending`; managers may approve credit bills only.
- Outlet routes live under `/:rid/expenses/...` so the cash module permission covers them.
- Chain: viewing suppliers/purchases needs the `finance` module; pay / link / void need `finance:approve` (or the bare `finance` Full grant). Head-office payments may only touch branches with `flags.supplierCredit` on.
- `recomputeBills` is a repair-only helper — not safe to run concurrently with payments.
- `set-store-flag.js` matches store names by substring — on a DB with similar names (e.g. "Sip & Kush — Test Branch B") flip by exact `_id` instead.

### Cash envelope

Spec: `docs/superpowers/specs/2026-10-07-cash-envelope-design.md`. Gated by `Restaurant.flags.cashEnvelope` **AND** `flags.dailyReportBankOut` (both required — without the latter there's no retained-float figure to derive additions from).

- One **`CashEnvelope`** doc per outlet (`startedAt`, `openingBalance`, `depositedPaise`) — not `Restaurant.settings`. **`EnvelopeDeposit`** rows are void, never delete.
- Additions are **derived**, not entered: `max(0, (shift.paymentSummary.cash.actual ?? .expected) − retainedFloat)` summed over closed `ShiftReport`s with `closedAt >= startedAt` — only where `retainedFloat` was set.
- `createDeposit` claims money with one atomic conditional `$inc depositedPaise` whose filter pins `startedAt`/`openingBalance` and requires enough balance — no overdraft under concurrency, and a restart mid-flight makes the claim miss (409) rather than use stale numbers. `startEnvelope` is a conditional upsert (`depositedPaise: 0`) that 409s once live deposits exist — the opening amount locks after the first deposit.
- Deposits move cash-in-hand → cash-in-bank in `cashPosition.service.js`'s `computeCashPosition` — **never an expense**, not flag-gated there (money already moved once a deposit exists). Deliberately **not** in `computeCashFlow` (`utils/cashFlow.js`, used by chain cash) — never wire envelope deposits in there. Drawer close is unchanged. Daily report adds `envelopeDeposited` / `envelopeBalance` only when the envelope is enabled (both flags), and `envelopeBalance` (a live "now" figure) only on the open shift or the outlet's most recent closed shift — never on an older report. With the envelope on, "Cash to bank" reads "Cash to envelope (this close)". Chain Cash tab + CSV get an "Envelope (now)" column.
- `voidDeposit` voids the row, then decrements; if the decrement throws it un-voids the row and returns 503 so the void can be retried. The dashboard card never shows Start after a failed load (Retry instead) — a mistaken restart moves `startedAt` and drops every close since.
- Routes under `/:rid/expenses/envelope...`: `GET` + deposit create need expense access, `PUT /start` is owner-only, void is owner/manager.
- `set-store-flag.js` matches by substring — flip by exact `_id` on DBs with similar names, same as supplier credit above.

### Table bill states (spot map)

Spec: `docs/superpowers/specs/2026-11-24-table-bill-states-design.md`. Gated by `Restaurant.flags.tableBillStates` (default off).

- **`pending_bill` stays** as the flag-off value: with the flag off `getActiveOrdersByTable` returns it exactly as before, and the offline hub's bundled client expects it. Never remove it from the vocabulary.
- The status is **derived on every poll, never stored**. A stored state machine was rejected — ten writers would have to maintain it.
- **A live order outranks a printed bill ONLY if it was punched AFTER the print** (`activeOrder.createdAt > billPrintedAt`, in `getActiveOrdersByTable`). Do NOT simplify this to "any live order wins": 96% of orders on currently-open tables sit in a LIVE status (`received`) from punch until settle, because settle is what flips spot-map orders to `served` and nothing on the spot map marks one served before then (measured 2026-11-24; La Tinns 17 live / 0 served at that moment). Under the simpler rule `bill_printed` never appears at all, at the very store that filed #304. Measuring order statuses AFTER settle tells you the opposite and is the trap — settle is the one moment they are guaranteed `served`. Belt and braces with the best-effort `$unset` on punch, which may be lost. `activeOrder` is the NEWEST active order, so the test is "was ANY live order punched after the print?"; a same-millisecond tie resolves to `bill_printed` deliberately (`>` is strict). Accepted cost: a dish genuinely still in the kitchen, punched before the print, reads `bill_printed` and leaves the Running filter and count — invisible today only because nothing marks orders served.
- `TableSession.billPrintedAt` is stamped only by `POST /tables/:tableId/bill-printed`, called from inside `dispatchPrint`: five of its six print routes never reach the server, so the server cannot learn of a print on its own. The endpoint deliberately has **no** `requirePlanFeature('invoice')`: every neighbouring bill route (`print-invoice`, `invoice-escpos`, `invoice-pdf`, `invoice-email`) carries it and `invoice` is false on starter/base tiers, so a base-tier store's only working print route is `browser_print`, which builds the bytes in the browser and makes no server call — gate the stamp and the state never works for exactly the stores that print locally. Recording that a restaurant printed a bill for its own table is bookkeeping, not the invoice feature. All 33 spot-map stores hold `invoice` today, so the omission is insurance, not a live fix — it is not dead code; do not add the gate as hardening.
- **`clearBillPrintedAtBestEffort(order, label)`** (`order.controller.js`) is the only place `billPrintedAt` is cleared, called from `createOrder` and `createManualOrder` after the order saves. It is best-effort — catch and log, **never rethrow**: a punch whose order already saved must not 500 over a bookkeeping write, or staff re-punch and create a duplicate order. Do **not** move it into `upsertOpenSession`: that runs before the order exists, so a punch that then failed would clear the stamp for a bill still in the customer's hand.
- **`startTableSession`'s goodbye** (customer told "thanks for dining with us" instead of a new session) needs all of: no open session on the table (checked **first**), `endedAt` set, `closedBy !== 'idle_timeout'`, at least one order that is neither cancelled nor rejected (`$nin`, matching `utils/orderRollup.js`), a matching claim (verified owner token or body `sessionId`), and inside 30 minutes. Do **NOT** simplify this to an `endedAt` check. `endedAt` has **five** writers, and the four conditions above are the whole argument for telling them apart: `markBillDone` (a real settle) and `closeSession` (staff "clear this table") write identical stamps only for sessions **with orders** (a zero-order `closeSession` writes no payment stamps); the idle cron writes `closedBy: 'idle_timeout'`; **cancel-auto-close** closes a session when its last billable order is cancelled (`order.controller.js` ~`:3722` and `:4528`, `closedBy: req.user.id` — so a session holding a *rejected* order plus orders staff then cancel looks like a settle unless rejected orders are excluded from the order test); and **merge** (`table.controller.js` ~`:2115`, `closedBy: 'merge'`). Over one measured fortnight at La Tinns: 75 genuine post-settle re-occupies against 213 order-less sessions ended by a person and 115 by the cron — an `endedAt`-only rule would tell 328 seated customers goodbye to fix 75.
- **The sort trap.** The no-open-session check must come first because in BSON Null sorts *below* Date, so `.sort({ endedAt: -1 })` selects **past** any open session. That made the "has `endedAt`" guard unfalsifiable and would have told a customer at an actively-served **merged** table their meal was over (`table.controller.js` ends an absorbed session with `closedBy: 'merge'`, real orders, seconds old, while the live successor is excluded by that sort). Sorting by `startedAt: -1` is **not** a substitute — an absorbed session can have a later `startedAt` than the parent that absorbed it.
- **`closeSession` order is load-bearing:** close atomically first (`endedAt` + `closedBy` only, keeping the `endedAt: null` filter so a double close still 404s), **then** count orders scoped to **that session** (not the table: an earlier closed session on the same table, or a merged seating, must not make an empty session look bought) that are neither cancelled nor rejected, **then** stamp payment only if the count is above zero — a zero-order session gets no payment stamps. Once `endedAt` is set no punch can join the session (`upsertOpenSession` filters on `endedAt: null`). Do not collapse it into one write: the old read-then-write let an order punched in the gap land on a session closed without payment stamps — the under-counted-revenue bug `closeSession.test.js` pins.
- **Known gap — absorbed-table scan.** `startTableSession`'s own upsert filters `{ restaurantId, tableId, endedAt: null }` with **no `mergedTableIds`**, while its post-insert lookup uses the `$or`. A QR scan at an **absorbed** table inserts a parallel empty session instead of joining the surviving merged one. Pre-existing. Orders still route correctly (`upsertOpenSession` checks merged links first); the damage is a stray empty session, which with this flag on shows as a phantom **Seated** tile on merged spots.
- **Known gap — Clear table race.** A tile that was `seated` when the board loaded can have an order punched before staff tap **Clear table**; the server counts orders at close time, so it stamps payment and closes a live bill. Pre-existing behaviour of that endpoint. If it ever bites, pass an `expectEmpty` flag so close-session 409s when orders arrived.
- **Idle auto-close already exists:** `startTableSessionIdleCron` (`cron.service.js`, every 2 min, per-store `settings.tableSessionIdleTimeoutMinutes`; La Tinns is at 15). Do **not** add a second sweep — lower that number.
- **Known gap — offline hub.** It keeps its own copy of the derivation (`print-agent-desktop/src/hub/tableState.js`) and shows the old labels during an outage. A store on the hub origin also POSTs the bill-printed stamp at the hub, which 404s and is swallowed, so the tile does not light up during an outage.
- **Rollout by exact `_id`** (`set-store-flag.js` matches names by substring): Sip & Kush in `restrobomb_test` (prove it by hand, including a phone reload after settle), then La Tinns (`6ad1b330b8b52920149509a8`), watch a week against spec §7.7's measurements, then the rest of the spot-map stores. Accepted: a session that is printed and then paid online keeps the violet `bill_printed` tile although it owes nothing (the sibling of the accepted `bill_due` case); only the Bill filter excludes paid sessions, and only for the three new statuses — `pending_bill` matches as it always did.

### Utility bills

Recurring outlet bills (rent, electricity) with reminders. Spec: `docs/superpowers/specs/2026-10-23-utility-bills-design.md`; deploy: `docs/RUNBOOK-utility-bills.md`. Gated by `Restaurant.flags.utilityBills` (default off, not plan-gated); the gate runs AFTER the outlet match and answers **404, not 403**. Outlet module `bills` (#28, one segment); owner/manager read + pay, owner-only templates / skip / unpay.

- **Models.** `UtilityBill` (template) and `BillOccurrence` (one per due month), unique `(billId, periodKey)`; `BillReminderLog` unique `(occurrenceId, recipientKey, slot)` is the reminder de-dup. `Expense.billOccurrenceId` links paid occurrences. Modes `cash|upi|card|bank`; `credit` is refused (a credit bill is a supplier-credit concept).
- **Exactly once.** `billPay.service.js` `markPaid` first CLAIMS the occurrence with a conditional update, then calls `createExpenseRecord` (`services/expenseCreate.service.js`), then links. A throw rolls the claim back ONLY if no Expense for this claim exists (one created at/after the claim with this `billOccurrenceId`, not voided); if one does, the claim is kept and linked. If the link write is lost, `markUnpaid` and `reopenForExpense` fall back to that Expense (`expenseOfClaim`) — `reopenForExpense` matches a `paid.expenseId: null` occurrence only when `paid.at <= expense.createdAt`, so voiding an old expense never reopens a payment still being recorded. `createExpenseRecord` is the ONLY server path that makes an Expense from a bill. `markUnpaid` voids through `voidExpenseRecord`.
- **Reopen hooks.** `reopenForExpense` returns an occurrence to unpaid when its Expense is voided, outlet-rejected (`expenses.controller` decide) or chain-rejected (`groupFinance` `actGroupApproval`). Any NEW path that voids or rejects an expense must call it, or the bill shows paid with no money out.
- **Chain.** `/group/bills/*`; chain module `bills` with actions `pay` and `manage`, finance-style: bare `bills` = Full (including auto-approved payments), `bills:view`, `bills:pay`, `bills:manage`. `canAccessGroupPath` is unchanged, so EVERY chain write re-checks permission in the controller on a canonical path. A chain payment by a manage-power member (or owner) is approved, `recordedBy.role: 'chain'`; otherwise the normal threshold rule applies. The chain never pays in cash. COO and CEO presets get bare `bills` (COO also branchPermissions `bills`); presets are seeds, existing members do not move.
- **Reminders.** `startBillReminderCron` (every 15 min, cron worker only) sends 3 days before, on the due day, then daily overdue from 09:00 outlet-local. Push to owner/manager and chain members; chain members subscribe via `/group/me/push-subscribe|unsubscribe` (`ALWAYS_ALLOWED`; member id comes from the token; `GroupMemberPushSubscription` rows are removed on deactivation).
- **Gotchas.** Paid-on date comes from the server's `todayYmd` — the outlet's BUSINESS date (`billSchedule.businessToday`: timezone + `businessDayStart`), not the browser clock. Paid today → the Expense's `occurredAt` is now, so cash lands in the shift that is open; back-dated → noon in the outlet's timezone (`paidOnInstant`). `UtilityBill.startsOn` (business date at create; `createdAt` in outlet tz for older rows): no occurrence is ever generated due before it, so a new bill never arrives already overdue. Occurrences of archived bills never reach the popup or the reminder cron. `GET /bills` and `GET /group/bills` also return `earlierOpen` (open rows due before the current month — the switcher only shows this month and next). The `Expense.billOccurrenceId` index is partial on `$type: 'objectId'`; a query must state that `$type` to use it. Online only (not on the offline hub). `set-store-flag.js` matches by substring, so flip by exact `_id` on similar names, as above.

### Unified KDS

Spec: `docs/superpowers/specs/2026-10-07-unified-kds-design.md`. Behind `Restaurant.flags.unifiedKds` (default off) — with it off, the rail / cafe / plain boards and their routes are unchanged.

- One board (`client/src/pages/kitchen/unified/`): a card per order, oldest first and NEVER re-sorted (cards moving under an air-mouse pointer is how taps land on the wrong ticket); a tap on an item row marks it done; all live lines done → `ready` + `readyAt`; ready orders leave the board after `settings.kitchen.kds.readyClearMinutes` unless `serveStep` — cleared in the board QUERY (`unifiedBoardStatusClause`, `services/kds/kdsBoard.js`, so stale ready orders never fill the cap) and again client-side by `buildBoard`'s `now`, which `UnifiedBoard` re-runs every 15 s so the strip clears without a fetch. The Ready strip (and Make together, when `batchSameItems` is on) is always rendered as a fixed-height single row with a placeholder, so the card grid never shifts; Served is never offered on a delivery order.
- The board never scrolls, it pages: `unified/boardPages.js` (pure) sizes a fixed grid from the measured grid region (`useBoardViewport.js`) — `MIN_CARD` 200 px wide and tall enough for 3 item rows (218 px), gap 8, at most 5 cards per row (`maxCols`) — so a 960×540 TV (KdsDeviceLayout overscan 3vw/3vh) gets 4×2 slots of ~220×221 px; the grid stretches to fill the board. Every card is one slot (identical rectangles), placed row-major in board order; a ticket with more rows than fit shows the rows that fit plus `+N more`, which opens the full ticket in an overlay (never "+1 more"). Card look: one header line (`#51` · `Takeaway · 6m`), 38 px item pills whose name wraps to 3 lines at most, then an ellipsis (word-wrapped with the browser's own text width, `measureRowText.js`; a note gets its own line, up to 2; both budgeted by `rowPx`; a card's error line is budgeted too), 44 px All done pinned to the bottom; the overlay holds D-pad focus while open (a ticked row goes `disabled` and Chrome drops focus with no blur event) and `useBoardFocus` restoration is `suspended` meanwhile; `BOARD_DEFAULTS.chrome`/`rowHeight` match `TicketCard`'s classes — change one, change the other. The top row (Ready strip, station tabs, ONE `+N new · page K` badge naming the earliest page, pager `page:prev`/`page:next`) is one 48 px line from `md` up; Make together is a 48 px row too. AppLayout's banners and shell share one `min-h-screen` column (shell `flex-1`), so a banner never makes the page scroll. The page changes only on a user action, never because an order arrived; if it empties it falls back to the last page. D-pad Left/Right off the page edge flips pages (`useBoardFocus` `onEdge`). `KitchenDisplay` gives the board a definite height with `useFillHeight` (window bottom minus its top and ancestors' bottom padding).
- Taps: `POST /:rid/orders/:orderId/kds/done`, `POST /:rid/orders/:orderId/kds/undo`, `POST /:rid/orders/kds/done-many` — `kdsScreenOr(requireOrdersOps)`, the same rule for every role and a paired screen. Rules are pure in `services/kds/kdsDone.js`; `kds/done` and `kds/done-many` responses carry `kdsTouched: number[]` (the exact lines the tap changed — in-scope lines NOT already done before it, so Undo can never wipe an earlier tick); `'all'` also finishes an order/course with nothing left to tick (last line voided) — the card shows "All done" via `card.canFinish`; course rules apply only while `settings.kitchen.railModeEnabled` is on (`loadGate` → `rail` option), so switching the rail off mid-service never strands an order carrying `waveProgress`; `kds/undo` sends back the exact `kdsTouched` from the tap it reverses (the client never recomputes them). The controller writes conditionally on the read `updatedAt` AND `__v` and `$inc`s `__v`, so concurrent taps never lose a tick. Becoming ready runs push + WhatsApp alerts (`sendStatusTransitionAlerts`) and preparing ETA (`computePreparingEta`) via `services/orderStatusEffects.js`; audit, Dyno code 3 (`setDynoTargetStatus`), and the `order:ready` socket emit are inline in `kds.controller.js`'s `afterWrite` and also in `order.controller.js`'s `updateOrderStatus` — if those three change, both places must change together.
- Options in `settings.kitchen.kds` (`batchSameItems`, `stationSplit`, `serveStep`, `readyClearMinutes`) plus the existing `railModeEnabled`/`autoFireBufferMinutes`, all on Settings → Kitchen & printing → Kitchen display. `batchSameItems` is deliberately not the old `batchItems` (stored `true` on most stores).
- Undo is refused once an order is served/delivered/cancelled/out for delivery, on an aggregator order already reported ready, and on a rail course the cron already fired past.
- Every control on the board is a real `<button>` with a declared minimum height (item rows 38 px, All done 44 px, top row 48 px — compact sizing approved 2026-10-09; was ≥ 56 px); errors show on the tapped card. No `window.prompt` on the board.
- Unified board's kitchen list is capped at `UNIFIED_KDS_BOARD_CAP` (200 orders, `server/src/controllers/order.controller.js:1930`; no `countDocuments` — `total` is the board length).
- With the flag on, Settings hides the old "How the kitchen works" radio (`KitchenAbsorbedSection.jsx:201`) and the Smart KOT Rail controls (`KitchenAbsorbedSection.jsx:272`) — Kitchen display owns them now.
- Paired-TV allowlist (`server/src/middleware/deviceAuth.middleware.js:20,54`): scope is enforced by mount location, only the kitchen-screen routes it sits on; twelve routes (eleven in `order.routes.js` including `kds/done`, `kds/undo`, `kds/done-many` and `mark-items-served`, plus `GET /riders`).
- Ticket colours (`settings.kitchen.kds.ticketColors`, owner-chosen, off and absent by default; `unified/ticketColors.js`, names validated in `patchMe` against `KDS_TICKET_COLORS`, keep the two lists together): a band per bucket (`ticketBucket`, the more specific wins) plus a PAID / NOT PAID tag from `payment.status`. The band is exactly as tall as the plain header, so `boardPages`' CHROME is unchanged. With it on, `useKitchenOrders` gets `trackPayment` so a payment refreshes the board; off, payment changes still skip the reload.
- Unpaid ring (`settings.kitchen.kds.unpaidRing`, off and absent by default, independent of ticket colours): a solid red outline on every ticket whose `payment.status` is not `paid`. An outline on purpose: no layout cost, not clipped by the slot. Either this or ticket colours turns on `trackPayment`.
- A tap never waits for the list. A row looks done while its save is in flight and frees on the server's reply; `useUnifiedKds` lays that reply (the updated order) over the list as `boardOrders` until a list at least as new arrives, and reloads the list in the background. A list older than the reply was fetched before the tap landed and must not untick the row.
- Board presses (`unified/pressTracker.js`, `usePressTap.js`, `PressButton.jsx`): identity-keyed down/up (`data-kds-nav`), 30 px slop or anywhere still on the button, no time limit, pressed look set directly on the element (`data-pressed`; `:active` is unreliable on touch), trailing `click` de-duped within 700 ms of a pointer tap on the same id whatever its `detail` (a keyboard / D-pad click with no recent pointer tap always fires); auto-repeated Enter/Space keydown is swallowed; Make together (`batch:<key>`) buttons are PressButtons too; a press replaced by a new down, cancelled or moved past slop counts as lost. `touch-action: none` on a paired screen. D-pad: `boardFocus.js` + `useBoardFocus.js` anchor focus by `data-kds-nav` identity (up/down within a card, any arrow between cards by position; Ready strip + station tabs `tab:<name>` are a top bar; `preventDefault` only when focus moves; restored to the nearest card).
- Screen health: `KdsDeviceLayout.jsx` sends lost presses by reason (`kdsHealth.js` `takeLostPresses` -> `lostReplaced` / `lostMoved` / `lostCancel`, non-zero only; the server still accepts an old client's `lost` total) on `/kds/bootstrap`, pings `window.RbKds.alive()` every 5 s from mount (unconditionally), and shows a non-blocking (`pointer-events-none`) "Offline — reconnecting" band only on window offline, the connection store offline, or 2 consecutive no-response bootstrap reads; it retries after 5 s and reads early on window online/offline. The health write matches the row by the caller's token (not `deviceId`), and the KDS pairing claim replaces any row with the same `deviceId` (one atomic pipeline update). Focus restoration in `useBoardFocus` runs only on a paired screen (`isScreen`). Server (`utils/kdsScreenHealth.js`, `kdsBootstrap.controller.js`) parses the UA (`RestroBombKDS/<v>`, `Chrome/<major>`) into `kdsDevices[].health { appVersion, webView, lostTaps, lostTapsSince, reportedAt }`; `GET /restaurants/me/kds-devices` returns top-level `storeOpen` and `latestVersion` plus, per device, `stale` (> 3 min; never-seen = stale), `outdated` (vs `PRINT_AGENT_KDS_VERSION`; falls back to the paired `version` when `health.appVersion` is missing) and `health` (returned without `lostTapsSince`). Dashboard `KitchenScreensBanner` (links `/settings/kitchen`) + `PairedScreensList` status line.
- TV app `print-agent-android/tv-kds` 1.1.0 (versionCode 2) is a WebView shell, not a TWA; 1.1 needs no assetlinks. `Watchdog.kt`: 90 s startup grace until the first `RbKds.alive()` ping (after start and after each reload); then 30 s silence -> in-place reload; a reload that never pings -> restart (recreate) 90 s later; suspended under the offline overlay. Main-frame load error or HTTP >= 500 -> opaque offline overlay + `about:blank` behind it + retry backoff 5/10/20/30 s. Only the paired origin loads (`UrlPolicy`). BACK opens the host panel (back to board / unpair / update). Release APK must be signed with `print-agent-android/restrobomb-kds.keystore` (SHA-256 `B2:3A:FB:1D:...:F8:A3:4A`).
- Deploy order: web client + server BEFORE the 1.1 APK / `PRINT_AGENT_KDS_VERSION=1.1.0` (a 1.1 TV on an old client gets no pings and cycles reload/restart). Keep `client/public/.well-known/assetlinks.json` until no 1.0.0 (TWA) TV remains - removing it puts a URL bar on them.
- Rollback limits once 1.1 TVs are in the field: never roll the web client back past this branch's merge (no pings -> every 1.1 TV reloads/restarts all service); an APK cannot be rolled back over the air (a lower `versionCode` will not install) - ship a 1.1.x with a higher `versionCode` instead; keep `assetlinks.json` while 1.0.0 TVs remain. See `print-agent-android/tv-kds/docs/DEPLOY-tv-kds.md`.
- Rollout by exact `_id` (set-store-flag.js matches by substring): Sip & Kush test → Benne Podi (both) → K-Town (rail) → all. Old boards are removed in a later change once every store is moved.

### Unified Inventory Architecture

Single-mental-model inventory (spec: `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md`). All 4 phases merged:

- **Phase A** — `stockMutator.service.js` is the one write path. Writers: orders (`inventory.service.js:deductRecipeStock`), PO receive, daily stock patch/submit/reopen, waste, stock-take. Each call writes `StockLog` and runs `recomputeAvailability(restaurantId, ingredientIds)` — computes `maxServable = min(floor(currentStock / recipe.quantity))` per linked MenuItem, flips `isAvailable`, emits `menu:availability_changed`. Manual-mode dishes are skipped.
- **Phase B** — Brain "expected stock". Node proxy `GET /brain/expected-stock` (10-min cache) → Python `expected_stock.py` (opening + today's consumption + 4-week hourly pattern). Returns `confidence: high | medium | low | insufficient_data`.
- **Phase C** — Brain par suggester. Nightly job writes `Ingredient.suggestedMinimumStock` (`avg_daily_usage × lead_time_days × 1.2 safety`). Owner Accept → `POST /inventory/ingredients/:id/accept-suggested-par` copies to `minimumStock`. Bulk: `POST /inventory/accept-all-suggested-pars`. On `flags.inventoryV2` outlets it writes `ingredients_v2.suggestedPar` instead (no v2 accept UI yet) and both accept endpoints answer 409.
- **Phase D** — `GET /inventory/unified?date=YYYY-MM-DD` returns current / expected / par / suggested / register entry / linkedDishes with maxServable in one payload. Consumed by `UnifiedInventoryPage.jsx`. Tabs: `all · register · alerts · dashboard · ingredients · recipes · preparations · suppliers · stock-report · stock-take · purchase-orders · waste`. On `flags.inventoryV2` outlets it answers 409 and `/inventory` redirects to All stock.

**Supplier ledger (inventory v2, `flags.supplierBillsV2`)** — spec `2026-10-05-inventory-sales-upgrades-design.md` §15. Read model only: `services/v2/supplierLedger.js` (pure: entries, settlement, ageing) over posted/voided `SupplierInvoice`s, PO deliveries without a posted bill, and every approved non-voided `Expense` with a `supplierId` (`credit` mode = bought on credit; with `inventoryItems` = paid on the spot). A payment is a normal `Expense` plus `invoiceAllocations`; bill paid status is computed on read (`SupplierInvoice.payment` is never written). Routes: `GET /inventory/v2/suppliers/summary`, `GET /suppliers/:id/ledger[?format=csv]`, `POST /suppliers/:id/payments` (owner/manager).

Menu-availability endpoints: `POST /menu/items/:id/availability` (manual override, optional `until`), `POST /menu/items/:id/availability/reset` (back to auto). Controller: `menuAvailability.controller.js`. Internal brain write-back: `PATCH /internal/restaurants/:rid/menu-items/:id/availability` (used by LangGraph owner tools).

### Supplier bills (inventory v2)

Spec `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md`; gated by `Restaurant.flags.supplierBillsV2`, AI reading additionally by `INVOICE_EXTRACTION_ENABLED=true`. `SupplierInvoice` (`supplierinvoices_v2`) is the only bill document; `services/v2/invoicePost.js` is the only code that turns a bill into stock (`referenceType: 'supplier_invoice' | 'supplier_invoice_void'` through `applyStockChange`) and learns `SupplierItem` memory. A bill attached on PO receive is `stockPosted: false` — the receipt already moved stock. Upload is create draft → `POST /bills/:id/files` (one file per request, nginx ~1 MB) → `POST /bills/:id/extract` (202; runner in `billExtraction.service.js`, stale sweep every 5 min). All bill I/O goes through the mutable `billDeps` object so tests can stub it.

### Dashboard Today's Report

`GET /restaurants/:rid/orders/today-summary` (`todayReport.controller.js`) — one `$facet` aggregation returns totals / pipeline / byChannel (dine-in/delivery/counter/room) / byPayment (`manual` folds into `cash`, `null` → `unpaid`) / byTimeSlot / hourly[24] / topItems[5] / deliveryAvgMinutes. Auth `requireOwnerOrManager`, no plan gate (operational). Timezone-aware via `dateRangeInTZ` (also used in `inventory.controller.js`). Rendered on `/dashboard` by `TodayReportCard.jsx` with segment-aware sub-layouts (restro MVP shipped; cafe/qsr/cloud_kitchen variants are Phase 2).

### HRMS — People Records & Attendance

Employee records and a daily attendance register. Spec: `docs/superpowers/specs/2026-08-18-hrms-attendance-design.md`; programme context for all three projects (A attendance, C payroll, B verified self-marking) in `2026-08-18-hrms-payroll-overview.md`. **Only project A is built.** Nothing here calculates pay.

**Two collections.** `StaffEmployment` — one per person, `staffId` unique: designation, employment type, joining/exit, `wageBasis` (`monthly|daily|per_shift|hourly`), `wageAmount`, `dutyStart`/`dutyEnd` (`'HH:mm'`), `weeklyOff` (`[0-6]`, 0 = Sunday). `DailyAttendance` — one per restaurant per date, `status: draft|locked`, with an entry per employed person (`status`, `leaveType`, `leavePaid`, `inTime`, `outTime`, `shiftCount`, `lateMinutes`, `incomplete`) plus an `editHistory` audit trail.

**`Staff` must never gain an HR field.** `staff.controller.js:list` projects with a *blacklist* (`-passwordHash`), so anything added there is returned to every manager. Compensation lives in `StaffEmployment` for exactly this reason, and `staffListNoWages.test.js` guards it permanently.

**Routes** (`hr.routes.js`, all under `/:restaurantId/hr/`): `GET|PATCH /attendance/:date`, `POST /attendance/:date/reopen` (owner), `GET /attendance?from=&to=`, `GET /people`, `PUT /people/:staffId` (owner — carries wages). Chain: role gate → `requireOutletMatch` → `requireHrFlag` → `requireActivePlan` → `requirePlanFeature('hr')`.

**Two gates, both required.** Plan feature `hr` (Growth+) AND `Restaurant.flags.hrms` per outlet. `requireHrFlag` returns **404, not 403**, and the outlet check runs before it — otherwise the 404-vs-403 split tells a cross-tenant caller whether another store has the feature. Roll out with `node src/scripts/set-store-flag.js hrms on "<store>" --apply`.

**The register is prefilled, not blank** — everyone present at their `dutyStart`, weekly-offs marked. Reconciliation of a draft is **additive only**: rows never disappear, because someone deactivated at 15:00 who was marked present at 09:00 worked that morning. Staff with no `StaffEmployment` record appear in `needsSetup`, never silently omitted.

**Locking.** `startAttendanceLockCron` (00:20 IST) locks every stale draft, per store, using that store's own `businessDayStart` — deliberately NOT plan-gated, because drawer close sits behind `shiftReports` which is false on the base tier. Drawer close (`shift.controller.js`, beside `markAutoSatisfied`, fire-and-forget) locks the day early where available. `lateMinutes` is computed once at lock and frozen; an invalid row locks anyway, flagged `incomplete`.

**Reads must not write.** `getDay` auto-creates only for today or yesterday; older dates return the prefill unsaved. `patchDay` opens the register itself, but only once a row actually changes — a write that moves nothing must not fabricate payroll input either.

**Permission module `hr`** declares exactly ONE segment, `hr` — `moduleForPath` keys off the first path segment, so a sub-path name as a segment enforces nothing (see the `ops` module's comment). Wage visibility is a role gate plus a projection, not a tick-box: `hr:view` grants every GET in the module, so no tick can hide one column.

**Self-marking (project B).** Staff mark themselves on a paired counter tablet at
`/hr/kiosk`. A kiosk is a DEVICE principal, not a user: `Restaurant.hrKiosks[]` holds the
token, `hrKioskAuth.middleware.js` resolves it to `role: 'hr_kiosk'`, and
`requireRestaurantAuth` explicitly denies that role — the same shape `kdsDevices` /
`deviceAuth.middleware.js` already uses for kitchen screens.

Every tap writes an append-only `AttendanceMark` (selfie key, coords, server-computed
distance, verdict); accepted marks write through into the day's `DailyAttendance` entry —
first `in` sets `present` + `inTime`, last `out` sets `outTime`. **`DailyAttendance` gains
no field**: that entry is payroll input C scans, and evidence on a mutable record can be
overwritten by a later edit. A mark also requires the staff member to be `isEmployedOn`
the mark's business date (`StaffEmployment`'s joined/exited window, both boundaries
inclusive) — same window the register's own prefill uses, so an ex-employee or a future
joiner cannot self-mark and cannot even appear on the kiosk roster
(`selfMark.controller.js`: `selfMark`, `kioskRoster`).

**The fence refuses only when provably outside**: `distanceMeters - accuracy > fenceMeters`
(default 10 m, `selfMarkFence.service.js`, schema default `settings.hrSelfMarking.fenceMeters`).
A naive `distance > 10` would refuse people standing at the counter,
because indoor GPS accuracy routinely exceeds the fence itself. **Refused marks are still
written** (`accepted: false`) — a blocked attempt is the evidence. No selfie → no mark; no
location fix → mark, flagged (`verdict: 'no_location'`).

**Camera-only, deliberately.** `<input capture="user">` is a hint browsers ignore, so
capture is `getUserMedia` → canvas (`SelfieCapture.jsx` — there is no `<input type="file">`
anywhere in that component). `getUserMedia` needs a secure context, so
**self-marking does not work on the offline hub's LAN origin** — same root cause as
`crypto.randomUUID` there.

**Consent is a PRECONDITION of marking, and has its own endpoint.** The kiosk shows the
notice before the camera opens — what is captured, why, 90 days for the photo, who sees it
— and `POST /:rid/hr/self-mark/consent` records the acceptance on
`StaffEmployment.selfConsent` (`acceptedAt` + `acceptedVersion`). `selfMark` then REFUSES
(400) any mark whose stored `acceptedVersion` is not the current `CONSENT_VERSION`
(`selfMark.controller.js`), and refuses one whose tablet reports a stale version. A mark
never writes `selfConsent` — recording consent as a side effect of a mark, which is what
this used to do, puts a row in the database asserting that someone accepted a notice they
were never shown. Bumping `CONSENT_VERSION` re-prompts everyone: the roster returns each
person's `consentAcceptedVersion` beside the current `consentVersion`, and the kiosk
compares them. Do NOT weaken that comparison to a truthiness test on `acceptedAt`, and do
not "simplify" acceptance into a field on the mark request — a consent gate the mark
request itself satisfies can never refuse anything.

**`CONSENT_VERSION` is `'v2'`, and `'v1'` is burned — never set it back.** The wording did
not change; the meaning of the stored value did. Every row the old side-effect write left
behind says `'v1'`, and the gate reads that field as a permission, so while the constant
stayed `'v1'` those fabricated acceptances were what let those people be photographed.
`'v2'` asks all of them honestly for the first time and needs no migration — a stale
stored version already means "show the notice". Pinned by "'v1' is burned" in
`selfMark.controller.test.js`.

Selfies are purged at 90 days (`selfiePurge.service.js`, cron at 03:40 IST — see
`startSelfiePurgeCron` in `cron.service.js`); the mark row survives, only `selfieKey` and
`selfieUrl` are nulled. The purge LOOPS over batches until a short one comes back, bounded
by a per-run ceiling that is logged loudly when hit — one batch per run capped the whole
platform at 500 deletions a night, which daily arrivals overtake at roughly 13 active
stores.

**`settings.hrSelfMarking.fenceMeters` is owner-only and capped at 200 m**, enforced
per-field inside `patchMe` (`restaurant.controller.js`) because `PATCH /restaurants/me` is
owner-or-manager and carries every other setting a manager legitimately edits. Only a
CHANGE is refused — the settings section posts both fields together, so a manager flipping
the enabled switch resends the stored radius.

A kiosk `deviceId` may not be `.` or `..` (`DOT_SEGMENT_RE`, `hrKiosk.controller.js`): the
id is a path segment in `DELETE /:rid/hr/kiosks/:deviceId`, URL normalisation strips dot
segments before the request leaves, and `$pull` matches on `deviceId` alone — such a kiosk
would be permanently unrevokable. **Escaping does not fix this and never did.**
`encodeURIComponent` leaves `.` alone (unreserved), and an explicit `%2E` is normalised
away identically — the WHATWG URL Standard counts `..`, `.%2e`, `%2e.` and `%2e%2e` all as
double-dot segments (`new URL('/a/b/%2E%2E', 'https://x').pathname === '/a/'`). An earlier
version of this paragraph claimed the `%2E` escape worked; it did not. The client sends
the id as a **query parameter** instead — `DELETE /:rid/hr/kiosks?deviceId=<id>`, mounted
beside the path form in `hr.routes.js`, both `requireOwner` — which is not a path segment
and is not normalised. Residual, stated plainly: `DOT_SEGMENT_RE` means nothing paired from
now on can be unrevokable, and the query form reaches a row paired before that guard from
the dashboard; only a caller stuck on the path form would need `curl --path-as-is` or a DB
update. The feature is unreleased, so that set should be empty outside dev data.

**`businessDateIST` is called with NO offset argument** in `selfMark.controller.js`, even
though the attendance-lock cron passes a per-store one. Do not "fix" this to match — doing
so would split the self-mark's register from the manager's, so the day a tablet writes into
would stop being the day `getDay`/`patchDay` show for that store.

If object storage (`R2_*` or `DO_SPACES_*`) is not configured, `selfMark` returns **503**
`{ error: 'Photo storage is not configured' }` (not 502) — the same discrimination
`expenses.controller.js`'s `uploadReceipt` and `opsRun.controller.js`'s `uploadOpsPhoto`
already make between a known storage misconfiguration and a genuine bug.

Gated the same way as the rest of HR: the `hr` plan feature (Growth+) AND
`Restaurant.flags.hrms`, both required. Pairing a kiosk additionally refuses with 400
(`'Set the restaurant location before pairing a kiosk — the geofence has nothing to measure
against'`) if `Restaurant.location.coordinates` isn't set — a kiosk paired without one would
have every mark silently return `no_location`, enforcing nothing while looking like it works.

### Staff app

Staff phone app: self-marking from the person's own phone, My Ops, leave and advance requests, team screens for managers. Spec: `docs/superpowers/specs/2026-10-23-staff-app-design.md`; rollout: `docs/RUNBOOK-staff-app.md`.

**Gates, all required.** `Restaurant.flags.staffApp` (404 without it, runs after `requireOutletMatch` like `requireHrFlag`) stacked on `flags.hrms` + plan feature `hr` for the HR-side routes (marking, consent, today/attendance/money/payslips, leave, advance, team). `/me` and the device-token routes need only the staff-app flag, and the Ops routes (`/ops/today`, `/me/ops-score`) are gated on `flags.ops` alone. Roll out with `node src/scripts/set-staff-app.js "<store>" on --apply` (dry run by default, exact `_id` or a unique substring, refuses `on` while `flags.hrms` is off; never touches a DB in tests). Marking additionally needs `settings.hrSelfMarking.enabled`. Reminders need `flags.ops` as well.

**Principal and session.** Routes are for `Staff` principals only (`requireStaffPrincipal` allow-list; owner, chain and device tokens get 403). Login is the normal `/auth/login` with `client: 'staff_app'`: a 30-day session (the dashboard keeps its default) and a 403 for anyone who is not staff. That token carries `app: 'staff'`, and `authenticate` answers 403 `This sign-in only works in the staff app` for it anywhere outside `STAFF_APP_TOKEN_PATHS` (`auth.middleware.js`: `/staff-app/*`, the Ops endpoints the app calls — today, run ticks, photo, tasks, cases —, `staff/names`, `hr/attendance/:date`, and `POST /restaurants/sessions/logout` only — `/auth/*` is not listed: login never reaches `authenticate`, and `/auth/me` answers 403 to an app token), so a token lifted off a phone is not a month-long dashboard login (Ruling R29). Add a dashboard endpoint to the app and it must be added there too. Socket auth does not check the claim. The subject of every self route is `req.user.id` — a `staffId` in a body is ignored. Staff-app routes are exempt from module-permission ticks on purpose (`UNGOVERNED_BY_DESIGN` in `config/routeCoverage.test.js`): a tick must not blank someone's own attendance. Offline marking is a non-goal; the app never uses the offline outbox.

**Marking** reuses `recordMark` (`attendanceMarkCore.service.js`) with `AttendanceMark.source` in `kiosk | app | manager`. App marks pass `requireLocation: true` and `refuseOnLeave`; every attempt that reaches the location verdict is written, accepted or not, with verdict `ok | outside_fence | no_location | mock_location | low_accuracy`. A phone that reports a mock location provider is refused (`mock_location`); a missing fix is refused (`no_location`) — unlike the kiosk, where a missing fix is only flagged. The fence is the same provably-outside rule as the kiosk (`distance - accuracy > fenceMeters`), so set it to 30-50 m for phones — but for `source` `app` and `manager` a fix whose reported accuracy exceeds 100 m (`PHONE_MAX_ACCURACY_M`) is refused as `low_accuracy` first (row still written), because the subtraction rule would otherwise let a phone reporting a 2 km radius mark from 2 km away. The kiosk keeps the subtraction rule alone. Precondition refusals (not employed, no consent, on leave, switch off) write no row. A manager marks for someone (`POST /team/:staffId/mark`, manager or supervisor) with a mandatory reason, the manager's own location, and the subject's photo.

**Consent is separate from the kiosk's.** The app has its own notice, `APP_CONSENT_VERSION = 'app-v1'`, stored on `StaffEmployment.appConsent` and accepted through `POST /staff-app/consent`; the kiosk's `selfConsent` / `CONSENT_VERSION 'v2'` is untouched. An app mark needs `app-v1`; a manager mark takes either notice; a stale notice on the device is refused (400). Like the kiosk, a mark never writes consent. The notice wording needs the owner's approval before rollout.

**Early / late.** Accepted marks return `timing`. `lateMinutes` stays raw (no grace; payroll applies its own). `earlyArrivalMinutes`, `earlyExitMinutes`, `lateExitMinutes` are 0 within `settings.hrSelfMarking.graceMinutes` (default 10) and the FULL deviation beyond it — grace is a threshold, not a deduction. `graceMinutes` is owner-only, whole number 0-60, enforced per field in `patchMe` and refused only on a CHANGE (the section posts every field together), the same as `fenceMeters`.

**Leave and advance.** Staff raise requests; only role `manager` decides (supervisors see the queue, 403 on decide); nobody decides their own request. Owner and manager can also decide from the dashboard Requests page (`/hr/requests`, `hrRequests.controller.js` over the same services) — that is how an owner decides when an outlet has no manager. Approving leave writes the register, skipping already-marked and locked days (`skippedYmds`, `lockedSkippedYmds`); a week-off inside the range stays a week-off. An advance approved by a manager creates a PENDING `StaffAdjustment` that the owner confirms on the Adjustments page (stage `waiting_owner`); an owner's approval lands approved. Approve is idempotent: an advance whose adjustment link failed shows stage `approving` and the same approve call retries it.

**Push.** `fcm.service.js` is a no-op without `FIREBASE_SERVICE_ACCOUNT_JSON`. At send time it keeps only tokens whose login `Session` is live and whose `Staff` is active, deleting the rest and any token FCM reports dead. Reminders (`opsReminder.service.js`, cron every 5 min): "due in 15 minutes" and "overdue", the latter only within 60 minutes after the due time, at most once per item/person/kind (unique `OpsReminderLog`), to on-duty assignees, with on-duty managers and supervisors also pinged on overdue.

**Android shell** (`print-agent-android/staff-app/`, `com.restrobomb.staff`): one WebView on `<SERVER_URL>/staff-app` loading only its own https origin (`UrlPolicy`). Native bits reach the page through `window.RbStaff`, installed with `addWebMessageListener` scoped to the server origin and main frame only (`getLocation` with mock detection, `getPushToken`); if the WebView cannot scope it, nothing is exposed and location **fails closed**: `getLocation()` rejects (there is no browser-geolocation fallback — a browser fix cannot report a mock provider), the page posts with no coordinates and the server refuses the mark as `no_location`. Firebase initialises only when `google-services.json` is present (not in the repo). Update check reads the `staffApp` key of `GET /print-agent/version` (`PRINT_AGENT_STAFF_APP_VERSION` / `_URL`).

### Support chat

Spec: `docs/superpowers/specs/2026-10-02-support-chat-design.md`. Owners/managers chat from a pop-up (`SupportChatWidget`, owner/manager only, hidden on `/kitchen`, `/qsr-pos`, `/captain`, `/kds`); the first message creates a `SupportTicket` (`channel: 'chat'`) in one pool every `support_chat` admin sees on `/superadmin/support-chat`. **`supportChat.service.js` is the only writer of ticket status and `SupportMessage` rows** — claim is a conditional update on `{ status: 'open', claimedBy: null }`; `active` must mirror `status ∈ {open, claimed}` because the partial unique index `one_active_chat_per_restaurant` (`channel: 'chat', active: true`) keys on it. No admin may post before claiming (root excepted); any claimant may resolve. Internal notes live in `SupportTicket.internalNotes` and never reach an owner payload.

**Owner routes are not plan-gated** (`supportChat.owner.routes.js`: `requireOwnerOrManager` + `requireOutletMatch`, deliberately no `requireActivePlan`) — a suspended store can still ask for help. Rating is `POST /restaurants/:rid/support/chat/satisfaction`; the legacy `.../support/tickets/:ticketId/satisfaction` keeps `requireActivePlan`. The legacy `/restaurants/:rid/support/tickets*` routes now carry `requireOutletMatch`, their tickets are `channel: 'form'`, and the legacy superadmin support-queue answers 409 `{ supportChatUrl }` to status/assignment changes (priority still patches there) and to a reply on a `channel: 'chat'` ticket; its ticket detail shows a claimed chat to its claimant (and root) only — summary for everyone else, even once resolved/closed — and any chat, even unclaimed, only to root or a `support_chat` holder (global search likewise drops chat tickets without `support_chat`). Legacy form-ticket `screenshots` follow the same own-upload rule as chat attachments. Attachment URLs are accepted only as our own upload under the caller's prefix (`support/<rid>/` for owners, `support/ticket-<id>/` for admins), else 400. Owner payloads (`ownerView`, `support:message`) carry `channel` so the widget can ignore legacy form-ticket events.

**Owner payloads are whitelisted.** `ownerMessageView` / `ownerView` project everything an owner (or manager) receives — there is no admin `senderId` — and `support.socket.js` applies the same projection on the restaurant-room emit, so a socket never carries more than REST. Admin-only messages (`visibility: 'admin'`) are never emitted to the restaurant room.

**Contact reveal** (`GET /superadmin/support-chat/:id/contact`) refuses once closed, answers `Cache-Control: no-store`, and is written with `AuditLog.create` directly (not `req.audit`, which swallows errors) so it fails closed: a failed audit is a 500 and nothing is revealed. Audit metadata holds field NAMES only, never the values. Never put phone/email in list or thread payloads.

**Sockets are notify-only:** `support:${rid}` (owner/manager sessions only — never kitchen/cashier) and the `/admin` namespace (rb_auth cookie + `support_chat`), whose per-ticket room is joined by a server-checked `support:watch` and left on release/reassign. Presence = `fetchSockets()` on the pool room.

**Cron** (`startSupportChatCron`, every minute, `supportCron.js`): flags tickets unclaimed past `SUPPORT_STALE_MINUTES` (default 10), looking back at most 24h (`STALE_LOOKBACK_MS`) so the first run after deploy never alerts on a legacy backlog — the sweep ALWAYS claims `staleAlertedAt` atomically per ticket and emits `pool:ticket_stale`; the email goes out only when `SUPPORT_ALERT_EMAIL` is set and SMTP is configured, carries no chat text or contact, and is not retried. Tickets flagged before email was enabled never get an email. It also closes resolved tickets after the 7-day reopen window. `SUPPORT_HOURS` (default `09:00-21:00 Asia/Kolkata`) only drives the owner's "we're online" notice.

**Deploy:** run `cd server && node src/scripts/migrate-support-messages.js` once (embedded `messages[]` → `SupportMessage`, old status enum → `open|claimed|resolved|closed`, `channel: 'form'` on legacy tickets). Idempotent, safe to re-run after deploy. Until it runs, legacy tickets show no messages to owners.

### Instant onboarding

Spec: `docs/superpowers/specs/2026-10-02-instant-onboarding-design.md`. `POST /superadmin/restaurants/quick` (`onboarding` or `restaurants` permission, 20/h/admin) creates a 14-day `starter` trial, N tables with QR tokens, and an owner whose readable password (`services/readablePassword.js`) is returned **once** and never stored or logged. `owner.email` is optional (partial unique index — run `node src/scripts/migrate-owner-email-index.js` once on deploy). A phone that already owns a store needs an email (`OWNER_PHONE_TAKEN`) because login refuses ambiguous phones. Login returns `mustChangePassword` (skippable, re-asked every login) and `quickOnboardingPending`. `getPublicMenu` returns `menuPending` when a store has zero items; the PWA shows "Menu coming soon". `onboarding` admins reach QR PDFs and menu extraction only for stores they created (`middleware/creatorOrPermission.js`); the admin card downloads the QR PDFs via an authenticated request, and `onboarding` admins also get a `/superadmin/restaurants/quick/:id/menu` page that wraps the existing menu-import tab. That card's "Add menu from photos" needs `MENU_EXTRACTION_ENABLED=true` on the server (otherwise the extraction routes 404). Two creator-or-`restaurants` follow-ups: `GET /superadmin/restaurants/:restaurantId/table-qrs.pdf` (the per-table QR sheet, what the card's "QR PDFs" downloads — not the marketing kit) and `POST /superadmin/restaurants/:restaurantId/reset-owner-password` (recovery for phone-only owners: new one-time password in the quick-create response shape, `Cache-Control: no-store`, re-arms `mustChangePassword`, revokes the owner's sessions, audit `restaurant.owner_password_reset` without the password). `POST /auth/owner/set-password` takes no current password only while `mustChangePassword` is true; after that `currentPassword` is required. No credentials email is sent — the card and WhatsApp are the handoff.

### Ops incentives & penalties

Rules over judged Ops outcomes that raise `OpsCase`s and, when applied, money. Spec: `docs/superpowers/specs/2026-10-23-ops-incentives-penalties-design.md`.

**Gates.** `Restaurant.flags.opsIncentives` stacked on `flags.ops`; routes under `/:rid/ops/{rules,cases,people}` (`ops.routes.js`, `incentivesGate`) check role, then `requireOutletMatch`, then both flags — 404 when either is off. There is **no plan-feature check** on these routes. Rules write and case reverse are owner-only (`requireRestaurantOwner`); read and decide are owner/manager. Roll out with `node src/scripts/set-ops-incentives.js "<store>" on --apply` (dry run by default; a 24-hex arg matches exact `_id`, a name matching more than one store is refused; `on` is refused while `flags.ops` is not true — turn Ops on first; `on` from off sets `settings.opsIncentives.judgeFrom` = today IST even if an old value exists, so re-enabling never back-judges the off period, while `on` when already on keeps it; `--judge-from YYYY-MM-DD` overrides; `off` leaves judgeFrom alone).

**Nightly close** (`startOpsCloseDayCron`, 00:45 IST → `closeAllRestaurants`, `opsCloseDay.service.js`; selects stores with `flags.opsIncentives` AND `flags.ops`). On night N it judges dates up to **N-2** (store timezone) so late submissions and send-backs can land. `datesToClose` runs from `judgeFrom`, skips dates with an `OpsDayClose`, and takes at most **7 per night** (catch-up); no `judgeFrom` means nothing is judged. A date that throws stops that store's catch-up for the night (logged, other stores continue); `OpsDayClose` is upserted last, so a crash just re-judges. Outcome rows are unique on (restaurant, ymd, item, staff, flagNo), so re-runs are no-ops. A re-run after a crash judges against the state as it is NOW, not as it was: rows already written win, and new keys (say, a person since put on duty) may be added.

**Outcomes** (`opsJudge.service.js`, pure): `done | late | missed | sent_back` plus `unowned` rows (nobody to charge; never feed a rule). A role-assigned miss charges **everyone on duty in that role**; no attendance record counts as on duty; `absent`/`leave`/`weekly_off` are excused. Owner-completed work produces no row. `sent_back` is charged to whoever submitted at the time of the flag, on the day of the flag.

**Rules** (`opsRules.service.js` pure evaluation, `opsFire.service.js` DB half): `missed_streak`/`late_streak`/`done_streak` (per item — a task row's series is its `templateId`, since a repeating task is a new `OpsTask` each day; a checklist line's is its `itemKey`), `missed_count` and `rate_below`/`rate_at_least` over **fixed blocks on an epoch-aligned grid** of `days`, so a block is the same block every night. An outcome feeds a rule at most once (waived and reversed cases still count as used); `OpsCase` is unique on (rule, person, `firingKey`). `auto` rules create the case already `applied` and write the money; `escalate` rules create `pending` and notify, with **one new case per person per run** (the rest fire on later nights) and no new firing for a person who already has a pending case of that rule. A case about a manager is `cooOnly` (owner/chain decides), and nobody may decide a case about themselves (403). Chain rules reach an outlet only through a live, non-view branch link — a stale `groupId` alone is not enough. A `category` item matches trimmed and case-insensitively (chain rules type it as free text).

**Money.** `StaffAdjustment` kind `penalty` is **system-only** (`RECORDABLE_KINDS` excludes it; hand-recording is a 400) and a case-born row **cannot be voided by hand** (409 "reverse the case instead"); undo via `POST .../cases/:caseId/reverse` (owner/chain, refused once settled by a pay run or by hand — the owner settles by hand with "Mark settled" in the outlet's Adjustments ledger, `POST /:rid/hr/adjustments/:id/mark-settled`; there is no chain route). Money is written only by `opsCases.service.js` (`ensureAdjustment`, keyed on unique `opsCaseId`). Payroll (`payrollRun.service.js`) deducts penalties **after advance recovery**, oldest first, **whole rows only**, never below 0, and **stops at the first row that does not fit** (`penaltiesThatFit`); what does not fit stays unsettled for the next run.

### Assistance calls on the floor (#308)

Spec: none — a bug fix. Gated by `Restaurant.flags.assistAlerts` (default off).

A waiter / assistance call from the PWA used to be a `staff:call` socket event
**nothing in `client/src` listened for**, plus a `Notification` row. Nothing was
persisted, so the spot map and Fast POS had nothing to render. 27 of the
platform's 39 waiter calls were La Tinns'; every one went unread.

- `TableSession.assistanceRequestedAt` + `assistanceType` (`waiter|assistance`)
  are stamped by `public.controller.js`'s `callStaff`, best-effort (a diner's
  call must never 500 because the stamp failed) and **only when the flag is on**
  — so switching it on at a store starts clean instead of surfacing a call from
  three hours ago.
- **Assistance is orthogonal to the tile's `status`, deliberately.** A table can
  be Making AND calling a waiter; one enum cannot say both, and whichever won
  would hide the other. `getActiveOrdersByTable` sends `assistanceRequested` as
  a SIBLING of `status` (same shape as `billRequested`), `assistanceView` reads
  it, `AssistBadge` paints it over the tile, and the `assist` filter chip
  matches on the call rather than a status — so `spotCounts` increments `assist`
  OUTSIDE the status else-chain, never instead of a status bucket.
- Cleared by `POST /:rid/tables/:tableId/assistance/clear` (`clearAssistance`,
  `requireOrdersTableMap` — answering a call is floor work, so a captain or
  supervisor must reach it). `updateMany` over `$or: [{tableId}, {mergedTableIds}]`
  because a merged group shows one shared tile. **Idempotent**: clearing a table
  nobody called from is a 200 with `cleared: 0` — two waiters both tapping
  Attended is the normal case, not an error.
- Both the call and the clear emit `table:updated` through `emitToBoards`, which
  the spot map already listens for, so the badge appears and goes without
  waiting for the next poll.
- Still open: nothing auto-clears a call when staff punch the table's next
  order. Deliberate for now — a customer's own PWA order is not staff attending,
  and only the explicit tap proves someone actually walked over.

### Print Agent System

Spec: `docs/superpowers/specs/2026-05-06-print-agent-unification.md` + `2026-05-21-multi-device-pairing.md`.

**Protocol (shared by Windows EXE and Android app):**
1. Receipt or KOT queues a `PrintJob` (with `printerKey: 'bill' | 'kot' | <station>`) when `settings.printerType !== 'none'`
2. Server emits `print:job` socket event to room `restaurant:${rid}`
3. Agent (authed via `agentToken`) drains queue via `printerRouter.routeAndPrint`, dispatches by `printerKey` to physical printer (drivers: `printers/bluetooth.js` noble, `printers/windowsQueue.js`, `printers/lan.js`)
4. First-to-ack wins (Mongo conditional update on `status: 'pending'`); pending jobs auto-expire after 1 hour
5. Agent emits `print:ack` with `{ jobId, status, agentId, error? }`

**Three printer modes** (`Restaurant.settings.printerType`):
- `agent` (default, silent server-side queue)
- `bluetooth` (browser-side Web Bluetooth manual)
- `browser_print` (`window.print()` dialog)

**KOT (Kitchen Order Tickets):** Every `printOrderReceipt` site also calls `printOrderKOT(order, restaurant, { triggeredBy })` from `kot.service.js`. Slips have no prices, double-height item names, station tags via `[STATIONNAME]`, special instructions in inverse text. `Order.kotPrints[]` is the audit trail. Toggle: `Restaurant.settings.kot.enabled` (default `true`). Manual reprint: `POST /restaurants/:rid/orders/print { orderId, type: 'kot', kotSequence? }`. Raw-bytes: `GET /orders/:id/receipt-escpos?type=kot`. Test print: `POST /restaurants/me/settings/test-print?type=kot`.

**Multi-device pairing endpoints:**
- `POST /restaurants/me/print-agent/pair/start` (owner) → creates `PairingSession` (10-min TTL, partial-unique index on `shortCode` when `status: 'pending'`); returns `{ pairingId, shortCode: 'XXX-YYY' (Crockford base32, no 0/O/1/I/L), qrPayload, expiresAt }`
- `POST /print-agent/pair/claim` (unauthenticated, rate-limited 5/min/IP) → atomic `findOneAndUpdate({ status: 'pending' })` (race-safe); returns `{ token, serverUrl }`; idempotent on same `agentId`
- `GET /print-agent/version` (unauthenticated) → `{ windows, android }` versions + CDN URLs
- `DELETE /restaurants/me/print-agent/:agentId` (owner) — pulls device from `printAgents[]`
- `GET /restaurants/me/print-agent/status` → `{ agents: [{ agentId, deviceLabel, platform, version, printerKeys, lastSeenAt, connected }], anyConnected, totalAgents }`. `connected` = `lastSeenAt` within 90s.

**Socket auth:** `agentToken` handshake looks up via `$or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }]`. Matched token stashed on `socket.data.agentToken`. `agent:hello` updates the matching `printAgents.$` subdoc.

**Client dispatcher** (`client/src/services/printDispatcher.js`): single entry point for manual "Print X" clicks. Picks between agent-queue POST, Web Bluetooth one-shot, or `window.print()` based on `printerType` + live agent connectivity. API helpers in `client/src/api/printAgent.js`. UI: `PairNewDeviceModal` (QR via `qrcode.react` + 6-char code + countdown + agent-arrival polling), `PairedDevicesList`, `PrinterModeSelector`, aggregate `AgentStatusPill`.

**Android app** (`print-agent-android/`, Kotlin): Try Classic SPP first (UUID `00001101-0000-1000-8000-00805F9B34FB`), fall back to BLE GATT. 5-min keep-alive cache by MAC (matches EXE `_connectionCache`). `PrintAgentService extends LifecycleService` (`foregroundServiceType="connectedDevice"`) owns Socket.IO + queue + BT client. Auto-starts on `BOOT_COMPLETED`. `UpdateChecker` polls `/print-agent/version` on every connect, surfaces install banner. Stack: Kotlin 2.0 / AGP 8.5 / Gradle 8.7, Min SDK 24 / Target 34, Socket.IO Java 2.1.0, ZXing Embedded, DataStore Preferences. Build: `./gradlew :app:assembleRelease` (needs `keystore.properties` for release).

**Deploy migration scripts (run once each, idempotent):**
- `cd server && node src/scripts/migrate-printer-types.js` — legacy enums (`lan/usb/local/network/browser`) → new (`agent/browser_print/bluetooth`)
- `cd server && node src/scripts/migrate-print-agents.js` — populate `printAgents[]` from legacy `printAgentToken`
- `cd server && node src/scripts/migrate-order-external-index.js` — rebuilds the orders `externalOrderId` compound index from `sparse:true` → `partialFilterExpression`; required for the duplicate-order-number fix to take effect on prod
- `cd server && node src/scripts/migrate-owner-email-index.js` — owner.email unique → partial unique; required before any quick-create

### Website CMS — pages + SEO

Specs: `docs/superpowers/specs/2026-09-10-website-blog-cms-design.md` (blog) and `2026-09-11-website-pages-seo-cms-design.md` (pages + SEO). Plans in `docs/superpowers/plans/`.

- **Editors live in `cms-app/`** (cms.restrobomb.com), not the superadmin dashboard. API: `/api/v1/cms/*` (build status is `/api/v1/cms/builds/latest`; the runner's token feed keeps `/api/v1/cms/build/*`), sign-in `/api/v1/cms/auth/*`. Who may use it: `server/src/services/cmsAccess.js` — root, or any admin holding `content`/`content_publish`; an admin holding *only* those is refused by the superadmin login. Its own session cookie `rb_cms_auth` (routers call `useCmsSession`), never the dashboard's `rb_auth`. A blog post's slug is frozen once `publishedAt` is set (no redirects yet). Spec: `docs/superpowers/specs/2026-09-20-cms-app-design.md`, go-live: `docs/MANUAL-cms-app-go-live.md` (served same-origin: its nginx block proxies `/api/`; `cms` and `preview` are reserved restaurant slugs).
- **One page = one `SitePage`** (`live` / `draft` / `draftStatus` / `draftRevision`). Only `sitePage.service.js` writes it; every change is a conditional update on `draftRevision` (stale → 409). Approve runs the SEO rules, copies draft → live, queues a `SiteBuild`.
- **`server/src/cms/pure/`** is the single source of the page registry (`siteRoutes.js`), price constants, tokens and SEO rules. It imports nothing outside itself (a test enforces it), so `website/scripts/*` and website tests import it by relative path. The Next bundle cannot — pages get the registry through the snapshot.
- **Website build**: `prebuild`/`predev` run `website/scripts/fetch-cms-snapshot.mjs` → `website/.cms/pages.json` (deleted on any failure). Pages call `pageMetadata('<route>')`, posts `postMetadata(post)` (`website/lib/seo/meta.js`); code defaults live in `website/lib/seo/defaults.js`. Tokens `{priceFrom}` `{pricePeriod}` `{priceLine}` `{outletsLive}` (`{competitorName}` on `/vs/*`).
- **Adding a page** = page file + registry entry + defaults entry (tests fail otherwise).
- Local build without Mongo: `node website/scripts/stub-cms.mjs` then `CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build`.
- Seed once per environment: `node website/scripts/seed-site-pages.mjs --seo`. Once it has run, `live.seo` holds full copies of the defaults, so edits to `website/lib/seo/defaults.js` (or PLATFORM/SEGMENTS meta) only change the editor's placeholders — live SEO changes go through the CMS.
- **Page content (Plan 2):** schemas in `server/src/cms/pure/schemas/` (plain data from `pure/fields.js`; only `migrate` may be a function), checked by `pure/validate.js` (shape on save, complete on submit) and `pure/pageCheck.js` (+ SEO rules + `pure/policy/` on approve and every build). Editors change copy and safe lists: locked values must equal live, fixed lists keep length and order, and a free list whose items carry a locked field can be trimmed or reordered but never grown; a fixed list cannot sit inside a free list (`list()` throws). A draft whose content is null means "no content change": approve and restore keep live's content. `SCHEMAS`, `POLICIES`, `website/lib/codeContent.js` and `website/lib/integrity.js` hold wave 1's eight pages; a later wave adds its own to each.
- **Pages read copy through `getPage(route)`** (`website/lib/content.js`): the snapshot's content when the registry says `cms`, the `CODE_CONTENT` entry when `code`, tokens resolved either way.
- **Preview builds:** submit (pages and blog posts) queues a `SiteBuild` of kind `preview`; the runner claims live builds first and publishes previews to `website/preview` (never `current`) with `CMS_MODE=preview SITE_PREVIEW=1` — drafts in the feed, banner, no analytics, `noindex`, disallow-all `robots.txt`. Served at `preview.restrobomb.com` behind basic auth. The prebuild refuses `CMS_MODE=preview` without `SITE_PREVIEW=1`. A preview never fails over one item: a page whose draft cannot be built (unfinished, wrong schema version, broken against the code) shows its live values (the feed's `fallback`) with a warning, and an in-review post with unsafe markup or an unresolvable token is dropped from the preview with a warning.
- **Schema version bump ⇒ run `node server/src/scripts/migrate-site-content.js` on deploy**, before the next build; the prebuild refuses content at the wrong version. Runbook: `docs/RUNBOOK-website-content-cms-deploy.md`.
- **Wave 1 is on the CMS** (`/`, `/pricing`, `/faq`, `/glossary`, `/privacy`, `/terms`, `/book-demo`, `/blog` index). Each page's code content lives in `website/data/pages/<key>.js` (an adapter over today's `data/` exports), registered in `lib/codeContent.js`; its schema is `server/src/cms/pure/schemas/<key>.js`. Pricing and legal pages have their own policy in `pure/policy/`. The comparison table uses the `cell()` field (included / not included / an amount).
- Once wave 1 is seeded, `website/data/journeys.js` alone no longer reaches the CMS homepage — its `journeys` are locked lists (`char`/`enter`/`cut`) in the seeded content. Changing a homepage journey's steps, `char`, `enter` or `cut` after that needs a `home` schema version bump with a `migrate` that rewrites `journeys` from code.
- **Cutting a page over:** write its schema and its `data/pages` module, make the page read `getPage(route)`, check `node scripts/cutover-diff.mjs compare <before> <after> --routes <route> --markup` shows nothing changed, then seed with `seed-site-pages.mjs --wave <n>`, flip `contentSource`, and prove `node scripts/cutover-diff.mjs wave <n>` is byte-identical. `CMS_ROUTE_SOURCE` (local stub only) is how the harness builds a wave both ways.
- **Deploy order for a wave:** seed (`--wave n`) before the runner builds — a page on the CMS with no content fails the build.

### Offline hub

Spec: `docs/superpowers/specs/2026-09-02-offline-hub-design.md`. Deploy steps: `docs/RUNBOOK-offline-hub-deploy.md`. All of it is on `offline-agent` (unmerged), gated by `Restaurant.flags.offlineHub` (default `false`) AND the `offlineMode` plan feature — both locks must be open. **No DB migration required**, the field defaults on the schema.

Built across three plans: agent LAN discovery + designation, bundle publish/download, hub server, client origin override and the automatic switch; then the snapshot the hub learns the shop from and staff login against its roster; then the op-log, `/hub/ops`, printing through the hub, and drain-to-replay.

The load-bearing invariant is `OfflineOpAudit`'s unique index on `(restaurantId, clientOpId)`: every op carries a `clientOpId`, so replaying one twice is a no-op. That is what makes the drain safe to retry, and it is why the op envelope shape (`clientOpId, opType, ref, targetOrderId, tableId, targetTableId, deviceId, clientTs, payload`; opTypes `create_order | settle | cancel | bill_done | transfer_session`) must not be reshaped. Order labels are per-device (`A-3`, `B-7`) so the hub never has to arbitrate order numbers.

Two constraints that shaped the design and are easy to undo by accident: an HTTPS page cannot `fetch` `http://192.168.x.x` (mixed content) and such a fetch **hangs rather than rejecting**, so the hub must SERVE THE PAGE and the device NAVIGATES to it — there is no health probe from the cloud origin. And a LAN origin is not a secure context, so `crypto.randomUUID` and `navigator.serviceWorker` are `undefined` there, not merely failing.

Known gaps while running offline: the KDS accepts no status changes (no status op exists in the vocabulary, so tickets accumulate), the drain rides the hourly refresh cycle so orders can reach the cloud up to an hour after reconnect, and the customer scan-to-order PWA is not served by the hub.

Deploying this needs a **re-released Windows agent EXE** plus a bumped `PRINT_AGENT_WINDOWS_VERSION` / `PRINT_AGENT_WINDOWS_URL` — the LAN-address reporting and hub role live in the agent binary, not the server. Without an updated agent in the field, no agent ever reports `lanAddresses` on `agent:hello`, `printAgents[].lanAddresses` stays empty, and every store gets `hubUrl: null` from `GET /restaurants/me/hub` regardless of the flag or designation.

## Key Patterns / Gotchas

- **ES modules** throughout the server (`"type": "module"`) — use `import`/`export`.
- **`node --watch`** for dev (no nodemon).
- **API error shape:** `{ error: 'message' }`; controllers throw or pass to global error handler.
- **Image uploads:** Digital Ocean Spaces (S3-compatible). Local `uploads/` is fallback/static mount.
- **Dashboard picture uploads go through `client/src/api/uploadImage.js`** (dish, offer, kiosk background): 5 MB pick limit, shrinks to fit under prod nginx's ~1 MB body limit (`MAX_SEND_BYTES`, base64 adds a third), every failure rejects with a message safe to show. Never post to `/public/upload-photo` directly from the dashboard.
- **CORS:** all `localhost:517x` auto-allowed in dev; prod controlled by `CLIENT_URL`, `PWA_URL`, `PWA_DOMAIN`.
- **Auth:** httpOnly cookies (`rb_auth`) alongside `Authorization: Bearer` headers for brain endpoints. Superadmin login at `/superadmin/login` uses separate JWT with role `superadmin`. Admin tokens have no `Session` row, so `authenticate` re-reads `Admin.isActive` on every admin request (and the `/admin` socket handshake does too); deactivation also drops that admin's live `/admin` sockets. Tests that sign an admin token need a matching active `Admin` document.
- **Drawer auto day-close** is per outlet, `settings.cashRegister.autoDayClose`, default off (Settings > Cash register auto-close), because outlets may open before their business day starts. With it off, only a person closes a drawer and a second open gets 409. `businessDayStartFor` computes in IST on any host; prod runs in UTC, so never read a business-day boundary through the host clock (`setHours`). Boundary tests must pass under `TZ=UTC`.
- **Stock-mutator rule:** any code mutating `Ingredient.currentStock` MUST call `updateIngredientStock` from `stockMutator.service.js`. Direct `$set`/`$inc` on `currentStock` outside the mutator breaks menu availability, `StockLog`, aggregator sync, and the brain forecast loop. Grep for `currentStock` outside `stockMutator.service.js` + `models/` should only match reads.
- **Webhook middleware ordering:** raw-body routers (e.g. `aggregator.webhook.routes.js`) MUST mount in `app.js` **before** `express.json()` — otherwise JSON parsing consumes the buffer and HMAC verification fails.
- **Secret-at-rest:** use `encryptSecret` / `decryptSecret` from `server/src/utils/encryption.js` for any third-party access token stored on a `Restaurant`. Requires `PAYMENT_ENCRYPTION_KEY` = exactly 64 hex chars (32 bytes).
- **Razorpay webhook:** owner pastes `https://<api>/api/v1/webhooks/razorpay/<restaurantId>` (shown in Settings → Payments) into Razorpay Dashboard → Webhooks with a secret saved as `paymentConfig.razorpay.webhookSecretEncrypted` (write-only; `webhookSecretSet` flag; legacy plaintext `webhookSecret` still verifies as fallback). Handles `payment.captured` + `order.paid`; other events → 200 `ignored`; the paid flip is one conditional `findOneAndUpdate`, so duplicates never re-punch/re-print.
- **Dashboard live connection (Dec 2026):** the socket logs in with a 15-minute token (`/auth/socket-token`) and Socket.IO reuses it on every reconnect; the server answers an expired one with `socket.disconnect(true)`, after which the client never retries. `client/src/services/socketAuth.js` `keepSocketAuthFresh` refreshes the token every 10 minutes and, on an `io server disconnect`, fetches a new one and reconnects with backoff (1s doubling to 30s). `useNotifications` also catches up after every reconnect: alerts under 15 minutes old (`CATCH_UP_MS`) that this screen never received ring as if they had just arrived. Without both, a screen went silent after its first Wi-Fi drop until reloaded, while its order list still refreshed on its own timer.
- **Specs and plans live in** `docs/superpowers/specs/` (design) + `docs/superpowers/plans/` (implementation breakdowns). Read these when touching any recent feature.
