# Chotu K1 — Per-chef Work Queue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-chef ordered work queue (one in-progress ticket, the rest waiting in punch order) that is filled from punched orders and drained by "ho gaya" and by order status changes. It ships dark behind `posVoiceKitchenQueue`.

**Architecture:** A new `ChefQueueEntry` collection holds one row per order + station. The rules live in a pure module, `services/kitchen/chefQueue.js`, which works over an injected store (the same split as `dialogMachine` / `dialogStore`). `chefQueueStore.js` is the Mongo store, and the Mongo partial unique index guarantees a chef has at most one in-progress entry. Entries are added in `onOrderPunched`, using the chef `onTicket` asked. They are closed in `applyStatusWrite` (one station) and in a new `order:updated` hook in `emitToBoards` (the whole order). A read-only `GET /orders/kitchen/queues` exposes the result.

**Tech Stack:** Node 20 ESM, Express, Mongoose, `node:test` + `mongodb-memory-server` + `supertest`.

**Spec:** `docs/superpowers/specs/2026-10-15-chotu-k1-chef-queue-design.md`

**Working dir:** `~/Desktop/restrobomb-chotu-k1` (branch `feat/chotu-k1-chef-queue`, base `voice-engine`). Run every test command from `server/`.

## Global Constraints

- Flag: `Restaurant.flags.posVoiceKitchenQueue`, Boolean, default `false`. Entries are written only when `posVoiceSpine` **and** `posVoiceKitchenQueue` are both `true`. Closing is never flag-checked.
- `pickChef`, `onTicket`, and the binary "ho gaya" → order `ready` path must behave **exactly** as before. No changes to `kitchenConsumer.js`.
- Every queue write fails soft (catch + `console.error('[chef-queue] …')`). Nothing throws into the punch path or the "ho gaya" path.
- In progress means head of queue: at most one `in_progress` entry per `(restaurantId, chefId)`, enforced by a partial unique index.
- Entry states: `waiting | in_progress | done | cancelled`.
- Order status → outcome: `ready | served | delivered` → `done`; `cancelled | rejected` → `cancelled`; anything else → none.
- TTL: 3 days on `enqueuedAt`.
- The endpoint is **not** wrapped in `kdsScreenOr`.
- No push and no PR without an explicit yes from Swati. Commits stay local.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **KDS taps Ready in the milliseconds between punch and enqueue.** `closeOrder` runs first and finds nothing, then the enqueue leaves a stale `waiting` row forever. Expected: the entry ends up closed. Pinned in Task 4 (`settleIfAlreadyClosed`).
2. **One chef staffed on two stations, with one order touching both.** Expected: one in-progress entry across both stations, not one per station. Pinned in Task 2.
3. **`order:updated` payloads that are not orders.** Table merge/transfer emits `{ sessionId, type: 'merge' }` with no `_id` or `status`. Expected: ignored, with no query and no throw. Pinned in Task 5.
4. **Non-ObjectId or missing ids reaching the store** (e.g. `{ _id: 'o1' }` in an existing rooms test). Expected: soft no-op, never an unhandled rejection. Pinned in Task 3 (store) and Task 5 (hook).
5. **The same ticket announced twice with a different free chef the second time** (`pickChef` re-runs on re-announce). Expected: the first chef keeps it, matching `OpenQuestion`'s `$setOnInsert`. Pinned in Task 3.

---

### Task 1: The flag

**Files:**
- Modify: `server/src/models/Restaurant.js` (in `flags`, directly after `posVoiceServerDraft`, ~line 1245)
- Modify: `server/src/controllers/superadmin.controller.js:223` (`FLAG_WHITELIST`)
- Test: `server/src/controllers/posVoiceKitchenQueueFlag.test.js` (new)

**Interfaces:**
- Produces: `restaurant.flags.posVoiceKitchenQueue: boolean`, which superadmin can toggle via `PATCH /superadmin/restaurants/:id { flags: { posVoiceKitchenQueue } }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/posVoiceKitchenQueueFlag.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// K1 (#174): the per-chef queue ships dark. Superadmin switches it on per store.
describe('posVoiceKitchenQueue flag', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('defaults to off', async () => {
    const r = await Restaurant.create({ name: 'X', owner: { name: 'O', email: 'kq1@b.c', phone: '1', passwordHash: 'h' }, segment: 'restro' });
    assert.equal(r.flags.posVoiceKitchenQueue, false);
  });

  test('persists when set — strict mode drops undeclared paths silently', async () => {
    const r = await Restaurant.create({ name: 'Y', owner: { name: 'O', email: 'kq2@b.c', phone: '2', passwordHash: 'h' }, segment: 'restro' });
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.posVoiceKitchenQueue': true } });
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceKitchenQueue, true);
  });

  test('superadmin can switch it on', async () => {
    const { updateRestaurant } = await import('./superadmin.controller.js');
    const r = await Restaurant.create({ name: 'Z', owner: { name: 'O', email: 'kq3@b.c', phone: '9', passwordHash: 'h' }, segment: 'restro' });
    let body = null;
    const req = { params: { id: r._id.toString() }, body: { flags: { posVoiceKitchenQueue: true } }, user: { role: 'root' } };
    const res = { status() { return this; }, json(b) { body = b; return this; } };
    await updateRestaurant(req, res, (e) => { if (e) throw e; });
    assert.ok(body);
    assert.equal((await Restaurant.findById(r._id).lean()).flags.posVoiceKitchenQueue, true);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test src/controllers/posVoiceKitchenQueueFlag.test.js`
Expected: FAIL. `undefined !== false` on the first test.

- [ ] **Step 3: Implement**

In `Restaurant.js`, directly after the `posVoiceServerDraft: { type: Boolean, default: false },` line:

```js
      /**
       * Chotu K1 (#174): keep a per-chef work queue — what each chef is cooking
       * now and what is waiting behind it — filled from punched orders. Needs
       * posVoiceSpine too (the spine picks the chef). OFF everywhere; nothing on
       * the launch path reads it.
       */
      posVoiceKitchenQueue: { type: Boolean, default: false },
```

In `superadmin.controller.js:223`, append `'posVoiceKitchenQueue'` to `FLAG_WHITELIST` (after `'posVoiceServerDraft'`).

- [ ] **Step 4: Run it and confirm it passes**

Run: `node --test src/controllers/posVoiceKitchenQueueFlag.test.js`
Expected: PASS, 3/3.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/superadmin.controller.js server/src/controllers/posVoiceKitchenQueueFlag.test.js
git commit -m "feat(chotu): posVoiceKitchenQueue flag, off everywhere (K1, #174)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Queue rules (pure)

**Files:**
- Create: `server/src/services/kitchen/chefQueue.js`
- Create: `server/src/services/kitchen/__tests__/memoryChefQueueStore.js` (test helper; not a `.test.js`, so the runner does not pick it up as a suite)
- Test: `server/src/services/kitchen/__tests__/chefQueue.test.js`

**Interfaces:**
- Produces, from `chefQueue.js`:
  - `outcomeForStatus(status: string): 'done' | 'cancelled' | null`
  - `createChefQueue({ store, now?, log? })` → `{ enqueue, promote, closeStation, closeOrder, queueFor, queuesFor }`
    - `enqueue({ restaurantId, chefId, orderId, stationName, items, label }) → Promise<boolean>` (true if inserted; soft)
    - `promote(restaurantId, chefId) → Promise<string|null>` (id moved up; soft)
    - `closeStation({ orderId, stationName }, outcome) → Promise<boolean>` (soft)
    - `closeOrder({ orderId }, outcome) → Promise<number>` (count closed; soft)
    - `queueFor(restaurantId, chefId) → Promise<{ chefId, inProgress: View|null, waiting: View[] }>` (throws)
    - `queuesFor(restaurantId, chefId?) → Promise<Array<{ chefId, inProgress, waiting }>>` (throws)
    - `View = { id, orderId, stationName, label, items: [{name, qty}], enqueuedAt: Date, startedAt: Date|null }`
