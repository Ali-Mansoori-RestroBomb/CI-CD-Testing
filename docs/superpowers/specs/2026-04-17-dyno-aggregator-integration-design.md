# Dyno Aggregator Integration — Design Spec

**Date:** 2026-04-17
**Status:** Draft — awaiting user approval
**Scope:** Swiggy + Zomato order flow via Dyno API (interim solution until Urban Piper)

---

## 1. Goal

Integrate Swiggy and Zomato orders into RestroBomb through the Dyno API. Owners run Dyno's Windows software (with accessToken + platform resIds configured) alongside a logged-in Firefox browser; orders flow into our KDS and Dashboard. Available to **all segments** (cafe, qsr, cloud_kitchen, restro, bar variants) — not only cloud kitchen. Gated per-restaurant via superadmin-controlled feature override.

## 2. Decision ledger

| # | Decision |
|---|---|
| Scope | C — orders in + outbound status + stock sync + outlet pause + onboarding + reports |
| Auth | Per-restaurant `accessToken`, encrypted on Restaurant doc |
| Order flow | `settings.aggregator.autoAccept` toggle, **default false** (manual accept) |
| Notification | 80s initial ring + re-notify every 30s up to 120s; fires on KDS, Dashboard, Table/Spot Map, Orders |
| Item mapping | Pull Dyno catalog + fuzzy match + owner confirms; manual per-item override always visible |
| Unmapped orders | Accept as free-text with warning badge + dashboard alert (never block) |
| Pause outlet | Manual Pause buttons + auto-sync when kitchen closes / accepting-orders toggle flips |
| Reconciliation | Nightly 3 AM IST cron + manual "Sync last 24h" button |
| Plan gating | Superadmin-flipped `featureOverrides.aggregatorSync` (no template default) |
| Credentials | Superadmin sets encrypted `accessToken`; owner sets `swiggyResId` / `zomatoResId` |
| Architecture | Per-vendor adapter pattern — webhook → adapter → sync service → Order |

## 3. Architecture overview

```
INBOUND (Dyno → us):
  DAMS software → POST /api/v1/webhooks/dyno
                   ↓ (HMAC verify via X-Dyno-Signature)
                   aggregator.webhook.controller.js
                   ↓
                   aggregatorSync.service.js
                   ├─ routes payload to adapters/{swiggy|zomato}Adapter.js
                   │   returns NormalizedOrder { externalOrderId, items[], customer, total, ... }
                   ├─ dedupe by Order.externalOrderId
                   ├─ item-match via MenuItem.externalIds.{swiggyItemId|zomatoItemId}
                   ├─ upsert Order (source, orderType='delivery', status='pending_approval')
                   ├─ emit socket 'order:new_aggregator' to restaurantId room
                   └─ start 80s notification ring via aggregatorRing.service.js

OUTBOUND (us → Dyno):
  owner clicks Accept / Ready / Reject (KDS, Dashboard, Table-Map, Orders)
   ↓
   order.controller.js — detects order.source !== 'direct'
   ↓
   dynoSyncQueue (in-memory FIFO, exponential backoff, max 3 retries)
   ↓
   dynoClient.js — POST /api/v1/{vendor}/{resId}/orders/accept | mark_ready | reject
   ↓ (on 2xx)
   already-updated Order remains; ring cancelled locally regardless of Dyno outcome
```

**Cron layer** (extends `cron.service.js`):
- Every 60s → poll `/api/v1/{vendor}/{resId}/orders` for restaurants with integration enabled (fallback path; webhook is primary)
- Daily 3 AM IST → reconcile `/orderHistory` for previous day; dedupe; insert missing orders

