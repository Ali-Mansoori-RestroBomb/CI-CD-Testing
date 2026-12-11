# Chotu K2 — Load-aware arranging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dish punched behind a chef's current work is asked about only once it could plausibly be ready, and the chef hears "Ab Table 4, 4 tandoor naan shuru karo." when its turn comes.

**Architecture:** A pure estimate module (`chefEstimate.js`) turns a chef's K1 queue into seconds. At punch, `onOrderPunched` pushes a waiting dish's pending `OpenQuestion.nextAskAt` later (never earlier). K1's `createChefQueue` gains a fire-and-forget `onPromoted` hook; `startNotice.js` is wired to it and re-times the promoted dish's question to now + its prep time and whispers the chef. `pickChef`, `onTicket` and `kitchenConsumer.js` are untouched.

**Tech Stack:** Node 24 ES modules, Mongoose, `node:test` + `mongodb-memory-server` (no `mock.module` — plain `node --test` must run every test).

**Spec:** `docs/superpowers/specs/2026-10-16-chotu-k2-load-aware-design.md`

## Global Constraints

- Flag: `Restaurant.flags.posVoiceKitchenQueue` (K1's). No new flag. The whisper speaks only when `flags.posVoiceSpine` **and** `flags.posVoiceKitchenQueue` are both `true`, read at speaking time.
- `pickChef`, `onTicket`, the binary "ho gaya" → order `ready` path behave exactly as before. No changes to `server/src/services/kitchen/kitchenConsumer.js`.
- Every new step fails soft: catch + `console.error('[chef-queue] …')`. Nothing throws into the punch path, "ho gaya", billing, or K1's close/promote.
- `onPromoted` is fire-and-forget: K1's close/promote never awaits it.
- Re-time at punch: `nextAskAt = max(current, now + estimateAskSec)`, only when `phase: 'pending'`.
- Re-time at promotion: `nextAskAt = now + startAskSec`, only when `phase: 'pending'`.
- Question filter: `{ restaurantId, 'about.orderId': orderId, 'about.stationName': stationName, phase: 'pending' }`.
- `CEILING_SEC = 30 * 60`, `FLOOR_SEC = 120`, default prep `DEFAULT_ITEM_PREP_SEC` (600) from `predictEta.js`. Prep time = slowest `MenuItem.prepTime` (minutes) among an entry's `itemIds`.
- Line `queue_start_next`, `device: false`, priority `'routine'`. Text: `Ab ${label || 'Order'}, ${spokenItems(items)} shuru karo.`; with no items: `Ab ${label || 'agla order'} shuru karo.`
- No whisper when the promoted entry is the one just enqueued (chef was idle).
- Tests run under plain `node --test` (no `--experimental-test-module-mocks`).
- No push and no PR without an explicit yes from Swati. Commits stay local.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Non-ObjectId `itemIds`** (test fixtures like `'i1'`; `kitchenTicketsFor` falls back to `line._id`). Expected: dropped by the Mongo store; the insert never fails, so the K1 queue keeps working. Pinned in Task 2.
2. **A slow or hanging `onPromoted`** on the "ho gaya" path. Expected: `closeStation` resolves without waiting for it, so the ready flip is never delayed. Pinned in Task 2.
3. **Re-timing one station throws** (e.g. `queueFor` fails). Expected: the next station is still asked. Pinned in Task 3.
4. **A promoted entry with no items** (written before K2 or a ticket with no names). Expected: "Ab Table 4 shuru karo.", never "Ab Table 4,  shuru karo.". Pinned in Task 4.
5. **The backup estimate already fired** (question `phase: 'asked'`) before the dish was promoted. Expected: promotion leaves the question alone. Pinned in Task 4.

---

### Task 1: Estimate rules (pure)

**Files:**
- Create: `server/src/services/kitchen/chefEstimate.js`
- Test: `server/src/services/kitchen/__tests__/chefEstimate.test.js`

**Interfaces:**
- Consumes: `DEFAULT_ITEM_PREP_SEC` from `server/src/services/kitchen/predictEta.js` (600).
- Produces:
  - `CEILING_SEC` (1800), `FLOOR_SEC` (120)
  - `prepSecFor(entry: {itemIds?: string[]}, prepMinById: Map<string, number>) → number`
  - `estimateStartSec({ inProgress, waitingAhead, prepMinById, now }) → number`
  - `estimateAskSec({ self, inProgress, waitingAhead, prepMinById, now }) → number`
  - `startAskSec(entry, prepMinById) → number`
  - Entries are K1 read views: `{ itemIds: string[], startedAt: Date|null, … }`; `now` is ms.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/chefEstimate.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CEILING_SEC, FLOOR_SEC, prepSecFor, estimateStartSec, estimateAskSec, startAskSec,
} from '../chefEstimate.js';

const T = 1_000_000;
const prep = new Map([['m20', 20], ['m5', 5], ['m1', 1], ['m0', 0]]);