- **Store interface** (implemented in memory here and in Mongo in Task 3). Every id is a string.
  - `insertWaiting(entry) → Promise<boolean>`: false if `(restaurantId, orderId, stationName)` already exists
  - `findInProgress(restaurantId, chefId) → Promise<Entry|null>`
  - `findFirstWaiting(restaurantId, chefId) → Promise<Entry|null>` (lowest `seq`, then insertion order)
  - `markInProgress(id, startedAt: Date) → Promise<'ok'|'taken'|'gone'>`: `taken` if the chef already has an in-progress entry, `gone` if the entry is no longer `waiting`
  - `closeOne({ orderId, stationName }, outcome, closedAt) → Promise<Entry|null>` (only closes open entries)
  - `closeAllForOrder(orderId, outcome, closedAt) → Promise<Array<{ restaurantId, chefId }>>`
  - `listOpen(restaurantId, chefId|null) → Promise<Entry[]>` sorted by `seq`, then insertion order
  - `Entry = { id, restaurantId, chefId, orderId, stationName, items, label, state, seq, enqueuedAt, startedAt, closedAt }`

- [ ] **Step 1: Write the in-memory store helper**

```js
// server/src/services/kitchen/__tests__/memoryChefQueueStore.js
/**
 * Array-backed store with the same contract as chefQueueStore.js, including the
 * two unique rules Mongo enforces: one row per order+station, one in_progress
 * per chef. `beforeMark` lets a test slip a competing write in between a read
 * and a write, to exercise the race.
 */
export function createMemoryChefQueueStore({ beforeMark = async () => {} } = {}) {
  const rows = [];
  let n = 0;
  const OPEN = new Set(['waiting', 'in_progress']);
  const copy = (r) => (r ? { ...r, items: r.items.map((i) => ({ ...i })) } : null);
  const bySeq = (a, b) => a.seq - b.seq || a._n - b._n;

  return {
    rows,
    async insertWaiting(e) {
      if (rows.some((r) => r.restaurantId === e.restaurantId && r.orderId === e.orderId && r.stationName === e.stationName)) return false;
      rows.push({ ...e, id: `q${++n}`, _n: n, state: 'waiting', startedAt: null, closedAt: null });
      return true;
    },
    async findInProgress(restaurantId, chefId) {
      return copy(rows.find((r) => r.restaurantId === restaurantId && r.chefId === chefId && r.state === 'in_progress'));
    },
    async findFirstWaiting(restaurantId, chefId) {
      return copy(rows.filter((r) => r.restaurantId === restaurantId && r.chefId === chefId && r.state === 'waiting').sort(bySeq)[0]);
    },
    async markInProgress(id, startedAt) {
      await beforeMark(id);
      const row = rows.find((r) => r.id === id);
      if (!row || row.state !== 'waiting') return 'gone';
      if (rows.some((r) => r.restaurantId === row.restaurantId && r.chefId === row.chefId && r.state === 'in_progress')) return 'taken';
      row.state = 'in_progress';
      row.startedAt = startedAt;
      return 'ok';
    },
    async closeOne({ orderId, stationName }, outcome, closedAt) {
      const row = rows.find((r) => r.orderId === orderId && r.stationName === stationName && OPEN.has(r.state));
      if (!row) return null;
      row.state = outcome;
      row.closedAt = closedAt;
      return copy(row);
    },
    async closeAllForOrder(orderId, outcome, closedAt) {
      const open = rows.filter((r) => r.orderId === orderId && OPEN.has(r.state));
      for (const r of open) { r.state = outcome; r.closedAt = closedAt; }
      return open.map((r) => ({ restaurantId: r.restaurantId, chefId: r.chefId }));
    },
    async listOpen(restaurantId, chefId = null) {
      return rows
        .filter((r) => r.restaurantId === restaurantId && OPEN.has(r.state) && (!chefId || r.chefId === chefId))
        .sort(bySeq)
        .map(copy);
    },
  };
}
```

- [ ] **Step 2: Write the failing tests**

```js
// server/src/services/kitchen/__tests__/chefQueue.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChefQueue, outcomeForStatus } from '../chefQueue.js';
import { createMemoryChefQueueStore } from './memoryChefQueueStore.js';

function harness(storeOpts) {
  let t = 1_000;
  const store = createMemoryChefQueueStore(storeOpts);
  const errors = [];
  const queue = createChefQueue({
    store,
    now: () => (t += 1000),
    log: { error: (...a) => errors.push(a.join(' ')) },
  });
  return { store, queue, errors };
}

const ticket = (orderId, stationName = 'Tandoor', chefId = 'c1', extra = {}) => ({
  restaurantId: 'r1', chefId, orderId, stationName,
  items: [{ name: 'Naan', qty: 2 }], label: `Table ${orderId}`, ...extra,
});

const ids = (views) => views.map((v) => v.orderId);

describe('chef queue', () => {
  it('the first ticket is in progress, later ones wait in punch order', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.enqueue(ticket('o3'));
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o1');
    assert.ok(q.inProgress.startedAt instanceof Date);
    assert.deepEqual(ids(q.waiting), ['o2', 'o3']);
    assert.equal(q.waiting[0].startedAt, null);
    assert.deepEqual(q.inProgress.items, [{ name: 'Naan', qty: 2 }]);
    assert.equal(q.inProgress.label, 'Table o1');
  });

  it('closing the in-progress ticket moves the next one up', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), true);
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o2');
    assert.deepEqual(q.waiting, []);
  });

  it('closing a waiting ticket leaves the in-progress one alone', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.closeStation({ orderId: 'o2', stationName: 'Tandoor' }, 'cancelled');
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o1');
    assert.deepEqual(q.waiting, []);
  });

  it('closing one station does not touch the same order at another station', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Desserts', 'c2'));
    await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done');
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress, null);
    assert.equal((await queue.queueFor('r1', 'c2')).inProgress.orderId, 'o1');
  });

  it('closing an order closes every station and moves each chef up', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Desserts', 'c2'));
    await queue.enqueue(ticket('o2', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o3', 'Desserts', 'c2'));
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 2);
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress.orderId, 'o2');
    assert.equal((await queue.queueFor('r1', 'c2')).inProgress.orderId, 'o3');
  });

  it('a cancelled order is cancelled, not done', async () => {
    const { queue, store } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.closeOrder({ orderId: 'o1' }, 'cancelled');
    assert.equal(store.rows[0].state, 'cancelled');
    assert.ok(store.rows[0].closedAt instanceof Date);
  });

  it('one chef on two stations has ONE thing in progress, not one per station', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Grill', 'c1'));
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.stationName, 'Tandoor');
    assert.deepEqual(q.waiting.map((w) => w.stationName), ['Grill']);
  });

  it('a ticket announced twice is queued once, and the first chef keeps it', async () => {
    const { queue, store } = harness();
    assert.equal(await queue.enqueue(ticket('o1', 'Tandoor', 'c1')), true);
    assert.equal(await queue.enqueue(ticket('o1', 'Tandoor', 'c2')), false);
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0].chefId, 'c1');
  });

  it('two promotions racing for the same chef leave exactly one in progress', async () => {
    const { queue, store } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.enqueue(ticket('o3'));
    // Close o1 behind the queue's back so both promotions see an empty slot.
    store.rows[0].state = 'done';
    await Promise.all([queue.promote('r1', 'c1'), queue.promote('r1', 'c1')]);
    assert.equal(store.rows.filter((r) => r.state === 'in_progress').length, 1);
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress.orderId, 'o2');
  });

  it('losing the race to the unique rule is quiet, not an error', async () => {
    let armed = false;
    const { queue, store, errors } = harness({
      beforeMark: async () => {
        // Another close promotes o3 between our read and our write. Armed only
        // after setup, so the enqueues below promote normally.
        if (armed) { armed = false; store.rows[2].state = 'in_progress'; }
      },
    });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.enqueue(ticket('o3'));
    store.rows[0].state = 'done';
    armed = true;
    assert.equal(await queue.promote('r1', 'c1'), null);
    assert.equal(store.rows.filter((r) => r.state === 'in_progress').length, 1);
    assert.deepEqual(errors, []);
  });

  it('a store failure never throws out of a write', async () => {
    const { queue, store, errors } = harness();
    store.insertWaiting = async () => { throw new Error('mongo down'); };
    store.closeOne = async () => { throw new Error('mongo down'); };
    store.closeAllForOrder = async () => { throw new Error('mongo down'); };
    assert.equal(await queue.enqueue(ticket('o1')), false);
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), false);
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 0);
    assert.equal(errors.length, 3);
  });

  it('a ticket missing a chef, order or station is not queued', async () => {
    const { queue, store } = harness();
    assert.equal(await queue.enqueue(ticket('o1', 'Tandoor', null)), false);
    assert.equal(await queue.enqueue(ticket(null)), false);
    assert.equal(await queue.enqueue(ticket('o1', '')), false);
    assert.equal(store.rows.length, 0);
  });

  it('closing with an unknown outcome is refused', async () => {
    const { queue, store } = harness();
    await queue.enqueue(ticket('o1'));
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'preparing'), 0);
    assert.equal(store.rows[0].state, 'in_progress');
  });

  it('queuesFor lists every chef with open work, optionally narrowed to one', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o2', 'Desserts', 'c2'));
    await queue.enqueue(ticket('o3', 'Tandoor', 'c1'));
    const all = await queue.queuesFor('r1');
    assert.deepEqual(all.map((c) => c.chefId), ['c1', 'c2']);
    assert.deepEqual(ids(all[0].waiting), ['o3']);
    const one = await queue.queuesFor('r1', 'c2');
    assert.deepEqual(one.map((c) => c.chefId), ['c2']);
  });
});

describe('outcomeForStatus', () => {
  it('maps finished and cancelled statuses, ignores the rest', () => {
    for (const s of ['ready', 'served', 'delivered']) assert.equal(outcomeForStatus(s), 'done');
    for (const s of ['cancelled', 'rejected']) assert.equal(outcomeForStatus(s), 'cancelled');
    for (const s of ['received', 'preparing', 'out_for_delivery', undefined, null]) assert.equal(outcomeForStatus(s), null);
  });
});
```

