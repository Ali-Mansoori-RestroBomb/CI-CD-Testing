# Dine-in Check Numbers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A dine-in table gets one non-skipping check number; each round stays its own Order + KOT via a round-suffixed order number (`ORD-1095-2`) that never advances the base counter.

**Architecture:** Base orders (first round of a table, and all counter/delivery/room/internal orders) keep today's numbering and leave `checkNumber` null (reads fall back to `orderNumber`). A later round on an open session sets an explicit `checkNumber` (the session's base number) + `orderNumber = <check>-<roundSeq>`, where `roundSeq` is reserved atomically via `TableSession.$inc(roundCount)` so concurrent rounds can't collide. All of this lives in one small tested helper (`checkNumber.service.js`) called by both order-creation paths. Display/receipt/KOT read `checkNumber || orderNumber`.

**Tech Stack:** Node/Express ESM (`server/src`), Mongoose, `node:test` + `mongodb-memory-server`; React (`client/src`).

## Global Constraints

- Server is **ES modules**; API error shape `{ error: 'message' }`.
- Server tests: `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>` (mongodb-memory-server only).
- Client tests/build: nvm node 22 (`nvm use 22`) then `npx vitest run` / `npm run build`.
- **Preserve the order-number P0 fix:** base numbers are gap-immune max+1 (`computeNextOrderNumber`, `$match: {orderNumber: /^ORD-\d+$/}`) with E11000 retry in `save()`/`create()`. Round-suffixed numbers (`ORD-1095-2`) MUST stay excluded from that base max computation (they already are — the regex requires end-anchored digits).
- **Round-suffix format is exactly** `` `${checkNumber}-${roundSeq}` `` (e.g. `ORD-1095-2`), `roundSeq` starting at **2** for the second round.
- **Fallback everywhere a number is read/displayed:** `order.checkNumber || order.orderNumber` (legacy rows have no `checkNumber`).
- Standalone orders (counter / delivery / room-service / internal bogus) are NEVER round-suffixed: `checkNumber` stays null → fallback = their own `orderNumber`.
- Commit on `repairtree`; do NOT push to origin (user gates pushes).

---

### Task 1: Model fields — `Order.checkNumber/roundSeq` + `TableSession.checkNumber/roundCount`

**Files:**
- Modify: `server/src/models/Order.js`
- Modify: `server/src/models/TableSession.js`
- Test: `server/src/models/checkNumberFields.test.js` (create)

