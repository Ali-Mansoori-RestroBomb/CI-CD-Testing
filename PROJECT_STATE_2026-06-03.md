# RestroBomb — Current Project State

> **Snapshot date:** 2026-06-03
> **Purpose:** A self-contained briefing of the whole product — what it is, what's built, what's on branches, what's broken, and what's next — so an outside reviewer (e.g. a Claude.ai chat) has full context without the repo.
> **Source of truth caveat:** `CLAUDE.md` is hand-maintained and has drifted from `main` in several places (flagged inline below). Where this doc and `CLAUDE.md` disagree, this doc reflects what the code actually does as of this date.

---

## 1. What RestroBomb Is

**RestroBomb** (formerly TableOS) is a restaurant SaaS platform for the Indian market.

Core loop:
- A diner scans a **table QR code**, opens the **Customer PWA** (no app install), orders, and tracks the order live.
- The **kitchen** sees orders on a **KDS** (Kitchen Display System) in real time.
- **Owners/staff** run everything from the **Dashboard** (menu, tables, orders, inventory, staff, analytics, riders, reviews).
- An **AI brain** ("Sling") layers intelligence on top: Ask-your-restaurant, daily Pulse, inventory alerts, forecasting, pricing, churn, menu doctor, etc.
- **Delivery riders** use a separate **Fleet PWA**.
- **Thermal printing** (receipts + Kitchen Order Tickets) runs through paired local print agents (Windows EXE + Android app) over Bluetooth/LAN.
- **Aggregator orders** (Swiggy/Zomato) flow in via the **Dyno** desktop app integration.

Plan tiers gate features: **AI features, delivery, group ordering, waitlist, CSV import, full analytics, invoice PDF, web push are Growth+ only.**

Two strategic bets sit on **unmerged branches** (see §6): a consumer **Restaurant Finder** and an owner-acquisition wedge called **Restrobomb Connect**. Connect's Spec A has since merged to `main`.

---

## 2. Monorepo Layout

One backend, multiple frontends, one Python AI microservice, plus native print agents.

| Directory | App | Stack | Port |
|---|---|---|---|
| `server/` | API + realtime | Node.js, Express, Socket.IO, Mongoose | 5000 |
| `client/` | Owner/staff/superadmin dashboard | React + Vite + Tailwind + Zustand | 5173 |
| `customer-pwa/` | Diner scan-to-order PWA | React + Vite + Tailwind (installable) | 5174 |
| `fleet-pwa/` | Rider delivery app | React + Vite + Tailwind | 5175 |
| `finder-pwa/` | Consumer restaurant-discovery PWA (**branch work**) | React + Vite | — |
| `connect-extension/` | Chrome MV3 extension for POS data export (**Connect**) | TypeScript + Vite | — |
| `sling-agentic-module/` | AI Brain | Python, FastAPI, LangGraph | 8080 |
| `e2e/` | Full-flow tests | Playwright | — |
| `print-agent-desktop/` | Thermal-printer bridge (Windows EXE) | Electron + noble (BT) | — |
| `print-agent-android/` | Native Android print agent | Kotlin | — |
| `website/` | Marketing site | — | — |
| `docs/` | Specs + plans (`docs/superpowers/specs/`, `.../plans/`) | — | — |
| `tools/` | One-off scripts | — | — |

**Data stores:**
- **MongoDB (Atlas)** — orders, menu, staff, ingredients, sessions, restaurants, print agents, aggregator data, finder restaurants, finder groups.
- **Supabase Postgres** — brain's customer profiles, churn, inventory alerts, training data, prep predictions, menu-doctor reports; finder PII tables.

---

## 3. Architecture Summary

### Server (`server/src/`)
- `server.js` boots HTTP + Socket.IO, connects Mongo, starts cron jobs, imports the Express `app`.
- `src/app.js` wires middleware (Helmet, CORS, rate-limit) and mounts routes under `/api/v1`:
  - `/public` — unauthenticated diner flows (resolve table, menu, place order, status, review, waitlist)
  - `/auth` (owner/staff JWT), `/rider` (fleet auth)
  - `/restaurants/*` — authenticated owner/staff
  - `/superadmin` — platform admin
  - `/webhooks/aggregator/dyno/*` — Dyno integration (raw-body, mounted **before** `express.json()`)
  - `/connect/*` — Restrobomb Connect (merged Spec A)