- [ ] **Step 3: Run them and confirm they fail**

Run: `node --test src/services/kitchen/__tests__/chefQueue.test.js`
Expected: FAIL with `Cannot find module '../chefQueue.js'`.

- [ ] **Step 4: Implement**

```js
// server/src/services/kitchen/chefQueue.js
/**
 * Chotu K1 (#174): what each chef is cooking, and what is waiting behind it.
 *
 * One entry per order + station, held by the chef Chotu asked about it. The
 * oldest open entry is in progress; the rest wait in punch order; closing the
 * in-progress one moves the next up. K2 arranges work around this, so it only
 * records — it never decides who cooks what.
 *
 * Pure apart from the injected store (chefQueueStore.js in production, an array
 * in tests). The store enforces the two hard rules — one row per order+station,
 * one in_progress per chef — so a race here is lost quietly, never doubled.
 *
 * Writes fail soft: they run on the punch path and the "ho gaya" path, and a
 * queue that could not be written must never cost an order or a ready notice.
 */

const DONE = new Set(['ready', 'served', 'delivered']);
const CANCELLED = new Set(['cancelled', 'rejected']);
const OUTCOMES = new Set(['done', 'cancelled']);

/** Order status → how its queue entries close. null means "still cooking". */
export function outcomeForStatus(status) {
  if (DONE.has(status)) return 'done';
  if (CANCELLED.has(status)) return 'cancelled';
  return null;
}

const view = (e) => ({
  id: e.id,
  orderId: e.orderId,
  stationName: e.stationName,
  label: e.label ?? null,
  items: e.items || [],
  enqueuedAt: e.enqueuedAt,
  startedAt: e.startedAt ?? null,
});

/** Open entries (already in seq order) → one { chefId, inProgress, waiting } per chef. */
function groupByChef(entries) {
  const byChef = new Map();
  for (const e of entries) {
    const q = byChef.get(e.chefId) || { chefId: e.chefId, inProgress: null, waiting: [] };
    if (e.state === 'in_progress') q.inProgress = view(e);
    else q.waiting.push(view(e));
    byChef.set(e.chefId, q);
  }
  return [...byChef.values()];
}

export function createChefQueue({ store, now = () => Date.now(), log = console }) {
  const soft = (what, fallback, fn) => async (...args) => {
    try {
      return await fn(...args);
    } catch (err) {
      log.error(`[chef-queue] ${what} failed:`, err.message);
      return fallback;
    }
  };

  // Bounded: each pass either moves an entry up, finds the slot taken, or skips
  // one entry that was closed under it. Five is more than any real race needs.
  async function promoteRaw(restaurantId, chefId) {
    for (let i = 0; i < 5; i += 1) {
      if (await store.findInProgress(restaurantId, chefId)) return null;
      const next = await store.findFirstWaiting(restaurantId, chefId);
      if (!next) return null;
      const res = await store.markInProgress(next.id, new Date(now()));
      if (res === 'ok') return next.id;
      if (res === 'taken') return null; // another close won — that is the point of the index
      // 'gone': closed between our read and our write; look again.
    }
    return null;
  }

  async function enqueueRaw(t) {
    if (!t?.restaurantId || !t?.chefId || !t?.orderId || !t?.stationName) return false;
    const restaurantId = String(t.restaurantId);
    const chefId = String(t.chefId);
    const ts = now();
    const inserted = await store.insertWaiting({
      restaurantId,
      chefId,
      orderId: String(t.orderId),
      stationName: t.stationName,
      items: (t.items || []).map((i) => ({ name: i.name, qty: i.qty })),
      label: t.label ?? null,
      // Time-based with gaps on purpose: K2 slots a dish between two entries.
      seq: ts,
      enqueuedAt: new Date(ts),
    });
    await promoteRaw(restaurantId, chefId);
    return inserted;
  }

  async function closeStationRaw({ orderId, stationName }, outcome) {
    if (!OUTCOMES.has(outcome) || !orderId || !stationName) return false;
    const closed = await store.closeOne({ orderId: String(orderId), stationName }, outcome, new Date(now()));
    if (!closed) return false;
    await promoteRaw(closed.restaurantId, closed.chefId);
    return true;
  }

  async function closeOrderRaw({ orderId }, outcome) {
    if (!OUTCOMES.has(outcome) || !orderId) return 0;
    const closed = await store.closeAllForOrder(String(orderId), outcome, new Date(now()));
    const chefs = new Map(closed.map((c) => [`${c.restaurantId}:${c.chefId}`, c]));
    for (const c of chefs.values()) await promoteRaw(c.restaurantId, c.chefId);
    return closed.length;
  }

  async function queuesFor(restaurantId, chefId = null) {
    return groupByChef(await store.listOpen(String(restaurantId), chefId ? String(chefId) : null));
  }

  async function queueFor(restaurantId, chefId) {
    const [q] = await queuesFor(restaurantId, chefId);
    return q || { chefId: String(chefId), inProgress: null, waiting: [] };
  }

  return {
    enqueue: soft('enqueue', false, enqueueRaw),
    promote: soft('promote', null, promoteRaw),
    closeStation: soft('closeStation', false, closeStationRaw),
    closeOrder: soft('closeOrder', 0, closeOrderRaw),
    queueFor,
    queuesFor,
  };
}
```

- [ ] **Step 5: Run them and confirm they pass**

Run: `node --test src/services/kitchen/__tests__/chefQueue.test.js`
Expected: PASS, all tests.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/kitchen/chefQueue.js server/src/services/kitchen/__tests__/chefQueue.test.js server/src/services/kitchen/__tests__/memoryChefQueueStore.js
git commit -m "feat(chotu): the per-chef queue's rules — one in progress, the rest wait (K1, #174)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Model, Mongo store, instance, boot indexes

