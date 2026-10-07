# Unified KDS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One kitchen board for every store — one card per order, tap an item (or "All done") to finish it, finished orders go to a Ready strip that clears itself — with batching, course rail, station split and a serve step as switches on one settings page, behind `flags.unifiedKds`.

**Architecture:** Server: a pure module computes what a done / undo tap does to an order (`server/src/services/kds/kdsDone.js`); a new controller (`kds.controller.js`) applies it with a conditional write on `updatedAt`, then runs the same "became ready" side effects `updateOrderStatus` runs. `listOrders` (`view=kitchen`) returns a stable, oldest-first list with each line's station for flagged stores and hides ready orders past the clear time. Client: a pure board model (`unified/boardModel.js`) turns orders + settings into cards / batch strip / ready strip; `UnifiedBoard.jsx` renders them with big, pointer-and-remote-friendly targets; `KitchenDisplay.jsx` picks it when the flag is on.

**Tech Stack:** Node 22 ES modules, Express, Mongoose, node:test + mongodb-memory-server + supertest (server); React 18, Vite, Tailwind, vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-10-07-unified-kds-design.md`

## Global Constraints

- Everything new is behind `Restaurant.flags.unifiedKds` (default `false`). With the flag off, every existing board, route and payload behaves exactly as today.
- New settings live under `settings.kitchen.kds`: `readyClearMinutes` (Number, default 3, 1–60), `batchSameItems` (Boolean, default false), `stationSplit` (Boolean, default true), `serveStep` (Boolean, default false). Course rail keeps `settings.kitchen.railModeEnabled` + `autoFireBufferMinutes`. Do NOT reuse `settings.kitchen.batchItems`.
- New routes, all `kdsScreenOr(requireOrdersOps)` → `requireActivePlan`: `POST /:restaurantId/orders/:orderId/kds/done`, `POST /:restaurantId/orders/kds/done-many`, `POST /:restaurantId/orders/:orderId/kds/undo`.
- A done tap never double-counts or loses a tick under concurrency: conditional write on the read `updatedAt`, re-read and retry (max 3 attempts), then 409.
- Every tap waits for the server; a refused or failed tap shows its error **on the card that was tapped** (not only a page banner) and the card stays as it was.
- TV usability (Benne Podi uses an air-mouse pointer on an Android TV): every tappable control is at least 56 px tall, an item row is tappable across its full width, cards keep their position (keyed by order id, oldest first — no priority re-sort), all controls are real `<button>`s reachable by Tab / D-pad with a visible focus ring.
- No emoji in UI — inline `<svg>` only (house rule). No `window.prompt` / `alert` / `confirm` on the board (a TV cannot answer them).
- Offline hub origin: the unified board renders read-only (taps call the existing `hubActionBlocked`).
- Copy: "All done", "Ready", "Undo", "Served", "Make together", "Next course in m:ss".
- Server tests: `cd server && node --test <file>`; client tests: `cd client && npx vitest run <file>`. Never run the whole suite (it cannot complete — see memory).

## Review Focus

1. **A tap on a line that a concurrent tap (another screen, or the counter settling) already changed** — expected: the tap lands exactly once or comes back 409 "updated elsewhere", never a lost tick or a resurrected order. Pinned in Task 2 (two parallel `kds/done` calls).
2. **Voided lines (`billAdjustment.voided`)** — expected: never shown as to-make, never block Ready, cannot be tapped. Pinned in Tasks 1 and 4.
3. **Undo after the order left the kitchen** (served at the counter, cancelled, or an aggregator order already reported ready) — expected: 409 with a plain message, nothing changes. Pinned in Tasks 1 and 2.
4. **Rail order whose current course is done but the next course hasn't fired yet** — expected: the card shows "Next course in m:ss" counting down and no tappable lines; it never looks frozen. Pinned in Task 4.
5. **A paired TV (device token) on every new route, and a cashier** — expected: allowed; no auth, revoked screen, other outlet's screen, expired plan → refused. Pinned in Task 2.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/models/Restaurant.js` (modify) | `flags.unifiedKds`, `settings.kitchen.kds` |
| `server/src/controllers/restaurant.controller.js` (modify) | validate `kitchen.kds` in `patchMe` |
| `server/src/controllers/kdsBootstrap.controller.js` (modify) | screen learns `flags.unifiedKds`, `settings.kitchen.kds`, `autoFireBufferMinutes` |
| `server/src/services/kds/kdsDone.js` (create) | pure: `applyDone`, `applyUndo`, `KdsTapError` |
| `server/src/services/kds/kdsBoard.js` (create) | pure: `isUnifiedKds`, `kdsSettings`, `unifiedKitchenOrders` |
| `server/src/controllers/kds.controller.js` (create) | `kdsDone`, `kdsDoneMany`, `kdsUndo` + ready side effects |
| `server/src/routes/order.routes.js` (modify) | mount the three routes |
| `server/src/controllers/order.controller.js` (modify) | `listOrders` kitchen branch for flagged stores |
| `client/src/api/kds.js` (create) | `kdsDone`, `kdsDoneMany`, `kdsUndo` |
| `client/src/pages/kitchen/unified/boardModel.js` (create) | pure board model |
| `client/src/pages/kitchen/unified/useUnifiedKds.js` (create) | taps, per-card pending/error, undo timers |
| `client/src/pages/kitchen/unified/TicketCard.jsx`, `ReadyStrip.jsx`, `BatchStrip.jsx`, `UnifiedBoard.jsx` (create) | rendering |
| `client/src/pages/kitchen/KitchenDisplay.jsx` (modify) | pick the unified board when flagged |
| `client/src/pages/owner/settings/sections/KitchenDisplaySection.jsx` (create), `settingsCategories.jsx`, `KitchenAbsorbedSection.jsx` (modify) | one settings page |
| `CLAUDE.md` (modify) | "Unified KDS" section |

---

### Task 1: Server — settings, flag, bootstrap, and the pure done/undo rules

**Files:**
- Modify: `server/src/models/Restaurant.js` (`settings.kitchen` block ~line 226; `flags` block near `tvKds` ~line 1225)
- Modify: `server/src/controllers/restaurant.controller.js` (kitchen whitelist ~line 328)
- Modify: `server/src/controllers/kdsBootstrap.controller.js` (`BOARD_FIELDS`) and `server/src/controllers/kdsBootstrap.test.js` (exact-keys test ~line 127)
- Create: `server/src/services/kds/kdsDone.js`, `server/src/services/kds/kdsBoard.js`
- Test: `server/src/services/kds/kdsDone.test.js`, `server/src/services/kds/kdsBoard.test.js`, `server/src/controllers/restaurantKdsSettings.test.js`

**Interfaces:**
- Produces:
  - `applyDone(order, { itemIndexes, station = null, stations = [], now = new Date() }) → { items, status, readyAt, preparingAt, waveProgress, becameReady: boolean, touched: number[] }` — `itemIndexes` is `number[]` or `'all'`; throws `KdsTapError`.
  - `applyUndo(order, { itemIndexes, now = new Date() }) → { items, status, readyAt, waveProgress, leftReady: boolean, touched: number[] }`; throws `KdsTapError`.
  - `class KdsTapError extends Error { status; code }`.
  - `isUnifiedKds(restaurant) → boolean`; `kdsSettings(restaurant) → { readyClearMinutes, batchSameItems, stationSplit, serveStep }`; `unifiedKitchenOrders(orders, restaurant, now = new Date()) → orders` (sorted oldest first, ready past clear time removed unless `serveStep`, each item gets `kdsStation: string|null`).

- [ ] **Step 1: Schema + whitelist + bootstrap**

In `Restaurant.js`, inside `settings.kitchen` after `autoFireBufferMinutes`:

```js
        /**
         * Unified kitchen board (flags.unifiedKds) — spec 2026-10-07-unified-kds-design.
         * batchSameItems is a NEW field on purpose: the old batchItems defaults true
         * and is stored true on most stores, so reusing it would switch batching on
         * for everyone the day they move to the new board.
         */
        kds: {
          readyClearMinutes: { type: Number, default: 3, min: 1, max: 60 },
          batchSameItems: { type: Boolean, default: false },
          stationSplit: { type: Boolean, default: true },
          serveStep: { type: Boolean, default: false },
        },
```

In `flags`, after `tvKds`:

```js
      /**
       * One kitchen board for every store (spec 2026-10-07-unified-kds-design):
       * card per order, item taps, self-clearing Ready strip, options in
       * settings.kitchen.kds. OFF everywhere by default — Sip & Kush first.
       */
      unifiedKds: { type: Boolean, default: false },
```

In `restaurant.controller.js` kitchen whitelist, after the `batchItems` line:

```js
        if (k.kds && typeof k.kds === 'object') {
          const cur = current?.settings?.kitchen?.kds || {};
          const kds = { ...cur };
          if (k.kds.readyClearMinutes !== undefined) {
            const n = Math.round(Number(k.kds.readyClearMinutes));
            if (!Number.isFinite(n) || n < 1 || n > 60) {
              return res.status(400).json({ error: 'Ready clears after must be 1 to 60 minutes' });
            }
            kds.readyClearMinutes = n;
          }
          for (const key of ['batchSameItems', 'stationSplit', 'serveStep']) {
            if (typeof k.kds[key] === 'boolean') kds[key] = k.kds[key];
          }
          validKitchen.kds = kds;
        }
```

(Check the surrounding function returns `res.status(...)` this way elsewhere in `patchMe`; if it uses `throw` with `err.status`, use that shape instead.)

In `kdsBootstrap.controller.js` add to `BOARD_FIELDS`: `'flags.unifiedKds'`, `'settings.kitchen.kds'`, `'settings.kitchen.autoFireBufferMinutes'`, and extend the doc comment above it with one line each. Update the exact-keys test in `kdsBootstrap.test.js`:

