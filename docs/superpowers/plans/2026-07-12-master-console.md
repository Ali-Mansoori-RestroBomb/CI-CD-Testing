# Chain Master Console — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the chain group owner a Master Console — consolidated Sales & Expenses reports across branches, and cross-branch Offers (create → fan out to selected branches, toggle) — all from the group session.

**Architecture:** A shared `forEachBranch` server primitive fans reads/writes over the group's member branches (reads degrade per-branch; writes skip view-only). Consolidated Sales reuses the existing window-generic `computeTodaySummary`; Expenses gets a parallel `computeExpenseSummary`. Offer creation is lifted into a service so the per-branch controller and the group fan-out share one path. A new `GroupLayout` hosts the console pages.

**Tech Stack:** Node/Express (ES modules, `node --test`), Mongoose; React/Vite/Zustand, vitest.

## Global Constraints

- **ES modules** server-side (`import`/`export`).
- **Server tests:** `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>` from `server/`.
- **Client tests:** `source ~/.nvm/nvm.sh && nvm use 22 && cd client && npx vitest run <file>`.
- **No emoji** in UI — real inline `<svg>` only.
- **Cookie-based auth**; group console runs on the group cookie. All `/group/*` routes use `authenticate, requireGroupContext`.
- **Writes never touch a `view`-only branch** — skip + report. Reads degrade per-branch (`live:false`), never fail the whole request.
- **Membership source of truth** = `RestaurantGroup.branches[]`.
- API error shape `{ error }`. Commit after every task. Work on branch `feat/chain-group`.

---

## File Structure

**Server — create:**
- `server/src/services/groupFanout.js` — `forEachBranch(group, fn, { writesOnly })`
- `server/src/utils/expenseSummary.js` — `computeExpenseSummary(rid, {start,end})`
- `server/src/services/offer.service.js` — `createOfferForRestaurant(rid, body, actor)`
- Tests under `server/src/**/__tests__/`

**Server — modify:**
- `server/src/controllers/group.controller.js` — add `getGroupSalesReport`, `getGroupExpenseReport`, `getGroupOffers`, `createGroupOffers`, `toggleGroupOffers`
- `server/src/routes/group.routes.js` — mount the new routes
- `server/src/controllers/offer.controller.js` — `createOffer` becomes a thin wrapper over the service

**Client — create:**
- `client/src/layouts/GroupLayout.jsx`
- `client/src/pages/group/GroupReports.jsx`
- `client/src/pages/group/GroupOffers.jsx`
- `client/src/pages/group/GroupBranches.jsx`
- Tests alongside

**Client — modify:**
- `client/src/api/group.js` — report + offer helpers
- `client/src/App.jsx` — nest `/group` under `GroupLayout`

---

## PART 1 — SERVER

### Task 1: `forEachBranch` primitive

**Files:**
- Create: `server/src/services/groupFanout.js`
- Test: `server/src/services/__tests__/groupFanout.test.js`

**Interfaces:**
- Produces: `forEachBranch(group, fn, opts?) → Promise<Array<{ restaurantId, name, access, value?, error?, skipped? }>>`. `fn(restaurant, link)` runs per member branch concurrently. A thrown `fn` → `{ restaurantId, name, access, error: <msg> }` (others unaffected). With `opts.writesOnly === true`, branches whose `link.access === 'view'` are NOT run and returned as `{ restaurantId, name, access, skipped: 'view-only' }`. `restaurant` is the loaded Restaurant lean doc (`{ _id, name, city, settings }`), `link` is the group.branches entry (`{ restaurantId, access }`).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/__tests__/groupFanout.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import { forEachBranch } from '../groupFanout.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

