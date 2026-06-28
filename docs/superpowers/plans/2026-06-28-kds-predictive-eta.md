# KDS Predictive ETA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the KDS board's static per-order ETA with a learned, queue-aware predicted finish time (Smart mode only), so SLA colours and ordering reflect reality.

**Architecture:** A new `KitchenStat` collection holds a rolling average actual prep time per `(restaurant, menuItem)`, learned from completed orders (`readyAt − preparingAt`, distributed across the order's items). Pure functions compute the prediction (station-parallel base cook time + queue-depth term); a small injectable service owns the in-memory cache + persistence; the existing `buildKdsPlan` consumes a per-order predicted-ready map when `settings.kds.mode === 'smart'`, and falls back to the Release 1 static ETA otherwise. All math is pure and unit-tested; DB touches live only in the service wiring and the controller.

**Tech Stack:** Node.js + Express (ES modules), Mongoose, `node --test`.

## Global Constraints

- **ES modules** server-side — `import`/`export`.
- **Smart-mode only.** Predicted ETA is used only when `restaurant.settings.kds.mode === 'smart'`. Simple mode (Release 1) behaviour is unchanged and its tests MUST still pass — changes are backward-compatible (new optional params default to off).
- **No LLM.** This is deterministic Phase B — no brain calls.
- **All prep-time math is pure** (no I/O) and unit-tested with `node --test`; MongoDB is touched only in the service wiring (Task 4) and controller (Task 5).
- **Constants:** `DEFAULT_ITEM_PREP_SEC = 600` (matches `MenuItem.prepTime` default of 10 min), `DEFAULT_QUEUE_SEC_PER_ORDER = 120`.
- **Stats persist to `KitchenStat`**; the in-memory cache is per-process and rebuilt from DB on first access — eventual consistency across cluster workers is acceptable for ETA estimates.
- **Server test command:** `cd server && node --test <path>` (pure tests need no MongoDB; the service test uses in-memory fakes, not mongodb-memory-server).
- **Follow existing patterns:** models in `server/src/models/`, kitchen logic in `server/src/services/kitchen/`.

---

## File Structure

**New:**
- `server/src/models/KitchenStat.js` — rolling prep-stat per `(restaurant, menuItem)`.
- `server/src/services/kitchen/prepMath.js` — pure: `updateRunningAvg`, `distributeActualToItems`, `etaConfidence`.
- `server/src/services/kitchen/predictEta.js` — pure: `baseCookSec`, `predictReadyAt`.
- `server/src/services/kitchen/prepStats.service.js` — injectable cache/merge: `createPrepStats({ load, persist })`.
- `server/src/services/kitchen/prepStats.instance.js` — the singleton wired to `KitchenStat`.
- Tests under `server/src/services/kitchen/__tests__/`.

**Modified:**
- `server/src/services/kitchen/kdsPlan.js` — consume a per-order predicted-ready map in Smart mode.
- `server/src/controllers/kds.controller.js` — build the predicted-ready map in Smart mode.
- `server/src/controllers/order.controller.js` — record completion on `→ ready` (~line 1966).

**Deferred (noted, not built here):** a 14-day backfill script to warm `KitchenStat` from history. The cache warms from live completions and falls back to `MenuItem.prepTime`, so ETAs are reasonable from day one; backfill is a follow-up.

---

## Task 1: Pure prep-time math + KitchenStat model

**Files:**
- Create: `server/src/services/kitchen/prepMath.js`
- Create: `server/src/models/KitchenStat.js`
- Test: `server/src/services/kitchen/__tests__/prepMath.test.js`

**Interfaces:**
- Produces:
  - `updateRunningAvg(prevAvg, prevCount, sampleSec) -> { avgPrepSec, sampleCount }`
  - `distributeActualToItems(items, actualSec, seedSecFor) -> Map<menuItemIdStr, perUnitSampleSec>`
  - `etaConfidence(minSampleCount) -> 'insufficient_data'|'low'|'medium'|'high'`
  - default export `KitchenStat` Mongoose model with fields `{ restaurantId, menuItemId, avgPrepSec, sampleCount, updatedAt }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/prepMath.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { updateRunningAvg, distributeActualToItems, etaConfidence } from '../prepMath.js';

describe('updateRunningAvg', () => {
  it('seeds on first sample', () => {
    assert.deepEqual(updateRunningAvg(120, 0, 120), { avgPrepSec: 120, sampleCount: 1 });
  });
  it('averages incrementally', () => {
    // prev avg 100 over 2 samples, new sample 160 -> (100*2+160)/3 = 120
    assert.deepEqual(updateRunningAvg(100, 2, 160), { avgPrepSec: 120, sampleCount: 3 });
  });
});

describe('distributeActualToItems', () => {
  const seed = (id) => ({ a: 100, b: 300 }[id]); // seconds per unit
  it('splits actual across items weighted by seed×qty, returns per-unit', () => {
    // weights: a=100*1=100, b=300*1=300, total=400; actual=800
    // line a actual = 800*100/400 = 200 -> per unit 200; line b = 800*300/400=600 -> per unit 600
    const out = distributeActualToItems(
      [{ menuItemId: 'a', quantity: 1 }, { menuItemId: 'b', quantity: 1 }], 800, seed
    );
    assert.equal(Math.round(out.get('a')), 200);
    assert.equal(Math.round(out.get('b')), 600);
  });
  it('divides a line by its quantity for the per-unit sample', () => {
    // single item, qty 2, actual 400 -> line 400 -> per unit 200
    const out = distributeActualToItems([{ menuItemId: 'a', quantity: 2 }], 400, seed);
    assert.equal(Math.round(out.get('a')), 200);
  });
  it('skips lines without a menuItemId or quantity', () => {
    const out = distributeActualToItems([{ name: 'x', quantity: 1 }, { menuItemId: 'a', quantity: 0 }], 500, seed);
    assert.equal(out.size, 0);
  });
});

describe('etaConfidence', () => {
  it('bands by sample count', () => {
    assert.equal(etaConfidence(0), 'insufficient_data');
    assert.equal(etaConfidence(2), 'low');
    assert.equal(etaConfidence(9), 'medium');
    assert.equal(etaConfidence(10), 'high');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/prepMath.test.js`
Expected: FAIL — `Cannot find module '../prepMath.js'`.

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/kitchen/prepMath.js
/** Pure prep-time math — no I/O. */

export function updateRunningAvg(prevAvg, prevCount, sampleSec) {
  const n = prevCount + 1;
  return { avgPrepSec: (Number(prevAvg) * prevCount + Number(sampleSec)) / n, sampleCount: n };
}

/**
 * Split an order's actual prep seconds across its line items, weighted by each
 * line's seed estimate (seedSecFor(menuItemId) sec-per-unit × quantity), then
 * divide by quantity to get a per-UNIT sample. Returns Map<menuItemIdStr, sec>.
 * Lines without a menuItemId or with quantity <= 0 are skipped.
 */
export function distributeActualToItems(items, actualSec, seedSecFor) {
  const lines = (items || []).filter((it) => it.menuItemId != null && it.quantity > 0);
  const weights = lines.map((it) => Math.max(1, Number(seedSecFor(String(it.menuItemId))) || 0) * it.quantity);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const out = new Map();
  lines.forEach((it, i) => {
    const perUnit = (actualSec * (weights[i] / total)) / it.quantity;
    const key = String(it.menuItemId);
    out.set(key, out.has(key) ? (out.get(key) + perUnit) / 2 : perUnit);
  });
  return out;
}

export function etaConfidence(minSampleCount) {
  if (minSampleCount <= 0) return 'insufficient_data';
  if (minSampleCount < 3) return 'low';
  if (minSampleCount < 10) return 'medium';
  return 'high';
}
```

```js
// server/src/models/KitchenStat.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const kitchenStatSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
  avgPrepSec: { type: Number, required: true },
  sampleCount: { type: Number, default: 0 },
  updatedAt: { type: Date, default: Date.now },
});

