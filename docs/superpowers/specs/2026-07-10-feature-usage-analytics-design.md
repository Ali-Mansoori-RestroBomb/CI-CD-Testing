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
  source: String,           // 'auto' (route map) | 'emit' (explicit trackFeature)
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
- A `ROUTE_FEATURE_MAP` translates `method + matched-path` → feature key:

  | Route (pattern) | feature |
  |---|---|
  | `POST /restaurants/:rid/brain/*` | `brain` |
  | `POST /restaurants/:rid/orders/manual` (counter) | `fastPos` |
  | `POST /restaurants/:rid/orders/manual` (dine-in/table) | `takeOrder` |
  | `GET/POST /restaurants/:rid/inventory/*` | `inventory` |
  | `* /restaurants/:rid/offers/*` | `offers` |
  | `* /restaurants/:rid/aggregator/*`, dyno webhooks | `aggregator` |
  | `* /restaurants/:rid/menu/*` (writes) | `menu` |
  | `GET /restaurants/:rid/**/analytics`, today-summary, reports | `analytics` |
  | `* /restaurants/:rid/expenses/*` | `expenses` |
  | loyalty routes | `loyalty` |
  | `* /restaurants/:rid/waitlist/*` | `waitlist` |
  | group order routes | `groupOrder` |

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

### Feature-key registry

Open set (like finder's `KNOWN_EVENT_TYPES`): a `KNOWN_FEATURES` frozen set for
validation; unknown keys are **accepted, never dropped**, and tagged
`props.unknownFeature = true` so a new feature shows up without a migration.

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