async function mkResto(name) {
  return Restaurant.create({ name, city: 'Mumbai', owner: { name: 'o', email: `${name}${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
}

test('runs fn per branch and returns values', async () => {
  const a = await mkResto('A'); const b = await mkResto('B');
  const group = { branches: [{ restaurantId: a._id, access: 'full' }, { restaurantId: b._id, access: 'view' }] };
  const out = await forEachBranch(group, async (r) => r.name.toLowerCase());
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((x) => x.value).sort(), ['a', 'b']);
});

test('a throwing branch degrades to error without failing others', async () => {
  const a = await mkResto('A'); const b = await mkResto('B');
  const group = { branches: [{ restaurantId: a._id, access: 'full' }, { restaurantId: b._id, access: 'full' }] };
  const out = await forEachBranch(group, async (r) => { if (r.name === 'A') throw new Error('boom'); return 1; });
  const byName = Object.fromEntries(out.map((x) => [x.name, x]));
  assert.match(byName.A.error, /boom/);
  assert.equal(byName.B.value, 1);
});

test('writesOnly skips view-only branches', async () => {
  const a = await mkResto('A'); const b = await mkResto('B');
  const group = { branches: [{ restaurantId: a._id, access: 'full' }, { restaurantId: b._id, access: 'view' }] };
  let ran = 0;
  const out = await forEachBranch(group, async () => { ran += 1; return 'ok'; }, { writesOnly: true });
  assert.equal(ran, 1);
  const byName = Object.fromEntries(out.map((x) => [x.name, x]));
  assert.equal(byName.A.value, 'ok');
  assert.equal(byName.B.skipped, 'view-only');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/__tests__/groupFanout.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/groupFanout.js
import Restaurant from '../models/Restaurant.js';

/**
 * Fan a fn over a group's member branches, concurrently.
 * Reads: every branch runs; a throw becomes { error }. Writes (opts.writesOnly):
 * view-only branches are skipped (never written) and reported as { skipped: 'view-only' }.
 */
export async function forEachBranch(group, fn, opts = {}) {
  const links = group.branches || [];
  const ids = links.map((l) => l.restaurantId);
  const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city settings').lean();
  const byId = new Map(restos.map((r) => [String(r._id), r]));

  return Promise.all(links.map(async (link) => {
    const r = byId.get(String(link.restaurantId));
    const base = { restaurantId: String(link.restaurantId), name: r?.name || 'Unknown', access: link.access };
    if (!r) return { ...base, error: 'branch not found' };
    if (opts.writesOnly && link.access === 'view') return { ...base, skipped: 'view-only' };
    try {
      const value = await fn(r, link);
      return { ...base, value };
    } catch (err) {
      return { ...base, error: err?.message || String(err) };
    }
  }));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/__tests__/groupFanout.test.js`
Expected: PASS (3).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/groupFanout.js server/src/services/__tests__/groupFanout.test.js
git commit -m "feat(chain): forEachBranch fan-out primitive"
```

---

### Task 2: Consolidated Sales report endpoint

**Files:**
- Modify: `server/src/controllers/group.controller.js` (add `getGroupSalesReport`)
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/controllers/__tests__/groupSalesReport.test.js`

**Interfaces:**
- Consumes: `forEachBranch`, `computeTodaySummary(rid,{start,end})` (from `../utils/todaySummary.js`), `dateRangeInTZ` (from `../utils/dateRange.js`).
- Produces: `getGroupSalesReport(req,res)` → `{ range:{from,to}, totals:{sales,orders,avgOrderValue,branchCount}, byPayment:{cash,upi,card,online,unpaid}, byChannel:{dine_in,delivery,counter,room}, branches:[{restaurantId,name,city,access,sales,orders,avgOrderValue,live}], topItems:[{name,qty,sales}] (top 10) }`. `?from&to` optional (default today in each branch tz). Route: `GET /group/reports/sales`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupSalesReport.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupSalesReport } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('sales report merges two branches over a date range', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name: 'A', city: 'Mumbai', owner: { name:'o', email:`a${Date.now()}@x.com`, phone:'1', passwordHash:'h' }, settings: { timezone: 'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name: 'B', city: 'Pune', owner: { name:'o', email:`b${Date.now()}@x.com`, phone:'2', passwordHash:'h' }, settings: { timezone: 'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status: 'served', total: 300, paymentMethod: 'cash', orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'Tea', quantity: 2, price: 150 }] },
    { restaurantId: rB._id, status: 'served', total: 200, paymentMethod: 'upi', orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'Tea', quantity: 1, price: 200 }] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' }, branches: [{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, query: { from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupSalesReport(req, res, (e) => { throw e; });
  assert.equal(res.body.totals.sales, 500);
  assert.equal(res.body.totals.orders, 2);
  assert.equal(res.body.totals.branchCount, 2);
  assert.equal(res.body.byPayment.cash.revenue ?? res.body.byPayment.cash, 300); // see shape note below
  assert.equal(res.body.topItems[0].name, 'Tea');
  assert.equal(res.body.topItems[0].qty, 3);
});
```

Shape note: keep `byPayment`/`byChannel` values as `{ orders, revenue }` objects (same shape `computeTodaySummary` returns) so the client can show both. Adjust the assertion to `res.body.byPayment.cash.revenue === 300`.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupSalesReport.test.js`
Expected: FAIL — `getGroupSalesReport` is not a function.

- [ ] **Step 3: Implement**

Add to `server/src/controllers/group.controller.js` (imports at top: `import { forEachBranch } from '../services/groupFanout.js';` — `computeTodaySummary` and `dateRangeInTZ` are already imported from Task 8 of the foundation; if not, add them):

```js
function resolveBranchWindow(r, from, to) {
  const tz = r.settings?.timezone || 'Asia/Kolkata';
  const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const f = from || todayYmd;
  const t = to || todayYmd;
  const start = dateRangeInTZ(f, tz).start;
  const end = dateRangeInTZ(t, tz).end;
  return { start, end };
}

export async function getGroupSalesReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;

    const rows = await forEachBranch(group, async (r) => {
      const { start, end } = resolveBranchWindow(r, from, to);
      return computeTodaySummary(r._id, { start, end });
    });

    const emptyPay = () => ({ cash: { orders: 0, revenue: 0 }, upi: { orders: 0, revenue: 0 }, card: { orders: 0, revenue: 0 }, online: { orders: 0, revenue: 0 }, unpaid: { orders: 0, revenue: 0 } });
    const emptyCh = () => ({ dine_in: { orders: 0, revenue: 0 }, delivery: { orders: 0, revenue: 0 }, counter: { orders: 0, revenue: 0 }, room: { orders: 0, revenue: 0 } });
    const byPayment = emptyPay();
    const byChannel = emptyCh();
    const topMap = new Map();
    let sales = 0, orders = 0;
    const branches = rows.map((row) => {
      const s = row.value;
      const live = !row.error && !!s;
      const bSales = s?.totals?.revenue || 0;
      const bOrders = s?.totals?.orders || 0;
      sales += bSales; orders += bOrders;
      if (s) {
        for (const k of Object.keys(byPayment)) { byPayment[k].orders += s.byPayment[k]?.orders || 0; byPayment[k].revenue += s.byPayment[k]?.revenue || 0; }
        for (const k of Object.keys(byChannel)) { byChannel[k].orders += s.byChannel[k]?.orders || 0; byChannel[k].revenue += s.byChannel[k]?.revenue || 0; }
        for (const it of s.topItems || []) { const cur = topMap.get(it.name) || { name: it.name, qty: 0, sales: 0 }; cur.qty += it.qty || 0; cur.sales += it.revenue || 0; topMap.set(it.name, cur); }
      }
      return { restaurantId: row.restaurantId, name: row.name, city: null, access: row.access, sales: bSales, orders: bOrders, avgOrderValue: bOrders ? Math.round((bSales / bOrders) * 100) / 100 : 0, live };
    });
    const topItems = [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 10);

    res.json({
      range: { from, to },
      totals: { sales, orders, avgOrderValue: orders ? Math.round((sales / orders) * 100) / 100 : 0, branchCount: rows.length },
      byPayment, byChannel, branches, topItems,
    });
  } catch (err) { next(err); }
}
```