**Notification layer** (new `aggregatorRing.service.js`):
- Owns in-process `Map<orderId, { timeoutHandle, startedAt, tickCount }>`
- Emits `aggregator:ring` every 30s until status leaves `pending_approval` or 120s hard cap
- Cancelled on any status transition out of `pending_approval`
- Auto-cancels the order locally at 120s (Swiggy's own deadline) — creates `AggregatorAlert(type: 'auto_cancelled')`

**Adapter contract** (the only platform-aware layer):
```js
// Pure functions, no side effects — unit-testable in isolation
swiggyAdapter.parseWebhook(rawData) → NormalizedOrder
swiggyAdapter.mapOutgoingStatus('ready') → { path: '/mark_ready', body: {...} }
```

## 4. Data model changes

All additive — no breaking changes to existing data.

### 4.1 Restaurant.js

```js
integrations: {
  dyno: {
    enabled: { type: Boolean, default: false },
    accessTokenEncrypted: { type: String },   // superadmin sets; AES-GCM at rest
    swiggyResId: { type: String },             // owner sets
    zomatoResId: { type: String },             // owner sets
    swiggy: {
      connectedAt: { type: Date },
      pausedUntil: { type: Date },             // null = live
      lastPolledAt: { type: Date },
      lastWebhookAt: { type: Date },
    },
    zomato: {
      connectedAt: { type: Date },
      pausedUntil: { type: Date },
      lastPolledAt: { type: Date },
      lastWebhookAt: { type: Date },
    },
  },
},

settings: {
  aggregator: {
    autoAccept: { type: Boolean, default: false },
    ringSeconds: { type: Number, default: 80 },
    reescalateSeconds: { type: Number, default: 30 },
  },
},
```

### 4.2 MenuItem.js

```js
externalIds: {
  swiggyItemId: { type: String },
  zomatoItemId: { type: String },
},
```
**Indexes** (sparse):
- `{ restaurantId: 1, 'externalIds.swiggyItemId': 1 }`
- `{ restaurantId: 1, 'externalIds.zomatoItemId': 1 }`

### 4.3 Order.js

```js
externalOrderId: { type: String },                            // dedupe key
externalVendor: { type: String, enum: ['swiggy', 'zomato'] },
externalRawPayload: { type: Schema.Types.Mixed },             // full Dyno data blob
```
**Index** (unique sparse): `{ restaurantId: 1, externalVendor: 1, externalOrderId: 1 }` — scoped to restaurant to avoid theoretical cross-restaurant collisions.

Note: the existing `source` field already has `'swiggy' | 'zomato'` values — we reuse it. `externalVendor` is redundant with `source` for aggregator orders but simpler to query when filtering/indexing purely on aggregator traffic.

### 4.4 Plan flags

Add to `DEFAULT_FEATURE_OVERRIDES` in both `server/src/config/plans.js` and `client/src/config/plans.js`:
```js
aggregatorSync: false,
```
**No template default.** Superadmin sets `plan.featureOverrides.aggregatorSync = true` per-restaurant.

### 4.5 New AggregatorAlert.js

```js
{
  restaurantId: { type: ObjectId, ref: 'Restaurant', required: true },
  orderId: { type: ObjectId, ref: 'Order' },
  type: {
    type: String,
    enum: ['unmapped_item', 'auto_cancelled', 'mapping_needed', 'outlet_paused',
           'sync_failed', 'parse_failed', 'orphan_webhook'],
    required: true,
  },
  payload: { type: Mixed },       // context: vendor, itemName, error, etc.
  dismissedAt: { type: Date },
  // timestamps
}
```
Index: `{ restaurantId: 1, dismissedAt: 1, createdAt: -1 }`.

## 5. Routes & endpoints

### 5.1 Webhook routes (`aggregator.webhook.routes.js`)

**Unauthenticated**, HMAC-verified, mounted before auth middleware:
```
POST  /api/v1/webhooks/dyno               Dyno pushes orders (batch)
POST  /api/v1/webhooks/dyno/status        Dyno pushes order status updates
```
- Header: `X-Dyno-Signature: sha256=<hmac_sha256(body, DYNO_WEBHOOK_SECRET)>`
- Invalid sig → 401 + log. Rate-limited by IP at 10/min.
- Always responds 200 after processing batch. Individual order failures become `AggregatorAlert` rows; they do not fail the batch. Expected batch size 1–3 orders in practice.

### 5.2 Owner/manager routes (`aggregator.routes.js`)

Auth + `requirePlanFeature('aggregatorSync')`:
```
GET   /restaurants/:rid/aggregator/status                  connection state + last activity
POST  /restaurants/:rid/aggregator/connect                 owner saves swiggyResId / zomatoResId
POST  /restaurants/:rid/aggregator/test/:vendor            calls Dyno /items → returns { ok, itemCount }
GET   /restaurants/:rid/aggregator/catalog/:vendor         pulls Dyno /items for mapping wizard
POST  /restaurants/:rid/aggregator/pause/:vendor           body: { minutes } or { untilEndOfDay: true }
POST  /restaurants/:rid/aggregator/resume/:vendor
POST  /restaurants/:rid/aggregator/sync-history            body: { hours: 24 } — on-demand reconcile
GET   /restaurants/:rid/aggregator/alerts                  list open AggregatorAlert docs
POST  /restaurants/:rid/aggregator/alerts/:id/dismiss
```

### 5.3 Superadmin routes (`superadmin.aggregator.routes.js`)

```
POST  /superadmin/restaurants/:rid/aggregator/token        set accessTokenEncrypted
POST  /superadmin/restaurants/:rid/aggregator/feature      flip featureOverrides.aggregatorSync
GET   /superadmin/aggregator/health                        platform-wide monitoring view
```

### 5.4 Existing controller hooks

- `order.controller.js#updateOrderStatus` — after-hook: if `order.source !== 'direct'`, enqueue Dyno status update
- `menu.controller.js` — toggle `isAvailable` → enqueue Dyno stock sync (async, non-blocking)

### 5.5 New socket events

Added to `src/sockets/order.socket.js`:
```
order:new_aggregator   { orderId, vendor, customerName, total, items[] }
aggregator:ring        { orderId, tick, secondsRemaining }
aggregator:ring_done   { orderId, reason: 'accepted' | 'rejected' | 'timeout' }
aggregator:alert       { alertId, type, payload }
aggregator:status      { vendor, state: 'live' | 'paused' | 'error', message? }
```

Rooms: existing `restaurantId` rooms. Filter at emit: ring modal only sent to sockets registered with `screen in ['kds', 'dashboard', 'tablemap', 'orders']` and role in `['owner', 'manager', 'supervisor', 'cashier']`. Client emits `screen:register` on page mount.

## 6. Inbound flow — webhook to Order

**Step 1 — Receipt + HMAC verify** (`aggregator.webhook.controller.js`):
```
POST /api/v1/webhooks/dyno
Body: { orders: [{ vendor, orderId, resId, status, data }, ...] }

1. Verify HMAC-SHA256 against DYNO_WEBHOOK_SECRET. Mismatch → 401.
2. For each order: aggregatorSync.service.ingestOne(order) — errors logged, not thrown.
3. Respond 200 within 2s.
```

**Step 2 — Resolve restaurant** (`aggregatorSync.service.js`):
```
Find Restaurant where
  integrations.dyno.{vendor}ResId === payload.resId
  AND integrations.dyno.enabled === true
  AND plan.featureOverrides.aggregatorSync === true
Not found → create AggregatorAlert(type: 'orphan_webhook') linked to superadmin, return 200.
```

**Step 3 — Adapter dispatch**:
```js
const adapter = vendor === 'swiggy' ? swiggyAdapter : zomatoAdapter;
const normalized = adapter.parseWebhook(rawOrder.data);
// NormalizedOrder {
//   externalOrderId, customerName, customerPhone, deliveryAddress,
//   items: [{ externalItemId, name, quantity, priceEach, modifiers[] }],
//   subtotal, total, deliveryCharge, placedAt,
// }
```

**Step 4 — Dedupe**:
```
existing = Order.findOne({ restaurantId, externalVendor, externalOrderId })
If existing: return (idempotent — webhook retry safe).
```

**Step 5 — Item matching**:
```js
for (const line of normalized.items) {
  const menuItem = await MenuItem.findOne({
    restaurantId,
    [`externalIds.${vendor}ItemId`]: line.externalItemId,
  });
  if (menuItem) { orderItem = { menuItemId, name: menuItem.name, ... } }
  else { orderItem = { menuItemId: null, name: line.name, ... }; unmappedLines.push(line); }
}
```

**Step 6 — Persist**:
```js
Order.create({
  restaurantId,
  source: vendor,                             // 'swiggy' | 'zomato'
  externalVendor: vendor,
  externalOrderId: normalized.externalOrderId,
  externalRawPayload: rawOrder.data,
  orderType: 'delivery',
  status: restaurant.settings.aggregator.autoAccept ? 'received' : 'pending_approval',
  tableType: 'counter',                       // aggregator orders are counter/takeaway-style from kitchen perspective
  customerName, customerPhone,
  delivery: { address, phone, ... },
  items: [...],
  subtotal, total, deliveryCharge,
  // orderNumber auto-generated by existing pre-save hook
})
```

**Step 7 — Side effects**:
- If `autoAccept === true` → `dynoClient.acceptOrder(...)` async; failures → alert, no local rollback
- If `autoAccept === false` → `aggregatorRing.service.start(orderId, restaurantId)`
- For each unmapped line → `AggregatorAlert(type: 'unmapped_item')` (deduped per menuItem/day)
- Emit `order:new_aggregator` + any new `aggregator:alert` to restaurant socket room

**Step 8 — Status webhook** (`POST /webhooks/dyno/status`): same HMAC check. Finds order by `externalOrderId`, updates status (e.g. customer cancelled on Swiggy side → our status becomes `cancelled`), cancels ring if active, emits socket.

## 7. Outbound flow — us to Dyno

### 7.1 Order status changes

Existing `order.controller.js#updateOrderStatus` after-hook:
```js
if (order.source === 'swiggy' || order.source === 'zomato') {
  dynoSyncQueue.enqueue({
    type: 'order_status',
    vendor: order.source,
    resId,
    externalOrderId: order.externalOrderId,
    newStatus: order.status,
  });
}
```

`dynoSyncQueue` is an in-process FIFO with retry: 1s / 5s / 30s backoff, max 3 attempts. Retries apply to 5xx/network errors only — 4xx (bad token, bad resId, order already accepted) short-circuit to immediate `AggregatorAlert(type: 'sync_failed')`. Our Mongo state is **not** rolled back on Dyno failure (we own the truth locally).

Status mapping:

| Our status | Swiggy endpoint | Zomato endpoint |
|---|---|---|
| `received` (from pending_approval) | `POST /orders/accept_order` | `POST /orders/accept_order` |
| `preparing` | no-op | no-op |
| `ready` | `POST /mark_ready` | `POST /mark_ready` |
| `rejected` | `POST /reject` | `POST /reject` |
| `cancelled` | no-op | no-op |

Ring timer cancels on any `pending_approval` exit, independent of Dyno API outcome.

### 7.2 Item stock toggle

When `MenuItem.isAvailable` flips in `menu.controller.js`:
```js
if (item.externalIds?.swiggyItemId) {
  dynoSyncQueue.enqueue({
    type: 'item_stock', vendor: 'swiggy', resId, externalItemId, inStock: item.isAvailable,
  });
}
// Same for zomato
```
Handler → `POST /items/instock` or `/items/outofstock`. Same retry/alert pattern.

### 7.3 Outlet pause/resume

Manual button → immediate call (no queue — owner is watching):
```
POST /restaurants/:rid/aggregator/pause/swiggy
Body: { minutes: 30 } or { untilEndOfDay: true }
 → dynoClient.closeOutlet(vendor, resId, minutes)
 → on success: integrations.dyno.swiggy.pausedUntil = now + minutes
 → emit 'aggregator:status' { vendor, state: 'paused' }
```

Auto-triggers:
- Kitchen marked closed for day → pause both vendors until midnight
- Restaurant-level "accepting orders" OFF → pause both indefinitely; ON → resume both
- Listener: new `src/services/aggregatorAutoSync.service.js`, hooks existing restaurant update events

### 7.4 dynoClient.js contract

Mirrors `brainClient.js` pattern. Per-call timeout 10s. Token decrypted on each call (no in-memory caching — owner-revoked tokens take effect next call):
```js
{
  get(vendor, path, { resId, accessToken }),
  post(vendor, path, body, { resId, accessToken }),
  // Convenience wrappers:
  acceptOrder, markReady, rejectOrder, setItemStock,
  closeOutlet, listOrders, listOrderHistory, listItems,
}
```

## 8. Notification / ring UX

### 8.1 Lifecycle (per order)

Three time budgets at play:
- `ringSeconds` (default 80) — how long the full ring audio loops on the client
- `reescalateSeconds` (default 30) — interval between server-emitted tick events (used for countdown sync + short beep reminder)
- `120s` — hard local cap (Swiggy's own auto-cancel deadline)

```
t=0s    Order created with status='pending_approval'
        aggregatorRing.service.start(orderId, restaurantId)
        Emit 'order:new_aggregator' + 'aggregator:ring' (tick=0, secondsRemaining=120)
        Client: opens modal, starts 80s ring-audio loop
        Schedule server ticks every reescalateSeconds (30s)

t=30s   tick=1, secondsRemaining=90
t=60s   tick=2, secondsRemaining=60
t=80s   Client: ring-audio loop ends (ringSeconds elapsed). Modal stays open.
t=90s   tick=3, secondsRemaining=30
        Client: short beep reminder on each subsequent tick until modal closes.
t=120s  Hard stop. If still pending:
          Order.status='cancelled', reason='no_response_timeout'
          AggregatorAlert(type: 'auto_cancelled')
          Emit 'aggregator:ring_done' (reason='timeout')

Any time status leaves 'pending_approval' before 120s:
  Clear timer, emit 'aggregator:ring_done' (reason='accepted'|'rejected')
```

If the owner customises `ringSeconds` between 30–120s, only the audio-loop duration changes. Server tick cadence and the 120s hard cap are independent (bounded by Swiggy's deadline, not a user preference).

### 8.2 State ownership

Timer lives in-process: `Map<orderId, { timeoutHandle, startedAt, tickCount }>`. On server restart:
```
find Order where source in [swiggy, zomato]
  AND status='pending_approval'
  AND createdAt > now - 120s
  → re-create timers for remaining budget
orders older than 120s still pending → auto-cancel immediately
```

### 8.3 Client behavior

Each of KDS / Dashboard / Table-Map / Orders:
1. On mount: `socket.emit('screen:register', { screen: '<name>' })`
2. Subscribes: `order:new_aggregator`, `aggregator:ring`, `aggregator:ring_done`
3. On `order:new_aggregator` → full-screen modal overlay:
   - Vendor badge (Swiggy orange / Zomato red)
   - Order # + customer name + total + items preview
   - **Accept** and **Reject** buttons (big)
   - Local countdown timer ticking from `secondsRemaining` (decrements every 1s locally between server ticks)
   - Audio: plays `client/public/sounds/aggregator-ring.mp3` on loop for `ringSeconds` (default 80s), then stops
4. On `aggregator:ring` tick → sync countdown to server's `secondsRemaining`; if ring-audio already ended, play short beep
5. On `aggregator:ring_done` → closes modal, stops any audio, shows 2s toast

### 8.4 Role gating

Modal only renders for `role in ['owner', 'manager', 'supervisor', 'cashier']`. Kitchen/captain roles see the order on KDS only after it's accepted.

### 8.5 Multi-tab coordination

All open tabs on qualifying screens show the modal. First accept wins — the status transition emits `aggregator:ring_done` which closes every modal.

### 8.6 Audio unlock

Browsers require user gesture before audio. First visit to any ring-enabled screen: one-time banner "Click to enable new order alerts" → single click unlocks `Audio.play()`. Stored in `localStorage.rb_audio_unlocked='1'`.

### 8.7 Settings surface

Exposed at `/settings` (generic), not the aggregator page:
- Toggle: Auto-accept aggregator orders (default OFF)
- Slider: Ring duration (default 80s, min 30s, max 120s) — only the audio-loop length; the 120s hard cap is not user-configurable

Ring-sound dropdown (selectable mp3) is deferred to v2.

## 9. Item mapping + onboarding UX

### 9.1 Superadmin onboarding

At `/superadmin/restaurants/:id`, new **Integrations** panel:
```
Integrations
 └─ Dyno (Swiggy + Zomato)
     Access Token: [________________]   (write-only; shows ●●●●●●●● if set)
     [Save]  [Clear]
     Enable aggregatorSync feature: [ toggle ]
     Status: Not connected | Connected (last webhook: 2m ago)
```

### 9.2 Owner onboarding

New page at `/settings/integrations/dyno`. Sidebar link visible only when `plan.featureOverrides.aggregatorSync === true`.
- Swiggy Restaurant ID [ field ] [ Test connection ] [ Save ]
- Zomato Restaurant ID [ field ] [ Test connection ] [ Save ]
- Help block explaining Dyno software + Firefox setup

**Test connection** → `POST /aggregator/test/:vendor` → server calls Dyno `/items` → returns `{ ok, itemCount }` → inline green/red indicator. On first successful test → auto-opens mapping wizard.

### 9.3 Item mapping wizard

Triggered: after first successful Test, manually from Menu page ("Sync with Swiggy/Zomato" top-bar button), or via `AggregatorAlert` click-through.

Flow:
1. Server calls `GET /api/v1/{vendor}/{resId}/items` via dynoClient
2. Side-by-side table: our menu item ← → Dyno item, with match score
3. **Fuzzy match** via `itemMatcher.service.js`: token-based Levenshtein on normalized names (lowercase, strip punctuation)
   - Score > 85 → auto-selected (green)
   - Score 60–85 → requires owner confirm (yellow)
   - Score < 60 → manual dropdown pick
   - "Skip" leaves `externalIds.{vendor}ItemId = null` (orders land as free-text)
4. Save → bulk `PATCH /menu/bulk-external-ids` → one `bulkWrite` per vendor

### 9.4 Menu page inline edit

New column on Menu table (visible only when `aggregatorSync` on):
```
Name         Category  Price  Stock  Swiggy ID         Zomato ID
Masala Dosa  Mains     ₹120   In     [sw_4721    ✎]    [zo_9081    ✎]
```
Click to edit → inline field → blur saves via existing `PATCH /menu/:id`.

### 9.5 Unmapped-order alert

Dashboard banner:
```
⚠ 3 items from recent Swiggy orders aren't mapped.  [Fix now →]  [Dismiss]
```
"Fix now" opens mapping wizard filtered to unmapped items.

## 10. Reconciliation, error handling, testing

### 10.1 Reconciliation

**Nightly cron** (extends `cron.service.js`):
```js
'0 0 3 * * *': reconcileAggregatorOrders()
```
For each restaurant with integration enabled + non-null resId:
1. `GET /api/v1/{vendor}/{resId}/orderHistory?from=yesterday_midnight&to=now`
2. For each returned order, `findOne({ externalVendor, externalOrderId })`. Missing → ingest via same adapter path as webhook.
3. Missing orders use `status: payload.status` (NOT pending_approval — reconciliation doesn't fire the ring).
4. Log `{ restaurantId, vendor, checked, inserted }` to `audit.log`.

Serial iteration with 500ms spacer between restaurants. Per-restaurant failure does not abort the batch.

**Manual sync**: `POST /aggregator/sync-history` → same logic, one restaurant, `{ hours: 24 }`. Returns `{ inserted, duplicates, errors }`.

### 10.2 Error handling

**Dyno API failures (outbound)**:
- 4xx (bad token/resId, already accepted) → no retry, `AggregatorAlert(type: 'sync_failed')`, owner sees banner
- 5xx / network timeout → `dynoSyncQueue` retries 1s / 5s / 30s. After 3 attempts → alert.
- All failures logged to `dyno.log` with sanitized payload.

**Webhook signature mismatch**: 401, log IP + signature prefix, no DB write. IP rate-limited 10/min.

**Adapter parse failures**: catch at adapter boundary, persist raw payload to `AggregatorAlert(type: 'parse_failed')`, ack webhook 200 (prevent Dyno retry storms). Fix adapter, reingest via superadmin button.

**Restaurant mid-flight changes**:
- Owner clears resId → existing orders continue; future webhooks for that resId become orphan alerts (superadmin-visible)
- Superadmin clears accessToken → outbound fails → alerts → owner banner "Aggregator disconnected, contact support"

**Plan downgrade**: `featureOverrides.aggregatorSync = false` → polling stops next tick, webhook endpoint returns 403 + alert. Existing in-flight orders complete normally.

### 10.3 Observability

**Superadmin health page** at `/superadmin/aggregator/health`:
- Table: connected restaurants, last webhook, last poll, 24h error counts
- Platform-wide: webhooks/hour, 4xx rate, parse failures, unmapped-item rate
- Purpose: detect broken integrations before owners report

**Two logging sinks**:
- `dyno.log` — append-only file, rotated daily. Outbound request/response details with sanitized payloads (no token, no customer phone). Used for debugging individual restaurant issues.
- Audit events (emitted to existing logging infra, queryable by the superadmin health page):
  - `webhook.received { vendor, restaurantId, orderId, durationMs }`
  - `webhook.rejected { reason }`
  - `dyno.outbound { vendor, endpoint, status, durationMs, attemptNumber }`
  - `aggregator.order.cancelled.timeout { restaurantId, orderId }` — signals owners missing the ring

### 10.4 Testing strategy

**Unit** (no DB, no network):
- `adapters/swiggyAdapter.test.js` + `zomatoAdapter.test.js` — 3–5 fixtures per vendor in `__fixtures__/`
- `itemMatcher.service.test.js` — 20+ hand-curated name pairs
- `aggregatorRing.service.test.js` — `jest.useFakeTimers()` for tick cadence + cancellation
- `dynoClient.test.js` — nock-mocked HTTP, assert header format + retry on 500

**Integration** (real Mongo, mocked Dyno):
- `webhook.integration.test.js` — valid/invalid signatures, Order doc + socket emission
- `outbound.integration.test.js` — update Order.status, assert dynoClient called with correct mapping
- `reconcile.integration.test.js` — seed missing orders in mock Dyno, run cron, assert inserts + dedupe

**E2E** (Playwright smoke):
- Seed restaurant with mock Dyno config
- POST fake Swiggy webhook to running server
- Open dashboard, assert modal appears, ring audio element exists
- Click Accept, assert modal closes + Dyno mock received accept call

**Manual QA checklist**:
- Cluster mode + notification ring (known limitation — document)
- Audio unlock flow across Chrome / Firefox / Safari
- Ring modal behavior when offline (graceful degrade)

### 10.5 Known limitations (v1)

1. **Single-process only.** Notification ring assumes one node worker. Cluster mode needs Redis-backed lease; deferred to v1.1.
2. **No menu sync out.** We pull Dyno catalog for mapping but don't push new items we create to Swiggy/Zomato. Owner still creates items in Swiggy/Zomato's own dashboards.
3. **No automatic refund handling.** Swiggy-issued refunds arrive as status changes; we mark order cancelled but don't reconcile with our payment gateway.
4. **Outlet pause capped at end-of-day** on our side. Multi-day pauses require calling Dyno directly.

## 11. File-level summary

New files:
```
server/src/routes/aggregator.webhook.routes.js
server/src/routes/aggregator.routes.js
server/src/routes/superadmin.aggregator.routes.js
server/src/controllers/aggregator.webhook.controller.js
server/src/controllers/aggregator.controller.js
server/src/controllers/superadmin.aggregator.controller.js
server/src/services/dynoClient.js
server/src/services/aggregatorSync.service.js
server/src/services/aggregatorRing.service.js
server/src/services/aggregatorAutoSync.service.js
server/src/services/dynoSyncQueue.js
server/src/services/itemMatcher.service.js
server/src/adapters/swiggyAdapter.js
server/src/adapters/zomatoAdapter.js
server/src/models/AggregatorAlert.js
server/__fixtures__/dyno/swiggy-*.json  (3–5 webhook samples)
server/__fixtures__/dyno/zomato-*.json  (3–5 webhook samples)
client/src/pages/owner/IntegrationsDynoPage.jsx
client/src/components/aggregator/AggregatorRingModal.jsx
client/src/components/aggregator/AggregatorAlertBanner.jsx
client/src/components/aggregator/ItemMappingWizard.jsx
client/src/components/superadmin/DynoHealthPanel.jsx
client/src/components/superadmin/DynoIntegrationPanel.jsx
client/public/sounds/aggregator-ring.mp3
```

Modified files:
```
server/src/app.js                          (mount new routes, HMAC order)
server/src/models/Restaurant.js            (integrations + settings.aggregator)
server/src/models/MenuItem.js              (externalIds + indexes)
server/src/models/Order.js                 (externalOrderId + externalVendor + externalRawPayload + unique index)
server/src/controllers/order.controller.js (outbound sync hook)
server/src/controllers/menu.controller.js  (stock sync hook + bulk-external-ids endpoint)
server/src/services/cron.service.js        (60s poll + 3 AM reconcile)
server/src/sockets/order.socket.js         (screen:register + aggregator events)
server/src/config/plans.js                 (aggregatorSync flag)
server/.env.example                        (DYNO_WEBHOOK_SECRET, DYNO_BASE_URL)
client/src/config/plans.js                 (aggregatorSync flag)
client/src/layouts/OwnerLayout.jsx         (sidebar link when aggregatorSync on)
client/src/pages/owner/Menu.jsx            (external ID column)
client/src/pages/owner/Dashboard.jsx       (alert banner + pause buttons)
client/src/pages/superadmin/RestaurantDetail.jsx (integrations panel)
```

## 12. Rollout plan

1. **Ship dark** — all models + endpoints deployed with `aggregatorSync: false` on every restaurant
2. **Superadmin-flip for one pilot restaurant** — you enable for one real Dyno-connected cafe, ingest live orders in parallel with owner's existing setup (shadow mode)
3. **Monitor for 7 days** — check superadmin health panel, fix adapter bugs as live payloads surface issues
4. **Expand to 5 restaurants** — still superadmin-gated, gather feedback on the 80s ring UX
5. **General availability** — document the onboarding flow, enable as default for Growth+ (separate decision after pilot)

## 13. Open questions (v2, not v1)

- Cluster mode safety for ring service (Redis lease)
- Menu-out sync (push our new items to Swiggy/Zomato)
- Refund reconciliation with payment gateway
- Multi-outlet support (one RestroBomb restaurant with multiple Swiggy outlets)
- Support for Waayu / BigByts (adapter pattern makes this a 1-file add per platform)