**Files:**
- Create: `server/src/models/ChefQueueEntry.js`
- Create: `server/src/services/kitchen/chefQueueStore.js`
- Create: `server/src/services/kitchen/chefQueue.instance.js`
- Modify: `server/src/config/db.js` (import + a non-fatal `createIndexes` after the `TtsClip` block, ~line 108)
- Test: `server/src/services/kitchen/__tests__/chefQueueStore.test.js`

**Interfaces:**
- Consumes: the store interface and `createChefQueue` from Task 2.
- Produces:
  - `createChefQueueStore(Model = ChefQueueEntry)`, which implements the Task 2 store interface.
  - `getChefQueue()` → a singleton `createChefQueue({ store: createChefQueueStore() })`. `__resetChefQueue()` resets it for tests.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/chefQueueStore.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import ChefQueueEntry from '../../../models/ChefQueueEntry.js';
import { createChefQueueStore } from '../chefQueueStore.js';
import { createChefQueue } from '../chefQueue.js';

const oid = () => String(new mongoose.Types.ObjectId());

describe('chefQueueStore (Mongo)', () => {
  let mem, store, rid, chef;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    // The race guarantee IS the index; it must exist before the first write.
    await ChefQueueEntry.createIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => {
    await ChefQueueEntry.deleteMany({});
    store = createChefQueueStore();
    rid = oid();
    chef = oid();
  });

  const entry = (orderId, extra = {}) => ({
    restaurantId: rid, chefId: chef, orderId, stationName: 'Tandoor',
    items: [{ name: 'Naan', qty: 2 }], label: 'Table 4', seq: Date.now(), enqueuedAt: new Date(), ...extra,
  });

  it('inserts once per order+station; a re-announce is a no-op', async () => {
    const o = oid();
    assert.equal(await store.insertWaiting(entry(o)), true);
    assert.equal(await store.insertWaiting(entry(o, { chefId: oid() })), false);
    const rows = await ChefQueueEntry.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].chefId), chef, 'the first chef keeps it');
  });

  it('the database refuses a second in_progress for one chef', async () => {
    await store.insertWaiting(entry(oid(), { seq: 1 }));
    await store.insertWaiting(entry(oid(), { seq: 2 }));
    const [a, b] = await store.listOpen(rid, chef);
    assert.equal(await store.markInProgress(a.id, new Date()), 'ok');
    assert.equal(await store.markInProgress(b.id, new Date()), 'taken');
    assert.equal(await store.markInProgress(a.id, new Date()), 'gone', 'already in progress is not waiting');
  });

  it('a different chef in the same store is not blocked', async () => {
    await store.insertWaiting(entry(oid()));
    await store.insertWaiting(entry(oid(), { chefId: oid() }));
    const open = await store.listOpen(rid);
    assert.equal(await store.markInProgress(open[0].id, new Date()), 'ok');
    assert.equal(await store.markInProgress(open[1].id, new Date()), 'ok');
  });

  it('closeOne closes only an open entry and returns who held it', async () => {
    const o = oid();
    await store.insertWaiting(entry(o));
    const closed = await store.closeOne({ orderId: o, stationName: 'Tandoor' }, 'done', new Date());
    assert.equal(closed.chefId, chef);
    assert.equal(closed.restaurantId, rid);
    assert.equal(closed.state, 'done');
    assert.equal(await store.closeOne({ orderId: o, stationName: 'Tandoor' }, 'done', new Date()), null);
  });

  it('closeAllForOrder closes every station of the order', async () => {
    const o = oid();
    const c2 = oid();
    await store.insertWaiting(entry(o));
    await store.insertWaiting(entry(o, { stationName: 'Desserts', chefId: c2 }));
    const closed = await store.closeAllForOrder(o, 'cancelled', new Date());
    assert.deepEqual(closed.map((c) => c.chefId).sort(), [chef, c2].sort());
    assert.equal(await ChefQueueEntry.countDocuments({ state: 'cancelled' }), 2);
  });

  it('listOpen sorts by seq and skips closed entries', async () => {
    const [o1, o2, o3] = [oid(), oid(), oid()];
    await store.insertWaiting(entry(o2, { seq: 20 }));
    await store.insertWaiting(entry(o1, { seq: 10 }));
    await store.insertWaiting(entry(o3, { seq: 30 }));
    await store.closeOne({ orderId: o3, stationName: 'Tandoor' }, 'done', new Date());
    assert.deepEqual((await store.listOpen(rid, chef)).map((e) => e.orderId), [o1, o2]);
  });

  it('a non-ObjectId order id is an error the queue swallows, not a crash', async () => {
    const errors = [];
    const queue = createChefQueue({ store, log: { error: (...a) => errors.push(a.join(' ')) } });
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 0);
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), false);
    assert.equal(errors.length, 2);
  });

  it('end to end on Mongo: enqueue, close, next moves up', async () => {
    const queue = createChefQueue({ store });
    const [o1, o2] = [oid(), oid()];
    await queue.enqueue({ restaurantId: rid, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [], label: 'Table 1' });
    await queue.enqueue({ restaurantId: rid, chefId: chef, orderId: o2, stationName: 'Tandoor', items: [], label: 'Table 2' });
    assert.equal((await queue.queueFor(rid, chef)).inProgress.orderId, o1);
    await queue.closeStation({ orderId: o1, stationName: 'Tandoor' }, 'done');
    const q = await queue.queueFor(rid, chef);
    assert.equal(q.inProgress.orderId, o2);
    assert.deepEqual(q.waiting, []);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test src/services/kitchen/__tests__/chefQueueStore.test.js`
Expected: FAIL with `Cannot find module '../../../models/ChefQueueEntry.js'`.

- [ ] **Step 3: Implement the model**

```js
// server/src/models/ChefQueueEntry.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Chotu K1 (#174): one order+station ticket on one chef's work queue.
 *
 * The rules live in services/kitchen/chefQueue.js; this only remembers them.
 * Two indexes carry the guarantees the rules rely on — read them before
 * changing either.
 */
const ChefQueueEntrySchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  chefId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
  stationName: { type: String, required: true },
  items: { type: [{ _id: false, name: String, qty: Number }], default: [] },
  label: { type: String, default: null },
  state: {
    type: String,
    enum: ['waiting', 'in_progress', 'done', 'cancelled'],
    default: 'waiting',
  },
  /** Position in the chef's queue. Time-based with gaps, so K2 can insert between. */
  seq: { type: Number, required: true },
  enqueuedAt: { type: Date, required: true },
  startedAt: { type: Date, default: null },
  closedAt: { type: Date, default: null },
});

// A re-announced ticket must not queue twice.
ChefQueueEntrySchema.index({ restaurantId: 1, orderId: 1, stationName: 1 }, { unique: true });
// One thing in progress per chef — enforced here, so two closes racing cannot
// both move work up. Same trick as PairingSession's shortCode.
ChefQueueEntrySchema.index(
  { restaurantId: 1, chefId: 1 },
  { unique: true, partialFilterExpression: { state: 'in_progress' }, name: 'one_in_progress_per_chef' },
);
// The read path, and promote's "first waiting".
ChefQueueEntrySchema.index({ restaurantId: 1, chefId: 1, state: 1, seq: 1 });
// Closing by order (the ho-gaya path and order:updated know only the order).
ChefQueueEntrySchema.index({ orderId: 1, state: 1 });
// Operational, not history.
ChefQueueEntrySchema.index({ enqueuedAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });

export default mongoose.models.ChefQueueEntry || mongoose.model('ChefQueueEntry', ChefQueueEntrySchema);
```

- [ ] **Step 4: Implement the store**

```js
// server/src/services/kitchen/chefQueueStore.js
import ChefQueueEntry from '../../models/ChefQueueEntry.js';