```js
    assert.deepEqual(Object.keys(res.body).sort(), ['_id', 'device', 'flags', 'name', 'segment', 'settings']);
    assert.deepEqual(Object.keys(res.body.flags), ['unifiedKds']);
    ...
      ['autoFireBufferMinutes', 'cafeMode', 'kds', 'mode', 'railModeEnabled', 'stations'],
```

- [ ] **Step 2: Write the failing settings test**

`server/src/controllers/restaurantKdsSettings.test.js` — model it on an existing `patchMe` test (find one with `grep -rln "restaurants/me" server/src --include='*.test.js'`); cases:

```js
test('owner saves kitchen.kds and it round-trips merged', /* PATCH /restaurants/me { settings:{ kitchen:{ kds:{ batchSameItems:true } } } } → 200; stored kds = { readyClearMinutes:3, batchSameItems:true, stationSplit:true, serveStep:false } and railModeEnabled unchanged */);
test('readyClearMinutes outside 1–60 is refused with 400 and nothing changes', /* 0 and 61 */);
test('a kds save does not clobber stations or railModeEnabled', /* seed stations + rail on, save kds only, both still there */);
```

Run: `cd server && node --test src/controllers/restaurantKdsSettings.test.js` — Expected: FAIL (kds not saved).

- [ ] **Step 3: Write the failing pure-rule tests**

`server/src/services/kds/kdsDone.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDone, applyUndo, KdsTapError } from './kdsDone.js';

const now = new Date('2026-10-07T10:00:00Z');
const line = (name, qty = 1, extra = {}) => ({ name, quantity: qty, preparedQty: 0, ...extra });
const order = (items, extra = {}) => ({ status: 'received', items, ...extra });

test('one item done moves a received order to preparing, not ready', () => {
  const r = applyDone(order([line('Dosa'), line('Chai')]), { itemIndexes: [0], now });
  assert.equal(r.items[0].preparedQty, 1);
  assert.equal(r.items[1].preparedQty, 0);
  assert.equal(r.status, 'preparing');
  assert.equal(r.preparingAt.getTime(), now.getTime());
  assert.equal(r.becameReady, false);
});

test("'all' finishes every live line and the order becomes ready with readyAt", () => {
  const r = applyDone(order([line('Dosa', 2), line('Chai')]), { itemIndexes: 'all', now });
  assert.deepEqual(r.items.map((i) => i.preparedQty), [2, 1]);
  assert.equal(r.status, 'ready');
  assert.equal(r.readyAt.getTime(), now.getTime());
  assert.equal(r.becameReady, true);
});

test('voided lines are skipped by all, cannot be tapped, and never block ready', () => {
  const o = order([line('Dosa'), line('Vada', 1, { billAdjustment: { voided: true } })]);
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.equal(r.items[1].preparedQty, 0);
  assert.equal(r.status, 'ready');
  assert.throws(() => applyDone(o, { itemIndexes: [1], now }), (e) => e instanceof KdsTapError && e.status === 400);
});

test('an index that does not exist is a 400, not a silent no-op', () => {
  assert.throws(() => applyDone(order([line('Dosa')]), { itemIndexes: [3], now }), (e) => e.status === 400);
  assert.throws(() => applyDone(order([line('Dosa')]), { itemIndexes: [], now }), (e) => e.status === 400);
});

test('done on an order that already left the kitchen is a 409', () => {
  for (const status of ['ready', 'served', 'delivered', 'cancelled', 'out_for_delivery']) {
    assert.throws(() => applyDone(order([line('Dosa')], { status }), { itemIndexes: [0], now }), (e) => e.status === 409);
  }
});

test('station limits the tap to that station\'s lines', () => {
  const stations = [{ name: 'Bar', courseOrders: [5] }, { name: 'Main', courseOrders: [2] }];
  const o = order([line('Dosa', 1, { courseOrder: 2 }), line('Chai', 1, { courseOrder: 5 })]);
  const r = applyDone(o, { itemIndexes: 'all', station: 'Bar', stations, now });
  assert.deepEqual(r.items.map((i) => i.preparedQty), [0, 1]);
  assert.equal(r.status, 'preparing');
});

test('rail: only the active course is tappable; finishing it marks the wave done_cooking', () => {
  const o = order(
    [line('Soup', 1, { courseOrder: 1 }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'active' }, { courseOrder: 2, status: 'queued' }] },
  );
  assert.throws(() => applyDone(o, { itemIndexes: [1], now }), (e) => e.status === 409 && e.code === 'not_current_course');
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.deepEqual(r.items.map((i) => i.preparedQty), [1, 0]);
  assert.equal(r.waveProgress[0].status, 'done_cooking');
  assert.equal(r.waveProgress[0].completedAt.getTime(), now.getTime());
  assert.equal(r.status, 'preparing');
});

test('rail: lines with no course belong to the active course', () => {
  const o = order(
    [line('Water'), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 2, status: 'active' }] },
  );
  const r = applyDone(o, { itemIndexes: 'all', now });
  assert.equal(r.status, 'ready');
});

test('rail: last course done makes the order ready at once', () => {
  const o = order(
    [line('Soup', 1, { courseOrder: 1, preparedQty: 1 }), line('Curry', 1, { courseOrder: 2 })],
    { status: 'preparing', waveProgress: [{ courseOrder: 1, status: 'served' }, { courseOrder: 2, status: 'active' }] },
  );
  const r = applyDone(o, { itemIndexes: [1], now });
  assert.equal(r.status, 'ready');
  assert.equal(r.becameReady, true);
});

test('undo puts lines back and a ready order returns to preparing', () => {
  const o = order([line('Dosa', 1, { preparedQty: 1 })], { status: 'ready', readyAt: now });
  const r = applyUndo(o, { itemIndexes: [0], now });
  assert.equal(r.items[0].preparedQty, 0);
  assert.equal(r.status, 'preparing');
  assert.equal(r.readyAt, null);
  assert.equal(r.leftReady, true);
});

test('undo is refused once the order has left the kitchen', () => {
  for (const status of ['served', 'delivered', 'cancelled', 'out_for_delivery']) {
    assert.throws(() => applyUndo(order([line('Dosa', 1, { preparedQty: 1 })], { status }), { itemIndexes: [0], now }),
      (e) => e.status === 409 && e.code === 'order_left_kitchen');
  }
});

test('undo is refused on an aggregator order already reported ready', () => {
  const o = order([line('Dosa', 1, { preparedQty: 1 })], { status: 'ready', source: 'swiggy' });
  assert.throws(() => applyUndo(o, { itemIndexes: [0], now }), (e) => e.status === 409 && e.code === 'aggregator_ready');
});

test('rail undo reopens a done_cooking wave but not one the cron already fired past', () => {
  const base = { status: 'preparing' };
  const o = order([line('Soup', 1, { courseOrder: 1, preparedQty: 1 })],
    { ...base, waveProgress: [{ courseOrder: 1, status: 'done_cooking', completedAt: now }] });
  const r = applyUndo(o, { itemIndexes: [0], now });
  assert.equal(r.waveProgress[0].status, 'active');
  assert.equal(r.waveProgress[0].completedAt, null);
  const fired = order([line('Soup', 1, { courseOrder: 1, preparedQty: 1 })],
    { ...base, waveProgress: [{ courseOrder: 1, status: 'served' }, { courseOrder: 2, status: 'active' }] });
  assert.throws(() => applyUndo(fired, { itemIndexes: [0], now }), (e) => e.code === 'course_already_fired');
});

test('inputs are not mutated', () => {
  const o = order([line('Dosa')]);
  const snapshot = JSON.stringify(o);
  applyDone(o, { itemIndexes: [0], now });
  assert.equal(JSON.stringify(o), snapshot);
});
```

`server/src/services/kds/kdsBoard.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUnifiedKds, kdsSettings, unifiedKitchenOrders } from './kdsBoard.js';

const now = new Date('2026-10-07T10:00:00Z');
const mins = (m) => new Date(now.getTime() - m * 60000);

test('flag gate and defaults', () => {
  assert.equal(isUnifiedKds({ flags: { unifiedKds: true } }), true);
  assert.equal(isUnifiedKds({ flags: {} }), false);
  assert.deepEqual(kdsSettings({}), { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false });
});

test('oldest first, regardless of input order (cards must not jump)', () => {
  const out = unifiedKitchenOrders([
    { _id: 'b', status: 'received', createdAt: mins(1), items: [] },
    { _id: 'a', status: 'preparing', createdAt: mins(5), items: [] },
  ], {}, now);
  assert.deepEqual(out.map((o) => o._id), ['a', 'b']);
});

test('ready orders past readyClearMinutes are dropped; kept with serveStep', () => {
  const orders = [
    { _id: 'fresh', status: 'ready', readyAt: mins(2), createdAt: mins(10), items: [] },
    { _id: 'stale', status: 'ready', readyAt: mins(4), createdAt: mins(12), items: [] },
    { _id: 'noReadyAt', status: 'ready', createdAt: mins(30), updatedAt: mins(30), items: [] },
  ];
  assert.deepEqual(unifiedKitchenOrders(orders, {}, now).map((o) => o._id), ['fresh']);
  const keep = unifiedKitchenOrders(orders, { settings: { kitchen: { kds: { serveStep: true } } } }, now);
  assert.equal(keep.length, 3);
});

test('only kitchen statuses come back', () => {
  const out = unifiedKitchenOrders([{ _id: 'x', status: 'out_for_delivery', createdAt: mins(1), items: [] }], {}, now);
  assert.equal(out.length, 0);
});

test('each line carries its station name', () => {
  const r = { settings: { kitchen: { stations: [{ name: 'Bar', courseOrders: [5] }] } } };
  const [o] = unifiedKitchenOrders([{ _id: 'a', status: 'received', createdAt: mins(1),
    items: [{ name: 'Chai', courseOrder: 5 }, { name: 'Dosa', courseOrder: 2 }] }], r, now);
  assert.deepEqual(o.items.map((i) => i.kdsStation), ['Bar', null]);
});
```

Run: `cd server && node --test src/services/kds/` — Expected: FAIL (modules not found).

