# Kitchen Upgrade — Design Spec

**Date:** 2026-04-12
**Status:** Design approved, ready for implementation plan
**Owner:** RestroBomb engineering
**Scope:** Two-part upgrade — Spec 1 (Core Fixes) ships first, Spec 2 (Brain Enhancements) layers on top

## 1. Context

The Kitchen Display System (KDS) is functional across two modes — Rail (wave-based
course sequencing for fine dining) and Cafe (item-level "make next" for QSR/cafes).
Real-time Socket.IO updates, ESC/POS KOT printing, and basic AI bottleneck
detection all work.

However, the KDS has accumulated gaps that affect daily kitchen operations:

- `KitchenDisplay.jsx` is a 1104-line monolith handling both modes, making fixes
  hard to land cleanly
- Cafe mode has no station filtering (rail mode does)
- Cafe batching groups items across ALL orders regardless of age
- Kitchen staff can't reject bad orders from the KDS
- No bulk "start preparing" action for rush hours
- No optimistic locking — race conditions on double-click
- Print jobs have no auto-retry on failure
- No push notifications when screen is off
- KDS is not mobile-responsive

Additionally, the Brain has minimal kitchen intelligence — only bottleneck
detection and a simplistic sequence heuristic. The Ask agent has zero kitchen
tools. Peak prep alerts use UTC instead of IST.

**Approach:** Option B — targeted KDS decomposition into focused components, then
apply fixes into the cleaner structure. Not a full rewrite.

## 2. Architectural Decisions

| # | Decision | Rationale |
|---|----------|-----------|
| 1 | **Decompose KDS, don't rewrite** | KDS works. Splitting into RailView, CafeView, shared hooks gives 90% of the benefit without regression risk. |
| 2 | **Two specs, one file** | Spec 1 (core fixes) ships first and stands alone. Spec 2 (brain) layers on top. Both are kitchen-scoped so one design doc avoids fragmentation. |
| 3 | **Server-side batching time window** | 15-min window in `buildCafeMakeNext` prevents stale orders from being grouped with fresh ones. Server-side so all clients get the same behavior. |
| 4 | **Optimistic locking via version field** | Simple `$inc` on every status update. 409 on conflict. No distributed locks needed at our scale. |
| 5 | **Reuse existing VAPID push infra** | `web-push` + `push.service.js` already exists for customer PWA. Kitchen push uses the same pattern. |
| 6 | **Brain enhancements are zero/near-zero LLM cost** | All new endpoints are pure aggregation or cached with aggressive TTLs. Only SLA summary uses 1 Haiku call/day. |
| 7 | **Auto-fire buffer is already implemented** | `cron.service.js:183-258` runs `startWaveFireInterval` every 30s. NOT a gap — confirmed working. |

---

# SPEC 1 — Kitchen Core Fixes

## 3. KDS Component Decomposition

### 3.1 New file structure

```
client/src/pages/kitchen/
├── KitchenDisplay.jsx          # Slim shell: auth, socket, fetch, mode switch (~150 lines)
├── RailView.jsx                # Rail mode: batch cards, fire now, queued, ready (~300 lines)
├── CafeView.jsx                # Cafe mode: make-next + queue board (~300 lines)
├── components/
│   ├── KitchenHeader.jsx       # Top bar: chef count, pipeline counts, station filter, toggles
│   ├── OrderCard.jsx           # Shared order card (used by both views)
│   ├── BatchCard.jsx           # Batch grouping card (used by both views)
│   ├── WaveProgressBar.jsx     # Rail wave status indicators
│   └── UrgencyBadge.jsx        # Overdue/urgent label + beep trigger
├── hooks/
│   ├── useKitchenOrders.js     # Fetch + socket subscription + auto-refresh + push registration
│   └── useKitchenActions.js    # markWaveDone, markCafeItemsDone, updateStatus, batch ops
```

### 3.2 What moves where

- **`KitchenDisplay.jsx`** keeps: mode detection (`railMode` vs cafe), station
  state, socket setup, render switch between `RailView` and `CafeView`