kitchenStatSchema.index({ restaurantId: 1, menuItemId: 1 }, { unique: true });

export default mongoose.models.KitchenStat || mongoose.model('KitchenStat', kitchenStatSchema);
```

- [ ] **Step 4: Run tests + syntax-check the model**

Run: `cd server && node --test src/services/kitchen/__tests__/prepMath.test.js && node --check src/models/KitchenStat.js`
Expected: tests PASS; `node --check` prints nothing.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/prepMath.js server/src/models/KitchenStat.js server/src/services/kitchen/__tests__/prepMath.test.js
git commit -m "feat(kds): prep-time math helpers + KitchenStat model"
```

---

## Task 2: Predicted-ready pure function

**Files:**
- Create: `server/src/services/kitchen/predictEta.js`
- Test: `server/src/services/kitchen/__tests__/predictEta.test.js`

**Interfaces:**
- Produces:
  - `DEFAULT_ITEM_PREP_SEC = 600`, `DEFAULT_QUEUE_SEC_PER_ORDER = 120`
  - `baseCookSec(items, prepSecFor) -> number` (slowest station governs; stations parallel)
  - `predictReadyAt({ order, prepSecFor, queueAhead, queueSecPerOrder, now }) -> number` (ms epoch)

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/predictEta.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { baseCookSec, predictReadyAt, DEFAULT_ITEM_PREP_SEC } from '../predictEta.js';