- [ ] **Step 4: Implement `kdsDone.js`**

```js
import { stationForItem } from '../../utils/kotRouting.js';
import { isItemVoided } from '../sessionBill.service.js';

/**
 * What a tap on the unified kitchen board does to an order — pure, so the
 * controller can apply it with one conditional write and retry on conflict.
 * Spec: docs/superpowers/specs/2026-10-07-unified-kds-design.md §2.1, §2.4.
 */
export class KdsTapError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const KITCHEN_OPEN = new Set(['received', 'preparing']);
const LEFT_KITCHEN = new Set(['served', 'delivered', 'cancelled', 'out_for_delivery']);

const clone = (o) => ({
  items: (o.items || []).map((it) => ({ ...it })),
  waveProgress: o.waveProgress?.length ? o.waveProgress.map((w) => ({ ...w })) : o.waveProgress,
});

function resolveTargets(items, itemIndexes) {
  const live = items.map((it, i) => (isItemVoided(it) ? null : i)).filter((i) => i != null);
  if (itemIndexes === 'all') return live;
  if (!Array.isArray(itemIndexes) || itemIndexes.length === 0) {
    throw new KdsTapError(400, 'bad_items', 'Pick at least one item');
  }
  for (const i of itemIndexes) {
    if (!Number.isInteger(i) || !items[i] || isItemVoided(items[i])) {
      throw new KdsTapError(400, 'bad_items', 'That item is not on this order any more');
    }
  }
  return [...new Set(itemIndexes)];
}

const activeWave = (waves) => (waves?.length ? waves.find((w) => w.status === 'active') || null : null);
/** A line with no course rides with whichever course is active. */
const inCourse = (item, wave) => !item.courseOrder || item.courseOrder === wave.courseOrder;
const isDone = (it) => (it.preparedQty || 0) >= (it.quantity || 1);

export function applyDone(order, { itemIndexes, station = null, stations = [], now = new Date() }) {
  if (!KITCHEN_OPEN.has(order.status)) {
    throw new KdsTapError(409, 'order_left_kitchen', 'This order has already left the kitchen');
  }
  const { items, waveProgress } = clone(order);
  let targets = resolveTargets(items, itemIndexes);
  if (station) targets = targets.filter((i) => stationForItem(items[i], stations)?.name === station);

  const wave = activeWave(waveProgress);
  if (waveProgress?.length) {
    if (!wave) throw new KdsTapError(409, 'not_current_course', 'The next course has not been sent to the kitchen yet');
    if (itemIndexes !== 'all' && targets.some((i) => !inCourse(items[i], wave))) {
      throw new KdsTapError(409, 'not_current_course', 'That item is in a later course');
    }
    targets = targets.filter((i) => inCourse(items[i], wave));
  }
  if (targets.length === 0) throw new KdsTapError(400, 'bad_items', 'Nothing to mark done here');

  for (const i of targets) items[i].preparedQty = items[i].quantity || 1;

  if (wave && items.every((it, i) => isItemVoided(it) || !inCourse(it, wave) || isDone(items[i]))) {
    wave.status = 'done_cooking';
    wave.completedAt = now;
  }

  const allDone = items.every((it) => isItemVoided(it) || isDone(it));
  const out = {
    items, waveProgress, touched: targets,
    status: order.status, readyAt: order.readyAt ?? null, preparingAt: order.preparingAt ?? null, becameReady: false,
  };
  if (allDone) {
    out.status = 'ready';
    out.readyAt = now;
    out.becameReady = true;
  } else if (order.status === 'received') {
    out.status = 'preparing';
    out.preparingAt = now;
  }
  return out;
}

export function applyUndo(order, { itemIndexes, now = new Date() }) {
  if (LEFT_KITCHEN.has(order.status)) {
    throw new KdsTapError(409, 'order_left_kitchen', 'This order has already left the kitchen — it cannot be undone');
  }
  if (order.status === 'ready' && (order.source === 'swiggy' || order.source === 'zomato')) {
    throw new KdsTapError(409, 'aggregator_ready', 'Swiggy/Zomato has already been told this order is ready');
  }
  const { items, waveProgress } = clone(order);
  const targets = resolveTargets(items, itemIndexes);
  for (const i of targets) {
    const it = items[i];
    if (waveProgress?.length && it.courseOrder) {
      const w = waveProgress.find((x) => x.courseOrder === it.courseOrder);
      if (w?.status === 'served') {
        throw new KdsTapError(409, 'course_already_fired', 'The next course has already been sent — this one cannot be undone');
      }
      if (w?.status === 'done_cooking') { w.status = 'active'; w.completedAt = null; }
    }
    it.preparedQty = 0;
  }
  const leftReady = order.status === 'ready';
  return {
    items, waveProgress, touched: targets, leftReady,
    status: leftReady ? 'preparing' : order.status,
    readyAt: leftReady ? null : (order.readyAt ?? null),
  };
}
```

(`now` in `applyUndo` is unused by the rules today; keep the parameter for symmetry only if lint allows — otherwise drop it from both signature and tests.)

- [ ] **Step 5: Implement `kdsBoard.js`**

```js
import { stationForItem } from '../../utils/kotRouting.js';

const DEFAULTS = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };
const BOARD_STATUSES = new Set(['received', 'preparing', 'ready']);

export const isUnifiedKds = (restaurant) => restaurant?.flags?.unifiedKds === true;

export function kdsSettings(restaurant) {
  return { ...DEFAULTS, ...(restaurant?.settings?.kitchen?.kds || {}) };
}

/**
 * The unified board's list: kitchen statuses only, OLDEST FIRST (cards must not
 * move under a pointer — no priority re-sort), ready orders gone once they have
 * sat readyClearMinutes (every screen clears at the same moment because the
 * server decides), and each line tagged with its station.
 */
export function unifiedKitchenOrders(orders, restaurant, now = new Date()) {
  const s = kdsSettings(restaurant);
  const stations = restaurant?.settings?.kitchen?.stations || [];
  const cutoff = now.getTime() - s.readyClearMinutes * 60000;
  return orders
    .filter((o) => BOARD_STATUSES.has(o.status))
    .filter((o) => {
      if (o.status !== 'ready' || s.serveStep) return true;
      const at = o.readyAt || o.updatedAt || o.createdAt;
      return at && new Date(at).getTime() > cutoff;
    })
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
    .map((o) => ({
      ...o,
      items: (o.items || []).map((it) => ({ ...it, kdsStation: stationForItem(it, stations)?.name ?? null })),
    }));
}
```

- [ ] **Step 6: Run the tests**

Run: `cd server && node --test src/services/kds/ src/controllers/restaurantKdsSettings.test.js src/controllers/kdsBootstrap.test.js`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/restaurant.controller.js server/src/controllers/kdsBootstrap.controller.js server/src/controllers/kdsBootstrap.test.js server/src/services/kds/ server/src/controllers/restaurantKdsSettings.test.js
git commit -m "feat(kds): unified board settings, flag, and pure done/undo rules"
```

---

### Task 2: Server — the three tap routes

**Files:**
- Create: `server/src/controllers/kds.controller.js`
- Modify: `server/src/routes/order.routes.js` (mount beside `mark-items-served`; the `kds/done-many` POST must be registered BEFORE any `/:restaurantId/orders/:orderId/...` POST that could shadow it — put all three together above `/:restaurantId/orders/:orderId/status`)
- Modify: `server/src/middleware/deviceAuth.middleware.js` (comment: "nine" → "twelve" allowlisted routes, both places)
- Test: `server/src/routes/kdsUnified.test.js`; add allow-cases to `server/src/routes/kdsRouteScope.test.js`

**Interfaces:**
- Consumes: `applyDone`, `applyUndo`, `KdsTapError` (Task 1).
- Produces: `POST /api/v1/restaurants/:rid/orders/:orderId/kds/done` body `{ itemIndexes: number[]|'all', station?: string }` → `200 order`; `POST .../orders/kds/done-many` body `{ entries: [{ orderId, itemIndex }], station?: string }` → `200 { orders: Order[], failed: [{ orderId, error }] }`; `POST .../orders/:orderId/kds/undo` body `{ itemIndexes: number[] }` → `200 order`. Errors: `{ error, code }` with 400/404/409.

- [ ] **Step 1: Write the failing integration tests**

`server/src/routes/kdsUnified.test.js` — copy the harness from `kdsRouteScope.test.js` (MongoMemoryServer, `issueUserToken`, a restaurant with `kdsDevices: [{ token, deviceId: 'tv-1', platform: 'android_tv' }]`, `plan: { tier: 'growth', isActive: true }`, `flags: { unifiedKds: true }`). Tests:

```js
test('a screen marks one line done; the order moves to preparing', async () => {
  const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
    items: [{ name: 'Dosa', quantity: 1, price: 100 }, { name: 'Chai', quantity: 2, price: 20 }] });
  const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const after = await Order.findById(o._id).lean();
  assert.deepEqual(after.items.map((i) => i.preparedQty), [1, 0]);
  assert.equal(after.status, 'preparing');
});

test("'all' makes it ready with readyAt and an order:ready-equivalent emit does not throw", async () => {
  const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'preparing',
    items: [{ name: 'Dosa', quantity: 1, price: 100 }] });
  const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: 'all' }));
  assert.equal(res.status, 200);
  const after = await Order.findById(o._id).lean();
  assert.equal(after.status, 'ready');
  assert.ok(after.readyAt);
});

test('two screens tapping different lines at once both land', async () => {
  const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received',
    items: [{ name: 'A', quantity: 1, price: 1 }, { name: 'B', quantity: 1, price: 1 }, { name: 'C', quantity: 1, price: 1 }] });
  const url = `/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`;
  const [r1, r2] = await Promise.all([
    screen(request(app).post(url).send({ itemIndexes: [0] })),
    screen(request(app).post(url).send({ itemIndexes: [1] })),
  ]);
  assert.ok([r1.status, r2.status].every((s) => s === 200 || s === 409), `${r1.status} ${r2.status}`);
  const after = await Order.findById(o._id).lean();
  const landed = [r1, r2].filter((r) => r.status === 200).length;
  assert.equal(after.items.filter((i) => i.preparedQty === 1).length, landed, 'every 200 is a tick that stuck');
  assert.equal(after.items[2].preparedQty, 0);
});