/**
 * Mongo store for chefQueue.js — the only place a queue entry touches the
 * database. The two unique indexes on ChefQueueEntry do the real work: a
 * duplicate insert and a second in_progress both come back as E11000, which
 * this turns into the plain answers the rules expect.
 */
const OPEN = ['waiting', 'in_progress'];
const isDup = (err) => err?.code === 11000;

const toEntry = (d) => (d ? {
  id: String(d._id),
  restaurantId: String(d.restaurantId),
  chefId: String(d.chefId),
  orderId: String(d.orderId),
  stationName: d.stationName,
  items: (d.items || []).map((i) => ({ name: i.name, qty: i.qty })),
  label: d.label ?? null,
  state: d.state,
  seq: d.seq,
  enqueuedAt: d.enqueuedAt ?? null,
  startedAt: d.startedAt ?? null,
  closedAt: d.closedAt ?? null,
} : null);

export function createChefQueueStore(Model = ChefQueueEntry) {
  return {
    async insertWaiting(e) {
      try {
        const res = await Model.updateOne(
          { restaurantId: e.restaurantId, orderId: e.orderId, stationName: e.stationName },
          { $setOnInsert: { ...e, state: 'waiting', startedAt: null, closedAt: null } },
          { upsert: true },
        );
        return res.upsertedCount === 1;
      } catch (err) {
        if (isDup(err)) return false; // two announces raced the upsert
        throw err;
      }
    },

    async findInProgress(restaurantId, chefId) {
      return toEntry(await Model.findOne({ restaurantId, chefId, state: 'in_progress' }).lean());
    },

    async findFirstWaiting(restaurantId, chefId) {
      return toEntry(await Model.findOne({ restaurantId, chefId, state: 'waiting' }).sort({ seq: 1, _id: 1 }).lean());
    },

    async markInProgress(id, startedAt) {
      try {
        const res = await Model.updateOne({ _id: id, state: 'waiting' }, { $set: { state: 'in_progress', startedAt } });
        return res.matchedCount ? 'ok' : 'gone';
      } catch (err) {
        if (isDup(err)) return 'taken';
        throw err;
      }
    },

    async closeOne({ orderId, stationName }, outcome, closedAt) {
      return toEntry(await Model.findOneAndUpdate(
        { orderId, stationName, state: { $in: OPEN } },
        { $set: { state: outcome, closedAt } },
        { new: true },
      ).lean());
    },

    async closeAllForOrder(orderId, outcome, closedAt) {
      const open = await Model.find({ orderId, state: { $in: OPEN } }).select('_id restaurantId chefId').lean();
      if (!open.length) return [];
      await Model.updateMany(
        { _id: { $in: open.map((d) => d._id) }, state: { $in: OPEN } },
        { $set: { state: outcome, closedAt } },
      );
      return open.map((d) => ({ restaurantId: String(d.restaurantId), chefId: String(d.chefId) }));
    },

    async listOpen(restaurantId, chefId = null) {
      const q = { restaurantId, state: { $in: OPEN } };
      if (chefId) q.chefId = chefId;
      return (await Model.find(q).sort({ seq: 1, _id: 1 }).lean()).map(toEntry);
    },
  };
}
```

- [ ] **Step 5: Implement the instance**

```js
// server/src/services/kitchen/chefQueue.instance.js
import { createChefQueue } from './chefQueue.js';
import { createChefQueueStore } from './chefQueueStore.js';

/** The one queue wired to Mongo. Built lazily; callers import it dynamically. */
let queue = null;

export function getChefQueue() {
  if (!queue) queue = createChefQueue({ store: createChefQueueStore() });
  return queue;
}

/** Reset between tests. */
export function __resetChefQueue() { queue = null; }
```

- [ ] **Step 6: Build the indexes at boot (non-fatal)**

In `server/src/config/db.js`, add `import ChefQueueEntry from '../models/ChefQueueEntry.js';` after the `TtsClip` import (line 7). Directly after the `TtsClip.createIndexes()…` statement (~line 108), add:

```js
    // Chotu's per-chef queue (K1, #174): the one-in-progress-per-chef partial
    // unique index is what makes two racing closes safe. Built explicitly for the
    // autoIndex reason above. Not fatal: the queue ships dark and nothing on the
    // launch path reads it.
    await ChefQueueEntry.createIndexes().catch((err) =>
      console.warn('Chotu chef-queue indexes could not be built (queue writes may race):', err.message));
```

- [ ] **Step 7: Run the tests and confirm they pass**

Run: `node --test src/services/kitchen/__tests__/chefQueueStore.test.js src/services/kitchen/__tests__/chefQueue.test.js`
Expected: PASS, all tests.

- [ ] **Step 8: Commit**

```bash
git add server/src/models/ChefQueueEntry.js server/src/services/kitchen/chefQueueStore.js server/src/services/kitchen/chefQueue.instance.js server/src/config/db.js server/src/services/kitchen/__tests__/chefQueueStore.test.js
git commit -m "feat(chotu): ChefQueueEntry, its Mongo store, and the index that keeps one dish in progress per chef (K1, #174)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Fill on punch, close on "ho gaya"

**Files:**
- Modify: `server/src/services/voice/dialog/onOrderPunched.js`
- Modify: `server/src/services/voice/dialog/spine.instance.js` (`applyStatusWrite`, and export it)
- Test: `server/src/services/voice/dialog/onOrderPunchedQueue.test.js` (new)
- Test: `server/src/services/voice/dialog/applyStatusWriteQueue.test.js` (new)

**Interfaces:**
- Consumes: `getChefQueue()` from Task 3; `outcomeForStatus` from Task 2; `kitchen.onTicket(...)`, which returns the question `{ askedOf, ... }` (unchanged).
- Produces, from `onOrderPunched.js`:
  - `loadPunchConfig(restaurantId) → Promise<{ spineOn, queueOn, stations } | null>`
  - `enqueueAsked({ restaurantId, orderId, ticket, label, askedOf }, queue) → Promise<boolean>`
  - `settleIfAlreadyClosed(orderId, queue, OrderModel?) → Promise<number>`
- `spine.instance.js` adds a named export, `applyStatusWrite`, so it can be tested.

- [ ] **Step 1: Write the failing tests for the punch side**