- **`RailView`** gets: current lines 293-552 (batch cards, fire now, queued,
  ready columns)
- **`CafeView`** gets: current lines 555-850 (make-next, queue board, type
  filter)
- **`useKitchenOrders`** gets: fetch logic, socket listeners (`order:new`,
  `order:updated`, `menu:stock_update`), polling interval, urgency tick timer,
  push notification registration
- **`useKitchenActions`** gets: all PATCH/POST API calls + optimistic UI updates

### 3.3 Shared components

- **`OrderCard`**: renders a single order with items, table number, wait time,
  priority label, action buttons. Both views use it.
- **`BatchCard`**: renders a batch of identical items across tables. Both views
  use it (rail for wave batches, cafe for make-next batches).
- **`KitchenHeader`**: top bar with chef count, pipeline counters
  (`received`/`preparing`/`ready`), station filter tabs, view toggles. Extracted
  once, used by both views.
- **`WaveProgressBar`**: colored segment bar showing wave states. Rail only.
- **`UrgencyBadge`**: overdue (red) / urgent (amber) label. Triggers audio beep
  via Web Audio API on overdue.

### 3.4 Constraints

- **No behavior changes** in this step — pure extraction
- All existing event handlers, state, and rendering logic move as-is
- If manual smoke test shows any visual or behavioral diff, the decomposition has
  a bug — fix before proceeding

## 4. Gap Fixes

### 4.1 Fix 1 — Cafe mode station filtering (high priority)

**Problem:** Station filter only works in rail mode. `params.station` is only
sent when `railMode === true`. Multi-station cafes can't split the KDS view.

**Fix:** `CafeView` receives `activeStation` and `stations` as props. Filters
items client-side: for each order item, check if its `menuItem.courseOrder` is in
the selected station's `courseOrders[]` array. Orders with zero matching items
after filtering are hidden.

Server already returns all items — no backend change needed. Client-side
filtering is fast (< 100 orders on screen at any time).

### 4.2 Fix 2 — Cafe batching time window (high priority)

**Problem:** `buildCafeMakeNext` in `order.controller.js:1061-1136` groups items
across ALL received/preparing orders regardless of when they were placed. A
30-min-old coffee gets batched with a just-placed coffee.

**Fix:** Add a 15-minute creation window. Before grouping, compute the cutoff
from the newest order in the set:

```js
const cutoff = new Date(Math.max(...orders.map(o => o.createdAt)) - 15 * 60 * 1000);
const recent = orders.filter(o => o.createdAt >= cutoff);
// Only batch items from `recent`; older orders become singles
```

Orders older than 15 minutes from the newest still appear as singles in the
make-next queue — they're not hidden, just not grouped into batches.

### 4.3 Fix 3 — Kitchen reject/cancel (high priority)

**Problem:** Kitchen staff have no way to reject or cancel a problematic order
from the KDS. Bad orders (out of stock, wrong items) can't be bounced back.

**Fix:** New endpoint `PATCH /orders/:orderId/kitchen-reject` with
`requireKitchen` auth.

**Request:**
```json
{ "reason": "Out of paneer" }
```
`reason` is required, max 200 characters.

**Response:**
```json
{ "ok": true, "order": { "_id": "...", "status": "cancelled", "cancelledBy": "kitchen", "cancelReason": "Out of paneer" } }
```

**Side effects:**
1. Socket emit `order:updated` → KDS removes card
2. Socket emit `order:updated` → Customer PWA shows "Order cancelled" with reason
3. Push notification to customer if subscribed

**KDS UI:** Red "Reject" button on each `OrderCard` (only for `received` and
`preparing` status). Opens a confirmation modal with a required reason text field.

### 4.4 Fix 4 — Bulk "start preparing" (medium priority)

**Problem:** No way to select multiple received orders and mark all as preparing
at once. During rush hour, kitchen lead clicks each order individually.

**Fix:** New endpoint `POST /orders/bulk-status` with `requireKitchen` auth.

**Request:**
```json
{ "orderIds": ["id1", "id2", "..."], "status": "preparing" }
```
Only `received → preparing` transition allowed. Max 20 per call.