test('done on a served order is 409 with a code', async () => {
  const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'served',
    items: [{ name: 'Dosa', quantity: 1, price: 100 }] });
  const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/done`).send({ itemIndexes: [0] }));
  assert.equal(res.status, 409);
  assert.equal(res.body.code, 'order_left_kitchen');
});

test('undo returns a ready order to preparing; refused after served', async () => {
  const o = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'ready', readyAt: new Date(),
    items: [{ name: 'Dosa', quantity: 1, price: 100, preparedQty: 1 }] });
  const url = `/api/v1/restaurants/${restaurant._id}/orders/${o._id}/kds/undo`;
  const res = await screen(request(app).post(url).send({ itemIndexes: [0] }));
  assert.equal(res.status, 200);
  assert.equal((await Order.findById(o._id).lean()).status, 'preparing');
  await Order.updateOne({ _id: o._id }, { $set: { status: 'served' } });
  const again = await screen(request(app).post(url).send({ itemIndexes: [0] }));
  assert.equal(again.status, 409);
});

test('done-many ticks lines across orders in one request and reports per-order failures', async () => {
  const a = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1 }] });
  const b = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'served', items: [{ name: 'Chai', quantity: 1, price: 1 }] });
  const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/kds/done-many`)
    .send({ entries: [{ orderId: String(a._id), itemIndex: 0 }, { orderId: String(b._id), itemIndex: 0 }] }));
  assert.equal(res.status, 200);
  assert.equal(res.body.orders.length, 1);
  assert.equal(res.body.failed.length, 1);
  assert.equal((await Order.findById(a._id).lean()).status, 'ready');
});

test('another outlet\'s order is 404, not touched', async () => {
  const other = await Order.create({ restaurantId: otherRestaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'X', quantity: 1, price: 1 }] });
  const res = await screen(request(app).post(`/api/v1/restaurants/${restaurant._id}/orders/${other._id}/kds/done`).send({ itemIndexes: [0] }));
  assert.equal(res.status, 404);
});

test('a cashier may tap done (same rules for every role)', async () => { /* issueUserToken role 'cashier' with a Staff row as kdsRouteScope does for cashiers; expect 200 */ });
test('flag off → 404 so old boards are untouched', async () => { /* set flags.unifiedKds false; expect 404 { code:'unified_kds_off' } */ });
```

In `kdsRouteScope.test.js` add allow-tests for the three routes (screen token → not 401/403) beside "the board can mark cafe items done".

Run: `cd server && node --test src/routes/kdsUnified.test.js` — Expected: FAIL (404 route).

- [ ] **Step 2: Implement `kds.controller.js`**

```js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { applyDone, applyUndo, KdsTapError } from '../services/kds/kdsDone.js';
import { isUnifiedKds } from '../services/kds/kdsBoard.js';
import { enrichOrderPayloadWithQueuePosition } from '../services/queuePosition.service.js';
import { emitToBoards } from '../sockets/rooms.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
import { setDynoTargetStatus } from '../services/dynoStatusTransition.service.js';
import { sendPushForOrder, getOrderPushContext } from '../services/push.service.js';

/**
 * Unified kitchen board taps (spec 2026-10-07-unified-kds-design §2.4). Every
 * write is conditional on the updatedAt we read, so two screens tapping one
 * ticket can never lose a tick; on conflict we re-read and re-apply.
 */
const MAX_ATTEMPTS = 3;

function restaurantIdOf(req) {
  const rid = req.params.restaurantId;
  if (!rid || req.user?.restaurantId?.toString() !== rid) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return rid;
}

async function loadGate(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('flags.unifiedKds settings.kitchen.stations').lean();
  if (!isUnifiedKds(r)) throw new KdsTapError(404, 'unified_kds_off', 'The unified kitchen board is not on for this store');
  return r;
}

/** Read → apply → conditional write, retried on conflict. Returns { order, result }. */
async function tap(restaurantId, orderId, apply) {
  if (!mongoose.isValidObjectId(orderId)) throw new KdsTapError(404, 'not_found', 'Order not found');
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const current = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!current) throw new KdsTapError(404, 'not_found', 'Order not found');
    const result = apply(current);
    const $set = { items: result.items, status: result.status, readyAt: result.readyAt };
    if (result.preparingAt !== undefined) $set.preparingAt = result.preparingAt;
    if (current.waveProgress?.length) $set.waveProgress = result.waveProgress;
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, updatedAt: current.updatedAt },
      { $set },
      { new: true },
    );
    if (order) return { order, result, prevStatus: current.status };
  }
  throw new KdsTapError(409, 'updated_elsewhere', 'This order was just changed on another screen — try again');
}

async function afterWrite(req, restaurantId, { order, result, prevStatus }) {
  const io = req.app.get('io');
  if (order.status !== prevStatus) {
    await recordOrderAudit({ req, order, action: 'status_change', changes: [{ field: 'status', from: prevStatus, to: order.status }] });
  }
  if (result.becameReady && (order.source === 'swiggy' || order.source === 'zomato')) {
    try { await setDynoTargetStatus(order._id, 3); } catch (err) { console.error('[kds] dyno ready hook failed:', err.message); }
  }
  if (io) {
    const payload = await enrichOrderPayloadWithQueuePosition(order);
    emitToBoards(io, restaurantId, 'order:updated', payload);
    io.of('/customer').to(`order:${order._id}`).emit('order:updated', payload);
    if (result.becameReady) {
      io.to(`restaurant:${restaurantId}`).emit('order:ready', payload);
      if (order.sessionId) {
        io.of('/customer').to(`session:${order.sessionId}`).emit('order:ready_at_table', {
          orderNumber: order.orderNumber, tableNumber: order.tableNumber, status: 'ready',
        });
      }
    }
  }
  if (result.becameReady) {
    getOrderPushContext(order)
      .then((ctx) => sendPushForOrder(order._id, 'Order ready!', 'Your order is ready for pickup.', ctx))
      .catch((err) => console.error('[push]', err.message));
  }
}

function sendError(res, next, err) {
  if (err instanceof KdsTapError) return res.status(err.status).json({ error: err.message, code: err.code });
  return next(err);
}

export async function kdsDone(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    const r = await loadGate(restaurantId);
    const { itemIndexes, station = null } = req.body || {};
    const stations = r.settings?.kitchen?.stations || [];
    const out = await tap(restaurantId, req.params.orderId, (o) => applyDone(o, { itemIndexes, station, stations }));
    await afterWrite(req, restaurantId, out);
    res.json(out.order);
  } catch (err) { sendError(res, next, err); }
}

export async function kdsUndo(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    await loadGate(restaurantId);
    const { itemIndexes } = req.body || {};
    const out = await tap(restaurantId, req.params.orderId, (o) => applyUndo(o, { itemIndexes }));
    await afterWrite(req, restaurantId, out);
    res.json(out.order);
  } catch (err) { sendError(res, next, err); }
}

export async function kdsDoneMany(req, res, next) {
  try {
    const restaurantId = restaurantIdOf(req);
    const r = await loadGate(restaurantId);
    const { entries, station = null } = req.body || {};
    if (!Array.isArray(entries) || entries.length === 0 || entries.length > 100) {
      throw new KdsTapError(400, 'bad_items', 'entries: 1 to 100 { orderId, itemIndex }');
    }
    const byOrder = new Map();
    for (const e of entries) {
      const id = String(e?.orderId || '');
      if (!byOrder.has(id)) byOrder.set(id, []);
      byOrder.get(id).push(e?.itemIndex);
    }
    const stations = r.settings?.kitchen?.stations || [];
    const orders = [];
    const failed = [];
    for (const [orderId, itemIndexes] of byOrder) {
      try {
        const out = await tap(restaurantId, orderId, (o) => applyDone(o, { itemIndexes, station, stations }));
        await afterWrite(req, restaurantId, out);
        orders.push(out.order);
      } catch (err) {
        if (!(err instanceof KdsTapError)) throw err;
        failed.push({ orderId, error: err.message, code: err.code });
      }
    }
    res.json({ orders, failed });
  } catch (err) { sendError(res, next, err); }
}
```

- [ ] **Step 3: Mount the routes** in `order.routes.js` (import `* as kdsController from '../controllers/kds.controller.js'`):

```js
// Unified kitchen board (flags.unifiedKds). Opened to a paired screen like every
// board route — and with requireOrdersOps, the SAME rule for every role that can
// see the board (spec §2.4): no more cashier-can-advance-but-not-tick.
router.post('/:restaurantId/orders/kds/done-many', kdsScreenOr(requireOrdersOps), requireActivePlan, kdsController.kdsDoneMany);
router.post('/:restaurantId/orders/:orderId/kds/done', kdsScreenOr(requireOrdersOps), requireActivePlan, kdsController.kdsDone);
router.post('/:restaurantId/orders/:orderId/kds/undo', kdsScreenOr(requireOrdersOps), requireActivePlan, kdsController.kdsUndo);
```

Note `router.use(validateObjectId('restaurantId', 'orderId'))` at the top already rejects a malformed `orderId`; `kds/done-many` has no `:orderId`.

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/routes/kdsUnified.test.js src/routes/kdsRouteScope.test.js`
Expected: all PASS. If the concurrency test shows both 200s but only one tick, the conditional filter is not on `updatedAt` — fix the filter, not the test.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/kds.controller.js server/src/routes/order.routes.js server/src/middleware/deviceAuth.middleware.js server/src/routes/kdsUnified.test.js server/src/routes/kdsRouteScope.test.js
git commit -m "feat(kds): done / done-many / undo routes for the unified board"
```

---

### Task 3: Server — the board list for flagged stores

**Files:**
- Modify: `server/src/controllers/order.controller.js` — `listOrders`, the `if (view === 'kitchen' && orders.length > 0)` block (~line 2305)
- Test: `server/src/routes/kdsUnified.test.js` (append)

**Interfaces:**
- Consumes: `isUnifiedKds`, `unifiedKitchenOrders` (Task 1).
- Produces: for a flagged store, `GET /orders?view=kitchen&status=received,preparing,ready,...` → `{ orders, total }` with no `batches`/`singles`/`queued` keys; orders oldest first; each item has `kdsStation`.

- [ ] **Step 1: Failing tests** (append to `kdsUnified.test.js`):

```js
test('board list is oldest first, has stations, and no cafe batches', async () => {
  await Restaurant.updateOne({ _id: restaurant._id }, { $set: { segment: 'cafe', 'settings.kitchen.stations': [{ name: 'Bar', courseOrders: [5] }] } });
  const newer = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1, courseOrder: 5 }] });
  const older = await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'Chai', quantity: 1, price: 1, courseOrder: 5 }], createdAt: new Date(Date.now() - 600000) });
  const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' }));
  assert.equal(res.status, 200);
  assert.equal(res.body.batches, undefined);
  assert.deepEqual(res.body.orders.map((o) => String(o._id)), [String(older._id), String(newer._id)]);
  assert.equal(res.body.orders[0].items[0].kdsStation, 'Bar');
});