```js
// server/src/services/voice/dialog/onOrderPunchedQueue.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import Order from '../../../models/Order.js';
import { loadPunchConfig, enqueueAsked, settleIfAlreadyClosed } from './onOrderPunched.js';

const fakeQueue = () => {
  const calls = [];
  return {
    calls,
    enqueue: async (t) => { calls.push(['enqueue', t]); return true; },
    closeOrder: async (o, outcome) => { calls.push(['closeOrder', o, outcome]); return 1; },
  };
};

describe('K1 — queue on punch', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  let n = 0;
  const makeRestaurant = (flags = {}) => Restaurant.create({
    name: `KQ ${++n}`, slug: `kq-${Date.now()}-${n}`, segment: 'restro',
    owner: { name: 'O', email: `kq${n}-${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
    flags,
  });

  it('queueOn needs both the spine and the queue flag', async () => {
    assert.equal((await loadPunchConfig((await makeRestaurant({ posVoiceSpine: true }))._id)).queueOn, false);
    assert.equal((await loadPunchConfig((await makeRestaurant({ posVoiceKitchenQueue: true }))._id)).queueOn, false);
    const both = await loadPunchConfig((await makeRestaurant({ posVoiceSpine: true, posVoiceKitchenQueue: true }))._id);
    assert.equal(both.spineOn, true);
    assert.equal(both.queueOn, true);
  });

  it('queues the ticket on the chef Chotu asked', async () => {
    const q = fakeQueue();
    const ticket = { stationName: 'Tandoor', itemIds: ['i1'], items: [{ name: 'Naan', qty: 2 }] };
    assert.equal(await enqueueAsked({ restaurantId: 'r1', orderId: 'o1', ticket, label: 'Table 4', askedOf: 'c1' }, q), true);
    assert.deepEqual(q.calls, [['enqueue', {
      restaurantId: 'r1', chefId: 'c1', orderId: 'o1', stationName: 'Tandoor', items: [{ name: 'Naan', qty: 2 }], label: 'Table 4',
    }]]);
  });

  it('nobody asked → nothing queued', async () => {
    const q = fakeQueue();
    assert.equal(await enqueueAsked({ restaurantId: 'r1', orderId: 'o1', ticket: { stationName: 'Tandoor', items: [] }, askedOf: null }, q), false);
    assert.equal(q.calls.length, 0);
  });

  it('an order the KDS already finished while we queued it is closed straight away', async () => {
    const r = await makeRestaurant();
    const order = await Order.create({ restaurantId: r._id, orderType: 'dine_in', status: 'ready', items: [{ name: 'Naan', quantity: 1, price: 10 }] });
    const q = fakeQueue();
    assert.equal(await settleIfAlreadyClosed(order._id, q), 1);
    assert.deepEqual(q.calls, [['closeOrder', { orderId: String(order._id) }, 'done']]);
  });

  it('an order still cooking is left alone', async () => {
    const r = await makeRestaurant();
    const order = await Order.create({ restaurantId: r._id, orderType: 'dine_in', status: 'received', items: [{ name: 'Naan', quantity: 1, price: 10 }] });
    const q = fakeQueue();
    assert.equal(await settleIfAlreadyClosed(order._id, q), 0);
    assert.equal(q.calls.length, 0);
  });
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `node --test src/services/voice/dialog/onOrderPunchedQueue.test.js`
Expected: FAIL. `loadPunchConfig` is not exported.

- [ ] **Step 3: Implement the punch side**

In `onOrderPunched.js`, add `import Order from '../../../models/Order.js';` and `import { outcomeForStatus } from '../../kitchen/chefQueue.js';` to the imports. Replace the body of `onOrderPunched`:

```js
export async function onOrderPunched(restaurantId, order) {
  if (!isCookableTicket(order)) return;
  try {
    const cfg = await loadPunchConfig(restaurantId);
    // Flag-gated: off everywhere until a store is switched on.
    if (!cfg?.spineOn) return;

    const { stations } = cfg;
    // With nobody assigned to any station there is no one to ask, so this is a
    // no-op rather than a stream of questions to the head chef.
    const staffed = stations.filter((s) => (s.staffIds || []).length);
    if (!staffed.length) return;

    const { getSpine } = await import('./spine.instance.js');
    const spine = getSpine();
    if (!spine) return;

    // K1 (#174): the queue rides on the ask — same chef, same ticket. Off, this
    // is the launch path exactly as it was.
    const queue = cfg.queueOn
      ? (await import('../../kitchen/chefQueue.instance.js')).getChefQueue()
      : null;

    const headChefId = String(staffed[0].staffIds[0]);
    const label = spokenOrderLabel(order);
    for (const t of kitchenTicketsFor(order, stations)) {
      const q = await spine.kitchen.onTicket({
        restaurantId: String(restaurantId),
        orderId: String(order._id),
        stationName: t.stationName,
        itemIds: t.itemIds,
        items: t.items,
        label,
        headChefId,
      });
      if (queue) {
        await enqueueAsked({
          restaurantId: String(restaurantId), orderId: String(order._id), ticket: t, label, askedOf: q?.askedOf,
        }, queue);
      }
    }
    if (queue) await settleIfAlreadyClosed(order._id, queue);
  } catch (err) {
    console.error('[voice-dialog] could not open kitchen questions:', err.message);
  }
}

/** The punch path's one read of the restaurant. */
export async function loadPunchConfig(restaurantId) {
  const r = await Restaurant.findById(restaurantId)
    .select('flags.posVoiceSpine flags.posVoiceKitchenQueue settings.kitchen.stations')
    .lean();
  if (!r) return null;
  const spineOn = r.flags?.posVoiceSpine === true;
  return {
    spineOn,
    // The spine picks the chef; with it off there is nobody to queue for.
    queueOn: spineOn && r.flags?.posVoiceKitchenQueue === true,
    stations: r.settings?.kitchen?.stations || [],
  };
}

/** Put the ticket Chotu just asked about on the asked chef's queue. */
export async function enqueueAsked({ restaurantId, orderId, ticket, label = null, askedOf }, queue) {
  if (!askedOf) return false;
  return queue.enqueue({
    restaurantId, chefId: String(askedOf), orderId, stationName: ticket.stationName, items: ticket.items || [], label,
  });
}

/**
 * A KDS Ready tap can land between the punch and the enqueue above: the
 * order:updated close finds nothing, then the enqueue leaves a row waiting
 * forever. One status read after queueing closes that window.
 */
export async function settleIfAlreadyClosed(orderId, queue, OrderModel = Order) {
  const o = await OrderModel.findById(orderId).select('status').lean();
  const outcome = outcomeForStatus(o?.status);
  if (!outcome) return 0;
  return queue.closeOrder({ orderId: String(orderId) }, outcome);
}
```

- [ ] **Step 4: Run the punch tests and confirm they pass**

Run: `node --test src/services/voice/dialog/onOrderPunchedQueue.test.js src/services/voice/dialog/onOrderPunched.test.js`
Expected: PASS, all tests (the existing `kitchenTicketsFor` / `spokenOrderLabel` tests unchanged).

- [ ] **Step 5: Write the failing test for the "ho gaya" side**

```js
// server/src/services/voice/dialog/applyStatusWriteQueue.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import ChefQueueEntry from '../../../models/ChefQueueEntry.js';
import { applyStatusWrite } from './spine.instance.js';
import { getChefQueue, __resetChefQueue } from '../../kitchen/chefQueue.instance.js';

const oid = () => String(new mongoose.Types.ObjectId());

describe('K1 — "ho gaya" closes that station on the queue', () => {
  let mem;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    await ChefQueueEntry.createIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => { await ChefQueueEntry.deleteMany({}); __resetChefQueue(); });

  it('closes the answered station and moves that chef on, leaving the other station open', async () => {
    const [rid, chef, other, o1, o2] = [oid(), oid(), oid(), oid(), oid()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: rid, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [], label: 'Table 1' });
    await q.enqueue({ restaurantId: rid, chefId: other, orderId: o1, stationName: 'Desserts', items: [], label: 'Table 1' });
    await q.enqueue({ restaurantId: rid, chefId: chef, orderId: o2, stationName: 'Tandoor', items: [], label: 'Table 2' });

    await applyStatusWrite({ intent: 'done', about: { orderId: o1, stationName: 'Tandoor' }, by: chef });

    assert.equal((await q.queueFor(rid, chef)).inProgress.orderId, o2);
    assert.equal((await q.queueFor(rid, other)).inProgress.orderId, o1, 'dessert is still cooking');
  });

  it('anything but "done" leaves the queue alone', async () => {
    const [rid, chef, o1] = [oid(), oid(), oid()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: rid, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [], label: null });
    await applyStatusWrite({ intent: 'not_yet', about: { orderId: o1, stationName: 'Tandoor' } });
    assert.equal((await q.queueFor(rid, chef)).inProgress.orderId, o1);
  });
});
```

- [ ] **Step 6: Run it and confirm it fails**

Run: `node --test src/services/voice/dialog/applyStatusWriteQueue.test.js`
Expected: FAIL. `applyStatusWrite` is not exported by `spine.instance.js`.

- [ ] **Step 7: Implement the "ho gaya" side**

In `spine.instance.js`, change `async function applyStatusWrite(` to `export async function applyStatusWrite(`, and insert this directly after the `if (intent !== 'done' || !about?.orderId) return;` line:

```js
  // K1 (#174): this station's chef is free to move on, whatever the other
  // stations on the order are doing. Not flag-checked — with no row it is a
  // no-op, and rows queued before a flag flip still drain.
  if (about.stationName) {
    const { getChefQueue } = await import('../../kitchen/chefQueue.instance.js');
    await getChefQueue().closeStation({ orderId: about.orderId, stationName: about.stationName }, 'done');
  }
```

- [ ] **Step 8: Run the tests and confirm they pass**

Run: `node --test src/services/voice/dialog/applyStatusWriteQueue.test.js src/services/voice/dialog/dialogRunner.test.js src/services/voice/dialog/readyNotice.test.js src/services/kitchen/__tests__/kitchenConsumer.test.js`
Expected: PASS, all tests. The launch-path suites are unchanged.

- [ ] **Step 9: Commit**

```bash
git add server/src/services/voice/dialog/onOrderPunched.js server/src/services/voice/dialog/spine.instance.js server/src/services/voice/dialog/onOrderPunchedQueue.test.js server/src/services/voice/dialog/applyStatusWriteQueue.test.js
git commit -m "feat(chotu): a punched ticket joins the asked chef's queue; ho gaya moves them on (K1, #174)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Close on order status change (`order:updated` hook)

**Files:**
- Modify: `server/src/sockets/rooms.js` (in `emitToBoards`, after the `orderPunchedHook` line; the new hook goes beside `orderPunchedHook`)
- Test: `server/src/sockets/rooms.orderUpdated.test.js` (new)

**Interfaces:**
- Consumes: `outcomeForStatus` (Task 2), `getChefQueue()` (Task 3).
- Produces: `setOrderUpdatedHookForTest(fn) → previousFn`. The default hook signature is `(rid, payload) => void`.

**Coverage audit (done during planning):** every status change to a cookable order reaches `emitToBoards(io, rid, 'order:updated', …)`. Callers include `order.controller.js` (status, cancel, kitchen-reject, settle, wave paths via `emitOrderUpdatedWithQueuePosition`), `aggregator.webhook.controller.js:361`, `riderDelivery.controller.js:143`, `deliveryDispatch.service.js:76`, `cron.service.js:347/533/563`, `table.controller.js:98`, and `spine.instance.js:99`. The only paths that skip it are the customer-namespace emits in `orderApproval.controller.js:142` and `roomService.controller.js:178`, which reject `pending_approval` orders. `isCookableTicket` never queues those. `table.controller.js:2019/2125` send merge/transfer payloads with no `_id` or `status`, and the hook ignores them.

- [ ] **Step 1: Write the failing test**

```js
// server/src/sockets/rooms.orderUpdated.test.js
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { emitToBoards, setOrderUpdatedHookForTest, closeQueueForUpdate } from './rooms.js';

const io = { to: () => ({ emit: () => {} }) };
const fakeQueue = () => {
  const calls = [];
  return { calls, closeOrder: async (o, outcome) => { calls.push([o.orderId, outcome]); return 1; } };
};

describe('emitToBoards → chef-queue close hook', () => {
  let prev;
  afterEach(() => { if (prev) setOrderUpdatedHookForTest(prev); prev = null; });

  it('every order:updated reaches the hook', () => {
    const seen = [];
    prev = setOrderUpdatedHookForTest((rid, o) => seen.push([rid, o._id]));
    emitToBoards(io, 'r1', 'order:updated', { _id: 'o1', status: 'ready' });
    assert.deepEqual(seen, [['r1', 'o1']]);
  });

  it('order:new and other events do not', () => {
    const seen = [];
    prev = setOrderUpdatedHookForTest(() => seen.push(1));
    emitToBoards(io, 'r1', 'menu:stock_update', {});
    assert.equal(seen.length, 0);
  });
});