const prepSecFor = (id) => ({ a: 120, b: 300, c: 60 }[id] ?? DEFAULT_ITEM_PREP_SEC);
const NOW = new Date('2026-06-28T12:00:00.000Z').getTime();

describe('baseCookSec', () => {
  it('sums within a station and takes the slowest station (parallel)', () => {
    // station X: a(120) + c(60) = 180 ; station Y: b(300) = 300 -> max 300
    const items = [
      { menuItemId: 'a', quantity: 1, stationName: 'X' },
      { menuItemId: 'c', quantity: 1, stationName: 'X' },
      { menuItemId: 'b', quantity: 1, stationName: 'Y' },
    ];
    assert.equal(baseCookSec(items, prepSecFor), 300);
  });
  it('multiplies by quantity', () => {
    assert.equal(baseCookSec([{ menuItemId: 'a', quantity: 3 }], prepSecFor), 360);
  });
  it('falls back to default when no usable items', () => {
    assert.equal(baseCookSec([], prepSecFor), DEFAULT_ITEM_PREP_SEC);
  });
});

describe('predictReadyAt', () => {
  it('anchors at preparingAt + base + queue', () => {
    const order = { preparingAt: new Date(NOW).toISOString(), items: [{ menuItemId: 'a', quantity: 1 }] };
    // base 120s, queueAhead 2 * 120 = 240s -> +360s
    const got = predictReadyAt({ order, prepSecFor, queueAhead: 2, now: NOW });
    assert.equal(got, NOW + 360 * 1000);
  });
  it('anchors at createdAt when not yet preparing', () => {
    const order = { createdAt: new Date(NOW).toISOString(), items: [{ menuItemId: 'c', quantity: 1 }] };
    const got = predictReadyAt({ order, prepSecFor, queueAhead: 0, now: NOW });
    assert.equal(got, NOW + 60 * 1000);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/predictEta.test.js`
Expected: FAIL — `Cannot find module '../predictEta.js'`.

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/kitchen/predictEta.js
export const DEFAULT_ITEM_PREP_SEC = 600;       // 10 min, matches MenuItem.prepTime default
export const DEFAULT_QUEUE_SEC_PER_ORDER = 120; // per active order ahead in the queue

/** Slowest station governs (stations cook in parallel); sum within a station. */
export function baseCookSec(items, prepSecFor) {
  const byStation = new Map();
  for (const it of (items || [])) {
    if (it.menuItemId == null || !(it.quantity > 0)) continue;
    const station = it.stationName || '_default';
    const sec = Number(prepSecFor(String(it.menuItemId))) * it.quantity;
    byStation.set(station, (byStation.get(station) || 0) + sec);
  }
  if (byStation.size === 0) return DEFAULT_ITEM_PREP_SEC;
  return Math.max(...byStation.values());
}

/** Predicted ready timestamp (ms epoch). queueAhead = active orders before this one. */
export function predictReadyAt({
  order,
  prepSecFor,
  queueAhead = 0,
  queueSecPerOrder = DEFAULT_QUEUE_SEC_PER_ORDER,
  now = Date.now(),
}) {
  const base = baseCookSec(order.items, prepSecFor);
  const queue = Math.max(0, queueAhead) * queueSecPerOrder;
  const startMs = order.preparingAt
    ? new Date(order.preparingAt).getTime()
    : order.createdAt
      ? new Date(order.createdAt).getTime()
      : now;
  return startMs + (base + queue) * 1000;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/predictEta.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/predictEta.js server/src/services/kitchen/__tests__/predictEta.test.js
git commit -m "feat(kds): predicted-ready pure function (station-parallel base + queue)"
```

---

## Task 3: Prep-stats service (injectable cache)

**Files:**
- Create: `server/src/services/kitchen/prepStats.service.js`
- Test: `server/src/services/kitchen/__tests__/prepStats.service.test.js`

**Interfaces:**
- Consumes: `updateRunningAvg`, `distributeActualToItems` from `./prepMath.js`.
- Produces: `createPrepStats({ load, persist }) -> { getPrepSecMap, getSampleCounts, recordOrderCompletion }` where
  - `load(restaurantId) -> Promise<Map<menuItemIdStr, { avgPrepSec, sampleCount }>>`
  - `persist(restaurantId, menuItemIdStr, { avgPrepSec, sampleCount }) -> Promise<void>`
  - `getPrepSecMap(restaurantId, fallbackSecFor) -> Promise<(menuItemId) => sec>` (fallbackSecFor is a function)
  - `getSampleCounts(restaurantId) -> Promise<(menuItemId) => number>`
  - `recordOrderCompletion(restaurantId, order, actualSec, seedSecFor) -> Promise<void>`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/prepStats.service.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPrepStats } from '../prepStats.service.js';

function fakeStore(initial = {}) {
  const data = new Map(Object.entries(initial)); // rid -> { miid -> {avgPrepSec,sampleCount} }
  return {
    persisted: data,
    load: async (rid) => new Map(Object.entries(data.get(rid) || {})),
    persist: async (rid, miid, stat) => {
      if (!data.has(rid)) data.set(rid, {});
      data.get(rid)[miid] = stat;
    },
  };
}

describe('createPrepStats', () => {
  it('getPrepSecMap returns learned avg, else fallback', async () => {
    const store = fakeStore({ r1: { a: { avgPrepSec: 240, sampleCount: 5 } } });
    const stats = createPrepStats(store);
    const sec = await stats.getPrepSecMap('r1', () => 600);
    assert.equal(sec('a'), 240);
    assert.equal(sec('zzz'), 600); // unknown -> fallback fn
  });

  it('recordOrderCompletion updates the running avg and persists', async () => {
    const store = fakeStore();
    const stats = createPrepStats(store);
    const order = { items: [{ menuItemId: 'a', quantity: 1 }] };
    const seed = () => 200;
    await stats.recordOrderCompletion('r1', order, 200, seed); // first sample -> 200
    await stats.recordOrderCompletion('r1', order, 400, seed); // avg(200,400) -> 300
    const sec = await stats.getPrepSecMap('r1', () => 600);
    assert.equal(Math.round(sec('a')), 300);
    const counts = await stats.getSampleCounts('r1');
    assert.equal(counts('a'), 2);
    assert.equal(store.persisted.get('r1').a.sampleCount, 2);
  });

  it('ignores non-positive actuals', async () => {
    const store = fakeStore();
    const stats = createPrepStats(store);
    await stats.recordOrderCompletion('r1', { items: [{ menuItemId: 'a', quantity: 1 }] }, 0, () => 200);
    const counts = await stats.getSampleCounts('r1');
    assert.equal(counts('a'), 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/prepStats.service.test.js`
Expected: FAIL — `Cannot find module '../prepStats.service.js'`.

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/kitchen/prepStats.service.js
import { updateRunningAvg, distributeActualToItems } from './prepMath.js';

/**
 * Injectable rolling prep-time stats with an in-memory per-process cache.
 * `load`/`persist` are the only I/O — provided real (Mongo) or fake (test).
 */
export function createPrepStats({ load, persist }) {
  const cache = new Map(); // ridStr -> Map<menuItemIdStr, {avgPrepSec, sampleCount}>

  async function ensure(restaurantId) {
    const rid = String(restaurantId);
    if (!cache.has(rid)) cache.set(rid, await load(rid));
    return cache.get(rid);
  }

  async function getPrepSecMap(restaurantId, fallbackSecFor) {
    const map = await ensure(restaurantId);
    return (menuItemId) => {
      const e = map.get(String(menuItemId));
      return e ? e.avgPrepSec : fallbackSecFor(menuItemId);
    };
  }

  async function getSampleCounts(restaurantId) {
    const map = await ensure(restaurantId);
    return (menuItemId) => {
      const e = map.get(String(menuItemId));
      return e ? e.sampleCount : 0;
    };
  }

  async function recordOrderCompletion(restaurantId, order, actualSec, seedSecFor) {
    if (!(actualSec > 0)) return;
    const rid = String(restaurantId);
    const map = await ensure(rid);
    const seed = (id) => {
      const e = map.get(String(id));
      return e ? e.avgPrepSec : seedSecFor(id);
    };
    const samples = distributeActualToItems(order.items, actualSec, seed);
    for (const [menuItemId, perUnit] of samples) {
      const prev = map.get(menuItemId) || { avgPrepSec: perUnit, sampleCount: 0 };
      const next = updateRunningAvg(prev.avgPrepSec, prev.sampleCount, perUnit);
      map.set(menuItemId, next);
      await persist(rid, menuItemId, next);
    }
  }

  return { getPrepSecMap, getSampleCounts, recordOrderCompletion };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/prepStats.service.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/prepStats.service.js server/src/services/kitchen/__tests__/prepStats.service.test.js
git commit -m "feat(kds): injectable prep-stats service (cache + running avg)"
```

---

## Task 4: Consume predicted ETA in `buildKdsPlan`

**Files:**
- Modify: `server/src/services/kitchen/kdsPlan.js`
- Test: `server/src/services/kitchen/__tests__/kdsPlanPredicted.test.js`

**Interfaces:**
- Consumes: nothing new (the predicted map is passed in by the caller).
- Produces: `buildKdsPlan({ orders, restaurant, now, predictedReadyById })` — new optional `predictedReadyById` (object: `orderIdStr -> { readyAtMs, confidence }`). In Smart mode (`restaurant.settings.kds.mode === 'smart'`) a ticket's `remainingMin`/`sla` use the predicted ready time; tickets gain `etaSource: 'predicted'|'static'` and `etaConfidence: string|null`. Simple mode is unchanged.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/kdsPlanPredicted.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildKdsPlan } from '../kdsPlan.js';

const NOW = new Date('2026-06-28T12:00:00.000Z').getTime();
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();
const smartCafe = { segment: 'cafe', settings: { takeawayEnabled: true, kds: { mode: 'smart' } } };
const simpleCafe = { segment: 'cafe', settings: { takeawayEnabled: true, kds: { mode: 'normal' } } };

const order = { _id: 'o1', orderNumber: 'ORD-1', orderType: 'counter', status: 'preparing', items: [], createdAt: minsAgo(2), estimatedTime: 15 };

describe('buildKdsPlan predicted ETA', () => {
  it('uses predicted ready in smart mode', () => {
    // predicted ready 5 min from NOW -> remainingMin 5, etaSource predicted
    const predictedReadyById = { o1: { readyAtMs: NOW + 5 * 60000, confidence: 'medium' } };
    const plan = buildKdsPlan({ orders: [order], restaurant: smartCafe, now: NOW, predictedReadyById });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.remainingMin, 5);
    assert.equal(t.etaSource, 'predicted');
    assert.equal(t.etaConfidence, 'medium');
  });

  it('ignores the predicted map in simple mode (static, unchanged)', () => {
    const predictedReadyById = { o1: { readyAtMs: NOW + 5 * 60000, confidence: 'medium' } };
    const plan = buildKdsPlan({ orders: [order], restaurant: simpleCafe, now: NOW, predictedReadyById });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    // static: created 2 min ago, estimatedTime 15 -> remaining 13
    assert.equal(t.remainingMin, 13);
    assert.equal(t.etaSource, 'static');
    assert.equal(t.etaConfidence, null);
  });

  it('falls back to static in smart mode when no prediction for the order', () => {
    const plan = buildKdsPlan({ orders: [order], restaurant: smartCafe, now: NOW, predictedReadyById: {} });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.etaSource, 'static');
    assert.equal(t.remainingMin, 13);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsPlanPredicted.test.js`
Expected: FAIL — `etaSource` is `undefined` (assertion fails).

- [ ] **Step 3: Modify `kdsPlan.js`**

Replace the `etaInfo` and `toTicket` functions and the `buildKdsPlan` signature/bucket loop. In `server/src/services/kitchen/kdsPlan.js`:

Replace `etaInfo`:

```js
function etaInfo(order, now, predicted, smart) {
  const created = new Date(order.createdAt).getTime();
  let dueAt;
  let etaSource;
  let etaConfidence = null;
  if (smart && predicted && predicted.readyAtMs != null) {
    dueAt = predicted.readyAtMs;
    etaSource = 'predicted';
    etaConfidence = predicted.confidence || 'low';
  } else {
    const prepMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_PREP_MINUTES;
    dueAt = created + prepMin * 60000;
    etaSource = 'static';
  }
  return {
    elapsedMin: Math.floor((now - created) / 60000),
    remainingMin: Math.floor((dueAt - now) / 60000),
    etaSource,
    etaConfidence,
  };
}
```

Replace `toTicket` to thread the predicted entry + smart flag and surface the new fields:

```js
function toTicket(order, now, targets, predicted, smart) {
  const { elapsedMin, remainingMin, etaSource, etaConfidence } = etaInfo(order, now, predicted, smart);
  return {
    id: String(order._id),
    orderNumber: order.orderNumber ?? null,
    tokenNumber: order.tokenNumber ?? null,
    tableNumber: order.tableNumber ?? null,
    status: order.status,
    orderType: order.orderType ?? null,
    source: order.source ?? null,
    isTakeaway: !!order.isTakeaway,
    items: (order.items || []).map((it) => ({ name: it.name, quantity: it.quantity })),
    createdAt: order.createdAt,
    elapsedMin,
    remainingMin,
    sla: slaState(remainingMin, targets),
    etaSource,
    etaConfidence,
  };
}
```

Update `buildKdsPlan` to accept `predictedReadyById` and pass per-order predictions:

```js
export function buildKdsPlan({ orders = [], restaurant = {}, now = Date.now(), predictedReadyById = {} }) {
  const { lanes: activeLanes, primaryKey } = resolveActiveLanes(restaurant);
  const targets = restaurant?.settings?.kds?.targets || {};
  const smart = restaurant?.settings?.kds?.mode === 'smart';

  const buckets = new Map();
  for (const order of orders) {
    const key = laneForOrder(order);
    if (!buckets.has(key)) buckets.set(key, []);
    const predicted = predictedReadyById[String(order._id)] || null;
    buckets.get(key).push(toTicket(order, now, targets, predicted, smart));
  }

  const orderedKeys = activeLanes.map((l) => l.key);
  for (const key of buckets.keys()) {
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  }

  const lanes = orderedKeys.map((key) => {
    const meta = laneMeta(key) || { key, identifier: 'order', label: key };
    const tickets = (buckets.get(key) || []).sort(sortTickets);
    return { ...meta, isPrimary: key === primaryKey, count: tickets.length, tickets };
  });

  return { lanes, primaryKey, generatedAt: now };
}
```

- [ ] **Step 4: Run the new test AND the Release 1 plan test (backward compat)**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsPlanPredicted.test.js src/services/kitchen/__tests__/kdsPlan.test.js`
Expected: BOTH pass — new predicted tests green, and the Release 1 `kdsPlan.test.js` still green (static path unchanged; new fields don't break its field-level assertions).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/kdsPlan.js server/src/services/kitchen/__tests__/kdsPlanPredicted.test.js
git commit -m "feat(kds): buildKdsPlan consumes predicted ETA in smart mode"
```

---

## Task 5: Wire stats + prediction into the controllers

**Files:**
- Create: `server/src/services/kitchen/prepStats.instance.js`
- Modify: `server/src/controllers/kds.controller.js`
- Modify: `server/src/controllers/order.controller.js` (record completion at the `→ ready` transition, ~line 1966)

**Interfaces:**
- Consumes: `createPrepStats` (Task 3), `predictReadyAt` (Task 2), `etaConfidence` (Task 1), `buildKdsPlan` (Task 4), `KitchenStat` (Task 1).
- Produces: a singleton `prepStats` (default export) used by both controllers; `GET /kds/plan` returns predicted ETAs in Smart mode; completing an order updates `KitchenStat`.

- [ ] **Step 1: Create the singleton wired to KitchenStat**

```js
// server/src/services/kitchen/prepStats.instance.js
import KitchenStat from '../../models/KitchenStat.js';
import { createPrepStats } from './prepStats.service.js';

const prepStats = createPrepStats({
  load: async (rid) => {
    const rows = await KitchenStat.find({ restaurantId: rid }).lean();
    const m = new Map();
    for (const r of rows) m.set(String(r.menuItemId), { avgPrepSec: r.avgPrepSec, sampleCount: r.sampleCount });
    return m;
  },
  persist: async (rid, menuItemId, stat) => {
    await KitchenStat.updateOne(
      { restaurantId: rid, menuItemId },
      { $set: { avgPrepSec: stat.avgPrepSec, sampleCount: stat.sampleCount, updatedAt: new Date() } },
      { upsert: true }
    );
  },
});

export default prepStats;
```

- [ ] **Step 2: Build predicted ETAs in `getKdsPlan` (Smart mode)**

In `server/src/controllers/kds.controller.js`, add imports at the top:

```js
import MenuItem from '../models/MenuItem.js';
import prepStats from '../services/kitchen/prepStats.instance.js';
import { predictReadyAt, DEFAULT_ITEM_PREP_SEC } from '../services/kitchen/predictEta.js';
import { etaConfidence } from '../services/kitchen/prepMath.js';
```

Then, inside `getKdsPlan`, after `restaurant` is loaded and before calling `buildKdsPlan`, build the predicted map when Smart mode is on:

```js
    let predictedReadyById = {};
    if (restaurant?.settings?.kds?.mode === 'smart') {
      const now = Date.now();
      // Per-item seed from menu prep times (minutes -> seconds), default 600s.
      const menuRows = await MenuItem.find({ restaurantId }).select('prepTime').lean();
      const seedMap = new Map(menuRows.map((m) => [String(m._id), (m.prepTime != null ? m.prepTime : 10) * 60]));
      const seedSecFor = (id) => seedMap.get(String(id)) ?? DEFAULT_ITEM_PREP_SEC;
      const prepSecFor = await prepStats.getPrepSecMap(restaurantId, seedSecFor);
      const sampleCountFor = await prepStats.getSampleCounts(restaurantId);
      // Queue position by created time among the active set.
      const sorted = [...orders].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      sorted.forEach((order, idx) => {
        const readyAtMs = predictReadyAt({ order, prepSecFor, queueAhead: idx, now });
        const minSamples = (order.items || [])
          .filter((it) => it.menuItemId != null)
          .reduce((min, it) => Math.min(min, sampleCountFor(it.menuItemId)), Infinity);
        predictedReadyById[String(order._id)] = {
          readyAtMs,
          confidence: etaConfidence(Number.isFinite(minSamples) ? minSamples : 0),
        };
      });
    }
    const plan = buildKdsPlan({ orders, restaurant: restaurant || {}, now: Date.now(), predictedReadyById });
    res.json(plan);
```

(Replace the existing `const plan = buildKdsPlan({ orders, restaurant: restaurant || {}, now: Date.now() }); res.json(plan);` lines with the block above.)

- [ ] **Step 3: Record completion at the `→ ready` transition**

In `server/src/controllers/order.controller.js`, add the import near the other service imports at the top of the file:

```js
import prepStats from '../services/kitchen/prepStats.instance.js';
```

Find the `order:ready` block in `updateOrderStatus` (around line 2023, `if (order.status === 'ready') {`). Immediately inside that block, add a fire-and-forget completion record:

```js
      // Predictive-ETA learning: record actual prep time for this order's items.
      if (order.preparingAt && order.readyAt) {
        const actualSec = (new Date(order.readyAt).getTime() - new Date(order.preparingAt).getTime()) / 1000;
        const seedSecFor = (id) => {
          const line = (order.items || []).find((it) => String(it.menuItemId) === String(id));
          return line && line.prepTime != null ? line.prepTime * 60 : 600;
        };
        prepStats
          .recordOrderCompletion(restaurantId, order, actualSec, seedSecFor)
          .catch((e) => console.error('[kds] prep-stats record failed:', e.message));
      }
```

(If order line items do not carry `prepTime`, the seed falls back to 600s; the learned average corrects over samples regardless.)

- [ ] **Step 4: Verify syntax + boot, then smoke-test**

Run: `cd server && node --check src/services/kitchen/prepStats.instance.js && node --check src/controllers/kds.controller.js && node --check src/controllers/order.controller.js`
Expected: no output (syntax OK).

Then with the dev server running and a kitchen JWT in `$TOKEN`, restaurant id `$RID` set to **smart mode**:
Run: `curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:8000/api/v1/restaurants/$RID/kds/plan" | grep -o '"etaSource":"[a-z]*"' | head`
Expected: tickets carry `"etaSource":"predicted"` (or `"static"` for orders with no usable items). Marking an order ready, then re-fetching, should keep returning a valid plan (and over time `KitchenStat` rows accrue for that restaurant).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/prepStats.instance.js server/src/controllers/kds.controller.js server/src/controllers/order.controller.js
git commit -m "feat(kds): wire predicted ETA into /kds/plan + learn from completions"
```

---

## Self-Review

**Spec coverage (Phase B — Predictive ETA slice of §3/§5):**
- *Rolling actual prep time per (menuItem) from `readyAt − preparingAt`* → Task 1 (`distributeActualToItems`, `KitchenStat`) + Task 3 (`recordOrderCompletion`) + Task 5 (completion hook).
- *Blended with live queue depth* → Task 2 (`predictReadyAt` queue term) + Task 5 (queueAhead by created order).
- *Predicted finish drives SLA + ordering, Smart mode only* → Task 4 (`buildKdsPlan` predicted path; Simple mode unchanged).
- *`confidence: high|medium|low|insufficient_data`* → Task 1 (`etaConfidence`) + Task 5 (min sample count per order) surfaced as ticket `etaConfidence`.
- *In-memory stats, persisted snapshot, no hot-path heavy reads* → Task 3 cache + Task 5 `KitchenStat` persistence; the plan endpoint reads `KitchenStat` once per restaurant then caches.
- *Seeded from a 14-day aggregation* → **consciously deferred** (documented in File Structure): the cache warms from live completions and falls back to `MenuItem.prepTime`, so ETAs are sane from day one; a backfill script is a follow-up, not required for this slice.

**Placeholder scan:** none — every code step is complete and runnable; every run step has an exact command + expected result.

**Type consistency:** `prepSecFor`/`seedSecFor` are `(menuItemId) => seconds` everywhere (Tasks 2/3/5). `predictedReadyById` entries are `{ readyAtMs, confidence }` produced in Task 5 and consumed identically in Task 4. `createPrepStats` returns `{ getPrepSecMap, getSampleCounts, recordOrderCompletion }` (Task 3) and all three are used in Task 5. `etaConfidence` bands (Task 1) feed Task 5. Ticket gains `etaSource`/`etaConfidence` (Task 4) — additive, so Release 1 `kdsPlan.test.js` stays green.

**Out of scope (later Phase B / Expediter work):** AI Cook-Next sequencing, bottleneck alerts, the expediter, the 14-day backfill, and surfacing predicted ETA/confidence in the client UI (the client already renders the plan; showing the predicted time/colour is a small follow-up once the data flows).

**Known limitation (from the final whole-branch review):** `predictEta.baseCookSec` groups by `stationName` and takes the slowest station (parallel model), but the top-level `Order.items[]` subdocs **do not carry `stationName`** (only `waveProgress[].items[]` do). So on real orders every item collapses into one `_default` station and the base time is the **sum** of item times — a conservative (later) over-estimate, not a correctness bug. Per-station fidelity arrives with the AI Expediter (§12), which reads `waveProgress`. `KitchenStat` is keyed per `(restaurant, menuItem)` rather than the spec's `(menuItem, station)` for the same reason. Documented here so it is a conscious narrowing, not an accidental gap.