test('a ready order older than readyClearMinutes is not on the board', async () => {
  await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'ready', readyAt: new Date(Date.now() - 4 * 60000), items: [{ name: 'A', quantity: 1, price: 1, preparedQty: 1 }] });
  const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready', view: 'kitchen' }));
  assert.equal(res.body.orders.length, 0);
});

test('flag off: the cafe board payload is unchanged', async () => {
  await Restaurant.updateOne({ _id: restaurant._id }, { $set: { segment: 'cafe', 'flags.unifiedKds': false } });
  await Order.create({ restaurantId: restaurant._id, orderType: 'counter', status: 'received', items: [{ name: 'A', quantity: 1, price: 1 }] });
  const res = await screen(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`).query({ status: 'received,preparing,ready', view: 'kitchen' }));
  assert.ok(Array.isArray(res.body.batches));
});
```

Run: `cd server && node --test src/routes/kdsUnified.test.js` — Expected: the first two FAIL.

- [ ] **Step 2: Implement** — replace the start of the kitchen block so the restaurant is read once and flagged stores return early:

```js
    if (view === 'kitchen') {
      const restaurant = await Restaurant.findById(restaurantId)
        // batchItems has to be in the projection or it reads undefined here and the
        // owner's switch silently does nothing — the same shape of bug that dropped
        // the UPI QR off printed bills.
        .select('segment flags.unifiedKds settings.kitchen.cafeMode settings.kitchen.batchItems settings.kitchen.kds settings.kitchen.stations')
        .lean();
      if (isUnifiedKds(restaurant)) {
        // Unified board (spec 2026-10-07): stable oldest-first cards, server-side
        // ready clear, line stations — no priority re-sort, no cafe batches.
        const board = unifiedKitchenOrders(orders, restaurant).map(enrichOrderForKitchen);
        return res.json({ orders: board, total: board.length });
      }
      if (orders.length > 0) {
        const hasRail = orders.some((o) => o.waveProgress?.length);
        orders = hasRail ? sortOrdersByRailPriority(orders) : sortOrdersByKitchenPriority(orders);
        orders = orders.map(enrichOrderForKitchen);
        const isCafe =
          restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr' || restaurant?.settings?.kitchen?.cafeMode === true;
        if (isCafe && !hasRail) {
          const cafeMakeNext = buildCafeMakeNext(orders, { batchItems: restaurant?.settings?.kitchen?.batchItems });
          return res.json({ orders, total, ...cafeMakeNext });
        }
      }
    }
```

Import at the top: `import { isUnifiedKds, unifiedKitchenOrders } from '../services/kds/kdsBoard.js';`. Keep the existing station-param filter above untouched (the unified client never sends `station`). Note `enrichOrderForKitchen` adds fields but must keep `items` — confirm by reading it; if it rebuilds `items`, apply `unifiedKitchenOrders` after it instead.

- [ ] **Step 3: Run** `cd server && node --test src/routes/kdsUnified.test.js` plus any existing listOrders kitchen tests: `grep -rln "view: 'kitchen'\|view=kitchen" server/src --include='*.test.js'` and run each. Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/kdsUnified.test.js
git commit -m "feat(kds): stable oldest-first board list with ready clear for unified stores"
```

---

### Task 4: Client — API + pure board model

**Files:**
- Create: `client/src/api/kds.js`, `client/src/pages/kitchen/unified/boardModel.js`
- Test: `client/src/pages/kitchen/unified/__tests__/boardModel.test.js`

**Interfaces:**
- Produces:
  - `kdsDone(restaurantId, orderId, { itemIndexes, station }) → Promise<order>`; `kdsDoneMany(restaurantId, entries, station) → Promise<{ orders, failed }>`; `kdsUndo(restaurantId, orderId, itemIndexes) → Promise<order>`.
  - `buildBoard(orders, { settings, station = 'All', railMode = false, autoFireBufferMinutes = 3, now = Date.now() }) → { cards: Card[], ready: Order[], batch: BatchRow[], stations: string[] }` where `Card = { order, rows: Row[], waitingCourse: null | { courseOrder, firesAt: number } }`, `Row = { index, name, variantLabel, instructions, quantity, done, tappable, station }`, `BatchRow = { key, name, variantLabel, total, entries: [{ orderId, itemIndex, label }] }`.

- [ ] **Step 1: API module**

```js
import axios from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/orders`;

export async function kdsDone(restaurantId, orderId, { itemIndexes, station = null }) {
  const { data } = await axios.post(`${base(restaurantId)}/${orderId}/kds/done`, { itemIndexes, ...(station ? { station } : {}) });
  return data;
}
export async function kdsDoneMany(restaurantId, entries, station = null) {
  const { data } = await axios.post(`${base(restaurantId)}/kds/done-many`, { entries, ...(station ? { station } : {}) });
  return data;
}
export async function kdsUndo(restaurantId, orderId, itemIndexes) {
  const { data } = await axios.post(`${base(restaurantId)}/${orderId}/kds/undo`, { itemIndexes });
  return data;
}
```

- [ ] **Step 2: Failing model tests**

```js
import { describe, it, expect } from 'vitest';
import { buildBoard } from '../boardModel.js';

const o = (id, items, extra = {}) => ({ _id: id, orderNumber: id, status: 'received', createdAt: '2026-10-07T10:00:00Z', items, ...extra });
const it_ = (name, extra = {}) => ({ name, quantity: 1, preparedQty: 0, menuItemId: name, kdsStation: null, ...extra });
const S = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };

describe('buildBoard', () => {
  it('one card per kitchen order, ready orders in the ready strip, input order kept', () => {
    const b = buildBoard([o('a', [it_('Dosa')]), o('b', [it_('Chai')]), o('c', [it_('Vada', { preparedQty: 1 })], { status: 'ready' })], { settings: S });
    expect(b.cards.map((c) => c.order._id)).toEqual(['a', 'b']);
    expect(b.ready.map((r) => r._id)).toEqual(['c']);
  });
  it('voided lines are not rows', () => {
    const b = buildBoard([o('a', [it_('Dosa'), it_('Vada', { billAdjustment: { voided: true } })])], { settings: S });
    expect(b.cards[0].rows.map((r) => r.name)).toEqual(['Dosa']);
    expect(b.cards[0].rows[0].index).toBe(0);
  });
  it('done lines stay on the card, struck, not tappable', () => {
    const b = buildBoard([o('a', [it_('Dosa', { preparedQty: 1 }), it_('Chai')])], { settings: S });
    expect(b.cards[0].rows.map((r) => [r.done, r.tappable])).toEqual([[true, false], [false, true]]);
  });
  it('batch strip is empty unless batchSameItems is on', () => {
    const orders = [o('a', [it_('Chai')]), o('b', [it_('Chai')])];
    expect(buildBoard(orders, { settings: S }).batch).toEqual([]);
    const b = buildBoard(orders, { settings: { ...S, batchSameItems: true } });
    expect(b.batch).toHaveLength(1);
    expect(b.batch[0].total).toBe(2);
    expect(b.batch[0].entries.map((e) => e.orderId)).toEqual(['a', 'b']);
  });
  it('a single order with qty 2 is not a batch', () => {
    const b = buildBoard([o('a', [it_('Chai', { quantity: 2 })])], { settings: { ...S, batchSameItems: true } });
    expect(b.batch).toEqual([]);
  });
  it('station tab shows only that station\'s lines and hides cards with none', () => {
    const orders = [o('a', [it_('Chai', { kdsStation: 'Bar' }), it_('Dosa', { kdsStation: 'Main' })]), o('b', [it_('Dosa', { kdsStation: 'Main' })])];
    const b = buildBoard(orders, { settings: S, station: 'Bar' });
    expect(b.cards.map((c) => c.order._id)).toEqual(['a']);
    expect(b.cards[0].rows.map((r) => r.name)).toEqual(['Chai']);
    expect(b.stations).toEqual(['Bar', 'Main']);
  });
  it('stationSplit off → no station tabs', () => {
    const b = buildBoard([o('a', [it_('Chai', { kdsStation: 'Bar' })])], { settings: { ...S, stationSplit: false } });
    expect(b.stations).toEqual([]);
  });
  it('rail: later-course lines are not tappable; a done_cooking wave shows a countdown', () => {
    const wp = [{ courseOrder: 1, status: 'done_cooking', completedAt: '2026-10-07T10:00:00Z' }, { courseOrder: 2, status: 'queued' }];
    const b = buildBoard([o('a', [it_('Soup', { courseOrder: 1, preparedQty: 1 }), it_('Curry', { courseOrder: 2 })], { status: 'preparing', waveProgress: wp })],
      { settings: S, railMode: true, autoFireBufferMinutes: 3, now: Date.parse('2026-10-07T10:01:00Z') });
    expect(b.cards[0].rows.find((r) => r.name === 'Curry').tappable).toBe(false);
    expect(b.cards[0].waitingCourse).toEqual({ courseOrder: 2, firesAt: Date.parse('2026-10-07T10:03:00Z') });
  });
  it('rail: lines with no course ride with the active course', () => {
    const wp = [{ courseOrder: 2, status: 'active' }];
    const b = buildBoard([o('a', [it_('Water'), it_('Curry', { courseOrder: 2 })], { status: 'preparing', waveProgress: wp })], { settings: S, railMode: true });
    expect(b.cards[0].rows.every((r) => r.tappable)).toBe(true);
  });
});
```

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/boardModel.test.js` — Expected: FAIL (module missing).

- [ ] **Step 3: Implement `boardModel.js`**

```js
/**
 * Pure model of the unified kitchen board (spec 2026-10-07-unified-kds-design).
 * Order of cards = order of input (the server sends oldest first and the board
 * must not re-sort: a card moving under an air-mouse pointer is how a tap lands
 * on the wrong ticket).
 */
const isVoided = (it) => it?.billAdjustment?.voided === true;
const isDone = (it) => (it.preparedQty || 0) >= (it.quantity || 1);
const KITCHEN = new Set(['received', 'preparing']);

function railInfo(order, railMode, bufferMin) {
  const waves = railMode && order.waveProgress?.length ? order.waveProgress : null;
  if (!waves) return { active: null, waiting: null };
  const active = waves.find((w) => w.status === 'active') || null;
  if (active) return { active, waiting: null };
  const cooked = waves.find((w) => w.status === 'done_cooking');
  const next = waves.find((w) => w.status === 'queued');
  if (cooked && next && cooked.completedAt) {
    return { active: null, waiting: { courseOrder: next.courseOrder, firesAt: Date.parse(cooked.completedAt) + bufferMin * 60000 } };
  }
  return { active: null, waiting: null };
}

export function buildBoard(orders, { settings, station = 'All', railMode = false, autoFireBufferMinutes = 3 } = {}) {
  const s = settings || {};
  const stationSet = new Set();
  const cards = [];
  const ready = [];

  for (const order of orders || []) {
    if (order.status === 'ready') { ready.push(order); continue; }
    if (!KITCHEN.has(order.status)) continue;
    const { active, waiting } = railInfo(order, railMode, autoFireBufferMinutes);
    const rows = [];
    (order.items || []).forEach((it, index) => {
      if (isVoided(it)) return;
      if (it.kdsStation) stationSet.add(it.kdsStation);
      if (station !== 'All' && it.kdsStation !== station) return;
      const inCourse = !active || !it.courseOrder || it.courseOrder === active.courseOrder;
      const done = isDone(it);
      rows.push({
        index, name: it.name, variantLabel: it.variantLabel || '', instructions: it.instructions || '',
        quantity: it.quantity || 1, done, tappable: !done && inCourse && !waiting, station: it.kdsStation || null,
      });
    });
    if (rows.length === 0) continue;
    cards.push({ order, rows, waitingCourse: waiting });
  }

  let batch = [];
  if (s.batchSameItems) {
    const groups = new Map();
    for (const card of cards) {
      for (const row of card.rows) {
        if (!row.tappable) continue;
        const item = card.order.items[row.index];
        const key = `${item.menuItemId || item.name}_${item.variantKey || ''}`;
        if (!groups.has(key)) groups.set(key, { key, name: row.name, variantLabel: row.variantLabel, total: 0, entries: [], orders: new Set() });
        const g = groups.get(key);
        g.total += row.quantity;
        g.orders.add(String(card.order._id));
        g.entries.push({ orderId: card.order._id, itemIndex: row.index, label: card.order.tokenNumber != null ? `#${card.order.tokenNumber}` : card.order.orderNumber });
      }
    }
    batch = [...groups.values()].filter((g) => g.orders.size >= 2).map(({ orders: _o, ...g }) => g);
  }

  return {
    cards, ready, batch,
    stations: s.stationSplit === false ? [] : [...stationSet].sort(),
  };
}
```

(The `now` option in the tests is only used by the component's countdown; `buildBoard` returns `firesAt` — drop `now` from the test call if lint flags it unused, it is harmless as an extra key.)

- [ ] **Step 4: Run** the model test — Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/kds.js client/src/pages/kitchen/unified/
git commit -m "feat(kds): client API and pure board model for the unified board"
```

---

### Task 5: Client — the board

**Files:**
- Create: `client/src/pages/kitchen/unified/useUnifiedKds.js`, `TicketCard.jsx`, `ReadyStrip.jsx`, `BatchStrip.jsx`, `UnifiedBoard.jsx`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx` (before the `if (railMode)` branch)
- Test: `client/src/pages/kitchen/unified/__tests__/UnifiedBoard.test.jsx`

**Interfaces:**
- Consumes: `buildBoard`, `kdsDone`, `kdsDoneMany`, `kdsUndo` (Task 4); `KdsOrderHeadline`, `OrderAge` (existing); `updateStatus` from `useKitchenActions` for the serve step.
- Produces: `<UnifiedBoard orders restaurantId settings railMode autoFireBufferMinutes fetchOrders updateStatus readOnly onReadOnlyTap loading error labels />`.

- [ ] **Step 1: Failing component tests**

```jsx
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
vi.mock('../../../../api/kds.js', () => ({
  kdsDone: vi.fn(() => Promise.resolve({})),
  kdsDoneMany: vi.fn(() => Promise.resolve({ orders: [], failed: [] })),
  kdsUndo: vi.fn(() => Promise.resolve({})),
}));
import { kdsDone, kdsDoneMany, kdsUndo } from '../../../../api/kds.js';
import UnifiedBoard from '../UnifiedBoard.jsx';

const S = { readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false };
const order = (id, items, extra = {}) => ({ _id: id, orderNumber: `ORD-${id}`, tokenNumber: Number(id.replace(/\D/g, '')) || 1, status: 'received',
  createdAt: new Date().toISOString(), orderType: 'counter', items, ...extra });
const line = (name, extra = {}) => ({ name, quantity: 1, preparedQty: 0, menuItemId: name, kdsStation: null, ...extra });
const renderBoard = (props) => render(<UnifiedBoard restaurantId="r1" settings={S} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} {...props} />);

describe('UnifiedBoard', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  it('tapping anywhere on an item row marks that line done', async () => {
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: [0], station: null }));
  });

  it('All done sends all', async () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /all done/i }));
    await waitFor(() => expect(kdsDone).toHaveBeenCalledWith('r1', 'o1', { itemIndexes: 'all', station: null }));
  });

  it('a refused tap shows the error on that card', async () => {
    kdsDone.mockRejectedValueOnce({ response: { data: { error: 'This order has already left the kitchen' } } });
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const card = await screen.findByTestId('kds-card-o1');
    await waitFor(() => expect(card).toHaveTextContent('already left the kitchen'));
  });

  it('Undo is offered for 10 seconds after a tap and calls undo', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    const undo = await screen.findByRole('button', { name: /undo/i });
    fireEvent.click(undo);
    await waitFor(() => expect(kdsUndo).toHaveBeenCalledWith('r1', 'o1', [0]));
  });

  it('Undo disappears after 10 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBoard({ orders: [order('o1', [line('Dosa'), line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    await screen.findByRole('button', { name: /undo/i });
    await act(async () => { vi.advanceTimersByTime(10500); });
    expect(screen.queryByRole('button', { name: /undo/i })).toBeNull();
  });

  it('ready orders sit in the Ready strip; Served only with serveStep', () => {
    const ready = order('o9', [line('Dosa', { preparedQty: 1 })], { status: 'ready', readyAt: new Date().toISOString() });
    const { rerender } = renderBoard({ orders: [ready] });
    expect(screen.getByTestId('kds-ready-strip')).toHaveTextContent('#9');
    expect(screen.queryByRole('button', { name: /served/i })).toBeNull();
    rerender(<UnifiedBoard restaurantId="r1" settings={{ ...S, serveStep: true }} fetchOrders={vi.fn()} updateStatus={vi.fn()} labels={{}} orders={[ready]} />);
    expect(screen.getByRole('button', { name: /served/i })).toBeInTheDocument();
  });

  it('batch strip ticks each order\'s own line in one request', async () => {
    renderBoard({ settings: { ...S, batchSameItems: true }, orders: [order('o1', [line('Chai')]), order('o2', [line('Chai')])] });
    fireEvent.click(screen.getByRole('button', { name: /make together.*chai/i }));
    await waitFor(() => expect(kdsDoneMany).toHaveBeenCalledWith('r1', [{ orderId: 'o1', itemIndex: 0 }, { orderId: 'o2', itemIndex: 0 }], null));
  });

  it('read-only (offline hub) taps call onReadOnlyTap and never the API', () => {
    const onReadOnlyTap = vi.fn();
    renderBoard({ orders: [order('o1', [line('Dosa')])], readOnly: true, onReadOnlyTap });
    fireEvent.click(screen.getByRole('button', { name: /Dosa/ }));
    expect(onReadOnlyTap).toHaveBeenCalled();
    expect(kdsDone).not.toHaveBeenCalled();
  });

  it('every control is at least 56px tall (pointer / remote friendly)', () => {
    renderBoard({ orders: [order('o1', [line('Dosa')])] });
    for (const b of screen.getAllByRole('button')) expect(b.className).toMatch(/min-h-\[56px\]/);
  });
});
```

Run: `cd client && npx vitest run src/pages/kitchen/unified/__tests__/UnifiedBoard.test.jsx` — Expected: FAIL.

- [ ] **Step 2: `useUnifiedKds.js`**

```js
import { useCallback, useEffect, useRef, useState } from 'react';
import { kdsDone, kdsDoneMany, kdsUndo } from '../../../api/kds.js';