- **Auth:** JWT → `req.user = { id, email, role, restaurantId }`. Roles: `owner, manager, supervisor, kitchen, cashier, superadmin`. Riders use a separate JWT. httpOnly cookie (`rb_auth`) alongside Bearer headers.
- **Realtime (`order.socket.js`):** `order:new`, `order:updated`, `order:ready`, `session:closed`, `group:cart_updated`, `menu:availability_changed`. Screen-gated rooms for KDS/dashboard/tablemap/orders. Redis adapter for cluster mode.
- **Key services:** `brainClient.js` (HTTP proxy to Sling, per-endpoint timeouts, 503 on failure), `brainBudget.js` (per-restaurant daily AI caps), `cron.service.js`, `digest/email/printer/invoice/qr/push/eta` services, `kot.service.js`, and the **`stockMutator.service.js` single write path** for `Ingredient.currentStock`.

### Sling Brain (`sling-agentic-module/src/`)
- FastAPI on 8080, proxied by Node. **22 brain endpoints** under `/restaurants/:rid/brain/*` (pulse, ask, menu-doctor, kitchen bottlenecks/sequence, staff insights, complaints, forecast, pricing, churn, prep-today, inventory alerts/scan/action, offers, nudge, reorder, review-response, stats).
- `orchestrator/` holds per-feature business logic (Mongo aggregation + optional LLM).
- `agent/` is the LangGraph "Ask Your Restaurant" stack: coordinator (parallel sub-tasks via SSE), reactive compaction, long-term memory + background dream-pruning, risk scorer, guardrails, audit.
- **Config gotcha:** brain loads `.env` via **pydantic-settings** → read config from the `settings` object, **never `os.environ`** (it's empty for `.env` vars). [Known footgun — see §7.]

### Frontends
- **Client dashboard:** Zustand store, axios with Bearer, owner/superadmin/kitchen layouts; **Fast POS** (`/qsr-pos`) for cafe/qsr segments.
- **Customer PWA:** no auth (name/phone in localStorage per restaurant); dine-in `/r/:rid/t/:token`, delivery `/r/:rid/delivery`, waitlist `/w/:rid`; `vite-plugin-pwa`.
- **Fleet PWA:** phone+password → JWT → delivery orders.

### Data model anchors
`Order → TableSession → Table → Restaurant`. `Order.status`: `received → preparing → ready → served|delivered` (+ delivery/cancelled/pending variants). `MenuItem.availabilityMode` (`auto|manual`); in `auto`, availability is derived from Recipe BOM vs `Ingredient.currentStock` by the mutator. `StockLog` is append-only. **`Ingredient.currentStock` has exactly one write path: `stockMutator.service.js`.**

---

## 4. Feature Areas Shipped on `main`

These are real and merged.

### Core ordering & ops
- QR scan-to-order Customer PWA, live order tracking, group cart ordering, waitlist.
- KDS real-time kitchen display; Orders pipeline; Table map; Take-order.
- Fast POS counter mode for cafe/qsr.
- Today's Report (`GET /orders/:rid/today-summary` → `TodayReportCard.jsx`): one `$facet` aggregation for totals/pipeline/channel/payment/time-slot/hourly/top-items. Timezone-aware.

### Inventory (Unified Inventory Architecture — all 4 phases merged)
- **Phase A:** `stockMutator.service.js` is the single write path; every call writes `StockLog` + runs `recomputeAvailability` (flips `isAvailable`, emits `menu:availability_changed`).
- **Phase B:** Brain "expected stock" (`GET /brain/expected-stock`, 10-min cache).
- **Phase C:** Nightly par suggester writes `suggestedMinimumStock`; owner Accept copies to `minimumStock`.
- **Phase D:** `GET /inventory/unified` → `UnifiedInventoryPage.jsx` (tabs: register/alerts/dashboard/ingredients/recipes/preparations/suppliers/stock-report/stock-take/purchase-orders/waste).

### Printing (print-agent unification + multi-device pairing)
- Shared `print:job` socket protocol for Windows EXE and Android app; first-to-ack wins; jobs expire after 1h.
- Three printer modes: `agent` (default silent queue), `bluetooth` (Web Bluetooth), `browser_print` (`window.print()`).
- **KOT (Kitchen Order Tickets):** every receipt print also queues a KOT; station tags, no prices, audit trail in `Order.kotPrints[]`.
- Multi-device pairing: short-code + QR, `PairingSession` TTL, claim endpoint, paired-devices list, agent status pill.

### Dyno Aggregator (Swiggy/Zomato)
- Inbound-only webhook integration with the merchant-side **Dyno** desktop app (we never call Dyno outbound).
- Encrypted token-in-path auth; status-code state machine (0→6); operator workflow (Accept/Mark-Ready/Reject) drives `dynoStatusCode`; stale-pending cron flags stuck orders.
- Item availability sync via `DynoStockChange` rows (owner toggle path works; **stock-driven path is a stub — see §7**).

### Superadmin
- Platform admin panel: restaurant management, plans, pipeline, funnel metrics, support/financial ops (large spec/plan set under `docs/`).

### AI brain features
- Ask-your-restaurant (LangGraph, streaming), daily Pulse, menu doctor, inventory alerts, forecasting, pricing suggestions, churn, prep predictor, offer engine, review responder, complaint patterns, staff insights.

### Restrobomb Connect — Spec A (merged via `ac229cb`)
- Owner-acquisition wedge: a POS-agnostic data exporter (CSV importer + Chrome extension) feeding the intelligence layer on data the owner already has.
- **Spec A (Ingest Foundation)** is merged: `/api/v1/connect/*` routes, canonical schema + per-POS normalisers, two-pipeline anonymisation boundary (min-bucket / k-anonymity), four `/brain/extension/*` endpoints, deterministic First-Pulse, audit log, 30-day export API, DPA + minor-data click-throughs, `Restaurant.connect` subdoc (trial clock, one-trial-per-phone), and the **MV3 Chrome extension** (`connect-extension/`) with a Petpooja DOM automator.
- Imported rows live alongside native rows via a `dataOrigin` tag; operational flows (KOT, kitchen socket, stock-mutator) skip non-native rows.
- Connect reuses the print-agent pairing protocol (`connectAgents[]` mirrors `printAgents[]`).
- **No POS names ever appear in user-facing/legal/marketing surfaces** ("your existing POS").
- **Spec B** (more POS automators: TmBill, DotPe, Posist/Restroworks, Ristro365) and **Spec C** (commercial wrapper: trial-expiry enforcement, soft-wall + grace, payment, suspend/reactivate, plan-gating UI, grievance officer) are **planned docs, not built** — see `docs/superpowers/plans/2026-05-31-restrobomb-connect-commercial-wrapper.md`.

---

## 5. AI Brain Deep-Dive

- **Storage split:** MongoDB (operational data) + Supabase Postgres (profiles, churn, alerts, training data, prep, menu-doctor reports).
- **Ask stack:** `coordinator.py` splits multi-domain questions, runs sub-tasks in parallel (`asyncio.gather`), streams synthesis as SSE. Reactive compaction summarizes history past 75% of context (preserves last 6 turns). Long-term memory store + background pruning.
- **Risk scoring + guardrails:** dynamic LOW/MEDIUM/HIGH per tool+args drives confirmation requirements (e.g. a price change >50% upgrades MEDIUM→HIGH).
- **Cost tracking** exists (`cost_tracker.py` + hooks) but is **bypassed by ~15 orchestrators** — see §7.

---

## 6. Active Branches — Unmerged Work

`main` is the integration branch. Several large efforts live on branches and are **not on `main`**:

### `feat/restaurant-finder-v0` — Consumer Restaurant Finder (large, near-launch)
A consumer-facing restaurant discovery PWA ("read reviews, not stars") over a scraped MMR (Mumbai) restaurant catalog in Mongo + Supabase. This is the most active branch.

**Built + reviewed on the branch:**
- **Core engine (Phase A):** parse → filter → score → relax, with a pluggable LLM provider (`FINDER_LLM_PROVIDER=anthropic|openai`). Production default: **gpt-4o-mini** for parse/explain (ties Haiku quality at ~7× cheaper), Anthropic for the chat concierge.
- **Engine certification:** smoke test scores ~95–100% on diverse queries; station-wide stress (186 queries) ~94% pick rate, 0 errors. Remaining gaps are **data thinness in outer MMR**, not engine logic.
- **Review Intelligence (fair ranking):** Bayesian rating, gap-discount, distribution penalty, footfall lift, "local gem" signals, `serves_as` intent gate — ranks by distilled review meaning, not star averages.
- **Premium/luxury dual-axis:** experience (fine_dining/date_night) and price (value→luxury) matched **independently**; no-price queries show a spread.
- **Viral Phase-B features (all built):** B1 Action Sheet (booking/call/directions deep-links), B2 AI Concierge (streaming chat with real DB tools), B3 Group Decision ("ask the group" — 3-layer brain/Node-socket/PWA; live acceptance 27/27), B4 Insta-Story Vibe Card (client-canvas 9:16 share card → IG story).
- **Restaurant Deep-Dive:** name lookup via **Atlas Search** (typo-tolerant) + synthesized detail page (what-to-order / what-people-say / heads-up). P1 page + P2 search built; **P3 synthesis enrichment is folded into the v7 `enrich_vibe` pass — code built, the batch RUN is gated/not executed** (~$40–115 Haiku for ~10–15k docs).
- **Security hardening (P0+P1+P2 built):** OWASP Top-10 + India DPDP Act. Posture: **anonymous to consume, login required to contribute** (kills device-id ranking manipulation). Global daily LLM cost-cap (Redis), consent/rights/retention flows, PII encryption for `finderwaitlists`, timing-safe comparisons, JWT hardening, CORS allowlist, age gate.

**Data pipeline state (background jobs, resumable under `caffeinate`):**
- Catalog ~11.5k+ active docs; ~6,871 of an estimated 15–25k discoverable MMR restaurants (~25–34% coverage), uneven (outer MMR is thin).
- Deep-review re-scrape, category backfill, and luxury/affluent scrape chains run via watchers.
- **Google `about`-field backfill** (ground-truth amenities) built + watcher running; auto-starts a surgical no-clobber backfill after the luxury scrape finishes.
- **OSM-stub dedup** built (`--apply` gated): ~2,255 OpenStreetMap-only stubs, ~39% duplicate a richer Google doc.

**Gated/not-yet-run operator actions:** the full-catalog v6/v7 enrichment batch, the OSM-dedup `--apply`, and several Supabase migrations (most finder migrations 00014–00021 are applied; verify before relying on any).

**Deploy/infra gates before public launch:** `SUPABASE_JWT_SECRET`, `ALLOWED_ORIGINS`, `TRUST_PROXY_HOPS`, `FINDER_PII_KEY`, `FINDER_DAILY_LLM_TOKENS`; Supabase Google/Apple OAuth; pg_cron for PII purge; Cloudflare/edge DDoS; India-region Atlas + Supabase clusters (DPDP cross-border); lawyer sign-off on Privacy/Terms drafts.

> **Strategy note (from the Connect spec):** the consumer Finder was described as "displaced by DoorDash/Zesty and Google AI Mode (live in India since April 2026)," which is why **Connect** became the owner-side wedge. The Finder branch nonetheless represents a large, near-launch-quality build — a strategic decision (ship vs. shelve) is outstanding.

### `recover/whatsapp-tech-provider` — WhatsApp Meta Tech Provider
Restaurants connect their own WABA via Embedded Signup; per-restaurant credentials with platform fallback; auto-template provisioning; 4 webhook event types. RestroBomb is verified as a Meta Tech Provider, but **Meta App Review is pending** on 6 permissions (3 blockers). The current `customer-pwa` has direct WhatsApp policy violations this work was meant to fix. Also on `feat/whatsapp-tech-provider`.

### `recover/offline-mode-phase-1` — Offline mode for Customer PWA
Recovered offline-mode work; details in the branch diff / spec.

### Other remote branches
`origin/cafe`, `origin/feat/dyno-aggregator`, `origin/feat/guided-ordering-flow`, `origin/restrobomb-x-atikan-brain` — historical/feature branches.

---

## 7. Known Issues, Tech Debt & CLAUDE.md Drift

These are verified gaps. **Always grep before trusting a "shipped" claim in `CLAUDE.md`.**

### Documentation drift (CLAUDE.md says shipped; code says no)
- **Reports Hub / GST report** (`/reports/*`, `gstReport.controller.js`, `ReportsGstPage.jsx`, B2B billing fields): **does not exist on `main`** — only spec + plan docs. Treat as greenfield.
- **stockMutator "queues aggregator sync":** `enqueueAggregatorAvailabilitySync` is a `return null` **stub**. Automated stock-driven availability changes never reach Dyno/Swiggy/Zomato. Only the manual owner-toggle path enqueues `DynoStockChange` rows.
- **Brain "Anthropic-only":** `build_agent_llm()` (`agent/llm.py`) makes **Ollama primary** and Anthropic the last fallback — breaks on any server without local Ollama and adds latency per Ask. (Finder path correctly uses its own pluggable provider; this is the legacy agent stack.)
- **Router count:** 22, not 21. (Minor.)
- **authStore:** described as Zustand `persist` with `tableos-auth` key; actual code is plain `create()` (cookie auth makes it harmless).

### Print agent legacy gates (HIGH — breaks post-migration)
Three controllers still reject anything but `printerType === 'lan'`, so after the printer-type migration (which sets `agent`), these silently break:
- `order.controller.js:~1889` — manual KOT reprint
- `restaurant.controller.js:~228` — test-print
- `table.controller.js:~735–763` — invoice print at bill-close (no `agent` branch)
Several client components still default to legacy `'lan'`.

### stockMutator rule violations (HIGH)
- `dailyStock.controller.js` `reopenDailyStock` and `inventory.controller.js` `createIngredient` write `currentStock` directly, bypassing the mutator (no StockLog, no recompute, no sync).

### Dyno aggregator robustness (HIGH)
- 5+ async webhook handlers lack try/catch → unhandled rejections can crash Node.
- Idempotency check uses strict `===` on an unvalidated string `statusCode` (`"2"` vs `2` bypasses the guard).
- Illegal state transition resets the stale-pending window → stuck order never alerts.
- `tokenSecret` stored as raw hex in at least one path instead of via `encryptSecret`.

### React/PWA bugs (from the 2026-05-21 audit)
- `socket.off(eventName)` with no handler removes **all** listeners for that event on the shared socket (KDS unmount kills `order:new`/`order:updated` elsewhere).
- Multiple `io()` calls per component → 5+ parallel WebSocket connections per session (both dashboard and customer-pwa).
- `customer-pwa` `placeOrder` uses raw `fetch` to a wrong endpoint; payment-gateway redirect (`__rb_payment_pending`) is never read back → that payment flow is broken end-to-end.
- Fleet PWA: no redirect on 401; rider PII not cleared on invalid cookie.

### Brain (Python)
- **~15 orchestrators call `AsyncAnthropic` directly**, bypassing the cost tracker / rate limiter / retry → `brain_stats` severely under-reports spend. Only the agent (LangGraph) path emits cost hooks.
- `agent/registry.py` `EXECUTORS = {}` is empty → tier-2 `tool_node` executes zero tools; risk scorer + guardrails are wired but never triggered. The active write path is `ask_graph.py`.
- `insert_training_data` builds SQL with f-string column names (injection risk if a caller passes adversarial keys).
- `config` must be read from `settings`, never `os.environ` (the finder `_db()` helpers learned this the hard way — caused 20–30s SSL hangs against a localhost fallback).

### Security/crypto
- `utils/encryption.js` uses a 16-byte IV for AES-256-GCM (NIST recommends 12); inconsistent with `dynoToken.js`.
- `rb_auth` cookie is `sameSite: 'lax'` in prod (`'strict'` would be safer for a B2B dashboard).

> **The full categorized audit** (server/dashboard/PWAs/brain/cross-cutting, with file:line) is the 2026-05-21 end-to-end audit. Code moves — verify each finding against the current file before fixing.

---

## 8. Environments & Secrets (high level)

**`server/.env`:** `MONGODB_URI`, `JWT_SECRET` (≥32), `CLIENT_URL`/`PWA_URL`/`PWA_DOMAIN` (CORS), SMTP, DO Spaces (S3-compatible image uploads), VAPID (web push), `CLAUDE_API_KEY`, `BRAIN_URL` (default `http://127.0.0.1:8080`), **`PAYMENT_ENCRYPTION_KEY`** (64-hex / 32-byte AES-256-GCM, used for Dyno token, payment creds, secrets-at-rest), print-agent version/URL vars, `PUBLIC_API_BASE_URL`.

**`sling-agentic-module/.env`:** `MONGODB_URI`, `DATABASE_URL` (Supabase PG), `ANTHROPIC_API_KEY`, `PRIMARY_MODEL`; finder adds `FINDER_LLM_PROVIDER`, `OPENAI_API_KEY`, `FINDER_DAILY_LLM_TOKENS`, `FINDER_PII_KEY`, `RATE_LIMIT_*`, `FINDER_RETENTION_DAYS`.

**`client/.env` / `customer-pwa/.env`:** `VITE_API_BASE_URL`, `VITE_SOCKET_URL` (finder-pwa: `VITE_FINDER_API`).

**Dev commands:** server `npm run dev` (node --watch); frontends `npm run dev`; brain `uvicorn src.app:app --port 8080 --reload`; e2e `cd e2e && npm test`.

---

## 9. Working Tree Right Now

Branch: `main`. Uncommitted (in-progress Connect extension tweaks + a dev script):
- Modified: `connect-extension/src/manifest.config.ts`, `popup/ConsentScreen.tsx` (+ test), `popup/main.tsx`; `sling-agentic-module/requirements.txt`.
- Untracked: `server/scripts/dev-connect-pair-code.mjs`, plus Python `.hypothesis/` and `.venv.bak/` artifacts.

> ⚠️ The finder/connect worktrees **share one git index** with the monorepo and carry pre-existing untracked files — never `git add -A`; stage explicit paths.

---

## 10. Suggested Discussion Points / Open Decisions

1. **Finder go/no-go.** It's a large, ~launch-quality build on a branch, but strategy notes call the consumer-discovery market "displaced." Ship it, shelve it, or repurpose the engine? The gated enrichment run + infra gates (Cloudflare, India-region, OAuth, lawyer sign-off) are the remaining cost/risk.
2. **Connect roadmap.** Spec A is merged. Spec B (more POS automators) and Spec C (commercial wrapper: trials, payments, plan-gating) are the path to monetization — neither is built.
3. **Pay down the HIGH-severity main-branch bugs** before scaling: print-agent legacy gates, stockMutator bypasses, Dyno webhook crash-safety, the aggregator stock-sync stub, and the shared-socket `socket.off` listener bug.
4. **Brain cost accuracy + provider config.** Fix the Ollama-primary misconfig and route the ~15 orchestrators through the cost-tracking provider before trusting any spend numbers.
5. **WhatsApp.** Unblock depends on Meta App Review (async, 5–10 business days); the customer-PWA policy violations are a live compliance risk in the meantime.
6. **CLAUDE.md regeneration.** It's drifted enough that a from-code refresh would prevent future false "it's shipped" assumptions.

---

*Generated from the repo, git history, the specs/plans under `docs/superpowers/`, and the accumulated audit/feature memory notes. For any specific area, the design docs in `docs/superpowers/specs/` and implementation breakdowns in `docs/superpowers/plans/` are the deep references.*