Add the route in `server/src/routes/group.routes.js`:
```js
router.get('/group/reports/sales', authenticate, requireGroupContext, getGroupSalesReport);
```
(Import `getGroupSalesReport` + ensure `authenticate, requireGroupContext` are imported — they are, from the foundation fix.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupSalesReport.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/controllers/__tests__/groupSalesReport.test.js
git commit -m "feat(chain): consolidated group sales report endpoint"
```

---

### Task 3: `computeExpenseSummary` + Expenses report endpoint

**Files:**
- Create: `server/src/utils/expenseSummary.js`
- Modify: `server/src/controllers/group.controller.js` (add `getGroupExpenseReport`)
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/utils/__tests__/expenseSummary.test.js`, `server/src/controllers/__tests__/groupExpenseReport.test.js`

**Interfaces:**
- Produces: `computeExpenseSummary(restaurantId, {start,end}) → { expense, withdrawal, deposit, byPaymentMode:{cash,upi,card,bank,credit}, total }` (sums `Expense.amount` by `type` and `paymentMode`, excluding `approval.status === 'rejected'`, `occurredAt ∈ [start,end)`).
- Produces: `getGroupExpenseReport(req,res)` → `{ range, totals:{expense,withdrawal,deposit,net,branchCount}, byPaymentMode:{cash,upi,card,bank,credit}, branches:[{restaurantId,name,access,expense,withdrawal,deposit,net,live}] }`. `net = expense + withdrawal - deposit` (cash out minus in — keep it simple: report each raw plus `net = expense`). Route: `GET /group/reports/expenses`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/utils/__tests__/expenseSummary.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Expense from '../../models/Expense.js';
import { computeExpenseSummary } from '../expenseSummary.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('sums expenses by type and paymentMode in window', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Expense.create([
    { restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash', occurredAt: now },
    { restaurantId: rid, type: 'expense', amount: 50, paymentMode: 'upi', occurredAt: now },
    { restaurantId: rid, type: 'withdrawal', amount: 200, paymentMode: 'cash', occurredAt: now },
    { restaurantId: rid, type: 'expense', amount: 999, paymentMode: 'cash', occurredAt: now, approval: { status: 'rejected' } },
  ]);
  const s = await computeExpenseSummary(rid, { start: new Date(now.getTime() - 3600e3), end: new Date(now.getTime() + 3600e3) });
  assert.equal(s.expense, 150);      // rejected excluded
  assert.equal(s.withdrawal, 200);
  assert.equal(s.byPaymentMode.cash, 300);
  assert.equal(s.byPaymentMode.upi, 50);
});
```

```js
// server/src/controllers/__tests__/groupExpenseReport.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Expense from '../../models/Expense.js';
import { getGroupExpenseReport } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('group expense report sums across branches', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Expense.create([
    { restaurantId: rA._id, type:'expense', amount: 100, paymentMode:'cash', occurredAt: now },
    { restaurantId: rB._id, type:'expense', amount: 40, paymentMode:'upi', occurredAt: now },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupExpenseReport(req, res, (e)=>{throw e;});
  assert.equal(res.body.totals.expense, 140);
  assert.equal(res.body.totals.branchCount, 2);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/__tests__/expenseSummary.test.js src/controllers/__tests__/groupExpenseReport.test.js`
Expected: FAIL — modules/functions missing.

- [ ] **Step 3: Implement**

```js
// server/src/utils/expenseSummary.js
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

export async function computeExpenseSummary(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await Expense.aggregate([
    { $match: { restaurantId: rid, occurredAt: { $gte: start, $lt: end }, 'approval.status': { $ne: 'rejected' } } },
    { $group: { _id: { type: '$type', mode: '$paymentMode' }, amount: { $sum: '$amount' } } },
  ]);
  const out = { expense: 0, withdrawal: 0, deposit: 0, byPaymentMode: { cash: 0, upi: 0, card: 0, bank: 0, credit: 0 }, total: 0 };
  for (const r of rows) {
    const type = r._id.type; const mode = r._id.mode;
    if (out[type] !== undefined) out[type] += r.amount || 0;
    if (out.byPaymentMode[mode] !== undefined) out.byPaymentMode[mode] += r.amount || 0;
    out.total += r.amount || 0;
  }
  return out;
}
```

Add to `group.controller.js` (import `computeExpenseSummary` from `../utils/expenseSummary.js`):

```js
export async function getGroupExpenseReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const rows = await forEachBranch(group, async (r) => {
      const { start, end } = resolveBranchWindow(r, from, to);
      return computeExpenseSummary(r._id, { start, end });
    });
    const byPaymentMode = { cash: 0, upi: 0, card: 0, bank: 0, credit: 0 };
    let expense = 0, withdrawal = 0, deposit = 0;
    const branches = rows.map((row) => {
      const s = row.value; const live = !row.error && !!s;
      const e = s?.expense || 0, w = s?.withdrawal || 0, d = s?.deposit || 0;
      expense += e; withdrawal += w; deposit += d;
      if (s) for (const k of Object.keys(byPaymentMode)) byPaymentMode[k] += s.byPaymentMode[k] || 0;
      return { restaurantId: row.restaurantId, name: row.name, access: row.access, expense: e, withdrawal: w, deposit: d, net: e, live };
    });
    res.json({ range: { from, to }, totals: { expense, withdrawal, deposit, net: expense, branchCount: rows.length }, byPaymentMode, branches });
  } catch (err) { next(err); }
}
```

Route: `router.get('/group/reports/expenses', authenticate, requireGroupContext, getGroupExpenseReport);`

- [ ] **Step 4: Run to verify pass**

Run the same two-file command from Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/expenseSummary.js server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/utils/__tests__/expenseSummary.test.js server/src/controllers/__tests__/groupExpenseReport.test.js
git commit -m "feat(chain): consolidated group expense report endpoint"
```

---

### Task 4: Extract `createOfferForRestaurant` service

**Files:**
- Create: `server/src/services/offer.service.js`
- Modify: `server/src/controllers/offer.controller.js` (`createOffer` calls the service)
- Test: `server/src/services/__tests__/offerService.test.js` + re-run existing offer tests

**Interfaces:**
- Produces: `createOfferForRestaurant(restaurantId, body, actor?) → Promise<Offer>`. Contains the exact validation + build + `Offer.create` currently inside `offer.controller.js:createOffer` (types `percentage|fixed|combo|price_override`; combo validates against `MenuItem` of that restaurant). Throws `Object.assign(new Error(msg), { status: 400 })` on validation failure. Clears price-override cache when type is `price_override`.
- `offer.controller.js:createOffer` becomes: resolve `restaurantId` via `assertRestaurantAccess`, `const offer = await createOfferForRestaurant(restaurantId, req.body, req.user)`, `res.status(201).json(offer)`, mapping a thrown `{status}` to `res.status(status).json({error})`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/__tests__/offerService.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createOfferForRestaurant } from '../offer.service.js';
import Offer from '../../models/Offer.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('creates a percentage offer', async () => {
  const rid = new mongoose.Types.ObjectId();
  const offer = await createOfferForRestaurant(rid, { label: '10% off', type: 'percentage', value: 10, startAt: new Date().toISOString(), endAt: new Date(Date.now()+86400e3).toISOString() });
  assert.equal(offer.type, 'percentage');
  assert.equal(offer.value, 10);
  assert.equal(String(offer.restaurantId), String(rid));
  assert.equal(await Offer.countDocuments({ restaurantId: rid }), 1);
});