export const UNDO_MS = 10000;
const messageOf = (err, fallback) => err?.response?.data?.error || err?.message || fallback;

/**
 * Taps for the unified board. State is per card so an error or an Undo shows on
 * the ticket that was tapped — a banner at the top of a scrolled TV page is
 * invisible, which is how Benne Podi's taps looked dead.
 */
export default function useUnifiedKds({ restaurantId, fetchOrders, station }) {
  const [pending, setPending] = useState({});   // orderId -> true
  const [errors, setErrors] = useState({});     // orderId -> message
  const [undo, setUndo] = useState({});         // orderId -> itemIndexes[]
  const timers = useRef({});
  useEffect(() => () => Object.values(timers.current).forEach(clearTimeout), []);

  const setFor = (setter, id, value) => setter((m) => {
    const next = { ...m };
    if (value === undefined) delete next[id]; else next[id] = value;
    return next;
  });

  const offerUndo = useCallback((orderId, itemIndexes) => {
    clearTimeout(timers.current[orderId]);
    setFor(setUndo, orderId, itemIndexes);
    timers.current[orderId] = setTimeout(() => setFor(setUndo, orderId, undefined), UNDO_MS);
  }, []);

  const done = useCallback(async (order, itemIndexes) => {
    const id = order._id;
    setFor(setErrors, id, undefined);
    setFor(setPending, id, true);
    try {
      await kdsDone(restaurantId, id, { itemIndexes, station: station === 'All' ? null : station });
      const touched = itemIndexes === 'all'
        ? order.items.map((it, i) => ((it.preparedQty || 0) < (it.quantity || 1) && it.billAdjustment?.voided !== true ? i : null)).filter((i) => i != null)
        : itemIndexes;
      offerUndo(id, touched);
      await fetchOrders();
    } catch (err) {
      setFor(setErrors, id, messageOf(err, 'Could not mark done — try again'));
    } finally {
      setFor(setPending, id, undefined);
    }
  }, [restaurantId, fetchOrders, station, offerUndo]);

  const undoTap = useCallback(async (orderId) => {
    const itemIndexes = undo[orderId];
    if (!itemIndexes) return;
    clearTimeout(timers.current[orderId]);
    setFor(setUndo, orderId, undefined);
    try {
      await kdsUndo(restaurantId, orderId, itemIndexes);
      await fetchOrders();
    } catch (err) {
      setFor(setErrors, orderId, messageOf(err, 'Could not undo'));
    }
  }, [restaurantId, fetchOrders, undo]);

  const doneMany = useCallback(async (entries) => {
    try {
      const res = await kdsDoneMany(restaurantId, entries.map(({ orderId, itemIndex }) => ({ orderId, itemIndex })), station === 'All' ? null : station);
      for (const f of res?.failed || []) setFor(setErrors, f.orderId, f.error);
      await fetchOrders();
    } catch (err) {
      for (const e of entries) setFor(setErrors, e.orderId, messageOf(err, 'Could not mark done — try again'));
    }
  }, [restaurantId, fetchOrders, station]);

  return { pending, errors, undo, done, undoTap, doneMany };
}
```

- [ ] **Step 3: Components**

`TicketCard.jsx`:

```jsx
import KdsOrderHeadline from '../components/KdsOrderHeadline.jsx';
import OrderAge from '../components/OrderAge.jsx';
import CourseCountdown from './CourseCountdown.jsx';