describe('K2 — chef estimate', () => {
  it('prep time is the slowest known dish, in seconds', () => {
    assert.equal(prepSecFor({ itemIds: ['m5', 'm20'] }, prep), 1200);
  });

  it('no known dish → the 10-minute default', () => {
    assert.equal(prepSecFor({ itemIds: [] }, prep), 600);
    assert.equal(prepSecFor({}, prep), 600);
    assert.equal(prepSecFor({ itemIds: ['unknown', 'm0'] }, prep), 600);
  });

  it('time left on the in-progress dish has the elapsed time taken off', () => {
    const inProgress = { itemIds: ['m20'], startedAt: new Date(T) };
    assert.equal(estimateStartSec({ inProgress, waitingAhead: [], prepMinById: prep, now: T + 60_000 }), 1140);
  });

  it('an in-progress dish past its prep time counts as nothing left, never negative', () => {
    const inProgress = { itemIds: ['m5'], startedAt: new Date(T) };
    assert.equal(estimateStartSec({ inProgress, waitingAhead: [], prepMinById: prep, now: T + 3_600_000 }), 0);
  });

  it('waiting dishes ahead are added in full', () => {
    const inProgress = { itemIds: ['m5'], startedAt: new Date(T) };
    const waitingAhead = [{ itemIds: ['m20'] }, { itemIds: [] }];
    assert.equal(estimateStartSec({ inProgress, waitingAhead, prepMinById: prep, now: T }), 300 + 1200 + 600);
  });

  it('no in-progress dish → start now', () => {
    assert.equal(estimateStartSec({ inProgress: null, waitingAhead: [], prepMinById: prep, now: T }), 0);
  });

  it('the ask comes after the dish itself is cooked', () => {
    const inProgress = { itemIds: ['m20'], startedAt: new Date(T) };
    const self = { itemIds: ['m5'] };
    assert.equal(estimateAskSec({ self, inProgress, waitingAhead: [], prepMinById: prep, now: T + 60_000 }), 1140 + 300);
  });

  it('the backup estimate never stays silent past 30 minutes', () => {
    const inProgress = { itemIds: ['m20'], startedAt: new Date(T) };
    const waitingAhead = [{ itemIds: ['m20'] }, { itemIds: ['m20'] }];
    assert.equal(CEILING_SEC, 1800);
    assert.equal(estimateAskSec({ self: { itemIds: ['m20'] }, inProgress, waitingAhead, prepMinById: prep, now: T }), 1800);
  });

  it('once started, ask after the dish\'s own prep time, never sooner than 2 minutes', () => {
    assert.equal(FLOOR_SEC, 120);
    assert.equal(startAskSec({ itemIds: ['m5'] }, prep), 300);
    assert.equal(startAskSec({ itemIds: ['m1'] }, prep), 120);
    assert.equal(startAskSec({ itemIds: [] }, prep), 600);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/chefEstimate.test.js`
Expected: FAIL — `Cannot find module '…/chefEstimate.js'`.

- [ ] **Step 3: Write the implementation**

```js
// server/src/services/kitchen/chefEstimate.js
import { DEFAULT_ITEM_PREP_SEC } from './predictEta.js';

/**
 * Chotu K2 (#175): how long until a chef gets to a dish, from their K1 queue.
 *
 * Pure. The inputs are K1 read views plus a menuItemId → prepTime (minutes)
 * map; the caller does the lookups. Prep time is the slowest dish on the
 * ticket — the same rule remaining.js uses for the first ask.
 */

/** Matches remaining.js: never let a mis-set prep time silence Chotu for a whole service. */
export const CEILING_SEC = 30 * 60;
/** Matches remaining.js: never ask before the chef could plausibly have picked it up. */
export const FLOOR_SEC = 120;

export function prepSecFor(entry, prepMinById = new Map()) {
  const mins = (entry?.itemIds || [])
    .map((id) => prepMinById.get(String(id)))
    .filter((m) => m > 0);
  return mins.length ? Math.max(...mins) * 60 : DEFAULT_ITEM_PREP_SEC;
}

/** Seconds until the chef is free to start the next dish after `waitingAhead`. */
export function estimateStartSec({ inProgress, waitingAhead = [], prepMinById, now }) {
  let sec = 0;
  if (inProgress) {
    const started = inProgress.startedAt ? new Date(inProgress.startedAt).getTime() : now;
    const elapsed = Math.max(0, (now - started) / 1000);
    sec += Math.max(0, prepSecFor(inProgress, prepMinById) - elapsed);
  }
  for (const w of waitingAhead) sec += prepSecFor(w, prepMinById);
  return sec;
}

/** Punch-time backup: when to first ask about `self`, waiting behind the rest. */
export function estimateAskSec({ self, inProgress, waitingAhead = [], prepMinById, now }) {
  const start = estimateStartSec({ inProgress, waitingAhead, prepMinById, now });
  return Math.min(CEILING_SEC, start + prepSecFor(self, prepMinById));
}

/** The dish has just started: ask once its own prep time has passed. */
export function startAskSec(entry, prepMinById) {
  return Math.max(FLOOR_SEC, prepSecFor(entry, prepMinById));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/chefEstimate.test.js`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/chefEstimate.js server/src/services/kitchen/__tests__/chefEstimate.test.js
git commit -m "feat(chotu): how long until a chef gets to a dish, from their queue (K2, #175)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Queue carries `itemIds`; `onPromoted` hook

**Files:**
- Modify: `server/src/models/ChefQueueEntry.js` (add `itemIds` after `items`)
- Modify: `server/src/services/kitchen/chefQueueStore.js` (`toEntry`, `insertWaiting`)
- Modify: `server/src/services/kitchen/__tests__/memoryChefQueueStore.js` (`copy`, `insertWaiting`)
- Modify: `server/src/services/kitchen/chefQueue.js` (`view`, `createChefQueue`, `promoteRaw`, `enqueueRaw`)
- Test: `server/src/services/kitchen/__tests__/chefQueuePromoted.test.js` (create)
- Test: `server/src/services/kitchen/__tests__/chefQueueStoreItemIds.test.js` (create)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces:
  - `createChefQueue({ store, now, log, onPromoted = null })`. `onPromoted(entry)` is called fire-and-forget after a successful waiting → in_progress move, except when the promoted entry is the one `enqueue` just inserted. `entry` = `{ id, restaurantId, chefId, orderId, stationName, label, items, itemIds, enqueuedAt, startedAt }` (strings for ids; `startedAt` is the mark time).
  - `queue.enqueue(t)` accepts optional `t.itemIds: string[]`.
  - Read views (`queueFor`/`queuesFor` → `inProgress`, `waiting[]`) gain `itemIds: string[]` (always an array).
  - Store entries gain `itemIds: string[]`; the Mongo store keeps only 24-hex ids.

- [ ] **Step 1: Write the failing queue test**

```js
// server/src/services/kitchen/__tests__/chefQueuePromoted.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChefQueue } from '../chefQueue.js';
import { createMemoryChefQueueStore } from './memoryChefQueueStore.js';

const settle = () => new Promise((r) => setImmediate(r));

function harness(onPromoted) {
  let t = 1_000;
  const store = createMemoryChefQueueStore();
  const errors = [];
  const queue = createChefQueue({
    store,
    now: () => (t += 1000),
    log: { error: (...a) => errors.push(a.join(' ')) },
    onPromoted,
  });
  return { store, queue, errors };
}

const ticket = (orderId, stationName = 'Tandoor', chefId = 'c1', extra = {}) => ({
  restaurantId: 'r1', chefId, orderId, stationName,
  items: [{ name: 'Naan', qty: 2 }], label: `Table ${orderId}`, ...extra,
});

describe('K2 — onPromoted', () => {
  it('fires when a close moves the next ticket up, with the full entry', async () => {
    const seen = [];
    const { queue } = harness((e) => { seen.push(e); });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2', 'Tandoor', 'c1', { itemIds: ['m1'] }));
    await settle();
    assert.equal(seen.length, 0);
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), true);
    await settle();
    assert.equal(seen.length, 1);
    const e = seen[0];
    assert.equal(e.orderId, 'o2');
    assert.equal(e.restaurantId, 'r1');
    assert.equal(e.chefId, 'c1');
    assert.equal(e.stationName, 'Tandoor');
    assert.equal(e.label, 'Table o2');
    assert.deepEqual(e.items, [{ name: 'Naan', qty: 2 }]);
    assert.deepEqual(e.itemIds, ['m1']);
    assert.ok(e.startedAt instanceof Date);
  });

  it('does not fire for a ticket that starts the moment it is queued', async () => {
    const seen = [];
    const { queue } = harness((e) => { seen.push(e); });
    await queue.enqueue(ticket('o1'));
    await settle();
    assert.equal(seen.length, 0);
  });

  it('fires when enqueue moves an OLDER waiting ticket up', async () => {
    const seen = [];
    const { store, queue } = harness((e) => { seen.push(e); });
    // A waiting row with nothing in progress (e.g. left by a crash between insert and promote).
    await store.insertWaiting({
      restaurantId: 'r1', chefId: 'c1', orderId: 'o0', stationName: 'Tandoor',
      items: [], itemIds: [], label: null, seq: 1, enqueuedAt: new Date(1),
    });
    await queue.enqueue(ticket('o1'));
    await settle();
    assert.deepEqual(seen.map((e) => e.orderId), ['o0']);
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o0');
  });

  it('a throwing callback does not undo the promotion', async () => {
    const { queue, errors } = harness(() => { throw new Error('boom'); });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), true);
    await settle();
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress.orderId, 'o2');
    assert.ok(errors.some((m) => m.includes('[chef-queue] onPromoted failed: boom')));
  });

  it('a rejecting callback is logged, never unhandled', async () => {
    const { queue, errors } = harness(async () => { throw new Error('later boom'); });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done');
    await settle();
    assert.ok(errors.some((m) => m.includes('[chef-queue] onPromoted failed: later boom')));
  });

  it('a callback that never settles does not hold up the close', async () => {
    const { queue } = harness(() => new Promise(() => {}));
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    const closed = await Promise.race([
      queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'),
      new Promise((r) => setTimeout(() => r('timed out'), 500)),
    ]);
    assert.equal(closed, true);
  });

  it('a close spanning two chefs notifies both', async () => {
    const seen = [];
    const { queue } = harness((e) => { seen.push(e); });
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o2', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Curry', 'c2'));
    await queue.enqueue(ticket('o3', 'Curry', 'c2'));
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 2);
    await settle();
    assert.deepEqual(seen.map((e) => `${e.chefId}:${e.orderId}`).sort(), ['c1:o2', 'c2:o3']);
  });

  it('read views carry itemIds, always as an array', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1', { itemIds: ['m1', 'm2'] }));
    await queue.enqueue(ticket('o2'));
    const q = await queue.queueFor('r1', 'c1');
    assert.deepEqual(q.inProgress.itemIds, ['m1', 'm2']);
    assert.deepEqual(q.waiting[0].itemIds, []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/chefQueuePromoted.test.js`
Expected: FAIL — the first test sees 0 promotions (`onPromoted` is ignored), and `itemIds` is `undefined` on views.

- [ ] **Step 3: Implement in the memory store**

In `server/src/services/kitchen/__tests__/memoryChefQueueStore.js`, replace the `copy` line and the `rows.push` line:

```js
  const copy = (r) => (r ? { ...r, items: r.items.map((i) => ({ ...i })), itemIds: [...(r.itemIds || [])] } : null);
```

```js
      rows.push({ ...e, itemIds: [...(e.itemIds || [])], id: `q${++n}`, _n: n, state: 'waiting', startedAt: null, closedAt: null });
```

- [ ] **Step 4: Implement in `chefQueue.js`**

Add `itemIds` to the read view (after `items`):

```js
const view = (e) => ({
  id: e.id,
  orderId: e.orderId,
  stationName: e.stationName,
  label: e.label ?? null,
  items: e.items || [],
  itemIds: e.itemIds || [],
  enqueuedAt: e.enqueuedAt,
  startedAt: e.startedAt ?? null,
});
```

Change the factory signature and add `notify` right after `soft`:

```js
export function createChefQueue({ store, now = () => Date.now(), log = console, onPromoted = null }) {
```

```js
  // K2 (#175): tell someone a dish just moved up. Fire-and-forget on purpose —
  // promote runs inside "ho gaya", and the ready flip must never wait on a whisper.
  const notify = (entry) => {
    if (!onPromoted) return;
    Promise.resolve()
      .then(() => onPromoted(entry))
      .catch((err) => log.error('[chef-queue] onPromoted failed:', err.message));
  };
```

Replace `promoteRaw`:

```js
  // Bounded: each pass either moves an entry up, finds the slot taken, or skips
  // one entry that was closed under it. Five is more than any real race needs.
  // `justEnqueued` is the ticket enqueue just inserted: it starting at once is
  // not news to the chef, so it is not announced.
  async function promoteRaw(restaurantId, chefId, { justEnqueued = null } = {}) {
    for (let i = 0; i < 5; i += 1) {
      if (await store.findInProgress(restaurantId, chefId)) return null;
      const next = await store.findFirstWaiting(restaurantId, chefId);
      if (!next) return null;
      const startedAt = new Date(now());
      const res = await store.markInProgress(next.id, startedAt);
      if (res === 'ok') {
        const fresh = justEnqueued
          && next.orderId === justEnqueued.orderId && next.stationName === justEnqueued.stationName;
        if (!fresh) notify({ ...view(next), restaurantId, chefId, startedAt });
        return next.id;
      }
      if (res === 'taken') return null; // another close won — that is the point of the index
      // 'gone': closed between our read and our write; look again.
    }
    return null;
  }
```

In `enqueueRaw`, add `itemIds` to the inserted entry (after `items`) and pass `justEnqueued`:

```js
      items: (t.items || []).map((i) => ({ name: i.name, qty: i.qty })),
      itemIds: (t.itemIds || []).map(String),
```

```js
    await promoteRaw(restaurantId, chefId, { justEnqueued: { orderId: String(t.orderId), stationName: t.stationName } });
```

- [ ] **Step 5: Run the queue test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/chefQueuePromoted.test.js src/services/kitchen/__tests__/chefQueue.test.js`
Expected: PASS (8 new tests + every K1 queue test).

- [ ] **Step 6: Write the failing Mongo store test**

```js
// server/src/services/kitchen/__tests__/chefQueueStoreItemIds.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import ChefQueueEntry from '../../../models/ChefQueueEntry.js';
import { createChefQueueStore } from '../chefQueueStore.js';

const oid = () => String(new mongoose.Types.ObjectId());
const row = (extra = {}) => ({
  restaurantId: oid(), chefId: oid(), orderId: oid(), stationName: 'Tandoor',
  items: [{ name: 'Naan', qty: 1 }], label: 'Table 4', seq: Date.now(), enqueuedAt: new Date(), ...extra,
});

describe('K2 — chef queue store carries itemIds', () => {
  let mem;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    await ChefQueueEntry.init();
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  it('stores and reads back menu item ids as strings', async () => {
    const store = createChefQueueStore();
    const m1 = oid();
    const m2 = oid();
    const e = row({ itemIds: [m1, m2] });
    assert.equal(await store.insertWaiting(e), true);
    const got = await store.findFirstWaiting(e.restaurantId, e.chefId);
    assert.deepEqual(got.itemIds, [m1, m2]);
  });

  it('drops ids that are not ObjectIds instead of failing the insert', async () => {
    const store = createChefQueueStore();
    const m1 = oid();
    const e = row({ itemIds: ['i1', 'abcdefghijkl', m1] });
    assert.equal(await store.insertWaiting(e), true);
    const got = await store.findFirstWaiting(e.restaurantId, e.chefId);
    assert.deepEqual(got.itemIds, [m1]);
  });

  it('an entry written without itemIds (pre-K2) reads back as []', async () => {
    const store = createChefQueueStore();
    const e = row();
    await ChefQueueEntry.collection.insertOne({
      restaurantId: new mongoose.Types.ObjectId(e.restaurantId), chefId: new mongoose.Types.ObjectId(e.chefId),
      orderId: new mongoose.Types.ObjectId(e.orderId), stationName: 'Tandoor', items: [], label: null,
      state: 'waiting', seq: e.seq, enqueuedAt: e.enqueuedAt, startedAt: null, closedAt: null,
    });
    const got = await store.findFirstWaiting(e.restaurantId, e.chefId);
    assert.deepEqual(got.itemIds, []);
  });
});
```

- [ ] **Step 7: Run it to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/chefQueueStoreItemIds.test.js`
Expected: FAIL — `got.itemIds` is `undefined`.

- [ ] **Step 8: Implement the model and Mongo store**

In `server/src/models/ChefQueueEntry.js`, after the `items` line:

```js
  /** K2 (#175): the menu items on the ticket, so prep times can be looked up. */
  itemIds: { type: [{ type: Schema.Types.ObjectId, ref: 'MenuItem' }], default: undefined },
```

In `server/src/services/kitchen/chefQueueStore.js`, after `const isDup = …`:

```js
// K2 (#175): only real menu item ids are stored. A ticket line can fall back to
// its own _id or a test fixture string; casting one must never fail the insert.
const OID = /^[0-9a-f]{24}$/i;
```

In `toEntry`, after the `items` line:

```js
  itemIds: (d.itemIds || []).map(String),
```

In `insertWaiting`, build the document first and use it in `$setOnInsert`:

```js
    async insertWaiting(e) {
      const doc = { ...e, itemIds: (e.itemIds || []).map(String).filter((id) => OID.test(id)) };
      try {
        const res = await Model.updateOne(
          { restaurantId: doc.restaurantId, orderId: doc.orderId, stationName: doc.stationName },
          { $setOnInsert: { ...doc, state: 'waiting', startedAt: null, closedAt: null } },
          { upsert: true },
        );
        return res.upsertedCount === 1;
      } catch (err) {
        if (isDup(err)) return false; // two announces raced the upsert
        throw err;
      }
    },
```

- [ ] **Step 9: Run every queue test**

Run: `cd server && node --test --test-timeout=120000 src/services/kitchen/__tests__/chefQueueStoreItemIds.test.js src/services/kitchen/__tests__/chefQueueStore.test.js src/services/kitchen/__tests__/chefQueue.test.js src/services/kitchen/__tests__/chefQueuePromoted.test.js src/routes/kitchenQueue.route.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 10: Commit**

```bash
git add server/src/models/ChefQueueEntry.js server/src/services/kitchen/chefQueueStore.js server/src/services/kitchen/chefQueue.js server/src/services/kitchen/__tests__/memoryChefQueueStore.js server/src/services/kitchen/__tests__/chefQueuePromoted.test.js server/src/services/kitchen/__tests__/chefQueueStoreItemIds.test.js
git commit -m "feat(chotu): the queue remembers a ticket's dishes and says when one moves up (K2, #175)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Ask timing helpers + re-time at punch

**Files:**
- Create: `server/src/services/kitchen/askTiming.js`
- Modify: `server/src/services/voice/dialog/onOrderPunched.js` (imports, punch loop at lines 57-61, `enqueueAsked` at lines 85-90, new `retimeIfWaiting`)
- Modify: `server/src/services/voice/dialog/onOrderPunchedQueue.test.js` (the "queues the ticket on the chef Chotu asked" expectation gains `itemIds`)
- Test: `server/src/services/kitchen/__tests__/askTiming.test.js` (create)
- Test: `server/src/services/voice/dialog/onOrderPunchedRetime.test.js` (create)

**Interfaces:**
- Consumes: `estimateAskSec` (Task 1); `queue.queueFor` views with `itemIds` and `enqueue(t)` with `t.itemIds` (Task 2).
- Produces:
  - `prepMinByIds(ids: string[], Model = MenuItem) → Promise<Map<string, number>>`. Ignores non-24-hex ids; no query when none are valid.
  - `pushAskNoEarlierThan({ restaurantId, orderId, stationName }, atMs, Model = OpenQuestion) → Promise<boolean>` (`$max`, pending only; true when modified).
  - `setAskAt({ restaurantId, orderId, stationName }, atMs, Model = OpenQuestion) → Promise<boolean>` (`$set`, pending only; true when modified).
  - `retimeIfWaiting({ restaurantId, orderId, stationName, chefId }, queue, { now = Date.now, prepLookup = prepMinByIds } = {}) → Promise<boolean>`, exported from `onOrderPunched.js`.

- [ ] **Step 1: Write the failing `askTiming` test**

```js
// server/src/services/kitchen/__tests__/askTiming.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import OpenQuestion from '../../../models/OpenQuestion.js';
import { prepMinByIds, pushAskNoEarlierThan, setAskAt } from '../askTiming.js';

const oid = () => String(new mongoose.Types.ObjectId());
const T = Date.UTC(2026, 9, 16, 12, 0, 0);

const fakeMenu = (rows) => {
  const calls = [];
  return {
    calls,
    find(q) {
      calls.push(q);
      return { select: () => ({ lean: async () => rows.filter((r) => q._id.$in.includes(String(r._id))) }) };
    },
  };
};

describe('K2 — ask timing', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  const ask = async (extra = {}) => {
    const key = { restaurantId: oid(), orderId: oid(), stationName: 'Tandoor' };
    await OpenQuestion.create({
      restaurantId: key.restaurantId, askedOf: oid(),
      about: { orderId: key.orderId, stationName: key.stationName },
      expecting: 'item_ready', phase: 'pending', nextAskAt: new Date(T + 120_000), ...extra,
    });
    return key;
  };
  const askAt = async (key) => (await OpenQuestion.findOne({ 'about.orderId': key.orderId }).lean()).nextAskAt.getTime();

  it('prep minutes by menu item id', async () => {
    const m1 = oid();
    const m2 = oid();
    const menu = fakeMenu([{ _id: m1, prepTime: 20 }, { _id: m2, prepTime: 5 }]);
    const got = await prepMinByIds([m1, m2, m1], menu);
    assert.equal(got.get(m1), 20);
    assert.equal(got.get(m2), 5);
    assert.deepEqual(menu.calls[0]._id.$in.sort(), [m1, m2].sort());
  });

  it('non-ObjectId ids are skipped, and nothing valid means no query', async () => {
    const menu = fakeMenu([]);
    const got = await prepMinByIds(['i1', null, 'abcdefghijkl'], menu);
    assert.equal(got.size, 0);
    assert.equal(menu.calls.length, 0);
  });

  it('pushes a pending ask later', async () => {
    const key = await ask();
    assert.equal(await pushAskNoEarlierThan(key, T + 900_000), true);
    assert.equal(await askAt(key), T + 900_000);
  });

  it('never pulls a pending ask earlier', async () => {
    const key = await ask({ nextAskAt: new Date(T + 3_600_000) });
    assert.equal(await pushAskNoEarlierThan(key, T + 900_000), false);
    assert.equal(await askAt(key), T + 3_600_000);
  });

  it('leaves a question already asked alone', async () => {
    const key = await ask({ phase: 'asked' });
    assert.equal(await pushAskNoEarlierThan(key, T + 900_000), false);
    assert.equal(await setAskAt(key, T + 900_000), false);
    assert.equal(await askAt(key), T + 120_000);
  });

  it('setAskAt can move a pending ask earlier', async () => {
    const key = await ask({ nextAskAt: new Date(T + 1_800_000) });
    assert.equal(await setAskAt(key, T + 300_000), true);
    assert.equal(await askAt(key), T + 300_000);
  });

  it('only the question for that station moves', async () => {
    const key = await ask();
    await OpenQuestion.create({
      restaurantId: key.restaurantId, askedOf: oid(), about: { orderId: key.orderId, stationName: 'Curry' },
      expecting: 'item_ready', phase: 'pending', nextAskAt: new Date(T + 120_000),
    });
    await pushAskNoEarlierThan(key, T + 900_000);
    const curry = await OpenQuestion.findOne({ 'about.orderId': key.orderId, 'about.stationName': 'Curry' }).lean();
    assert.equal(curry.nextAskAt.getTime(), T + 120_000);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/askTiming.test.js`
Expected: FAIL — `Cannot find module '…/askTiming.js'`.

- [ ] **Step 3: Implement `askTiming.js`**

```js
// server/src/services/kitchen/askTiming.js
import MenuItem from '../../models/MenuItem.js';
import OpenQuestion from '../../models/OpenQuestion.js';

/**
 * Chotu K2 (#175): the two database touches behind "keep time".
 *
 * A question is found the way the dialog store creates it — by restaurant,
 * order and station — and only while it is still `pending`. A question the
 * runner has already asked belongs to the dialog machine's re-ask schedule.
 */

const OID = /^[0-9a-f]{24}$/i;

export async function prepMinByIds(ids, Model = MenuItem) {
  const valid = [...new Set((ids || []).filter(Boolean).map(String).filter((id) => OID.test(id)))];
  if (!valid.length) return new Map();
  const rows = await Model.find({ _id: { $in: valid } }).select('prepTime').lean();
  return new Map(rows.map((r) => [String(r._id), r.prepTime]));
}

const pendingAsk = ({ restaurantId, orderId, stationName }) => ({
  restaurantId, 'about.orderId': orderId, 'about.stationName': stationName, phase: 'pending',
});

/** Punch time: later only — an existing later ask (a busy kitchen) stands. */
export async function pushAskNoEarlierThan(key, atMs, Model = OpenQuestion) {
  const res = await Model.updateOne(pendingAsk(key), { $max: { nextAskAt: new Date(atMs) } });
  return res.modifiedCount === 1;
}

/** Promotion: the dish has actually started, so its own prep time is the truth. */
export async function setAskAt(key, atMs, Model = OpenQuestion) {
  const res = await Model.updateOne(pendingAsk(key), { $set: { nextAskAt: new Date(atMs) } });
  return res.modifiedCount === 1;
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `cd server && node --test --test-timeout=120000 src/services/kitchen/__tests__/askTiming.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 5: Write the failing punch re-time test**

```js
// server/src/services/voice/dialog/onOrderPunchedRetime.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import OpenQuestion from '../../../models/OpenQuestion.js';
import { createChefQueue } from '../../kitchen/chefQueue.js';
import { createMemoryChefQueueStore } from '../../kitchen/__tests__/memoryChefQueueStore.js';
import { __setChefQueueLoader } from '../../kitchen/chefQueueLoader.js';
import { onOrderPunched, retimeIfWaiting } from './onOrderPunched.js';

const oid = () => String(new mongoose.Types.ObjectId());
const T = Date.UTC(2026, 9, 16, 12, 0, 0);

describe('K2 — re-time a waiting dish at punch', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { __setChefQueueLoader(); await mongoose.disconnect(); await mem.stop(); });

  // A chef c1 whose queue already holds `ahead`, then the punched order `self`.
  async function setup({ ahead = 1, selfItemIds = [], aheadItemIds = [], phase = 'pending', nextAskAt = T + 120_000 } = {}) {
    const restaurantId = oid();
    const chefId = oid();
    const queue = createChefQueue({ store: createMemoryChefQueueStore(), now: () => T });
    for (let i = 0; i < ahead; i += 1) {
      await queue.enqueue({ restaurantId, chefId, orderId: oid(), stationName: 'Tandoor', items: [], itemIds: aheadItemIds });
    }
    const orderId = oid();
    await queue.enqueue({ restaurantId, chefId, orderId, stationName: 'Tandoor', items: [], itemIds: selfItemIds });
    await OpenQuestion.create({
      restaurantId, askedOf: chefId, about: { orderId, stationName: 'Tandoor' },
      expecting: 'item_ready', phase, nextAskAt: new Date(nextAskAt),
    });
    const key = { restaurantId, orderId, stationName: 'Tandoor', chefId };
    const askAt = async () => (await OpenQuestion.findOne({ 'about.orderId': orderId }).lean()).nextAskAt.getTime();
    return { queue, key, askAt };
  }

  it('a dish behind the chef\'s current work is asked about after both are cooked', async () => {
    const { queue, key, askAt } = await setup();
    // In-progress started at T, 60 s ago: 600 − 60 left, then the dish's own 600.
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T + 60_000, prepLookup: async () => new Map() }), true);
    assert.equal(await askAt(), T + 60_000 + (540 + 600) * 1000);
  });

  it('uses the real prep times of the dishes involved', async () => {
    const m20 = oid();
    const m5 = oid();
    const { queue, key, askAt } = await setup({ aheadItemIds: [m20], selfItemIds: [m5] });
    const prepLookup = async (ids) => {
      assert.deepEqual([...new Set(ids)].sort(), [m20, m5].sort());
      return new Map([[m20, 20], [m5, 5]]);
    };
    await retimeIfWaiting(key, queue, { now: () => T, prepLookup });
    assert.equal(await askAt(), T + (1200 + 300) * 1000);
  });

  it('caps the backup estimate at 30 minutes', async () => {
    const { queue, key, askAt } = await setup({ ahead: 5 });
    await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 1800 * 1000);
  });

  it('a chef who was idle (dish started at once) keeps today\'s timing', async () => {
    const { queue, key, askAt } = await setup({ ahead: 0 });
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() }), false);
    assert.equal(await askAt(), T + 120_000);
  });

  it('a question already asked is left alone', async () => {
    const { queue, key, askAt } = await setup({ phase: 'asked' });
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() }), false);
    assert.equal(await askAt(), T + 120_000);
  });

  it('an ask already later than the estimate stands', async () => {
    const { queue, key, askAt } = await setup({ nextAskAt: T + 3_600_000 });
    await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 3_600_000);
  });

  it('no asked chef → nothing to re-time', async () => {
    const { queue, key } = await setup();
    assert.equal(await retimeIfWaiting({ ...key, chefId: null }, queue), false);
  });

  it('a re-time that throws on one station does not stop the next station being asked', async () => {
    const cid = new mongoose.Types.ObjectId();
    const r = await Restaurant.create({
      name: 'K2', slug: `k2-${Date.now()}`, segment: 'restro',
      owner: { name: 'O', email: `k2${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
      flags: { posVoiceSpine: true, posVoiceKitchenQueue: true },
      settings: { kitchen: { stations: [
        { name: 'Tandoor', staffIds: [cid], categories: ['Bread'] },
        { name: 'Desserts', staffIds: [cid], categories: ['Sweet'] },
      ] } },
    });
    const order = {
      _id: new mongoose.Types.ObjectId(), status: 'received', orderType: 'dine_in',
      items: [{ name: 'Naan', category: 'Bread', quantity: 1 }, { name: 'Kulfi', category: 'Sweet', quantity: 1 }],
    };
    const asked = [];
    const queueForCalls = [];
    const getSpine = () => ({ kitchen: { onTicket: async (t) => { asked.push(t.stationName); return { askedOf: String(cid) }; } } });
    __setChefQueueLoader(async () => ({
      enqueue: async () => true,
      queueFor: async (rid, chef) => { queueForCalls.push(chef); throw new Error('queue read exploded'); },
      closeOrder: async () => 0,
    }));
    await onOrderPunched(r._id, order, { getSpine });
    assert.deepEqual(asked.sort(), ['Desserts', 'Tandoor']);
    assert.deepEqual(queueForCalls, [String(cid), String(cid)]);
  });
});
```

- [ ] **Step 6: Run it to verify it fails**

Run: `cd server && node --test --test-timeout=120000 src/services/voice/dialog/onOrderPunchedRetime.test.js`
Expected: FAIL — `retimeIfWaiting` is not exported.

- [ ] **Step 7: Implement in `onOrderPunched.js`**

Add imports after the existing ones (lines 1-4):

```js
import { estimateAskSec } from '../../kitchen/chefEstimate.js';
import { prepMinByIds, pushAskNoEarlierThan } from '../../kitchen/askTiming.js';
```

Replace the `if (queue) { await enqueueAsked(…) }` block inside the ticket loop (lines 57-61):

```js
      if (queue) {
        await enqueueAsked({
          restaurantId: String(restaurantId), orderId: String(order._id), ticket: t, label, askedOf: q?.askedOf,
        }, queue);
        // K2 (#175): a dish waiting behind the chef's current work is not asked
        // about as if it had started at punch. One station failing here must not
        // stop the next station being asked.
        try {
          await retimeIfWaiting({
            restaurantId: String(restaurantId), orderId: String(order._id), stationName: t.stationName, chefId: q?.askedOf,
          }, queue);
        } catch (err) {
          console.error('[chef-queue] re-time at punch failed:', err.message);
        }
      }
```

Replace `enqueueAsked` so the ticket's dishes travel with it:

```js
/** Put the ticket Chotu just asked about on the asked chef's queue. */
export async function enqueueAsked({ restaurantId, orderId, ticket, label = null, askedOf }, queue) {
  if (!askedOf) return false;
  return queue.enqueue({
    restaurantId,
    chefId: String(askedOf),
    orderId,
    stationName: ticket.stationName,
    items: ticket.items || [],
    itemIds: ticket.itemIds || [],
    label,
  });
}

/**
 * K2 (#175): the ticket just queued is waiting behind the chef's current work,
 * so its first "ready hai?" moves to when the chef could plausibly be done with
 * everything ahead of it and then this. Later only, and only while unasked —
 * the start notice (startNotice.js) re-times it properly once the dish starts.
 */
export async function retimeIfWaiting(
  { restaurantId, orderId, stationName, chefId }, queue, { now = Date.now, prepLookup = prepMinByIds } = {},
) {
  if (!chefId) return false;
  const q = await queue.queueFor(restaurantId, String(chefId));
  const idx = q.waiting.findIndex((w) => w.orderId === orderId && w.stationName === stationName);
  if (idx === -1) return false; // started at once (chef was idle), or not queued
  const self = q.waiting[idx];
  const waitingAhead = q.waiting.slice(0, idx);
  const involved = [q.inProgress, ...waitingAhead, self].filter(Boolean);
  const prepMinById = await prepLookup(involved.flatMap((e) => e.itemIds || []));
  const t = now();
  const sec = estimateAskSec({ self, inProgress: q.inProgress, waitingAhead, prepMinById, now: t });
  return pushAskNoEarlierThan({ restaurantId, orderId, stationName }, t + sec * 1000);
}
```

- [ ] **Step 8: Update the K1 enqueue expectation**

In `server/src/services/voice/dialog/onOrderPunchedQueue.test.js`, test "queues the ticket on the chef Chotu asked", replace the `deepEqual` with:

```js
    assert.deepEqual(q.calls, [['enqueue', {
      restaurantId: 'r1', chefId: 'c1', orderId: 'o1', stationName: 'Tandoor',
      items: [{ name: 'Naan', qty: 2 }], itemIds: ['i1'], label: 'Table 4',
    }]]);
```

- [ ] **Step 9: Run the punch tests**

Run: `cd server && node --test --test-timeout=120000 src/services/voice/dialog/onOrderPunchedRetime.test.js src/services/voice/dialog/onOrderPunchedQueue.test.js src/services/voice/dialog/onOrderPunchedQueueFailure.test.js src/services/voice/dialog/onOrderPunched.test.js src/services/kitchen/__tests__/askTiming.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 10: Commit**

```bash
git add server/src/services/kitchen/askTiming.js server/src/services/kitchen/__tests__/askTiming.test.js server/src/services/voice/dialog/onOrderPunched.js server/src/services/voice/dialog/onOrderPunchedQueue.test.js server/src/services/voice/dialog/onOrderPunchedRetime.test.js
git commit -m "feat(chotu): a dish waiting behind the chef's work is not asked about yet (K2, #175)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Start notice — line, whisper, re-time, wiring

**Files:**
- Modify: `server/src/services/voice/lines.js` (add `queue_start_next` after `order_ready`)
- Create: `server/src/services/kitchen/startNotice.js`
- Modify: `server/src/services/kitchen/chefQueue.instance.js` (wire `onPromoted`)
- Modify: `server/src/services/voice/__tests__/lines.test.js` (add tests)
- Test: `server/src/services/kitchen/__tests__/startNotice.test.js` (create)

**Interfaces:**
- Consumes: `startAskSec` (Task 1); `onPromoted(entry)` contract and entry shape (Task 2); `prepMinByIds`, `setAskAt` (Task 3); `getSpine()` from `server/src/services/voice/dialog/spine.instance.js` returning `{ whisperer: { whisper({ staffId, lineId, params, priority }) } } | null`.
- Produces:
  - `startNoticeWhisper(entry) → { staffId, lineId: 'queue_start_next', params: { label, items }, priority: 'routine' }`
  - `onChefPromoted(entry, { now = Date.now, getSpine = null, prepLookup = prepMinByIds } = {}) → Promise<void>` — never throws.

- [ ] **Step 1: Write the failing line tests**

Append inside the `describe('renderLine', …)` block of `server/src/services/voice/__tests__/lines.test.js`:

```js
  it('K2: tells a chef which dish to start next, live TTS', () => {
    const out = renderLine('queue_start_next', { label: 'Table 4', items: [{ name: 'tandoor naan', qty: 4 }] });
    assert.equal(out.mode, 'tts');
    assert.equal(out.text, 'Ab Table 4, 4 tandoor naan shuru karo.');
  });

  it('K2: with no dish names it still reads as a sentence', () => {
    assert.equal(renderLine('queue_start_next', { label: 'Table 4', items: [] }).text, 'Ab Table 4 shuru karo.');
    assert.equal(renderLine('queue_start_next', {}).text, 'Ab agla order shuru karo.');
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/voice/__tests__/lines.test.js`
Expected: FAIL — `unknown line` for `queue_start_next`.

- [ ] **Step 3: Add the line**

In `server/src/services/voice/lines.js`, after the `order_ready` entry:

```js
  // K2 (#175): the chef's current dish closed and this one is next. Live TTS —
  // it carries the dish names — and routine, so it waits while the chef talks.
  queue_start_next: { device: false, text: (p) => (p?.items?.length
    ? `Ab ${p.label || 'Order'}, ${spokenItems(p.items)} shuru karo.`
    : `Ab ${p?.label || 'agla order'} shuru karo.`) },
```

- [ ] **Step 4: Run every voice test**

Run: `cd server && node --test src/services/voice/__tests__/*.test.js`
Expected: PASS, 0 failures (the device-line and lineTextHash tests only cover `device: true` lines).

- [ ] **Step 5: Write the failing start-notice test**

```js
// server/src/services/kitchen/__tests__/startNotice.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import OpenQuestion from '../../../models/OpenQuestion.js';
import { onChefPromoted, startNoticeWhisper } from '../startNotice.js';
import { getChefQueue, __resetChefQueue } from '../chefQueue.instance.js';

const oid = () => String(new mongoose.Types.ObjectId());
const T = Date.UTC(2026, 9, 16, 12, 0, 0);
const settle = () => new Promise((r) => setTimeout(r, 200));

describe('K2 — start notice', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { __resetChefQueue(); await mongoose.disconnect(); await mem.stop(); });

  let n = 0;
  const makeRestaurant = (flags) => Restaurant.create({
    name: `SN ${++n}`, slug: `sn-${Date.now()}-${n}`, segment: 'restro',
    owner: { name: 'O', email: `sn${n}-${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
    flags,
  });

  async function setup({ flags = { posVoiceSpine: true, posVoiceKitchenQueue: true }, phase = 'pending', itemIds = [] } = {}) {
    const r = await makeRestaurant(flags);
    const entry = {
      id: 'q1', restaurantId: String(r._id), chefId: oid(), orderId: oid(), stationName: 'Tandoor',
      label: 'Table 4', items: [{ name: 'tandoor naan', qty: 4 }], itemIds, startedAt: new Date(T),
    };
    await OpenQuestion.create({
      restaurantId: entry.restaurantId, askedOf: entry.chefId, about: { orderId: entry.orderId, stationName: 'Tandoor' },
      expecting: 'item_ready', phase, nextAskAt: new Date(T + 1_800_000),
    });
    const said = [];
    const spine = { whisperer: { whisper: async (w) => { said.push(w); } } };
    const askAt = async () => (await OpenQuestion.findOne({ 'about.orderId': entry.orderId }).lean()).nextAskAt.getTime();
    return { entry, said, spine, askAt };
  }

  it('the whisper names the chef, the line, the order and its dishes', () => {
    assert.deepEqual(startNoticeWhisper({ chefId: 'c1', label: 'Table 4', items: [{ name: 'Naan', qty: 4 }] }), {
      staffId: 'c1', lineId: 'queue_start_next', params: { label: 'Table 4', items: [{ name: 'Naan', qty: 4 }] }, priority: 'routine',
    });
  });

  it('tells the chef to start, and asks once the dish\'s own prep time has passed', async () => {
    const { entry, said, spine, askAt } = await setup();
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
    assert.equal(said.length, 1);
    assert.equal(said[0].staffId, entry.chefId);
    assert.equal(said[0].lineId, 'queue_start_next');
    assert.deepEqual(said[0].params, { label: 'Table 4', items: [{ name: 'tandoor naan', qty: 4 }] });
    assert.equal(said[0].priority, 'routine');
    // Pulled EARLIER than the 30-min punch estimate: the dish really started now.
    assert.equal(await askAt(), T + 600 * 1000);
  });

  it('uses the dish\'s real prep time', async () => {
    const m5 = oid();
    const { entry, spine, askAt } = await setup({ itemIds: [m5] });
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map([[m5, 5]]) });
    assert.equal(await askAt(), T + 300 * 1000);
  });

  for (const flags of [{ posVoiceSpine: true }, { posVoiceKitchenQueue: true }, {}]) {
    it(`says nothing with flags ${JSON.stringify(flags)}, but still re-times`, async () => {
      const { entry, said, spine, askAt } = await setup({ flags });
      await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
      assert.equal(said.length, 0);
      assert.equal(await askAt(), T + 600 * 1000);
    });
  }

  it('says nothing when the voice spine is not up, but still re-times', async () => {
    const { entry, askAt } = await setup();
    await onChefPromoted(entry, { now: () => T, getSpine: () => null, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 600 * 1000);
  });

  it('a question the backup estimate already asked is left alone', async () => {
    const { entry, said, spine, askAt } = await setup({ phase: 'asked' });
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 1_800_000);
    assert.equal(said.length, 1);
  });

  it('never throws — a failing whisper or lookup is logged', async () => {
    const { entry } = await setup();
    const spine = { whisperer: { whisper: async () => { throw new Error('tts down'); } } };
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => { throw new Error('menu down'); } });
    await onChefPromoted(null);
    await onChefPromoted({ restaurantId: 'not-an-id', chefId: 'c', orderId: 'o', stationName: 'S' });
  });

  it('is wired into the Mongo-backed queue: closing the head re-times the next dish', async () => {
    __resetChefQueue();
    const r = await makeRestaurant({ posVoiceSpine: true, posVoiceKitchenQueue: true });
    const restaurantId = String(r._id);
    const chefId = oid();
    const o1 = oid();
    const o2 = oid();
    await OpenQuestion.create({
      restaurantId, askedOf: chefId, about: { orderId: o2, stationName: 'Tandoor' },
      expecting: 'item_ready', phase: 'pending', nextAskAt: new Date(Date.now() + 3_600_000),
    });
    const queue = getChefQueue();
    await queue.enqueue({ restaurantId, chefId, orderId: o1, stationName: 'Tandoor', items: [] });
    await queue.enqueue({ restaurantId, chefId, orderId: o2, stationName: 'Tandoor', items: [] });
    const before = Date.now();
    await queue.closeStation({ orderId: o1, stationName: 'Tandoor' }, 'done');
    await settle();
    const at = (await OpenQuestion.findOne({ 'about.orderId': o2 }).lean()).nextAskAt.getTime();
    assert.ok(at >= before + 600_000 && at <= Date.now() + 600_000, `re-timed to ~now + 10 min, got ${at - before} ms`);
  });
});
```

- [ ] **Step 6: Run it to verify it fails**

Run: `cd server && node --test --test-timeout=120000 src/services/kitchen/__tests__/startNotice.test.js`
Expected: FAIL — `Cannot find module '…/startNotice.js'`.

- [ ] **Step 7: Implement `startNotice.js`**

```js
// server/src/services/kitchen/startNotice.js
import Restaurant from '../../models/Restaurant.js';
import { prepMinByIds, setAskAt } from './askTiming.js';
import { startAskSec } from './chefEstimate.js';