**Response:**
```json
{ "ok": true, "updated": 5, "failed": 1, "errors": [{ "orderId": "id3", "reason": "version_conflict" }] }
```

**Side effects:** Each order gets `preparingAt = now`, `version` incremented,
socket `order:updated` emitted.

**KDS UI:** "Start All" button in `KitchenHeader` that bulk-transitions all
visible `received` orders. Disabled when no received orders exist.

### 4.5 Fix 5 — Optimistic locking (medium priority)

**Problem:** Two kitchen staff could double-click "done" on the same wave/item,
causing a race condition with duplicate status transitions.

**Fix:** Add `version: { type: Number, default: 0 }` to Order model. Every
status update uses:

```js
Order.findOneAndUpdate(
  { _id: orderId, version: req.body.version },
  { $set: { status }, $inc: { version: 1 } }
)
```

On `null` result (version mismatch) → return `409 Conflict`:
```json
{ "error": "Order was updated by another user", "stale": true }
```

KDS sends `version` from its local order state. On 409, refetches orders and
shows toast: "Order already updated by another user."

**Applies to:** `updateOrderStatus`, `markWaveDone`, `markWaveDoneBatch`,
`markCafeItemsDone`, `kitchen-reject`.

**Backward compatibility:** If `version` is not in the request body, the update
proceeds without locking. This ensures non-KDS callers (customer cancel, owner
dashboard, API integrations) continue working unchanged. Only KDS sends version.

### 4.6 Fix 6 — Print job auto-retry (medium priority)

**Problem:** Failed relay print jobs stay `status: 'failed'` with no automatic
retry. KOT is lost if printer is temporarily offline.

**Fix:** Add retry fields to PrintJob: `attempts` (default 0), `maxAttempts`
(default 3), `nextRetryAt` (Date).

On failure:
1. Increment `attempts`
2. If `attempts < maxAttempts`, set `nextRetryAt` with backoff: 5s / 15s / 30s
3. If `attempts >= maxAttempts`, mark as permanently failed

Retry pickup: the wave-fire interval in `cron.service.js` (already running every
30s) adds a check for retry-eligible PrintJobs:

```js
const retryJobs = await PrintJob.find({
  status: 'failed',
  attempts: { $lt: 3 },
  nextRetryAt: { $lte: new Date() },
});
// Re-emit print:job for each
```

### 4.7 Fix 7 — Mobile-responsive KDS (low priority)

**Problem:** KDS is tablet/desktop only. No responsive breakpoints or touch
optimization.

**Fix:** Tailwind responsive classes on `OrderCard`, `BatchCard`, and
`KitchenHeader`:

- At `< md` breakpoint: single column layout
- Min 48px touch targets on all interactive elements
- Larger text for item names and quantities
- Swipe hint on cards (visual only — no swipe-to-action in v1)
- Hide non-essential info on small screens (e.g., elapsed seconds → just minutes)

Not a full mobile redesign — just making it usable on a phone in a pinch.

### 4.8 Fix 8 — KDS push notifications (high priority)

**Problem:** Kitchen staff don't get notified of new orders when screen is off or
browser is in background. Must keep KDS tab active at all times.

**Fix:** Reuse existing VAPID push infrastructure from customer PWA.

**Service worker** (`client/public/kitchen-sw.js`):

```js
self.addEventListener('push', (event) => {
  const data = event.data?.json() || {};
  event.waitUntil(
    self.registration.showNotification(data.title || 'New Order', {
      body: data.body,
      icon: '/logo-192.png',
      badge: '/badge-72.png',
      tag: data.tag || 'kitchen-order',
      renotify: true,
      data: { url: data.url },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window' }).then((wins) => {
      const existing = wins.find((w) => w.url.includes('/kitchen'));
      if (existing) return existing.focus();
      return clients.openWindow(event.notification.data?.url || '/kitchen');
    })
  );
});
```

**Registration flow** in `useKitchenOrders.js`:

1. On mount, check `'serviceWorker' in navigator && 'PushManager' in window`
2. Register `/kitchen-sw.js` (scoped to `/kitchen`)
3. Call `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
4. POST subscription to `/kitchen/push-subscribe`
5. Store `subscribed: true` in `localStorage` to skip re-prompting

**Server-side trigger** in `order.controller.js` after `io.emit('order:new')`:

```js
sendKitchenPush(restaurant, {
  title: `New Order #${order.orderNumber}`,
  body: `${itemCount} items — Table ${order.tableNumber || 'Takeaway'}`,
  tag: `order-${order._id}`,
  url: '/kitchen',
}).catch(() => {});  // fire-and-forget, never blocks order creation
```

**`sendKitchenPush`** in `push.service.js`:
- Iterates `restaurant.kitchen.pushSubscriptions`
- Calls `webpush.sendNotification(sub, JSON.stringify(payload))`
- On 410 Gone (expired subscription) → remove from array via `$pull`

**Overdue push** (optional, `pushOnOverdue: true`):
- Wave-fire interval in `cron.service.js` (runs every 30s) checks for overdue
  orders and sends push
- Dedupe by `order._id + 'overdue'` tag — one push per order per overdue event

**Install prompt** in `KitchenHeader`:
- Capture `beforeinstallprompt` event
- Show banner: "Add KDS to homescreen for notifications when screen is off"
- Dismiss persisted to `localStorage`

**What triggers a push:**
- New order (`received`) — always
- Order overdue (> estimatedTime) — only if `pushOnOverdue: true`

**What does NOT trigger a push:**
- Status transitions (preparing/ready/served) — kitchen staff caused these
- Wave auto-fire — visible on KDS already

## 5. Data Model Changes

### 5.1 Order model (`server/src/models/Order.js`)

```js
// Optimistic locking
version: { type: Number, default: 0 },