**Interfaces:**
- Produces: `Order.checkNumber` (String, indexed, default undefined), `Order.roundSeq` (Number, default 1); `TableSession.checkNumber` (String, default null), `TableSession.roundCount` (Number, default 0).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/checkNumberFields.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, TableSession;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('./Order.js'));
  ({ default: TableSession } = await import('./TableSession.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('check-number fields', () => {
  it('Order defaults roundSeq 1 and leaves checkNumber unset', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'counter', items: [] });
    assert.equal(o.roundSeq, 1);
    assert.equal(o.checkNumber, undefined);
  });
  it('Order stores a check number + round seq', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'dine_in', items: [], orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2 });
    assert.equal(o.checkNumber, 'ORD-0100');
    assert.equal(o.roundSeq, 2);
  });
  it('TableSession defaults roundCount 0 + null checkNumber', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    assert.equal(s.roundCount, 0);
    assert.equal(s.checkNumber, null);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/checkNumberFields.test.js`
Expected: FAIL (`roundSeq`/`checkNumber` undefined on the model).

- [ ] **Step 3: Add the fields**

In `server/src/models/Order.js`, add to the schema (near `orderNumber`):
```js
    // Dine-in check numbering: a table's bill number (one per session). Null on standalone
    // orders → reads fall back to orderNumber. Later rounds set it to the session's base number.
    checkNumber: { type: String, index: true },
    roundSeq: { type: Number, default: 1 }, // 1 = first round / standalone; 2,3… = later rounds
```
In `server/src/models/TableSession.js`, add to the schema:
```js
    checkNumber: { type: String, default: null }, // base order number of this table's bill
    roundCount: { type: Number, default: 0 },      // rounds punched on this session so far
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/checkNumberFields.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/models/TableSession.js server/src/models/checkNumberFields.test.js
git commit -m "feat(check-number): Order.checkNumber/roundSeq + TableSession.checkNumber/roundCount"
```

---

### Task 2: `checkNumber.service.js` — reserve a round, finalize the first check

**Files:**
- Create: `server/src/services/checkNumber.service.js`
- Test: `server/src/services/checkNumber.service.test.js`

**Interfaces:**
- Consumes: `TableSession` model (Task 1 fields).
- Produces:
  - `async function reserveRoundNumbering(session) → { orderNumber, checkNumber, roundSeq } | null`. Returns `null` when `session` is falsy or `session.checkNumber` is not yet set (→ caller makes a base order). Otherwise atomically `$inc`'s `roundCount` and returns `{ orderNumber: \`${checkNumber}-${roundCount}\`, checkNumber, roundSeq: roundCount }`.
  - `async function finalizeFirstCheck(session, order) → void`. When `session` exists and has no `checkNumber` yet, sets `session.checkNumber = order.orderNumber`, `roundCount = 1` (persisted). No-op otherwise.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/checkNumber.service.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, TableSession, reserveRoundNumbering, finalizeFirstCheck;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: TableSession } = await import('../models/TableSession.js'));
  ({ reserveRoundNumbering, finalizeFirstCheck } = await import('./checkNumber.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await TableSession.deleteMany({}); });

describe('checkNumber.service', () => {
  it('returns null when the session has no check number yet (first round → base)', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    assert.equal(await reserveRoundNumbering(s), null);
    assert.equal(await reserveRoundNumbering(null), null);
  });

  it('finalizeFirstCheck stamps the session with the base order number', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId() });
    await finalizeFirstCheck(s, { orderNumber: 'ORD-0100' });
    const reloaded = await TableSession.findById(s._id).lean();
    assert.equal(reloaded.checkNumber, 'ORD-0100');
    assert.equal(reloaded.roundCount, 1);
  });

  it('reserveRoundNumbering suffixes subsequent rounds, incrementing roundCount', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(), checkNumber: 'ORD-0100', roundCount: 1 });
    const r2 = await reserveRoundNumbering(s);
    assert.deepEqual(r2, { orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2 });
    const r3 = await reserveRoundNumbering(await TableSession.findById(s._id));
    assert.equal(r3.orderNumber, 'ORD-0100-3');
    assert.equal(r3.roundSeq, 3);
  });

  it('concurrent reservations get distinct round seqs (atomic $inc)', async () => {
    const s = await TableSession.create({ restaurantId: new mongoose.Types.ObjectId(), tableId: new mongoose.Types.ObjectId(), checkNumber: 'ORD-0100', roundCount: 1 });
    const [a, b] = await Promise.all([reserveRoundNumbering(s), reserveRoundNumbering(s)]);
    assert.notEqual(a.roundSeq, b.roundSeq);
    assert.deepEqual([a.roundSeq, b.roundSeq].sort(), [2, 3]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/checkNumber.service.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement the service**

```js
// server/src/services/checkNumber.service.js
import TableSession from '../models/TableSession.js';

/**
 * Reserve a numbering slot for a punch on a table session.
 * Returns null for the FIRST round (no checkNumber yet) or when there is no session —
 * the caller then creates a normal base order (pre-save assigns ORD-N; checkNumber left null).
 * For a later round, atomically bumps roundCount and returns the suffixed order number.
 */
export async function reserveRoundNumbering(session) {
  if (!session || !session.checkNumber) return null;
  const updated = await TableSession.findOneAndUpdate(
    { _id: session._id },
    { $inc: { roundCount: 1 } },
    { new: true },
  ).lean();
  const roundSeq = updated.roundCount;
  return { orderNumber: `${updated.checkNumber}-${roundSeq}`, checkNumber: updated.checkNumber, roundSeq };
}

/**
 * After a base (first-round) order saves, stamp its number onto the session as the check number.
 * No-op for standalone orders (no session) or a session that already has a check number.
 */
export async function finalizeFirstCheck(session, order) {
  if (!session || session.checkNumber || !order?.orderNumber) return;
  await TableSession.updateOne(
    { _id: session._id, checkNumber: null },
    { $set: { checkNumber: order.orderNumber, roundCount: 1 } },
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/checkNumber.service.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/checkNumber.service.js server/src/services/checkNumber.service.test.js
git commit -m "feat(check-number): reserveRoundNumbering + finalizeFirstCheck service"
```

---

### Task 3: Wire numbering into `createManualOrder`

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`)
- Test: `server/src/controllers/checkNumber.controller.test.js` (create)

**Interfaces:**
- Consumes: `reserveRoundNumbering`, `finalizeFirstCheck` (Task 2); the existing session variable (`let session = null` block) and `new Order(orderData); await order.save()`.
- Produces: first dine-in round → base `ORD-N`, `checkNumber` null, session stamped; later round on the same open session → `orderNumber ORD-N-<seq>`, `checkNumber ORD-N`, base counter unchanged; counter/delivery/internal → never suffixed.

- [ ] **Step 1: Read the session + order-creation region**

Run: `cd server && grep -n "let session = null;\|const order = new Order(orderData)\|await order.save()" src/controllers/order.controller.js`
Expected: locate the session block and the `new Order(orderData)` / first `await order.save()` inside `createManualOrder` (the higher line numbers; the lower ones belong to the PWA `createOrder`).

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/checkNumber.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, Table, TableSession, createManualOrder;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: Table } = await import('../models/Table.js'));
  ({ default: TableSession } = await import('../models/TableSession.js'));
  await import('../models/Restaurant.js'); await import('../models/StockLog.js'); await import('../models/Ingredient.js');
  ({ createManualOrder } = await import('./order.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

async function seed() {
  const rid = new mongoose.Types.ObjectId();
  await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
  const table = await Table.create({ restaurantId: rid, tableNumber: 5, tableType: 'dine_in', isActive: true, qrToken: `t_${rid}_5` });
  const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 50, category: 'Bev', isAvailable: true });
  return { rid, table, mi };
}
function req(rid, table, mi) {
  return {
    params: { restaurantId: String(rid) },
    user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'M' },
    app: { get: () => null },
    body: { orderType: 'dine_in', tableId: String(table._id), items: [{ menuItemId: String(mi._id), name: 'Tea', price: 50, quantity: 1 }] },
  };
}

describe('createManualOrder check numbering', () => {
  it('first round → base number, checkNumber null, session stamped', async () => {
    const { rid, table, mi } = await seed();
    const res = mockRes();
    await createManualOrder(req(rid, table, mi), res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));
    const o = await Order.findOne({ restaurantId: rid }).lean();
    assert.match(o.orderNumber, /^ORD-\d+$/);
    assert.ok(!o.checkNumber);          // base order → fallback = orderNumber
    assert.equal(o.roundSeq, 1);
    const sess = await TableSession.findOne({ restaurantId: rid, tableId: table._id }).lean();
    assert.equal(sess.checkNumber, o.orderNumber);
    assert.equal(sess.roundCount, 1);
  });

  it('second round on the same table → suffixed number sharing the check, base counter NOT advanced', async () => {
    const { rid, table, mi } = await seed();
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // round 1
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // round 2
    const orders = await Order.find({ restaurantId: rid }).sort({ createdAt: 1 }).lean();
    assert.equal(orders.length, 2);
    const base = orders[0].orderNumber;                 // e.g. ORD-0001
    assert.equal(orders[1].orderNumber, `${base}-2`);   // round 2 suffixed
    assert.equal(orders[1].checkNumber, base);
    assert.equal(orders[1].roundSeq, 2);
  });

  it('a different table gets the very next base number — no skip', async () => {
    const { rid, table, mi } = await seed();
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // table5 round1 = ORD-0001
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // table5 round2 = ORD-0001-2 (no base bump)
    const table2 = await Table.create({ restaurantId: rid, tableNumber: 6, tableType: 'dine_in', isActive: true, qrToken: `t_${rid}_6` });
    await createManualOrder(req(rid, table2, mi), mockRes(), (e) => { if (e) throw e; });
    const t2order = await Order.findOne({ restaurantId: rid, tableNumber: 6 }).lean();
    assert.equal(t2order.orderNumber, 'ORD-0002'); // NOT ORD-0003 — round 2 did not consume a base number
  });

  it('a counter order is standalone — never suffixed, checkNumber null', async () => {
    const { rid, mi } = await seed();
    const r = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'M' }, app: { get: () => null },
      body: { orderType: 'counter', items: [{ menuItemId: String(mi._id), name: 'Tea', price: 50, quantity: 1 }] } };
    await createManualOrder(r, mockRes(), (e) => { if (e) throw e; });
    const o = await Order.findOne({ restaurantId: rid, orderType: 'counter' }).lean();
    assert.match(o.orderNumber, /^ORD-\d+$/);
    assert.ok(!o.checkNumber);
  });
});
```

- [ ] **Step 3: Import the helper**

At the top of `order.controller.js` add:
```js
import { reserveRoundNumbering, finalizeFirstCheck } from '../services/checkNumber.service.js';
```

- [ ] **Step 4: Reserve numbering before `new Order(orderData)` (createManualOrder)**

After the session is resolved (the `let session = null; if (!isCounter) { … }` block completes) and BEFORE `const order = new Order(orderData)`, add:
```js
    // Dine-in check numbering: a later round on an open session gets a suffixed number sharing the
    // session's check; the first round / standalone orders fall through to the base generator.
    const roundNumbering = await reserveRoundNumbering(session);
    if (roundNumbering) {
      orderData.orderNumber = roundNumbering.orderNumber;
      orderData.checkNumber = roundNumbering.checkNumber;
      orderData.roundSeq = roundNumbering.roundSeq;
    }
```
(If `orderData` is a `const` object literal built inline, set these on it after construction as shown; `orderData` is a plain object so assigning new keys is fine.)

- [ ] **Step 5: Stamp the session after the base order saves**

Immediately AFTER the first `await order.save();` in `createManualOrder`, add:
```js
    await finalizeFirstCheck(session, order); // first round → record the session's check number
```
(`finalizeFirstCheck` is a no-op for round orders and standalone orders, so it is always safe to call.)

- [ ] **Step 6: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/checkNumber.controller.test.js`
Expected: PASS (4 tests).

- [ ] **Step 7: Run the order-number P0 + manual-order regression**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/checkNumber.controller.test.js src/controllers/createManualOrder.noToken.test.js src/controllers/internalPunch.controller.test.js src/controllers/internalSeparation.test.js`
Expected: all pass (round numbering doesn't regress internal/standalone/base paths).

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/checkNumber.controller.test.js
git commit -m "feat(check-number): createManualOrder assigns per-table check numbers + round suffixes"
```

---

### Task 4: Wire numbering into the PWA `createOrder` path

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createOrder`)
- Test: extend `server/src/controllers/checkNumber.controller.test.js`

**Interfaces:**
- Consumes: the same `reserveRoundNumbering` / `finalizeFirstCheck`.
- Produces: customer-PWA dine-in rounds on a table share the check number identically to Fast POS.

- [ ] **Step 1: Locate `createOrder`'s session + order build**

Run: `cd server && awk '/export async function createOrder/,/^}/' src/controllers/order.controller.js | grep -n "session\|new Order\|order.save\|orderData"`
Expected: find where `createOrder` resolves/creates the `TableSession` and builds/saves the order. If `createOrder` does NOT attach a `TableSession` (e.g. it only handles a different flow), STOP and record in the report that this path has no session and needs no change — do not force it.

- [ ] **Step 2: Add the test (PWA path shares the check)**

Append to `checkNumber.controller.test.js` a test that drives `createOrder` (import it in the `before` block: `({ createManualOrder, createOrder } = await import('./order.controller.js'))`) for two rounds on one table via the public flow the controller expects (mirror an existing `createOrder`/public order test's request shape — read `src/controllers/createOrder.closed.test.js` for the exact `req` shape and required models), asserting the second round's `orderNumber` is `<base>-2` and `checkNumber === base`.

If Step 1 found that `createOrder` shares the same session-resolution code with `createManualOrder` (or has no session), adapt: only add the wiring where a session is actually resolved.

- [ ] **Step 3: Wire the helper into `createOrder`**

Apply the SAME two edits as Task 3 Steps 4–5 at `createOrder`'s session-resolution and its `await order.save()`:
```js
    const roundNumbering = await reserveRoundNumbering(session);
    if (roundNumbering) {
      orderData.orderNumber = roundNumbering.orderNumber;
      orderData.checkNumber = roundNumbering.checkNumber;
      orderData.roundSeq = roundNumbering.roundSeq;
    }
```
and after its `await order.save();`:
```js
    await finalizeFirstCheck(session, order);
```
Use the actual local variable names for the session and order objects in `createOrder` (they may differ; adapt).

- [ ] **Step 4: Run the test**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/checkNumber.controller.test.js src/controllers/createOrder.closed.test.js`
Expected: PASS (existing createOrder suite still green).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/checkNumber.controller.test.js
git commit -m "feat(check-number): PWA createOrder shares the table check number"
```

---

### Task 5: Display the check number on the Orders page

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx`

**Interfaces:**
- Consumes: `order.checkNumber` (may be undefined → fall back to `order.orderNumber`); the existing `mergeDineInBySession` / `RoundsTag`.
- Produces: every order-number render uses `checkNumber || orderNumber`; merged dine-in rows read the group's check number.

- [ ] **Step 1: Make the merged group carry the check number**

In `mergeDineInBySession` (in `OrdersPage.jsx`), the merged object spreads `...first`. Add an explicit check number so the row shows the shared bill number:
```js
    return {
      ...first,
      _isGroup: true,
      _rounds: rounds,
      _roundCount: rounds.length,
      checkNumber: first.checkNumber || first.orderNumber,
      items: rounds.flatMap((r) => r.items || []),
      total: rounds.reduce((s, r) => s + (Number(r.total) || 0), 0),
      status: pickGroupStatus(rounds),
    };
```

- [ ] **Step 2: Render `checkNumber || orderNumber` in the number cells**

Both order-number cells render:
`{order.orderType === 'counter' && order.tokenNumber ? \`Token #${order.tokenNumber}\` : \`#${order.orderNumber}\`}`
Change `#${order.orderNumber}` → `` #${order.checkNumber || order.orderNumber} `` in BOTH cells (table view and card view — search the file for `#${order.orderNumber}`; there are two).

- [ ] **Step 3: Verify build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/OrdersPage.jsx
git commit -m "feat(check-number): Orders page shows the table check number"
```

---

### Task 6: Check number on the receipt + KOT

**Files:**
- Modify: `server/src/services/printer.service.js` (`buildEscPosSessionInvoice`, `escPosOrderBody`)
- Modify: `server/src/services/kot.service.js` (`printOrderKOT`)
- Test: extend an existing printer/kot test OR add `server/src/services/checkNumberPrint.test.js`

**Interfaces:**
- Consumes: `order.checkNumber || order.orderNumber`; `order.roundSeq`.
- Produces: the session invoice header + per-order receipt show the check number; the KOT slip shows `<check> · Round <n>`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/checkNumberPrint.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escPosOrderBody } from './printer.service.js';

function bufToText(buf) { return Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf); }

describe('receipt shows the check number', () => {
  it('escPosOrderBody prints checkNumber when present (round 2)', () => {
    const order = { orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2, items: [{ name: 'Tea', price: 50, quantity: 1 }], createdAt: new Date('2026-07-04T10:00:00Z') };
    const text = bufToText(escPosOrderBody(order, { settings: {} }));
    assert.ok(text.includes('ORD-0100'), 'should show the check number');
  });
  it('falls back to orderNumber when no checkNumber (legacy)', () => {
    const order = { orderNumber: 'ORD-0042', items: [{ name: 'Tea', price: 50, quantity: 1 }], createdAt: new Date('2026-07-04T10:00:00Z') };
    const text = bufToText(escPosOrderBody(order, { settings: {} }));
    assert.ok(text.includes('ORD-0042'));
  });
});
```

(If `escPosOrderBody` is not exported, add it to the module's exports as part of this task — a named `export function escPosOrderBody`. Confirm the buffer helper matches how other printer tests read output; mirror `kot.service.test.js`'s `bufContains` if present.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/checkNumberPrint.test.js`
Expected: FAIL (receipt prints `Order #ORD-0100-2`, not the check number) or import error if not exported.

- [ ] **Step 3: Use the check number in `escPosOrderBody`**

In `escPosOrderBody`, change the header line that prints `Order #${o.orderNumber || o._id}` to:
```js
  const checkNo = o.checkNumber || o.orderNumber || o._id;
  parts.push(bufLine(`Order #${checkNo}`));
  if (o.roundSeq && o.roundSeq > 1) parts.push(bufLine(`Round ${o.roundSeq}`));
```

- [ ] **Step 4: Use the check number in the session invoice**

In `buildEscPosSessionInvoice`, where it prints `Invoice: ${invoiceNumber}` (or an order identifier), prefer the session's check number when available. If the invoice builder receives `orders`, derive `const checkNo = orders?.[0]?.checkNumber || orders?.[0]?.orderNumber || invoiceNumber;` and print `Bill: ${checkNo}` alongside the existing invoice number (do not remove the invoice/GST number — add the check number line).

- [ ] **Step 5: Use the check number + round in `printOrderKOT`**

In `kot.service.js` `printOrderKOT`, wherever the slip prints the order number, use `order.checkNumber || order.orderNumber` and append the round when `order.roundSeq > 1` (e.g. a line `KOT: ${checkNo}${order.roundSeq > 1 ? ' · Round ' + order.roundSeq : ''}`). Read the current KOT header rendering and match its style/helpers.

- [ ] **Step 6: Run tests**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/checkNumberPrint.test.js src/services/kot.service.test.js`
Expected: new test passes; existing KOT suite still passes (adjust the KOT test only if it asserted the exact old header and your change is correct — if so, update its expectation to the check-number form and note it).

- [ ] **Step 7: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/kot.service.js server/src/services/checkNumberPrint.test.js
git commit -m "feat(check-number): receipt + KOT show the check number (and round)"
```

---

### Task 7: Full regression

**Files:** none (verification).

- [ ] **Step 1: Server — check-number suite + order-number P0 + order paths**

Run:
```bash
cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
  src/models/checkNumberFields.test.js src/services/checkNumber.service.test.js \
  src/controllers/checkNumber.controller.test.js src/services/checkNumberPrint.test.js \
  src/controllers/createManualOrder.noToken.test.js src/controllers/createOrder.closed.test.js \
  src/controllers/internalPunch.controller.test.js src/controllers/internalSeparation.test.js \
  src/controllers/settleCounterOrder.test.js src/services/kot.service.test.js 2>&1 | tail -6
```
Expected: all `pass`, `fail 0`. If any order-number P0 test exists (grep `orderNumber` under `src/**/*.test.js` for a gap-immune/duplicate test), run it too and confirm green.

- [ ] **Step 2: Client — build + orders view**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`.

- [ ] **Step 3: Manual smoke (dev servers, a demo cafe)**

- Fast POS → free table → punch round 1 → Orders page shows one row `#ORD-000N`.
- Same table → add items → punch round 2 → Orders page still ONE row, same `#ORD-000N`, "2 rounds"; kitchen/KDS shows the round-2 KOT separately.
- A different table → next number is `ORD-000(N+1)` — **no skip**.
- Counter order → its own `ORD-...`, unchanged.

- [ ] **Step 4: Commit (if any smoke fixes)**

```bash
git add -A && git commit -m "test(check-number): full regression green"
```

---

## Self-Review Notes (author)

- **Spec coverage:** §4 model → T1; §5 numbering (base vs round, atomic reserve, base counter untouched) → T2/T3; PWA path → T4; §6 KOT unchanged (each round its own Order/KOT) → inherent + T6 slip label; §7 display (Orders page, receipt, KOT) → T5/T6; §8 fallback `checkNumber||orderNumber` → T5/T6 + base-order-null in T3; standalone never suffixed → T3; concurrency → T2.
- **Type consistency:** `reserveRoundNumbering(session) → {orderNumber,checkNumber,roundSeq}|null` and `finalizeFirstCheck(session, order)` identical across T2/T3/T4; suffix format `` `${checkNumber}-${roundSeq}` `` consistent T2↔T3↔spec; fields `checkNumber`/`roundSeq`/`roundCount` consistent T1↔T2↔T3.
- **P0 preserved:** base generator regex `/^ORD-\d+$/` already excludes suffixed numbers; base orders leave `orderNumber` unset (pre-save assigns) so the E11000 retry path is unchanged; round orders reserve `roundSeq` atomically so they don't collide and never hit the base-regen retry.
- **Adaptation points flagged in-task:** T4 Step 1 (createOrder may not resolve a session — skip if so), T6 (export `escPosOrderBody` if needed; KOT header style).