/**
 * Chotu K2 (#175): a chef's current dish closed and the next one moved up.
 *
 * Wired as the K1 queue's `onPromoted` (chefQueue.instance.js), so every path
 * that closes work — "ho gaya", a KDS tap, an order status change, billing —
 * lands here with no change at those call sites. Two independent, soft steps:
 * re-time the dish's question (always), then tell the chef (flag + spine).
 * Modelled on readyNotice.js.
 */

/** Pure: the whisper telling one chef which dish to start. */
export function startNoticeWhisper(entry) {
  return {
    staffId: String(entry.chefId),
    lineId: 'queue_start_next',
    params: { label: entry.label || null, items: entry.items || [] },
    priority: 'routine',
  };
}

export async function onChefPromoted(entry, { now = Date.now, getSpine = null, prepLookup = prepMinByIds } = {}) {
  if (!entry?.restaurantId || !entry?.chefId || !entry?.orderId || !entry?.stationName) return;
  const key = { restaurantId: entry.restaurantId, orderId: entry.orderId, stationName: entry.stationName };

  // Re-time first and on its own: the thread must not be lost because a whisper could not be sent.
  try {
    const prepMinById = await prepLookup(entry.itemIds || []);
    await setAskAt(key, now() + startAskSec(entry, prepMinById) * 1000);
  } catch (err) {
    console.error('[chef-queue] start re-time failed:', err.message);
  }

  try {
    const r = await Restaurant.findById(entry.restaurantId).select('flags.posVoiceSpine flags.posVoiceKitchenQueue').lean();
    if (r?.flags?.posVoiceSpine !== true || r?.flags?.posVoiceKitchenQueue !== true) return;
    const spineGetter = getSpine || (await import('../voice/dialog/spine.instance.js')).getSpine;
    const spine = spineGetter();
    if (!spine) return;
    await spine.whisperer.whisper(startNoticeWhisper(entry));
  } catch (err) {
    console.error('[chef-queue] start notice failed:', err.message);
  }
}
```

- [ ] **Step 8: Wire it into the queue instance**

Replace the body of `server/src/services/kitchen/chefQueue.instance.js` above `__resetChefQueue`:

```js
import { createChefQueue } from './chefQueue.js';
import { createChefQueueStore } from './chefQueueStore.js';
import { onChefPromoted } from './startNotice.js';