// Kitchen reject
cancelledBy: { type: String, enum: ['customer', 'kitchen', 'owner', 'system'] },
cancelReason: { type: String, maxlength: 200 },
```

### 5.2 Restaurant model (`server/src/models/Restaurant.js`)

```js
// Inside existing kitchen subdoc
kitchen: {
  // ... existing fields (railModeEnabled, cafeMode, autoFireBufferMinutes, stations) stay ...

  pushSubscriptions: [{
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff' },
    endpoint: { type: String, required: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    createdAt: { type: Date, default: Date.now },
  }],
  pushOnOverdue: { type: Boolean, default: false },
}
```

Cap at 10 subscriptions per restaurant. On new subscribe, evict oldest if full.

### 5.3 PrintJob model

```js
// Add to existing schema
attempts: { type: Number, default: 0 },
maxAttempts: { type: Number, default: 3 },
nextRetryAt: { type: Date },
```

### 5.4 What we are NOT adding

- No new models or collections
- No new indexes (existing ones sufficient)
- No migration scripts needed — all fields have defaults

## 6. New & Modified Endpoints

### 6.1 New endpoints

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| PATCH | `/orders/:orderId/kitchen-reject` | requireKitchen | Cancel order from KDS with reason |
| POST | `/orders/bulk-status` | requireKitchen | Bulk received → preparing |
| POST | `/restaurants/:rid/kitchen/push-subscribe` | requireKitchen | Register push subscription |
| DELETE | `/restaurants/:rid/kitchen/push-subscribe` | requireKitchen | Unregister push subscription |

### 6.2 Modified endpoints

**`PATCH /orders/:orderId/status`** — add version check:
- Request now accepts optional `version` field
- Uses `findOneAndUpdate({ _id: orderId, version }, { $set: { status }, $inc: { version: 1 } })`
- On null result → 409 `{ error: 'Order was updated by another user', stale: true }`
- If `version` not provided in request, skip the check (backward compat for
  non-KDS callers like customer PWA cancel)

**`PATCH /orders/:orderId/wave-done`** — same version check pattern.

**`POST /orders/wave-done-batch`** — same version check per order in the batch.
Returns partial success with errors array.

**`POST /orders/mark-cafe-items-done`** — same version check pattern.

### 6.3 Backward compatibility

All version checks are opt-in: if `version` is not in the request body, the
update proceeds without locking. This ensures non-KDS callers (customer cancel,
owner dashboard, API integrations) continue working unchanged.

## 7. Spec 1 Phasing & PR Boundaries

```
Phase 1 — KDS decomposition (no behavior change)           1d
  PR: refactor(kds): split KitchenDisplay into RailView, CafeView, hooks
  Ships: all files from Section 3.1
  DoD: manual smoke — rail mode, cafe mode, station filter, batching all identical

Phase 2 — Server-side fixes                                 1d
  PR: feat(kitchen): add reject, bulk-status, version locking, print retry
  Ships: 4 new endpoints, Order model additions, PrintJob retry
  DoD: curl/Postman each endpoint, 409 on version conflict

Phase 3 — KDS UI fixes                                      1d
  PR: feat(kds): cafe station filter, batch time window, bulk start, reject modal
  Ships: CafeView filtering, 15-min window, Start All button, reject modal, 409 toast
  DoD: manual smoke all fixes across rail + cafe modes

Phase 4 — KDS push notifications                            0.5d
  PR: feat(kds): push notifications for new orders + install prompt
  Ships: service worker, registration, push-subscribe endpoint, install banner
  DoD: real device — place order, lock screen, verify notification

Phase 5 — Mobile responsiveness                             0.5d
  PR: feat(kds): mobile-responsive layout
  Ships: Tailwind responsive on all kitchen components
  DoD: Chrome DevTools mobile + real phone verification
```

**Critical path:** Phase 1 → 3 (client depends on decomposition)
**Parallel:** Phase 2 (server) can overlap with Phase 1 (client)
**Total engineering:** ~4 days
**Effective wall-clock with parallelization:** ~3 days

---

# SPEC 2 — Kitchen Brain Enhancements

## 8. Enhancement 1 — Real-time Kitchen Health Endpoint

**No LLM calls — pure MongoDB aggregation.**

New brain endpoint: `GET /brain/kitchen/health/{restaurant_id}`

### 8.1 Orchestrator (`src/orchestrator/kitchen.py`)

New function `get_kitchen_health(restaurant_id)`:

1. Count orders by status: `{ received: N, preparing: N, ready: N }`
2. Avg wait minutes for `received` + `preparing` orders:
   `(now - createdAt) / 60000`
3. Overdue orders: where `now > createdAt + estimatedTime * 60000`
4. Prepared in last hour: orders that reached `ready` in the last 60 min
5. Station load: for each station in `restaurant.settings.kitchen.stations`,
   count active orders whose items match the station's `courseOrders`

### 8.2 Response

```json
{
  "queueDepth": 12,
  "avgWaitMinutes": 8.3,
  "overdueCount": 2,
  "overdueOrders": ["ORD-0042", "ORD-0039"],
  "preparedInLastHour": 18,
  "throughputPerHour": 18,
  "stationLoad": [
    { "station": "Tandoor", "active": 3, "chefCount": 2, "utilization": 1.5 },
    { "station": "Main Course", "active": 5, "chefCount": 3, "utilization": 1.67 }
  ],
  "status": "healthy"
}
```

**Status classification:**
- `healthy`: no overdue, avg wait < 10 min, all stations utilization < 1.0
- `busy`: avg wait 10-20 min OR any station utilization > 1.0
- `overloaded`: any overdue OR avg wait > 20 min OR any station utilization > 2.0

### 8.3 KDS integration

`KitchenHeader` shows a colored dot next to chef count:
- Green = healthy
- Amber = busy
- Red = overloaded

Polled every 60s (not on every render). Lightweight — one aggregation query.

## 9. Enhancement 2 — Kitchen Tools for Ask Agent

Add 2 read-only tools to `sling-agentic-module/src/tools/owner_tools.py`:

### 9.1 `get_kitchen_health`

```python
@tool
async def get_kitchen_health(restaurant_id: str) -> dict:
    """Get real-time kitchen health: queue depth, avg wait, overdue orders, station load."""
    from src.orchestrator.kitchen import get_kitchen_health
    return await get_kitchen_health(restaurant_id)
```

Enables Ask agent to answer: "How's my kitchen doing?", "Any overdue orders?",
"Which station is busiest?"

### 9.2 `get_kitchen_bottlenecks`

```python
@tool
async def get_kitchen_bottlenecks(restaurant_id: str) -> dict:
    """Get kitchen bottleneck items causing delays (last 7 days)."""
    from src.orchestrator.kitchen import get_bottlenecks
    return await get_bottlenecks(restaurant_id)
```

Enables Ask agent to answer: "What items are slowing down the kitchen?",
"Which dishes take longest to prepare?"

**No new LLM calls** beyond what the Ask agent already uses. These tools are
pure data fetchers.

## 10. Enhancement 3 — Smart Sequence with prepTime

Upgrade `sequence_orders` in `src/orchestrator/kitchen.py` to factor in
`MenuItem.prepTime` from the menu items collection.

### 10.1 Updated heuristic

```python
# Fetch prepTime for each item from menuitems collection
item_prep_times = {}  # menuItemId → prepTime minutes

for order in orders:
    total_prep = sum(item_prep_times.get(item['menuItemId'], 10) for item in order['items'])
    wait_mins = (now - order['createdAt']).total_seconds() / 60
    item_count = sum(i.get('quantity', 1) for i in order.get('items', []))
    
    # Quick-win bonus: orders where ALL items have prepTime < 5 min get +5
    all_quick = all(item_prep_times.get(i['menuItemId'], 10) < 5 for i in order['items'])
    quick_bonus = 5 if all_quick else 0
    
    score = wait_mins * 2 + (10 - min(item_count, 10)) + quick_bonus
```

### 10.2 Optional AI rationale

Query param `?ai=true` sends the scored list to Claude Haiku for a one-paragraph
rationale explaining the recommended sequence.

**Cached per restaurant for 5 minutes** — `_sequence_cache[restaurant_id]` with
TTL. Repeated calls within the window return the cached response without an LLM
call.

## 11. Enhancement 4 — Bottleneck Timeout Fix

**Problem:** Kitchen bottlenecks aggregation on 7 days of data may timeout on
large restaurants. Default `brainClient.js` timeout is 5s.

**Fix (two parts):**

1. **Server:** Increase timeout for kitchen bottlenecks in `brainClient.js` from
   5s to 15s:
   ```js
   bottlenecks: (rid) => brain.get(`/brain/kitchen/bottlenecks/${rid}`, { timeout: 15000 }),
   ```

2. **Brain:** Add a MongoDB compound index hint in the aggregation pipeline:
   ```python
   pipeline = [
       {"$match": {
           "restaurantId": rid,
           "createdAt": {"$gte": since},
           "status": {"$in": ["served", "delivered", "ready"]},
       }},
       # ... rest of pipeline
   ]
   # The existing index { restaurantId: 1, createdAt: -1 } covers this query
   ```

   If no index exists, add one via a migration note:
   ```js
   db.orders.createIndex({ restaurantId: 1, createdAt: -1, status: 1 })
   ```

## 12. Enhancement 5 — Peak Prep Alert IST Fix

**Problem:** `peakPrepAlert.service.js` uses raw UTC hours. Indian restaurants'
peak hours are misidentified because IST is UTC+5:30.

**Fix:** Convert UTC hour to IST before comparison:

```js
// Before
const utcHour = now.getUTCHours();
// ...
if (utcHour !== alertHourUtc) continue;

// After
const istHour = (now.getUTCHours() + 5 + (now.getUTCMinutes() >= 30 ? 1 : 0)) % 24;
// Also adjust the aggregation to use IST-aware hour bucketing
```

The aggregation `$hour` also operates on UTC. Fix by adding 5.5 hours:

```js
{
  $group: {
    _id: {
      $mod: [
        { $add: [{ $hour: '$createdAt' }, 5, { $cond: [{ $gte: [{ $minute: '$createdAt' }, 30] }, 1, 0] }] },
        24,
      ],
    },
    count: { $sum: 1 },
  },
}
```

**Future-proofing note:** If RestroBomb expands beyond India, this should be
replaced with per-restaurant timezone from the Restaurant model. For now,
hardcoded IST is correct — all current and target customers are Indian.

## 13. Enhancement 6 — Kitchen Performance SLA Dashboard

New brain endpoint: `GET /brain/kitchen/sla/{restaurant_id}`

### 13.1 Response

```json
{
  "avgPrepMinutes": 12.3,
  "avgPrepByHour": [
    { "hour": 13, "avg": 18.5, "orderCount": 24 },
    { "hour": 19, "avg": 14.2, "orderCount": 31 }
  ],
  "avgPrepByStation": [
    { "station": "Tandoor", "avg": 9.2, "orderCount": 45 },
    { "station": "Main Course", "avg": 16.1, "orderCount": 62 }
  ],
  "avgPrepByItem": [
    { "item": "Butter Chicken", "avg": 18.5, "count": 24 },
    { "item": "Dal Makhani", "avg": 14.0, "count": 18 }
  ],
  "slaBreaches": 14,
  "slaBreachRate": 0.12,
  "totalOrders": 117,
  "trend": "improving",
  "trendDelta": -2.1,
  "aiSummary": "Kitchen is 15% faster this week. Tandoor station is your strongest performer..."
}
```

### 13.2 Aggregation logic

1. Fetch last 7 days of completed orders (`served`, `delivered`, `ready`)
2. Prep time = `(readyAt || updatedAt) - createdAt` in minutes
3. Group by hour (IST), by station (via item courseOrder → station mapping), by item
4. SLA breach = orders where prep time > `estimatedTime`
5. Trend: compare this 7-day avg vs previous 7-day avg

### 13.3 LLM throttle

`aiSummary` is generated once per day per restaurant:

1. On first request after midnight IST, generate via Claude Haiku (~200 tokens)
2. Cache in MongoDB: `{ restaurantId, date: 'YYYY-MM-DD', summary: '...' }`
   (collection: `brain_kitchen_sla_cache`)
3. Subsequent calls on the same day return the cached summary
4. No cache → return `aiSummary: null` (frontend shows "Summary generating...")
   and kicks off generation in background via `setImmediate`

**Cost:** ~1 Haiku call/day/restaurant. At 100 restaurants: ~$0.20/day.

### 13.4 Dashboard UI

Not in Spec 1 scope. The Brain dashboard (`client/src/pages/owner/Brain.jsx`)
gets a "Kitchen SLA" tab showing the data above. Simple: 3 bar charts (by hour,
by station, by item) + SLA breach rate + trend arrow + AI summary card.

## 14. Token Budget Summary

| Enhancement | LLM calls | Frequency | Cost/day (100 restaurants) |
|-------------|-----------|-----------|---------------------------|
| Kitchen Health (#8) | 0 | On demand | $0 |
| Ask agent tools (#9) | 0 (uses existing budget) | On demand | $0 |
| Smart sequence (#10) | 0-1 Haiku (cached 5 min) | On demand | ~$0.10 |
| Bottleneck timeout (#11) | 0 (existing) | On demand | $0 |
| Peak prep IST fix (#12) | 0 | Cron | $0 |
| SLA dashboard (#13) | 1 Haiku/day/restaurant | Daily | ~$0.20 |
| **Total** | | | **~$0.30/day** |

## 15. Spec 2 Phasing & PR Boundaries

```
Phase 6 — Kitchen Health endpoint + KDS badge              1d
  PR: feat(brain): add real-time kitchen health endpoint + KDS status badge
  Ships: orchestrator, route, KitchenHeader badge
  DoD: endpoint returns correct counts, badge reflects status

Phase 7 — Ask agent kitchen tools                          0.5d
  PR: feat(brain): add kitchen health + bottleneck tools to Ask agent
  Ships: 2 tools in owner_tools.py
  DoD: Ask "how's my kitchen?" returns real data

Phase 8 — Smart sequence + bottleneck timeout              0.5d
  PR: feat(brain): upgrade sequence heuristic with prepTime + fix timeout
  Ships: updated sequence_orders, brainClient timeout, index
  DoD: sequence factors in prepTime, bottleneck doesn't timeout on 7-day range

Phase 9 — Peak prep IST fix                                0.25d
  PR: fix(kitchen): use IST hours in peak prep alert
  Ships: IST conversion in peakPrepAlert.service.js
  DoD: peak hour correctly identifies 1 PM IST, not 1 PM UTC

Phase 10 — Kitchen SLA dashboard                            1d
  PR: feat(brain): add kitchen SLA endpoint + dashboard tab
  Ships: orchestrator, route, cache, Brain dashboard tab
  DoD: SLA data renders, AI summary cached per day
```

**Total Spec 2 engineering:** ~3.25 days
**Can start after Spec 1 Phase 2** (server fixes must be in for health endpoint
to query version-locked orders correctly)

## 16. Combined Timeline

```
Week 1:
  Day 1:  Spec 1 Phase 1 (KDS decomposition) + Phase 2 (server fixes) in parallel
  Day 2:  Spec 1 Phase 3 (KDS UI fixes)
  Day 3:  Spec 1 Phase 4 (push notifications) + Phase 5 (mobile responsive)
  Day 3+: Spec 2 Phase 6 (kitchen health) starts

Week 2:
  Day 4:  Spec 2 Phase 6 (kitchen health) completes
  Day 4:  Spec 2 Phase 7 (Ask tools) + Phase 9 (IST fix)
  Day 5:  Spec 2 Phase 8 (smart sequence) + Phase 10 (SLA dashboard)
```

**Total:** ~7 days engineering, ~8 days wall-clock

## 17. Files Summary

### 17.1 Files to create

**Spec 1:**
- `client/src/pages/kitchen/RailView.jsx`
- `client/src/pages/kitchen/CafeView.jsx`
- `client/src/pages/kitchen/components/KitchenHeader.jsx`
- `client/src/pages/kitchen/components/OrderCard.jsx`
- `client/src/pages/kitchen/components/BatchCard.jsx`
- `client/src/pages/kitchen/components/WaveProgressBar.jsx`
- `client/src/pages/kitchen/components/UrgencyBadge.jsx`
- `client/src/pages/kitchen/hooks/useKitchenOrders.js`
- `client/src/pages/kitchen/hooks/useKitchenActions.js`
- `client/public/kitchen-sw.js`

**Spec 2:**
- No new files — all changes are additions to existing orchestrator, tools, routes, and components

### 17.2 Files to modify

**Spec 1:**
- `client/src/pages/kitchen/KitchenDisplay.jsx` — slim down to ~150 line shell
- `server/src/models/Order.js` — add `version`, `cancelledBy`, `cancelReason`
- `server/src/models/Restaurant.js` — add `kitchen.pushSubscriptions`, `kitchen.pushOnOverdue`
- `server/src/controllers/order.controller.js` — add `kitchen-reject`, `bulk-status`, version checks, `buildCafeMakeNext` time window
- `server/src/routes/order.routes.js` — add new routes
- `server/src/services/printer.service.js` — add retry logic
- `server/src/services/push.service.js` — add `sendKitchenPush`
- `server/src/services/cron.service.js` — add print retry pickup + overdue push in wave-fire interval

**Spec 2:**
- `sling-agentic-module/src/orchestrator/kitchen.py` — add `get_kitchen_health`, upgrade `sequence_orders`
- `sling-agentic-module/src/routes/kitchen.py` — add health + SLA routes
- `sling-agentic-module/src/tools/owner_tools.py` — add 2 kitchen tools
- `server/src/services/brainClient.js` — increase bottleneck timeout to 15s
- `server/src/services/peakPrepAlert.service.js` — IST conversion
- `client/src/pages/kitchen/components/KitchenHeader.jsx` — health badge
- `client/src/pages/owner/Brain.jsx` — Kitchen SLA tab

### 17.3 Files to delete

None.