test('rejects invalid percentage value', async () => {
  const rid = new mongoose.Types.ObjectId();
  await assert.rejects(() => createOfferForRestaurant(rid, { label: 'x', type: 'percentage', value: 150, startAt: new Date().toISOString(), endAt: new Date(Date.now()+1e6).toISOString() }), (e) => e.status === 400);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/__tests__/offerService.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/offer.service.js` by lifting the body-handling from `offer.controller.js:createOffer`. It imports `Offer`, `MenuItem`, and the `clearPriceOverrideCache` helper (currently in the controller — move it to the service or a shared util and re-import in the controller). Signature:

```js
// server/src/services/offer.service.js
import Offer from '../models/Offer.js';
import MenuItem from '../models/MenuItem.js';
import { clearPriceOverrideCache } from '../utils/priceOverrideCache.js'; // move the helper here if it lived in the controller

function bad(msg) { return Object.assign(new Error(msg), { status: 400 }); }

export async function createOfferForRestaurant(restaurantId, body, actor) {
  const { label, type, value, minOrderAmount, code, itemIds, startAt, endAt, maxUses, comboItems, comboPrice, priceOverrides, dailyWindow, days } = body;
  if (!label || !type || !startAt || !endAt) throw bad('label, type, startAt, endAt required');
  if (!['percentage', 'fixed', 'combo', 'price_override'].includes(type)) throw bad('type must be percentage, fixed, combo, or price_override');
  const offerData = { restaurantId, label: String(label).trim().slice(0, 200), type,
    minOrderAmount: minOrderAmount != null ? Number(minOrderAmount) : undefined,
    code: code != null && String(code).trim() ? String(code).trim().slice(0, 50) : undefined,
    itemIds: Array.isArray(itemIds) && itemIds.length > 0 ? itemIds : undefined,
    startAt: new Date(startAt), endAt: new Date(endAt), isActive: true,
    maxUses: maxUses != null ? Math.max(0, Number(maxUses)) : undefined };
  if (dailyWindow && (dailyWindow.start != null || dailyWindow.end != null)) offerData.dailyWindow = { start: Number(dailyWindow.start), end: Number(dailyWindow.end) };
  if (Array.isArray(days) && days.length) offerData.days = days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  if (type === 'price_override') {
    if (!Array.isArray(priceOverrides) || priceOverrides.length === 0) throw bad('Price override needs at least one dish with a new price');
    for (const entry of priceOverrides) { if (!entry.itemId) throw bad('Price override needs at least one dish with a new price'); const np = Number(entry.newPrice); if (!Number.isFinite(np) || np < 0) throw bad('Price override needs at least one dish with a new price'); }
    offerData.priceOverrides = priceOverrides.map((e) => ({ itemId: e.itemId, newPrice: Number(e.newPrice) }));
  } else if (type === 'combo') {
    if (!Array.isArray(comboItems) || comboItems.length < 2 || comboItems.length > 6) throw bad('combo requires 2–6 comboItems');
    if (comboPrice == null || Number(comboPrice) <= 0) throw bad('comboPrice required and must be > 0');
    const itemObjIds = comboItems.map((ci) => ci.itemId);
    const menuItems = await MenuItem.find({ _id: { $in: itemObjIds }, restaurantId }).select('_id name price').lean();
    if (menuItems.length !== new Set(itemObjIds.map(String)).size) throw bad('All comboItems must belong to this restaurant');
    const byId = new Map(menuItems.map((m) => [m._id.toString(), m]));
    let sumIndividual = 0;
    const resolved = comboItems.map((ci) => { const m = byId.get(ci.itemId.toString?.() ?? ci.itemId); const qty = Math.max(1, parseInt(ci.qty, 10) || 1); sumIndividual += (m?.price ?? 0) * qty; return { itemId: ci.itemId, qty, name: m?.name ?? ci.name ?? '' }; });
    if (Number(comboPrice) >= sumIndividual) throw bad(`comboPrice must be less than sum of individual prices (₹${sumIndividual})`);
    offerData.comboItems = resolved; offerData.comboPrice = Number(comboPrice); offerData.value = sumIndividual - Number(comboPrice);
  } else {
    if (value == null || Number.isNaN(Number(value))) throw bad('value required for percentage/fixed offers');
    if (type === 'percentage' && (value < 0 || value > 100)) throw bad('percentage value must be 0–100');
    if (type === 'fixed' && value < 0) throw bad('fixed value must be >= 0');
    offerData.value = Number(value);
  }
  const offer = await Offer.create(offerData);
  if (offer.type === 'price_override') clearPriceOverrideCache();
  return offer;
}
```

Note: `clearPriceOverrideCache` — check where it lives in `offer.controller.js`. If it's a local function, move it to `server/src/utils/priceOverrideCache.js` and import in both the service and the controller. If it's already imported from a util, import that same util here.

Then refactor `offer.controller.js:createOffer`:
```js
import { createOfferForRestaurant } from '../services/offer.service.js';
// ...
export async function createOffer(req, res, next) {
  try {
    const restaurantId = assertRestaurantAccess(req, ['owner', 'manager']);
    const offer = await createOfferForRestaurant(restaurantId, req.body, req.user);
    res.status(201).json(offer);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}
```

- [ ] **Step 4: Run tests (new + existing offer regression)**

Run:
```
cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/__tests__/offerService.test.js $(ls src/controllers/*offer*test*.js src/controllers/__tests__/*offer*test*.js 2>/dev/null)
```
Expected: new service test PASSES; any existing offer controller test still PASSES (find them first with `ls`/`grep`; if none exist, note that and rely on the service test).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/offer.service.js server/src/controllers/offer.controller.js server/src/utils/priceOverrideCache.js server/src/services/__tests__/offerService.test.js
git commit -m "refactor(offers): extract createOfferForRestaurant service"
```

---

### Task 5: Group Offers endpoints (list / create fan-out / toggle)

**Files:**
- Modify: `server/src/controllers/group.controller.js` (`getGroupOffers`, `createGroupOffers`, `toggleGroupOffers`)
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/controllers/__tests__/groupOffers.test.js`

**Interfaces:**
- `getGroupOffers(req,res)` → `{ branches: [ { restaurantId, name, access, offers: [ { id, label, type, value, code, isActive, startAt, endAt } ] } ] }` (each branch's offers via `Offer.find({restaurantId})`).
- `createGroupOffers(req,res)`: body = offer fields + `restaurantIds: []`. **Reject item-scoped fan-out**: if `type ∈ {combo, price_override}` or `itemIds?.length` → `400 { error: 'Item-scoped offers must be created inside a branch.' }`. Otherwise, for each requested id that is a `full`-access member, call `createOfferForRestaurant`. Returns `{ created:[{restaurantId,offerId}], skipped:[{restaurantId,reason}], failed:[{restaurantId,error}] }`. A requested id not in the group → skipped `not-a-member`; a `view` member → skipped `view-only`.
- `toggleGroupOffers(req,res)`: body `{ pairs: [{ restaurantId, offerId }], isActive }`. For each pair whose branch is a `full` member, `Offer.updateOne({ _id: offerId, restaurantId }, { $set: { isActive } })`. Returns `{ updated:[...], skipped:[...] }`.
- Routes: `GET /group/offers`, `POST /group/offers`, `PATCH /group/offers/toggle` (all `authenticate, requireGroupContext`).

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupOffers.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Offer from '../../models/Offer.js';
import { getGroupOffers, createGroupOffers, toggleGroupOffers } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

async function seed() {
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' } });
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  return { g, rA, rB };
}

test('create fans out to full branches, skips view-only', async () => {
  const { g, rA, rB } = await seed();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, body:{ label:'10% off', type:'percentage', value:10, startAt:new Date().toISOString(), endAt:new Date(Date.now()+86400e3).toISOString(), restaurantIds:[String(rA._id), String(rB._id)] } };
  const res = mkRes();
  await createGroupOffers(req, res, (e)=>{throw e;});
  assert.equal(res.body.created.length, 1);
  assert.equal(String(res.body.created[0].restaurantId), String(rA._id));
  assert.equal(res.body.skipped.find((s)=>String(s.restaurantId)===String(rB._id)).reason, 'view-only');
  assert.equal(await Offer.countDocuments({ restaurantId: rA._id }), 1);
  assert.equal(await Offer.countDocuments({ restaurantId: rB._id }), 0);
});

test('item-scoped fan-out rejected 400', async () => {
  const { g, rA } = await seed();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, body:{ label:'x', type:'combo', comboItems:[{itemId:'a'},{itemId:'b'}], comboPrice:1, startAt:new Date().toISOString(), endAt:new Date(Date.now()+1e6).toISOString(), restaurantIds:[String(rA._id)] } };
  const res = mkRes();
  await createGroupOffers(req, res, (e)=>{throw e;});
  assert.equal(res.code, 400);
});

test('getGroupOffers lists per branch; toggle flips isActive', async () => {
  const { g, rA } = await seed();
  const o = await Offer.create({ restaurantId: rA._id, label:'x', type:'percentage', value:5, startAt:new Date(), endAt:new Date(Date.now()+1e6), isActive:true });
  let res = mkRes();
  await getGroupOffers({ user:{ role:'group_owner', groupId:String(g._id) } }, res, (e)=>{throw e;});
  const branchA = res.body.branches.find((b)=>String(b.restaurantId)===String(rA._id));
  assert.equal(branchA.offers.length, 1);
  res = mkRes();
  await toggleGroupOffers({ user:{ role:'group_owner', groupId:String(g._id) }, body:{ pairs:[{ restaurantId:String(rA._id), offerId:String(o._id) }], isActive:false } }, res, (e)=>{throw e;});
  assert.equal(res.body.updated.length, 1);
  assert.equal((await Offer.findById(o._id)).isActive, false);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupOffers.test.js`
Expected: FAIL — functions missing.

- [ ] **Step 3: Implement**

Add to `group.controller.js` (import `Offer` from `../models/Offer.js` and `createOfferForRestaurant` from `../services/offer.service.js`):

```js
export async function getGroupOffers(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rows = await forEachBranch(group, async (r) => {
      const offers = await Offer.find({ restaurantId: r._id }).sort({ startAt: -1 }).lean();
      return offers.map((o) => ({ id: String(o._id), label: o.label, type: o.type, value: o.value, code: o.code || null, isActive: o.isActive, startAt: o.startAt, endAt: o.endAt }));
    });
    res.json({ branches: rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, access: row.access, offers: row.value || [] })) });
  } catch (err) { next(err); }
}

export async function createGroupOffers(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const { restaurantIds, ...offerBody } = req.body || {};
    if (offerBody.type === 'combo' || offerBody.type === 'price_override' || (Array.isArray(offerBody.itemIds) && offerBody.itemIds.length)) {
      return res.status(400).json({ error: 'Item-scoped offers must be created inside a branch.' });
    }
    const requested = new Set((restaurantIds || []).map(String));
    const created = [], skipped = [], failed = [];
    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));
    for (const rid of requested) {
      const link = memberById.get(rid);
      if (!link) { skipped.push({ restaurantId: rid, reason: 'not-a-member' }); continue; }
      if (link.access === 'view') { skipped.push({ restaurantId: rid, reason: 'view-only' }); continue; }
      try { const offer = await createOfferForRestaurant(rid, offerBody, req.user); created.push({ restaurantId: rid, offerId: String(offer._id) }); }
      catch (e) { failed.push({ restaurantId: rid, error: e.message }); }
    }
    res.status(created.length ? 201 : 200).json({ created, skipped, failed });
  } catch (err) { next(err); }
}

export async function toggleGroupOffers(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const { pairs, isActive } = req.body || {};
    const memberById = new Map(group.branches.map((b) => [String(b.restaurantId), b]));
    const updated = [], skipped = [];
    for (const p of pairs || []) {
      const link = memberById.get(String(p.restaurantId));
      if (!link || link.access === 'view') { skipped.push({ ...p, reason: link ? 'view-only' : 'not-a-member' }); continue; }
      const r = await Offer.updateOne({ _id: p.offerId, restaurantId: p.restaurantId }, { $set: { isActive: !!isActive } });
      if (r.matchedCount) updated.push(p); else skipped.push({ ...p, reason: 'not-found' });
    }
    res.json({ updated, skipped });
  } catch (err) { next(err); }
}
```

Routes:
```js
router.get('/group/offers', authenticate, requireGroupContext, getGroupOffers);
router.post('/group/offers', authenticate, requireGroupContext, createGroupOffers);
router.patch('/group/offers/toggle', authenticate, requireGroupContext, toggleGroupOffers);
```

- [ ] **Step 4: Run to verify pass**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupOffers.test.js`
Expected: PASS (3).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/controllers/__tests__/groupOffers.test.js
git commit -m "feat(chain): group offers list + fan-out create + toggle"
```

---

## PART 2 — CLIENT

### Task 6: `GroupLayout` + route restructure

**Files:**
- Create: `client/src/layouts/GroupLayout.jsx`
- Create: `client/src/pages/group/GroupBranches.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/layouts/GroupLayout.test.jsx`

**Interfaces:**
- `GroupLayout` renders a sidebar (nav: Overview `/group`, Reports `/group/reports`, Offers `/group/offers`, Branches `/group/branches`), a header with the chain name + a logout control, and `<Outlet/>`. If `!useAuthStore.getState().isGroup()` (and no active group user), redirect to `/login` via `<Navigate>`. Real inline SVG icons, no emoji.
- `GroupBranches` renders the branch cards (reuse the grid currently in `GroupHome`: fetch `getGroupSummary`, render `BranchCard` with the same `open` handler). Extract nothing from GroupHome yet beyond reuse — GroupHome stays as the Overview index.
- `App.jsx`: replace the single `<Route path="/group" element={<GroupHome/>}/>` with:
  ```jsx
  <Route path="/group" element={<GroupLayout/>}>
    <Route index element={<Suspense …><GroupHome/></Suspense>} />
    <Route path="reports" element={<Suspense …><GroupReports/></Suspense>} />
    <Route path="offers" element={<Suspense …><GroupOffers/></Suspense>} />
    <Route path="branches" element={<Suspense …><GroupBranches/></Suspense>} />
  </Route>
  ```
  Lazy-import GroupReports/GroupOffers/GroupBranches; GroupHome stays imported as before. Match the sibling Suspense fallback markup.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/layouts/GroupLayout.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../store/authStore.js', () => ({
  useAuthStore: Object.assign(
    (sel) => sel({ isGroup: () => true, group: { name: 'Chai Co' }, user: { role: 'group_owner', groupId: 'g1' } }),
    { getState: () => ({ isGroup: () => true, group: { name: 'Chai Co' }, user: { role: 'group_owner', groupId: 'g1' }, logout: vi.fn() }) }
  ),
}));

import GroupLayout from './GroupLayout.jsx';

describe('GroupLayout', () => {
  it('renders the group sidebar nav', () => {
    render(<MemoryRouter initialEntries={["/group"]}><Routes><Route path="/group" element={<GroupLayout/>}><Route index element={<div>home</div>} /></Route></Routes></MemoryRouter>);
    expect(screen.getByText('Reports')).toBeInTheDocument();
    expect(screen.getByText('Offers')).toBeInTheDocument();
    expect(screen.getByText('Branches')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/layouts/GroupLayout.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Build `GroupLayout.jsx` — read `client/src/store/authStore.js` for the store shape (`isGroup`, `group`, `logout`). Sidebar links use `NavLink` from react-router-dom with active styling; header shows `group?.name`. Guard: `if (!useAuthStore.getState().isGroup()) return <Navigate to="/login" replace/>;`. Inline SVG icons. Then `GroupBranches.jsx` (reuse GroupHome's card grid + open handler — import `getGroupSummary`, `enterBranchApi`, `BranchCard`, and `useAuthStore`). Then restructure the `/group` routes in `App.jsx` as above.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/layouts/GroupLayout.test.jsx` — PASS. Then `npm run build` — succeeds.

- [ ] **Step 5: Commit**

```bash
git add client/src/layouts/GroupLayout.jsx client/src/pages/group/GroupBranches.jsx client/src/App.jsx client/src/layouts/GroupLayout.test.jsx
git commit -m "feat(chain): GroupLayout console shell + nested group routes"
```

---

### Task 7: API helpers + `GroupReports` page

**Files:**
- Modify: `client/src/api/group.js`
- Create: `client/src/pages/group/GroupReports.jsx`
- Test: `client/src/pages/group/GroupReports.test.jsx`

**Interfaces:**
- `client/src/api/group.js` adds: `getGroupSalesReport(from,to)` → `GET /group/reports/sales`, `getGroupExpenseReport(from,to)` → `GET /group/reports/expenses`.
- `GroupReports` — tabs **Sales | Expenses**; a date-range control (presets Today / This week / This month + custom from–to). On mount + range/tab change, fetch the matching report. Sales: KPI cards (sales, orders, avg, branches) + a per-branch comparison table (name, sales, orders, avg) + top-items list. Expenses: KPI cards (expense, withdrawal, deposit) + per-branch table + byPaymentMode. Loading + error states. Real SVG icons, no emoji.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/group/GroupReports.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  getGroupSalesReport: vi.fn().mockResolvedValue({
    range: { from: '2026-07-12', to: '2026-07-12' },
    totals: { sales: 500, orders: 2, avgOrderValue: 250, branchCount: 2 },
    byPayment: { cash:{orders:1,revenue:300}, upi:{orders:1,revenue:200}, card:{orders:0,revenue:0}, online:{orders:0,revenue:0}, unpaid:{orders:0,revenue:0} },
    byChannel: { dine_in:{orders:0,revenue:0}, delivery:{orders:0,revenue:0}, counter:{orders:2,revenue:500}, room:{orders:0,revenue:0} },
    branches: [ { restaurantId:'r1', name:'Bandra', access:'full', sales:300, orders:1, avgOrderValue:300, live:true }, { restaurantId:'r2', name:'Powai', access:'view', sales:200, orders:1, avgOrderValue:200, live:true } ],
    topItems: [ { name:'Tea', qty:3, sales:500 } ],
  }),
  getGroupExpenseReport: vi.fn().mockResolvedValue({ range:{from:'2026-07-12',to:'2026-07-12'}, totals:{ expense:0, withdrawal:0, deposit:0, net:0, branchCount:2 }, byPaymentMode:{cash:0,upi:0,card:0,bank:0,credit:0}, branches:[] }),
}));

import GroupReports from './GroupReports.jsx';

describe('GroupReports', () => {
  beforeEach(() => vi.clearAllMocks());
  it('renders combined sales KPIs + per-branch rows', async () => {
    render(<GroupReports/>);
    expect(await screen.findByText('Bandra')).toBeInTheDocument();
    expect(screen.getByText('Powai')).toBeInTheDocument();
    expect(screen.getByText('Tea')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupReports.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Add the two API helpers to `client/src/api/group.js`. Build `GroupReports.jsx` per the interface (money formatting via `toLocaleString('en-IN')`; a small `RangePicker` inline; the comparison table sortable is optional for v1 — a plain table is fine). No emoji.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupReports.test.jsx` — PASS. Then `npm run build` — succeeds.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/group.js client/src/pages/group/GroupReports.jsx client/src/pages/group/GroupReports.test.jsx
git commit -m "feat(chain): GroupReports consolidated sales + expenses page"
```

---

### Task 8: `GroupOffers` page

**Files:**
- Modify: `client/src/api/group.js`
- Create: `client/src/pages/group/GroupOffers.jsx`
- Test: `client/src/pages/group/GroupOffers.test.jsx`

**Interfaces:**
- `client/src/api/group.js` adds: `getGroupOffers()`, `createGroupOffer(body)` → `POST /group/offers`, `toggleGroupOffers(body)` → `PATCH /group/offers/toggle`.
- `GroupOffers` — a **Create offer** panel (label, type = percentage|fixed, value, optional code, startAt/endAt defaults today→+7d, and a **branch checkbox multi-select** where `view` branches are disabled with a "view-only" note; item-scoped types are intentionally omitted from the type selector with a one-line note "Item/combo offers are set inside a branch"). Submit → `createGroupOffer` → show `created/skipped/failed` summary. Below: **Live offers by branch** from `getGroupOffers`, each offer with an enable/disable toggle (`toggleGroupOffers({ pairs:[{restaurantId,offerId}], isActive })`); `view` branch offers shown read-only. Loading + error states, real SVG, no emoji.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/group/GroupOffers.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  getGroupOffers: vi.fn().mockResolvedValue({ branches: [
    { restaurantId:'r1', name:'Bandra', access:'full', offers:[{ id:'o1', label:'10% off', type:'percentage', value:10, isActive:true }] },
    { restaurantId:'r2', name:'Powai', access:'view', offers:[] },
  ] }),
  createGroupOffer: vi.fn(), toggleGroupOffers: vi.fn(),
  getGroupSummary: vi.fn().mockResolvedValue({ branches: [ { restaurantId:'r1', name:'Bandra', access:'full' }, { restaurantId:'r2', name:'Powai', access:'view' } ] }),
}));

import GroupOffers from './GroupOffers.jsx';

describe('GroupOffers', () => {
  it('lists live offers by branch', async () => {
    render(<GroupOffers/>);
    expect(await screen.findByText('10% off')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupOffers.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Add the three API helpers. Build `GroupOffers.jsx`. The branch multi-select can source branches from `getGroupOffers()`'s response (it already lists every branch with access) — no separate call needed. No emoji.

- [ ] **Step 4: Run to verify pass**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupOffers.test.jsx` — PASS. Then `npm run build` — succeeds.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/group.js client/src/pages/group/GroupOffers.jsx client/src/pages/group/GroupOffers.test.jsx
git commit -m "feat(chain): GroupOffers cross-branch create + toggle page"
```

---

## PART 3 — VERIFICATION

### Task 9: Full suite + build + boot

**Files:** none (verification)

- [ ] **Step 1: Full server chain test set**

Run:
```
cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
  src/services/__tests__/groupFanout.test.js \
  src/controllers/__tests__/groupSalesReport.test.js \
  src/utils/__tests__/expenseSummary.test.js \
  src/controllers/__tests__/groupExpenseReport.test.js \
  src/services/__tests__/offerService.test.js \
  src/controllers/__tests__/groupOffers.test.js \
  src/controllers/__tests__/group.controller.test.js \
  src/controllers/__tests__/groupSummary.test.js \
  src/middleware/__tests__/viewOnly.middleware.test.js
```
Expected: all PASS.

- [ ] **Step 2: App import wiring**

Run from `server/`: `JWT_SECRET=$(node -e "console.log('x'.repeat(48))") PAYMENT_ENCRYPTION_KEY=$(node -e "console.log('0'.repeat(64))") MONGODB_URI="mongodb://localhost:27017/x" node -e "import('./src/app.js').then(()=>console.log('APP OK')).catch(e=>{console.error(e.message);process.exit(1)})"`
Expected: `APP OK`.

- [ ] **Step 3: Client group tests + build**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/layouts/GroupLayout.test.jsx src/pages/group/GroupReports.test.jsx src/pages/group/GroupOffers.test.jsx src/pages/group/GroupHome.test.jsx && npm run build`
Expected: all PASS, build succeeds.

- [ ] **Step 4: Commit any fixups**

```bash
git add -A && git commit -m "chore(chain): master console verification fixups" || echo "nothing to commit"
```

---

## Self-Review Notes (coverage map)

- Spec A (forEachBranch) → Task 1.
- Spec B1 (sales report) → Task 2. B2 (expenses) → Task 3. B3 (GroupLayout + GroupReports + GroupBranches + routes) → Tasks 6, 7.
- Spec C1 (offer service extract) → Task 4. C2 (group offers endpoints) → Task 5. C3 (GroupOffers page) → Task 8.
- Spec E (auth/view-only/degrade) → enforced in Tasks 1,2,3,5 (requireGroupContext routes, writesOnly skip, per-branch degrade).
- Spec F (testing) → every task TDD; Task 9 is the full-suite gate.

**Adaptation points the implementer resolves by reading neighbors** (not placeholders): whether `computeTodaySummary`/`dateRangeInTZ`/`requireGroupContext`/`authenticate` are already imported in `group.controller.js`/`group.routes.js` (add if missing); the location of `clearPriceOverrideCache` in `offer.controller.js` (move to a util if local); the exact Suspense fallback markup + lazy-import style in `App.jsx`; the store selector idiom in `GroupLayout`; and whether any existing offer controller test file exists to re-run in Task 4.