/** The one queue wired to Mongo. Built lazily; callers import it dynamically. */
let queue = null;

export function getChefQueue() {
  // K2 (#175): a dish moving up re-times its question and tells the chef.
  if (!queue) queue = createChefQueue({ store: createChefQueueStore(), onPromoted: (e) => onChefPromoted(e) });
  return queue;
}
```

- [ ] **Step 9: Run the start-notice tests**

Run: `cd server && node --test --test-timeout=120000 src/services/kitchen/__tests__/startNotice.test.js src/services/voice/__tests__/lines.test.js`
Expected: PASS, 0 failures.

- [ ] **Step 10: Commit**

```bash
git add server/src/services/voice/lines.js server/src/services/voice/__tests__/lines.test.js server/src/services/kitchen/startNotice.js server/src/services/kitchen/chefQueue.instance.js server/src/services/kitchen/__tests__/startNotice.test.js
git commit -m "feat(chotu): the chef hears which dish to start when their current one is done (K2, #175)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Full regression run

- [ ] **Step 1: Run every K1 + K2 test file under plain `node --test`**

Run:
```bash
cd server && node --test --test-timeout=120000 $(git diff --name-only 1f23e944..HEAD -- '*.test.js' | sed 's#^server/##')
```
Expected: 0 failures.

