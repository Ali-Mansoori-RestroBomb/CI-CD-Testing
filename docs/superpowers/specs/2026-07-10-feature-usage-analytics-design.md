# Feature-Usage Analytics (Superadmin Adoption View) — Design

**Date:** 2026-07-10
**Status:** Design (approved for planning)
**Author:** Sahil + Claude

## Problem

The platform has no visibility into **which restaurant uses which feature**. We
can't tell that Kebabji punches on Fast POS but never touches Brain or Offers,
or that Mystery Eatery activated a full plan but has never used anything. That
signal drives product decisions (what's actually used), onboarding follow-up
(who never activated), and churn-risk detection (usage dropping off).

Today the only event stores are narrow (`TreeAnalyticsEvent`, `UpsellEvent`,
`PushEvent`) or belong to a different product (the finder consumer app's
`finder_events`). There is no general feature-usage telemetry for the restaurant
SaaS.

## Goal & Non-Goals

**Goal:** A superadmin-only **Feature Adoption** view — per-restaurant × per-feature
grid showing first-used / last-used / usage count / 7-day-active / never-activated,
powered by a self-hosted MongoDB event stream. Internal, read-only.

**Non-goals (YAGNI):**
- No owner-facing "your usage" card (may come later from the same stream).
- No third-party product analytics (PostHog etc.).
- No funnels / retention cohorts / session replay in pass 1.
- No real-time streaming — near-real-time (event write on request finish) is enough.

### Feature-surface reconciliation (source of truth)

A full codebase sweep (main branch, 2026-07-10) established the real feature
surface. Findings that shape this design:

- **The canonical feature-key registry already exists:** `server/src/config/plans.js`
  lines 7–62 (`ALL_FALSE`) is the exhaustive list of plan-gating keys, with tier
  maps (`PLAN_FEATURES`) and segment overrides (Cafe/Cloud/QSR). `KNOWN_FEATURES`
  for this tracker is **derived from `plans.js`**, plus a small set of ungated core
  features that have no plan key (dine-in orders, take-order, menu management,
  tables, reviews, complaints, staff, settings, printing/KOT, connect/onboarding).
  This avoids a hand-maintained list that would drift.
- **~45 features are detectable from a server route** (brain's 7 gated sub-features,
  inventory, offers, aggregator, reports/PnL/GST, expenses, shifts/cash-register,
  loyalty, waitlist, room-service, riders, QSR-AI suite, etc.).
- **~18 gating keys gate CLIENT behavior, not a server route** — `mood`, `waveKds`,
  `qsrKds`, `kioskMode`, `tokenBoard`, `sizeNudge`, `kitchenNarrator`, `adaptiveEta`,
  `counterFlow`, `fixedCombos`, `frequentItems`, `comboAnalytics`,
  `customerCourseTracking`, `whatsappKitchenAlerts`, `captainApp`, `delivery`,
  `groupOrder`, `cafeMode`. A route middleware cannot see these; they require a
  **client beacon** (below).
- **Unmerged worktree features** (kiosk self-pay, smart/voice KDS, floor-signals
  coach, WhatsApp Tech Provider, zone-reprice) are NOT on main and have no routes
  yet. The open registry handles them automatically: when those branches merge and
  hit new routes, unknown feature keys auto-capture with no migration. No action
  needed now.

## Architecture

Self-hosted in Mongo, reusing the proven pattern in
`sling-agentic-module/src/services/finder/analytics_store.py`
(open event-type registry, TTL indexes, batched inserts, camelCase docs).

### Data model — two collections

**`feature_events`** — raw event stream (recent activity, TTL 90d):

```js
{
  _id,
  restaurantId: ObjectId,   // cast, indexed
  feature: String,          // e.g. 'brain' | 'fastPos' | 'inventory' | 'offers'
  action: String,           // 'used' (auto default) | 'applied' | 'printed' | ...
  route: String,            // 'POST /brain/ask' for auto events; null for emits
  userId: String,           // req.user.id (best-effort)
  role: String,             // owner | manager | cashier | ...
  source: String,           // 'auto' (route map) | 'emit' (server trackFeature) | 'client' (beacon)
  props: Object,            // small, optional
  ts: Date,                 // indexed; TTL 90d
}
```

**`feature_usage`** — durable per-(restaurant,feature) rollup (NO TTL):

```js
{
  _id,
  restaurantId: ObjectId,
  feature: String,
  firstAt: Date,            // first ever use — survives raw-event expiry
  lastAt: Date,             // most recent use
  count: Number,            // lifetime count
  last7dCount: Number,      // recomputed on read from feature_events; or maintained lazily
  updatedAt: Date,
}
```

Unique compound index `{ restaurantId: 1, feature: 1 }` on `feature_usage`.
The rollup is the source of truth for the adoption grid, so the grid is a single
cheap query and "first ever used / never activated" is preserved after the 90-day
raw TTL trims `feature_events`.

> Design note: `last7dCount` is derived. It is cheapest to compute at read time
> from `feature_events` (still within the 90-day window) via the same aggregation
> that builds the grid, rather than maintaining a rolling counter on every write.
> The rollup stores `firstAt/lastAt/count`; the grid endpoint joins the 7-day
> active flag on read.

### Capture — server-side (the "map + a few emits" choice)

**1. Route→feature middleware** (`server/src/middleware/featureUsage.middleware.js`,
mounted once in `app.js` on the authenticated restaurant routes):

- Runs on `res.on('finish')`. Logs **only on 2xx** and only when
  `req.user?.restaurantId` (or `req.restaurant`) is present.
- A `ROUTE_FEATURE_MAP` translates `method + matched-path` → feature key. It is
  built to cover the ~45 route-detectable features found in the sweep; representative
  entries:

  | Route (pattern) | feature |
  |---|---|
  | `POST /restaurants/:rid/brain/ask` (+ `/ask/confirm`, `/advisor`) | `brainAsk` |
  | `* /restaurants/:rid/brain/pulse`,`/churn`,`/forecast`,`/pricing/*`,`/staff/*`,`/complaints/*`,`/kitchen/*` | `digest` |
  | `* /restaurants/:rid/brain/inventory/*`,`/prep-today`,`/inventory-alerts` | `inventory` (brain) |
  | `* /restaurants/:rid/brain/offer-suggestions*` | `deadHourOffers` |
  | `POST /restaurants/:rid/orders/manual` (counter) | `fastPos` |
  | `POST /restaurants/:rid/orders/manual` (dine-in/table) | `takeOrder` |
  | `* /restaurants/:rid/inventory/*`, `/inventory/unified` | `inventory` |
  | `* /restaurants/:rid/offers/*` | `offers` |
  | `* /restaurants/:rid/aggregator/*` | `aggregatorSync` |
  | `* /restaurants/:rid/menu/*` (writes), `/import-csv` | `menu` / `csvImport` |
  | `GET /restaurants/:rid/analytics/*`, `/menu-matrix`, `/profitability` | `analytics` / `menuMatrix` / `profitabilityAnalytics` |
  | `* /restaurants/:rid/reports/pnl*`,`/gst`,`/sales/*` | `pnl` / reports |
  | `* /restaurants/:rid/expenses/*` | `expenses` |
  | `* /restaurants/:rid/shifts/*` | `shiftReports` (cash-register / Z-report) |
  | loyalty, waitlist, room-service, riders, QSR-AI (`/me/ai/*`) routes | resp. plan keys |

  The full map is generated against the route files enumerated in the sweep; the
  table above is illustrative, not exhaustive. Feature keys align with `plans.js`
  keys wherever a plan gate exists.

- **Fire-and-forget**, never blocks or fails the response (wrapped in try/catch,
  no `await` on the response path).
- **In-memory throttle:** a per-process `Map` keyed `rid:feature`; if the same
  pair fired within the last ~60s, skip the **raw** `feature_events` insert (POS
  punches would otherwise storm the collection). The `feature_usage` rollup still
  updates `lastAt`/`count` (cheap upsert), so counts stay meaningful.

**2. Explicit emits** — a `trackFeature(rid, feature, action, props)` helper in
`server/src/services/featureUsage.service.js`, called at ~5 sites where the route
alone misses intent:

- `offer_applied` — an offer was actually applied to a bill (vs offers page open)
- `kot_printed` — a KOT slip was printed
- `digest_opened` — weekly AI digest viewed/opened
- `whatsapp_bill_sent` — an e-bill was sent over WhatsApp
- `aggregator_order_accepted` — a Swiggy/Zomato order was accepted

Both paths funnel through the same `featureUsage.service.js` writer, which:
- inserts into `feature_events` (subject to throttle for auto source), and
- upserts `feature_usage` (`$setOnInsert: firstAt`, `$max: lastAt`, `$inc: count`).

`restaurantId` is always cast to `ObjectId` in the writer (learned gotcha: raw
string ids in a pipeline `$set` never match ObjectId queries).

**3. Client beacon** — for the ~18 features gated in client code that never hit a
distinguishable server route:

- New endpoint `POST /api/v1/restaurants/:rid/feature-event` (owner/staff JWT),
  body `{ feature, action?, props? }`. Thin controller → same
  `featureUsage.service.js` writer, `source: 'client'`. Validates `feature`
  against `KNOWN_FEATURES` (unknown still accepted + flagged).
- A small client helper `trackFeature(feature, action?)` in
  `client/src/api/featureUsage.js` (fire-and-forget, deduped client-side to ~1/60s
  per feature so it can't spam). Called at the ~18 client-only feature entry points:
  when the owner actually **enters/uses** the feature UI — kiosk mode launch,
  wave-KDS board, token board, mood engine, size-nudge config, kitchen narrator,
  captain app, group-order screen, combo analytics, etc. (Enters-the-feature, not
  merely renders a nav item.)
- The same beacon is reusable later for an owner-facing usage card without new infra.

### Feature-key registry

Open set (like finder's `KNOWN_EVENT_TYPES`). `KNOWN_FEATURES` is **derived at
module load from `server/src/config/plans.js` (`ALL_FALSE` keys)** plus a static
list of ungated core features (dine-in, take-order, menu, tables, reviews,
complaints, staff, settings, printing, connect/onboarding). Building it from
`plans.js` means every new plan feature is auto-known. Unknown keys are still
**accepted, never dropped**, tagged `props.unknownFeature = true` — so a
route/beacon referencing a not-yet-registered key (e.g. a worktree feature landing
on main) surfaces without a migration.

### Consumer — superadmin dashboard

- **Backend:** `GET /api/v1/superadmin/feature-adoption` (superadmin JWT), one
  aggregation returning, per restaurant: name, plan tier, and per-feature
  `{ firstAt, lastAt, count, active7d }` plus a `neverActivated` flag. Optional
  `?feature=` and `?days=` filters. Add to an existing superadmin routes file.
- **Frontend:** new page `client/src/pages/superadmin/FeatureAdoptionPage.jsx`
  under the `SuperadminLayout` — a restaurant × feature grid (✓/last-used/count),
  sortable, with "never activated" and "at-risk (was active, now silent)" call-outs.
  Uses real inline SVG icons, never emoji.

## Error Handling

- All telemetry writes are best-effort and wrapped; a telemetry failure MUST NEVER
  affect the user request or the response. Log at `warn` and move on.
- Middleware only reads already-resolved request state on `finish`; it never
  parses bodies or blocks.

## Testing

- Unit: `featureUsage.service.js` writer — event insert + rollup upsert, ObjectId
  casting, unknown-feature tagging, throttle coalescing (raw skipped, rollup still
  bumped). Uses the `MONGOMS_ARCH=arm64` MongoMemoryServer harness.
- Unit: `ROUTE_FEATURE_MAP` resolution for representative routes (brain, fastPos vs
  takeOrder disambiguation, inventory, offers).
- Integration: hit a mapped route through supertest → assert a `feature_events` doc
  and a `feature_usage` rollup exist with correct feature/rid.
- Endpoint: `GET /superadmin/feature-adoption` returns grid shape; non-superadmin → 403.
- Beacon: `POST /restaurants/:rid/feature-event` writes an event with `source:'client'`;
  requires owner/staff JWT (401 without); unknown feature accepted + flagged.
- Registry: `KNOWN_FEATURES` includes every `plans.js` `ALL_FALSE` key (guards against
  a plan key that the tracker silently treats as "unknown").

## Rollout

- Pure additive: new collections, new middleware, new endpoint/page. No changes to
  existing request behavior.
- Ships dormant-safe: if the writer throws, nothing breaks. Can gate behind a
  `FEATURE_USAGE_TRACKING` env flag (default on) for instant kill-switch.
- Indexes created idempotently at startup (TTL on `feature_events.ts`, unique on
  `feature_usage`).

## Open Questions

- None blocking. `last7dCount` maintained on read (decided above).
```