describe('closeQueueForUpdate', () => {
  it('ready / served / delivered close as done', async () => {
    for (const status of ['ready', 'served', 'delivered']) {
      const q = fakeQueue();
      await closeQueueForUpdate({ _id: 'o1', status }, q);
      assert.deepEqual(q.calls, [['o1', 'done']], status);
    }
  });

  it('cancelled / rejected close as cancelled', async () => {
    for (const status of ['cancelled', 'rejected']) {
      const q = fakeQueue();
      await closeQueueForUpdate({ _id: 'o1', status }, q);
      assert.deepEqual(q.calls, [['o1', 'cancelled']], status);
    }
  });

  it('a still-cooking status is ignored', async () => {
    const q = fakeQueue();
    await closeQueueForUpdate({ _id: 'o1', status: 'preparing' }, q);
    assert.equal(q.calls.length, 0);
  });

  it('a merge/transfer payload (no _id, no status) is ignored without touching the queue', async () => {
    const q = fakeQueue();
    await closeQueueForUpdate({ sessionId: 's1', sourceTableId: 't1', targetTableId: 't2', type: 'merge' }, q);
    await closeQueueForUpdate(null, q);
    assert.equal(q.calls.length, 0);
  });

  it('an ObjectId-like _id is stringified', async () => {
    const q = fakeQueue();
    await closeQueueForUpdate({ _id: { toString: () => 'abc' }, status: 'ready' }, q);
    assert.deepEqual(q.calls, [['abc', 'done']]);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test src/sockets/rooms.orderUpdated.test.js`
Expected: FAIL. `setOrderUpdatedHookForTest` is not exported.

- [ ] **Step 3: Implement**

In `rooms.js`, add `import { outcomeForStatus } from '../services/kitchen/chefQueue.js';` at the top. That module is pure with no model imports, so it is safe in this widely imported file. In `emitToBoards`, after `if (event === 'order:new') orderPunchedHook(rid, payload);`, add:

```js
  // K1 (#174): an order finished or cancelled anywhere — KDS tap, dashboard,
  // aggregator, rider — takes its tickets off the chefs' queues.
  if (event === 'order:updated') orderUpdatedHook(rid, payload);
```

After `setOrderPunchedHookForTest`, add:

```js
/**
 * Close the queue entries of an order that left the kitchen. Exported for its
 * test. Payloads that are not an order with a finishing status (a table merge,
 * an ETA tweak) return before any query.
 */
export async function closeQueueForUpdate(order, queue) {
  const outcome = outcomeForStatus(order?.status);
  if (!outcome || !order?._id) return 0;
  return queue.closeOrder({ orderId: String(order._id) }, outcome);
}

/** Lazily loads the queue (it pulls in models). Fire-and-forget, like the punch hook. */
let orderUpdatedHook = (rid, order) => {
  if (!outcomeForStatus(order?.status) || !order?._id) return;
  import('../services/kitchen/chefQueue.instance.js')
    .then(({ getChefQueue }) => closeQueueForUpdate(order, getChefQueue()))
    .catch(() => {});
};

/** Test seam: swap the order-updated hook. Returns the previous one. */
export function setOrderUpdatedHookForTest(fn) {
  const prev = orderUpdatedHook;
  orderUpdatedHook = fn;
  return prev;
}
```

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test src/sockets/rooms.orderUpdated.test.js src/sockets/rooms.orderPunched.test.js`
Expected: PASS, all tests. The existing punched-hook test emits `order:updated` with `{ _id: 'o1' }` and no status; the default hook returns before importing anything.

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/rooms.js server/src/sockets/rooms.orderUpdated.test.js
git commit -m "feat(chotu): an order leaving the kitchen anywhere leaves the chefs' queues (K1, #174)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Read endpoint `GET /orders/kitchen/queues`

**Files:**
- Create: `server/src/controllers/kitchenQueue.controller.js`
- Modify: `server/src/routes/order.routes.js` (import + route right after the `/orders/summary` route, ~line 39)
- Modify: `server/src/routes/kdsRouteScope.test.js` (one refusal test in the `refused` section, after `'the board cannot read the day-end drawer report'`)
- Test: `server/src/routes/kitchenQueue.route.test.js` (new)

**Interfaces:**
- Consumes: `getChefQueue().queuesFor(restaurantId, chefId|null)` (Task 2/3); `requireKitchen`, `requireActivePlan`.
- Produces: `GET /api/v1/restaurants/:restaurantId/orders/kitchen/queues[?chefId=]` → `200 { chefs: [{ chefId, name, inProgress: View|null, waiting: View[] }] }`, `404` when the flag is off, `400` for a malformed `chefId`, and `403` for another restaurant's id.

- [ ] **Step 1: Write the failing route test**

```js
// server/src/routes/kitchenQueue.route.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

describe('GET /restaurants/:rid/orders/kitchen/queues', () => {
  let mongod, app, Restaurant, Session, ChefQueueEntry, signToken, getChefQueue, __resetChefQueue;
  let restaurant, token;

  async function issueOwnerToken(r) {
    const jwt = signToken({ id: String(r._id), role: 'owner', restaurantId: String(r._id), email: 'o@x.com' });
    await Session.create({ userId: r._id, userModel: 'Restaurant', restaurantId: r._id, tokenHash: crypto.createHash('sha256').update(jwt).digest('hex') });
    return jwt;
  }

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Session = (await import('../models/Session.js')).default;
    ChefQueueEntry = (await import('../models/ChefQueueEntry.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    ({ getChefQueue, __resetChefQueue } = await import('../services/kitchen/chefQueue.instance.js'));
    app = (await import('../app.js')).default;
    await ChefQueueEntry.createIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Session.deleteMany({}), ChefQueueEntry.deleteMany({})]);
    __resetChefQueue();
    restaurant = await Restaurant.create({
      name: 'Queue Diner', slug: 'kq-' + Date.now() + Math.random().toString(36).slice(2, 6), segment: 'restro',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { posVoiceSpine: true, posVoiceKitchenQueue: true },
    });
    token = await issueOwnerToken(restaurant);
  });

  const get = (path) => request(app).get(path).set('Authorization', `Bearer ${token}`);
  const url = (rid = restaurant._id) => `/api/v1/restaurants/${rid}/orders/kitchen/queues`;

  test('shows each chef with what is in progress and what is waiting, by name', async () => {
    const chef = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('staffs').insertOne({ _id: chef, name: 'Raju', restaurantId: restaurant._id });
    const [o1, o2] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: restaurant._id, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [{ name: 'Naan', qty: 4 }], label: 'Table 4' });
    await q.enqueue({ restaurantId: restaurant._id, chefId: chef, orderId: o2, stationName: 'Tandoor', items: [{ name: 'Roti', qty: 2 }], label: 'Table 7' });

    const res = await get(url());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.chefs.length, 1);
    const [c] = res.body.chefs;
    assert.equal(c.chefId, String(chef));
    assert.equal(c.name, 'Raju');
    assert.equal(c.inProgress.label, 'Table 4');
    assert.deepEqual(c.inProgress.items, [{ name: 'Naan', qty: 4 }]);
    assert.ok(c.inProgress.startedAt);
    assert.deepEqual(c.waiting.map((w) => w.label), ['Table 7']);
    assert.equal(c.waiting[0].startedAt, null);
  });

  test('?chefId narrows to one chef', async () => {
    const [a, b] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: restaurant._id, chefId: a, orderId: new mongoose.Types.ObjectId(), stationName: 'Tandoor', items: [], label: 'Table 1' });
    await q.enqueue({ restaurantId: restaurant._id, chefId: b, orderId: new mongoose.Types.ObjectId(), stationName: 'Grill', items: [], label: 'Table 2' });
    const res = await get(`${url()}?chefId=${b}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.chefs.map((c) => c.chefId), [String(b)]);
  });

  test('a malformed chefId is a 400, not a cast error', async () => {
    const res = await get(`${url()}?chefId=nope`);
    assert.equal(res.status, 400);
  });

  test('with the flag off the endpoint does not exist', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceKitchenQueue': false } });
    const res = await get(url());
    assert.equal(res.status, 404);
  });

  test("another restaurant's queues are refused", async () => {
    const res = await get(url(new mongoose.Types.ObjectId()));
    assert.equal(res.status, 403);
  });

  test('no token, no queues', async () => {
    const res = await request(app).get(url());
    assert.equal(res.status, 401);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `node --test src/routes/kitchenQueue.route.test.js`
Expected: FAIL. The first test gets a 404 (or a 403 from a neighbouring `:orderId` route), not a 200.

- [ ] **Step 3: Implement the controller**

```js
// server/src/controllers/kitchenQueue.controller.js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { getChefQueue } from '../services/kitchen/chefQueue.instance.js';

/**
 * Chotu K1 (#174): every chef's work queue — what is in progress, what waits.
 * Read-only. 404 while the store's flag is off, so a dark feature has no
 * surface at all.
 */
export async function getKitchenQueues(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const r = await Restaurant.findById(restaurantId).select('flags.posVoiceKitchenQueue').lean();
    if (r?.flags?.posVoiceKitchenQueue !== true) return res.status(404).json({ error: 'Not found' });

    const { chefId } = req.query;
    if (chefId != null && (typeof chefId !== 'string' || !mongoose.isValidObjectId(chefId))) {
      return res.status(400).json({ error: 'Invalid chefId' });
    }

    const queues = await getChefQueue().queuesFor(restaurantId, chefId || null);
    const staff = queues.length
      ? await Staff.find({ _id: { $in: queues.map((q) => q.chefId) } }).select('name').lean()
      : [];
    const names = new Map(staff.map((s) => [String(s._id), s.name || null]));
    res.json({ chefs: queues.map((q) => ({ ...q, name: names.get(q.chefId) ?? null })) });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Add the route**

In `order.routes.js`, add `import { getKitchenQueues } from '../controllers/kitchenQueue.controller.js';` after the `kdsController` import. Directly after the `/:restaurantId/orders/summary` route block, add:

```js
// Chotu K1 (#174): each chef's work queue. Staff only — deliberately NOT behind
// kdsScreenOr: a TV lifted from the kitchen has no business reading who is
// cooking what (see routes/kdsRouteScope.test.js).
router.get(
  '/:restaurantId/orders/kitchen/queues',
  requireKitchen,
  requireActivePlan,
  getKitchenQueues
);
```

- [ ] **Step 5: Add the refusal test to `kdsRouteScope.test.js`**

Directly after the `'the board cannot read the day-end drawer report'` test:

```js
  test("the board cannot read the chefs' work queues", async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders/kitchen/queues`));
    assertRefused(res, 'GET /orders/kitchen/queues');
  });
```

- [ ] **Step 6: Run the tests and confirm they pass**

Run: `node --test src/routes/kitchenQueue.route.test.js src/routes/kdsRouteScope.test.js`
Expected: PASS, all tests.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/kitchenQueue.controller.js server/src/routes/order.routes.js server/src/routes/kitchenQueue.route.test.js server/src/routes/kdsRouteScope.test.js
git commit -m "feat(chotu): GET /orders/kitchen/queues — each chef's in-progress and waiting work (K1, #174)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Full regression run

- [ ] **Step 1: Run every node:test suite**

Run: `cd server && npm run test:node 2>&1 | tail -40`
Expected: every K1 suite passes. Note any failure outside K1 files, then check whether it fails the same way on `origin/voice-engine` (`git stash` is not needed, since a second worktree checkout works) before calling it pre-existing. Report failures verbatim.

- [ ] **Step 2: Run the vitest half**

Run: `cd server && npm run test:vitest 2>&1 | tail -20`
Expected: no new failures compared with `voice-engine`.

- [ ] **Step 3: Grep the launch-path invariants**

Run: `git diff origin/voice-engine --stat -- server/src/services/kitchen/kitchenConsumer.js`
Expected: no output (`kitchenConsumer.js` untouched).

Run: `grep -rn "currentStock" server/src/services/kitchen/chefQueue*.js server/src/models/ChefQueueEntry.js`
Expected: no output (K1 never touches stock).

- [ ] **Step 4: Report to Swati.** Do not push or open a PR without an explicit yes.