- [ ] **Step 2: Run the whole node:test half, one file at a time**

`npm run test:node` cannot finish as one command (five unrelated files hang on `voice-engine` too: marketing.controller, menuAddonsPersistence.repro, menuTaxExempt, menuZonePersistence, marketingReview.routes). Run each file alone with a 150 s alarm (macOS has no `timeout`):

```bash
cd server && grep -rl "from 'node:test'" src --include='*.test.js' | sort \
  | xargs -P 6 -I{} bash -c 'perl -e "alarm 150; exec @ARGV" node --test --test-timeout=120000 "{}" >/dev/null 2>&1; echo "$? {}"' \
  | grep -v '^0 ' | sort -k2
```
Expected: only these 24 files, all already non-clean on `voice-engine` 1f23e944 — routeCoverage, groupLeaderboard, groupOffers, groupSummary, brainAdvisor, cms.controller, expenses.controller, groupMemberAdmin, hubSnapshot, marketing.controller, menuAddonsPersistence.repro, menuTaxExempt, menuZonePersistence, quickPurchase, marketingReview.routes, opsNotification, aggregatorSync.service, blogPolicy, blogPost.service, gstCollected, salesIdentity, sessionInvoiceClassic, sessionManagerCircuit, todaySummary. Any other file is a regression: re-run it alone, then on a `git worktree add --detach <tmp> 57fe41f6` checkout, and report verbatim.

- [ ] **Step 3: Run the vitest half**

Run: `cd server && npm run test:vitest 2>&1 | tail -20`
Expected: the same 5 files / 13 tests fail as on base (expenses.integration, phonepeConfirm, publicKioskConfig, kot.guard, printer.guard); nothing new.

- [ ] **Step 4: Grep the launch-path invariants**

Run: `git diff 57fe41f6 --stat -- server/src/services/kitchen/kitchenConsumer.js`
Expected: no output.

Run: `grep -rn "currentStock" server/src/services/kitchen/chefEstimate.js server/src/services/kitchen/askTiming.js server/src/services/kitchen/startNotice.js`
Expected: no output.

Run: `grep -rln "mock.module" server/src --include='*.test.js'`
Expected: no output.

- [ ] **Step 5: Report to Swati.** Do not push or open a PR without an explicit yes.