const BTN = 'min-h-[56px] w-full rounded-lg text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400';
const TYPE = { dine_in: 'Dine-in', counter: 'Counter', delivery: 'Delivery' };

export default function TicketCard({ card, pending, error, undoable, onTapRow, onAllDone, onUndo }) {
  const { order, rows, waitingCourse } = card;
  const anyTappable = rows.some((r) => r.tappable);
  return (
    <div data-testid={`kds-card-${order._id}`} className="flex flex-col rounded-xl border-2 border-gray-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-start justify-between gap-2">
        <KdsOrderHeadline order={order} primaryClassName="font-mono text-2xl font-bold text-gray-900" />
        <div className="text-right text-sm text-gray-600">
          <div>{order.isTakeaway ? 'Takeaway' : (TYPE[order.orderType] || '')}{order.orderType === 'dine_in' && order.tableNumber ? ` · Table ${order.tableNumber}` : ''}</div>
          <OrderAge createdAt={order.createdAt} />
        </div>
      </div>
      <ul className="flex-1 space-y-1">
        {rows.map((r) => (
          <li key={r.index}>
            <button
              type="button"
              disabled={!r.tappable || pending}
              onClick={() => onTapRow(r.index)}
              className={`${BTN} flex items-center justify-between gap-3 px-3 py-2 text-lg ${r.done ? 'bg-gray-50 text-gray-400 line-through' : r.tappable ? 'bg-gray-100 hover:bg-green-100 active:bg-green-200' : 'bg-gray-50 text-gray-400'}`}
            >
              <span className="min-w-0">
                <span className="font-bold">{r.quantity}×</span> {r.name}
                {r.variantLabel && <span className="font-bold text-primary-700"> {r.variantLabel}</span>}
                {r.instructions && <span className="block text-sm font-normal text-amber-700 no-underline">{r.instructions}</span>}
              </span>
              {r.done && (
                <svg aria-hidden="true" viewBox="0 0 20 20" className="h-6 w-6 shrink-0 text-green-600" fill="currentColor"><path d="M7.6 13.2 4.4 10l-1.4 1.4 4.6 4.6 9.4-9.4L15.6 5.2z" /></svg>
              )}
            </button>
          </li>
        ))}
      </ul>
      {waitingCourse && <CourseCountdown firesAt={waitingCourse.firesAt} />}
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        {anyTappable && (
          <button type="button" disabled={pending} onClick={onAllDone}
            className={`${BTN} flex-1 bg-green-600 text-center text-lg font-bold text-white hover:bg-green-700 disabled:opacity-60`}>
            {pending ? 'Saving…' : 'All done'}
          </button>
        )}
        {undoable && (
          <button type="button" onClick={onUndo}
            className={`${BTN} w-auto shrink-0 border-2 border-gray-300 bg-white px-4 text-center font-semibold text-gray-700`}>
            Undo
          </button>
        )}
      </div>
    </div>
  );
}
```

`CourseCountdown.jsx` (same folder):

```jsx
import { useEffect, useState } from 'react';

export default function CourseCountdown({ firesAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil((firesAt - now) / 1000));
  const text = left > 0 ? `Next course in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Next course firing…';
  return <p className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800">{text}</p>;
}
```

`ReadyStrip.jsx`:

```jsx
import KdsOrderHeadline from '../components/KdsOrderHeadline.jsx';

export default function ReadyStrip({ orders, serveStep, onServed }) {
  if (!orders.length) return null;
  return (
    <section data-testid="kds-ready-strip" className="mb-4 rounded-xl border-2 border-green-300 bg-green-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-green-800">Ready ({orders.length})</h2>
      <div className="flex flex-wrap gap-2">
        {orders.map((o) => (
          <div key={o._id} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 shadow-sm">
            <KdsOrderHeadline order={o} primaryClassName="font-mono text-xl font-bold text-green-800" />
            {serveStep && (
              <button type="button" onClick={() => onServed(o)}
                className="min-h-[56px] rounded-lg bg-green-600 px-4 font-bold text-white focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400">
                Served
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
```

`BatchStrip.jsx`:

```jsx
export default function BatchStrip({ rows, onMake }) {
  if (!rows.length) return null;
  return (
    <section className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-amber-800">Make together</h2>
      <div className="flex flex-wrap gap-2">
        {rows.map((b) => (
          <button key={b.key} type="button" aria-label={`Make together ${b.name} ×${b.total}`} onClick={() => onMake(b.entries)}
            className="min-h-[56px] rounded-lg bg-white px-4 text-left shadow-sm hover:bg-amber-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400">
            <span className="text-lg font-bold">{b.name}{b.variantLabel ? ` ${b.variantLabel}` : ''} ×{b.total}</span>
            <span className="block text-xs text-gray-600">{b.entries.map((e) => e.label).join(', ')}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
```

`UnifiedBoard.jsx`:

```jsx
import { useMemo, useState } from 'react';
import Alert from '../../../components/ui/Alert.jsx';
import { buildBoard } from './boardModel.js';
import useUnifiedKds from './useUnifiedKds.js';
import TicketCard from './TicketCard.jsx';
import ReadyStrip from './ReadyStrip.jsx';
import BatchStrip from './BatchStrip.jsx';

export default function UnifiedBoard({
  orders, restaurantId, settings, railMode = false, autoFireBufferMinutes = 3,
  fetchOrders, updateStatus, readOnly = false, onReadOnlyTap, loading, error,
}) {
  const [station, setStation] = useState('All');
  const board = useMemo(
    () => buildBoard(orders, { settings, station, railMode, autoFireBufferMinutes }),
    [orders, settings, station, railMode, autoFireBufferMinutes],
  );
  const kds = useUnifiedKds({ restaurantId, fetchOrders, station });
  const guard = (fn) => (...args) => (readOnly ? onReadOnlyTap?.() : fn(...args));

  return (
    <div className="p-3">
      {error && <Alert variant="error" className="mb-3">{error}</Alert>}
      {board.stations.length > 0 && (
        <div className="mb-3 flex gap-2" role="tablist">
          {['All', ...board.stations].map((s) => (
            <button key={s} type="button" role="tab" aria-selected={station === s} onClick={() => setStation(s)}
              className={`min-h-[56px] rounded-lg px-5 font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 ${station === s ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-800'}`}>
              {s}
            </button>
          ))}
        </div>
      )}
      <ReadyStrip orders={board.ready} serveStep={settings?.serveStep === true}
        onServed={guard((o) => updateStatus(o._id, 'served', o.version))} />
      <BatchStrip rows={board.batch} onMake={guard((entries) => kds.doneMany(entries))} />
      {!loading && board.cards.length === 0 && (
        <p className="py-16 text-center text-lg text-gray-400">Nothing to make</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {board.cards.map((card) => (
          <TicketCard
            key={card.order._id}
            card={card}
            pending={!!kds.pending[card.order._id]}
            error={kds.errors[card.order._id]}
            undoable={!!kds.undo[card.order._id]}
            onTapRow={guard((index) => kds.done(card.order, [index]))}
            onAllDone={guard(() => kds.done(card.order, 'all'))}
            onUndo={guard(() => kds.undoTap(card.order._id))}
          />
        ))}
      </div>
    </div>
  );
}
```

Note: the "Undo" control for an order that just became Ready lives on a card that has moved to the Ready strip — render an Undo button in `ReadyStrip` too when `kds.undo[o._id]` is set (pass `undo` and `onUndo` props; the test "Undo is offered…" uses a two-line order so the card stays). Add that prop pair to `ReadyStrip` (`undoable={(id) => !!kds.undo[id]}`, `onUndo={guard((id) => kds.undoTap(id))}`) with a 56px "Undo" button beside the headline.

- [ ] **Step 4: Wire into `KitchenDisplay.jsx`** — import `UnifiedBoard`, compute `const unified = restaurant?.flags?.unifiedKds === true;` beside `railMode`, and insert before `// Rail mode`:

```jsx
  // Unified board (flags.unifiedKds) — one board for every store; replaces the
  // rail / cafe / plain boards below for flagged outlets only.
  if (unified) {
    return (
      <>
        <PullIndicator state={pull.state} distance={pull.distance} />
        <UnifiedBoard
          orders={orders} restaurantId={restaurantId}
          settings={{ readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false, ...(kitchenSettings?.kds || {}) }}
          railMode={railMode} autoFireBufferMinutes={kitchenSettings?.autoFireBufferMinutes ?? 3}
          fetchOrders={fetchOrders} updateStatus={updateStatus}
          readOnly={hubMode} onReadOnlyTap={hubActionBlocked}
          loading={loading} error={error} labels={labels}
        />
        {ringOverlay}
        {availabilityToastEl}
      </>
    );
  }
```

Also: `useKitchenOrders` is passed `activeStation` — keep `activeStation` at `'All'` for the unified board (it never changes it), so no `station` param is sent. Add a test to `client/src/pages/kitchen/__tests__/` (copy the setup from `kitchenDisplayOff.test.jsx`) asserting a restaurant with `flags.unifiedKds: true` renders `kds-ready-strip`/"Nothing to make" and not the Cafe "MAKE NOW" heading, and that with the flag off the cafe board still renders.

- [ ] **Step 5: Run** `cd client && npx vitest run src/pages/kitchen/` — Expected: all PASS (old board tests untouched).

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/kitchen/
git commit -m "feat(kds): unified board — ticket cards, ready strip, batch strip, undo, TV-sized targets"
```

---

### Task 6: Client — one "Kitchen display" settings page

**Files:**
- Create: `client/src/pages/owner/settings/sections/KitchenDisplaySection.jsx`
- Modify: `client/src/pages/owner/settings/settingsCategories.jsx` (add section after `kitchen-extras`), `client/src/pages/owner/settings/sections/KitchenAbsorbedSection.jsx` (hide the Smart KOT Rail toggle + buffer input when `restaurant.flags.unifiedKds` — they move here)
- Test: `client/src/pages/owner/settings/__tests__/kitchenDisplaySection.test.jsx`

**Interfaces:**
- Consumes: the settings save path `KitchenAbsorbedSection` already uses (read it first: it PATCHes `/restaurants/me` with `{ settings: { kitchen: {...} } }` — use the same helper/call).
- Produces: `<KitchenDisplaySection restaurant refetch notify />`.

- [ ] **Step 1: Failing tests**

```jsx
// mock the same API module KitchenAbsorbedSection uses for saving (check its import) as `saveMock`
it('shows every KDS setting with current values', () => { /* mode on, readyClearMinutes 3, batch off, rail off, serve off */ });
it('turning batching on saves settings.kitchen.kds.batchSameItems only', async () => { /* expect saveMock called with { settings: { kitchen: { kds: { batchSameItems: true } } } } */ });
it('rail toggle saves railModeEnabled and shows the gap input when on', async () => {});
it('Split by station is hidden when the store has no stations', () => {});
it('ready minutes outside 1–60 is not sent and shows a message', async () => {});
it('KDS off saves mode kot_only', async () => {});
```

Write each with concrete `render` + `fireEvent` + `expect(saveMock).toHaveBeenCalledWith(...)`, following `kitchenModeToggle.test.jsx` in the same folder for setup.

Run: `cd client && npx vitest run src/pages/owner/settings/__tests__/kitchenDisplaySection.test.jsx` — Expected: FAIL.

- [ ] **Step 2: Implement** — one card, rows of label + short explanation + switch (reuse the toggle component `KitchenAbsorbedSection` uses), in this order and copy:

| Row | Explanation shown |
|---|---|
| Kitchen display | "Show orders on the kitchen screen. Off = print KOTs only." |
| Ready disappears after [n] min | "Finished orders leave the Ready strip after this long, or as soon as they're collected." (hidden when Serve step is on) |
| Batch same items | "Show a 'Make together' strip when several orders have the same item. Each order keeps its own card." |
| Course rail | "Send courses to the kitchen one after another (starters, then mains)." + "Gap between courses [n] min" when on |
| Split by station | "A tab per kitchen station; each station ticks its own items." (only when `settings.kitchen.stations.length > 0`) |
| Serve step | "Kitchen taps Served on each ready order instead of it clearing by itself." |

Each change saves immediately (same pattern as `KitchenAbsorbedSection`), then `refetch()` and `notify('success', 'Saved')`; on failure `notify('error', message)` and the switch returns to its stored value.

Register in `settingsCategories.jsx` after `kitchen-extras`:

```jsx
      {
        // The ONE place every kitchen-screen behaviour lives (spec 2026-10-07-unified-kds).
        // Gated like every new section: flags.unifiedKds, Sip & Kush first.
        id: 'kitchen-display',
        label: 'Kitchen display',
        gate: (r) => r?.flags?.unifiedKds === true,
        render: ({ restaurant, refetch, notify }) => (
          <KitchenDisplaySection restaurant={restaurant} refetch={refetch} notify={notify} />
        ),
      },
```

In `KitchenAbsorbedSection.jsx`, wrap the Smart KOT Rail toggle and the auto-fire buffer input in `{restaurant?.flags?.unifiedKds !== true && (...)}` with a one-line comment that they moved to Kitchen display; add a test case to the existing `absorbed.sections.test.jsx` that they are absent when the flag is on.

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/settings/__tests__/` — Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/settings/
git commit -m "feat(kds): Kitchen display settings page — every board option in one place"
```

---

### Task 7: Docs + rollout notes

**Files:**
- Modify: `CLAUDE.md` (new subsection "Unified KDS" after "Cash envelope")

- [ ] **Step 1: Add the section**

```markdown
### Unified KDS

Spec: `docs/superpowers/specs/2026-10-07-unified-kds-design.md`. Behind `Restaurant.flags.unifiedKds` (default off) — with it off, the rail / cafe / plain boards and their routes are unchanged.

- One board (`client/src/pages/kitchen/unified/`): a card per order, oldest first and NEVER re-sorted (cards moving under an air-mouse pointer is how taps land on the wrong ticket); a tap on an item row marks it done; all live lines done → `ready` + `readyAt`; ready orders leave the board after `settings.kitchen.kds.readyClearMinutes` (server-side, `services/kds/kdsBoard.js`) unless `serveStep`.
- Taps: `POST /:rid/orders/:orderId/kds/done|undo`, `POST /:rid/orders/kds/done-many` — `kdsScreenOr(requireOrdersOps)`, the same rule for every role and a paired screen. Rules are pure in `services/kds/kdsDone.js`; the controller writes conditionally on the read `updatedAt` and retries, so concurrent taps never lose a tick. Becoming ready runs the same side effects as `updateOrderStatus` (audit, Dyno code 3, `order:ready`, push).
- Options in `settings.kitchen.kds` (`batchSameItems`, `stationSplit`, `serveStep`, `readyClearMinutes`) plus the existing `railModeEnabled`/`autoFireBufferMinutes`, all on Settings → Kitchen & printing → Kitchen display. `batchSameItems` is deliberately not the old `batchItems` (stored `true` on most stores).
- Undo is refused once an order is served/delivered/cancelled/out for delivery, on an aggregator order already reported ready, and on a rail course the cron already fired past.
- Every control on the board is ≥ 56 px and a real `<button>`; errors show on the tapped card. No `window.prompt` on the board.
- Rollout by exact `_id` (set-store-flag.js matches by substring): Sip & Kush test → Benne Podi (both) → K-Town (rail) → all. Old boards are removed in a later change once every store is moved.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(kds): CLAUDE.md notes for the unified board"
```

---

## Self-review notes (done while writing)

- Spec coverage: §2.1 board → Tasks 4–5; ready clear → Tasks 1, 3; undo → Tasks 1, 2, 5; never a dead button → Tasks 2, 5; §2.2 options → batch (4, 5), rail (1, 4, 5), station (1, 3, 4, 5), serve step (1, 5); §2.3 settings → Tasks 1, 6; §2.4 routes/auth/concurrency/bootstrap → Tasks 1–3; §2.5 flag, hub read-only → Tasks 1, 5; docs → Task 7. Kitchen **Reject** is not on the unified board (spec silent; the old boards' Reject uses `window.prompt`, which a TV cannot answer) — a follow-up adds an inline reject with preset reasons.
- Additions beyond the spec, from the Benne Podi video (air-mouse pointer, tiny ✓ never registered, board jumping): 56 px targets, full-row tap, stable oldest-first order, errors on the card. These are in Global Constraints and tested in Task 5.
