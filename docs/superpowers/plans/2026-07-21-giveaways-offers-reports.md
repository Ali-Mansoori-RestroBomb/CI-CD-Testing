# Give-aways & Offers Reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add two owner/manager report tabs — **Give-aways** (dishes/staff/reason given away) and **Offers** (per-offer redemptions/discount/revenue/return) — to the existing `/reports` hub, each with a date-range picker.

**Architecture:** Two new read-only endpoints under `/api/v1/restaurants/:rid/reports/*`. The give-away endpoint reuses the internal-punch aggregation extracted from `shift.controller` into a shared service. The offers endpoint reuses the existing tested `computeOfferReport` (over the `OfferRedemption` log, all channels) and adds return-per-rupee + an "unused offers" list. Two new React pages hang off `ReportsLayout` and share one date-range control. No schema changes, no migrations.

**Tech Stack:** Node.js + Express (ESM), Mongoose, `node:test` + `mongodb-memory-server`; React + Vite + Tailwind + Zustand, Vitest + Testing Library.

## Global Constraints

- **ESM everywhere** in `server/` (`import`/`export`) — the repo is `"type": "module"`.
- **UI: no emoji.** Icons must be inline `<svg>` (client has no icon library).
- **API error shape:** `{ error: 'message' }`.
- **Auth:** these endpoints are owner/manager only — use `requireOwnerOrManager` (`[authenticate, requireRestaurantRole('owner','manager')]`). No plan-feature gate.
- **Server tests** run with `node --test`. On this Mac they need `MONGOMS_ARCH=arm64` in the env or `mongodb-memory-server` fails to spawn (`spawn … -88`).
- **Client tests** run under nvm **node 22** (x64), not the default node 25 — `nvm use 22` before `npx vitest`.
- **Do NOT push to origin** — commit locally on branch `feat/reports-giveaways-offers` only.
- **Rounding:** money to 2 dp via `Math.round(n * 100) / 100`.
- **Timezone:** resolve report windows with `resolveWindow(req.query, timezone, offset)`; `timezone = req.query.tz || restaurant.settings?.timezone || 'Asia/Kolkata'`, `offset = businessDayOffsetMinutes(restaurant)`.

---

## File Structure

**Server**
- Create `server/src/services/giveawayReport.service.js` — `buildGiveawayBreakdown(restaurantId, from, to)`.
- Create `server/src/services/giveawayReport.service.test.js`.
- Modify `server/src/controllers/shift.controller.js` — replace the inline internal-punch aggregation with a call to the new service (behavior-preserving).
- Create `server/src/controllers/giveawayReport.controller.js` — `getGiveawayReport`.
- Create `server/src/routes/giveawayReport.routes.js`.
- Create `server/src/services/offerReport.service.js` — `buildOfferReport(restaurantId, start, end)` (wraps `computeOfferReport`).
- Create `server/src/services/offerReport.service.test.js`.
- Create `server/src/controllers/offerReport.controller.js` — `getOfferReport`.
- Create `server/src/routes/offerReport.routes.js`.
- Modify `server/src/app.js` — mount both routers.

**Client**
- Create `client/src/components/reports/ReportDateRange.jsx` — shared preset + custom range control.
- Create `client/src/components/reports/__tests__/ReportDateRange.test.jsx`.
- Create `client/src/utils/downloadCsv.js` — client-side CSV download helper (only if one doesn't already exist — see Task 5).
- Modify `client/src/api/reports.js` — add `fetchGiveawayReport`, `fetchOfferReport`.
- Create `client/src/pages/owner/ReportsGiveawaysPage.jsx` + `__tests__/ReportsGiveawaysPage.test.jsx`.
- Create `client/src/pages/owner/ReportsOffersPage.jsx` + `__tests__/ReportsOffersPage.test.jsx`.
- Modify `client/src/App.jsx` — add two lazy routes under `/reports`.
- Modify `client/src/layouts/ReportsLayout.jsx` — add two tabs.

---

## Task 1: Give-away aggregation service (extracted from shift.controller)

**Files:**
- Create: `server/src/services/giveawayReport.service.js`
- Test: `server/src/services/giveawayReport.service.test.js`
- Modify: `server/src/controllers/shift.controller.js` (internal-punch block, ~lines 490–522)

**Interfaces:**
- Produces: `buildGiveawayBreakdown(restaurantId, from: Date, to: Date) => Promise<{ total: { count:number, cost:number, menu:number }, byReason: Array<{reason:string,count:number,cost:number,menu:number}>, byStaff: Array<{staffId:string,staffName:string,count:number,cost:number,menu:number}>, byDish: Array<{name:string,qty:number,menu:number}> }>`

- [ ] **Step 1: Write the failing test**

Create `server/src/services/giveawayReport.service.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, buildGiveawayBreakdown;
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ buildGiveawayBreakdown } = await import('./giveawayReport.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('buildGiveawayBreakdown', () => {
  it('aggregates internal punches by dish, staff, and reason within the window', async () => {
    const rid = new mongoose.Types.ObjectId();
    const staffA = new mongoose.Types.ObjectId();
    // in-window internal punches
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', createdAt: at(10), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 40, menuValue: 90 }, items: [{ name: 'Samosa', quantity: 1, price: 90 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I2', orderType: 'counter', total: 0, status: 'served', createdAt: at(11), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 20, menuValue: 50 }, items: [{ name: 'Samosa', quantity: 2, price: 25 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I3', orderType: 'counter', total: 0, status: 'served', createdAt: at(12), internal: { isInternal: true, reason: 'complimentary', staffId: new mongoose.Types.ObjectId(), staffName: 'Sita', costValue: 10, menuValue: 30 }, items: [{ name: 'Tea', quantity: 1, price: 30 }] });
    // excluded: cancelled, non-internal, out-of-window
    await Order.create({ restaurantId: rid, orderNumber: 'I4', orderType: 'counter', total: 0, status: 'cancelled', createdAt: at(11), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 99, menuValue: 99 }, items: [{ name: 'Samosa', quantity: 1, price: 99 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'S1', orderType: 'counter', total: 200, status: 'served', createdAt: at(11), items: [{ name: 'Samosa', quantity: 1, price: 200 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I5', orderType: 'counter', total: 0, status: 'served', createdAt: at(25), internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 5, menuValue: 5 }, items: [{ name: 'Samosa', quantity: 1, price: 5 }] });

    const out = await buildGiveawayBreakdown(rid, at(9), at(13));
    assert.equal(out.total.count, 3);
    assert.equal(out.total.cost, 70);   // 40+20+10
    assert.equal(out.total.menu, 170);  // 90+50+30
    const samosa = out.byDish.find((d) => d.name === 'Samosa');
    assert.equal(samosa.qty, 3);        // 1 + 2 (cancelled/sale/out-of-window excluded)
    assert.equal(samosa.menu, 140);     // 1*90 + 2*25
    const ramesh = out.byStaff.find((s) => s.staffName === 'Ramesh');
    assert.equal(ramesh.count, 2); assert.equal(ramesh.menu, 140);
    const meal = out.byReason.find((r) => r.reason === 'staff_meal');
    assert.equal(meal.count, 2); assert.equal(meal.menu, 140);
    // byDish sorted by menu desc
    assert.ok(out.byDish[0].menu >= out.byDish[out.byDish.length - 1].menu);
  });

  it('returns zeroed totals and empty arrays for an empty window', async () => {
    const out = await buildGiveawayBreakdown(new mongoose.Types.ObjectId(), at(1), at(2));
    assert.deepEqual(out.total, { count: 0, cost: 0, menu: 0 });
    assert.deepEqual(out.byDish, []);
    assert.deepEqual(out.byStaff, []);
    assert.deepEqual(out.byReason, []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/giveawayReport.service.test.js`
Expected: FAIL — `Cannot find module './giveawayReport.service.js'`.

- [ ] **Step 3: Write minimal implementation**

Create `server/src/services/giveawayReport.service.js`:

```js
import Order from '../models/Order.js';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Aggregate internal / given-away ("bogus") punches in a window.
 * Reads Order where internal.isInternal === true, status !== cancelled,
 * createdAt within [from, to]. Give-aways are never sales — this is
 * visibility only.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @param {Date} from
 * @param {Date} to
 */
export async function buildGiveawayBreakdown(restaurantId, from, to) {
  const internalOrders = await Order.find({
    restaurantId,
    createdAt: { $gte: from, $lte: to },
    status: { $ne: 'cancelled' },
    'internal.isInternal': true,
  }).select('internal items').lean();

  const reasonMap = new Map();
  const staffMap = new Map();
  const dishMap = new Map();
  let count = 0, cost = 0, menu = 0;

  for (const o of internalOrders) {
    const i = o.internal || {};
    const c = Number(i.costValue) || 0;
    const m = Number(i.menuValue) || 0;
    count += 1; cost += c; menu += m;

    const rk = i.reason || 'other';
    const r = reasonMap.get(rk) || { reason: rk, count: 0, cost: 0, menu: 0 };
    r.count += 1; r.cost += c; r.menu += m; reasonMap.set(rk, r);

    const sk = i.staffId ? String(i.staffId) : 'unknown';
    const s = staffMap.get(sk) || { staffId: sk, staffName: i.staffName || 'Unknown', count: 0, cost: 0, menu: 0 };
    s.count += 1; s.cost += c; s.menu += m; staffMap.set(sk, s);

    for (const it of o.items || []) {
      const q = Number(it.quantity) || 0;
      if (!q) continue;
      const dk = it.menuItemId ? String(it.menuItemId) : (it.name || 'Item');
      const d = dishMap.get(dk) || { name: it.name || 'Item', qty: 0, menu: 0 };
      d.qty += q; d.menu += (Number(it.price) || 0) * q; dishMap.set(dk, d);
    }
  }

  return {
    total: { count, cost: round2(cost), menu: round2(menu) },
    byReason: [...reasonMap.values()].map((r) => ({ ...r, cost: round2(r.cost), menu: round2(r.menu) })).sort((a, b) => b.menu - a.menu),
    byStaff: [...staffMap.values()].map((s) => ({ ...s, cost: round2(s.cost), menu: round2(s.menu) })).sort((a, b) => b.menu - a.menu),
    byDish: [...dishMap.values()].map((d) => ({ ...d, menu: round2(d.menu) })).sort((a, b) => b.menu - a.menu),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/giveawayReport.service.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Refactor shift.controller to use the service (behavior-preserving)**

In `server/src/controllers/shift.controller.js`:

1. Add the import near the other service imports at the top of the file:

```js
import { buildGiveawayBreakdown } from '../services/giveawayReport.service.js';
```

2. Replace the entire inline internal-punch block (the `const internalOrders = …` query through the `const internal = { … };` object literal — currently ~lines 490–522) with:

```js
    // Internal / given-away (bogus punches) in the window — by dish, staff, reason.
    const internal = await buildGiveawayBreakdown(rid, from, to);
```

3. The inline block declared `const round2 = (n) => …` locally. Verify whether `round2` is still referenced elsewhere in `getDailyReport` after the replacement:

Run: `cd server && grep -n "round2" src/controllers/shift.controller.js`

- If `round2` no longer appears anywhere in that function, delete its now-orphaned `const round2 = …` line.
- If it is still used elsewhere, leave it.

- [ ] **Step 6: Verify shift behavior is unchanged**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/internalReport.test.js`
Expected: PASS (existing internal-breakdown tests still green — the `res.body.internal` shape is identical).

- [ ] **Step 7: Commit**

```bash
git add server/src/services/giveawayReport.service.js server/src/services/giveawayReport.service.test.js server/src/controllers/shift.controller.js
git commit -m "feat(reports): extract buildGiveawayBreakdown service; reuse in shift report"
```

---

## Task 2: Give-away report endpoint + route

**Files:**
- Create: `server/src/controllers/giveawayReport.controller.js`
- Create: `server/src/routes/giveawayReport.routes.js`
- Create: `server/src/controllers/giveawayReport.controller.test.js`
- Modify: `server/src/app.js`

**Interfaces:**
- Consumes: `buildGiveawayBreakdown` (Task 1); `resolveWindow(query, timezone, offset)` from `todayReport.controller.js` returning `{ start:Date, end:Date, fromYmd:string, toYmd:string, label:string, error?:string }`; `businessDayOffsetMinutes(restaurant)`.
- Produces: `getGiveawayReport(req, res, next)`; route `GET /:restaurantId/reports/giveaways`; JSON `{ total, byReason, byStaff, byDish, range: { from, to, label } }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/giveawayReport.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, Restaurant, getGiveawayReport;
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const todayKolkata = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return parts; // YYYY-MM-DD
};

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ getGiveawayReport } = await import('./giveawayReport.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('getGiveawayReport', () => {
  it('403s when the caller is not the restaurant owner', async () => {
    const res = mockRes();
    await getGiveawayReport({ params: { restaurantId: String(new mongoose.Types.ObjectId()) }, user: { restaurantId: String(new mongoose.Types.ObjectId()) }, query: {} }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 403);
  });

  it('returns the give-away breakdown for the resolved window', async () => {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const rid = r._id, ridStr = String(rid);
    const now = new Date();
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', createdAt: now, internal: { isInternal: true, reason: 'staff_meal', staffId: new mongoose.Types.ObjectId(), staffName: 'Ramesh', costValue: 40, menuValue: 90 }, items: [{ name: 'Samosa', quantity: 1, price: 90 }] });
    const res = mockRes();
    await getGiveawayReport({ params: { restaurantId: ridStr }, user: { restaurantId: ridStr }, query: { preset: 'today' } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.total.count, 1);
    assert.equal(res.body.byDish[0].name, 'Samosa');
    assert.equal(res.body.range.from, todayKolkata());
  });

  it('400s on an invalid preset', async () => {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const ridStr = String(r._id);
    const res = mockRes();
    await getGiveawayReport({ params: { restaurantId: ridStr }, user: { restaurantId: ridStr }, query: { preset: 'nonsense' } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/giveawayReport.controller.test.js`
Expected: FAIL — `Cannot find module './giveawayReport.controller.js'`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/giveawayReport.controller.js`:

```js
import Restaurant from '../models/Restaurant.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { resolveWindow } from './todayReport.controller.js';
import { buildGiveawayBreakdown } from '../services/giveawayReport.service.js';

/** GET /restaurants/:restaurantId/reports/giveaways?preset|from&to */
export async function getGiveawayReport(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user?.restaurantId?.toString() !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.timezone settings.businessDayStart segment').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const timezone = (req.query.tz && String(req.query.tz).trim()) || restaurant.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const win = resolveWindow(req.query, timezone, offset);
    if (win.error) return res.status(400).json({ error: win.error });

    const data = await buildGiveawayBreakdown(restaurantId, win.start, win.end);
    res.json({ ...data, range: { from: win.fromYmd, to: win.toYmd, label: win.label } });
  } catch (e) { next(e); }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/giveawayReport.controller.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Create the route file**

Create `server/src/routes/giveawayReport.routes.js`:

```js
import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getGiveawayReport } from '../controllers/giveawayReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Owner/manager-only give-away (internal punch) report — no plan gate (operational).
router.get('/:restaurantId/reports/giveaways', requireOwnerOrManager, getGiveawayReport);

export default router;
```

- [ ] **Step 6: Mount the route in app.js**

In `server/src/app.js`, next to the other report-route imports (near `import masterRegisterRoutes …`) add:

```js
import giveawayReportRoutes from './routes/giveawayReport.routes.js';
```

and next to `app.use('/api/v1/restaurants', masterRegisterRoutes);` add:

```js
app.use('/api/v1/restaurants', giveawayReportRoutes);
```

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/giveawayReport.controller.js server/src/controllers/giveawayReport.controller.test.js server/src/routes/giveawayReport.routes.js server/src/app.js
git commit -m "feat(reports): GET /reports/giveaways endpoint"
```

---

## Task 3: Offer report service (wraps computeOfferReport)

**Files:**
- Create: `server/src/services/offerReport.service.js`
- Test: `server/src/services/offerReport.service.test.js`

**Interfaces:**
- Consumes: `computeOfferReport(restaurantId, { start, end })` from `../utils/offerReport.js` returning rows of `{ offerId, label, type, code, redemptions, discountGiven, revenueOnOffer, aovWithOffer }`; `Offer` model (`{ restaurantId, label, code, isActive }`); `OfferRedemption` (written already by existing code).
- Produces: `buildOfferReport(restaurantId, start: Date, end: Date) => Promise<{ rows: Array<{offerId:string,label:string,code:string|null,redemptions:number,discountGiven:number,revenue:number,returnPerRupee:number|null}>, totals: {redemptions:number,discountGiven:number,revenue:number}, unused: Array<{offerId:string,label:string,code:string|null}> }>`

- [ ] **Step 1: Write the failing test**

Create `server/src/services/offerReport.service.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, OfferRedemption, Order, buildOfferReport;
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ default: OfferRedemption } = await import('../models/OfferRedemption.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ buildOfferReport } = await import('./offerReport.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('buildOfferReport', () => {
  it('aggregates redemptions, discount, revenue, return-per-rupee and lists unused offers', async () => {
    const rid = new mongoose.Types.ObjectId();
    const offA = await Offer.create({ restaurantId: rid, label: 'Combo50', code: 'C50', type: 'flat', value: 50, isActive: true });
    const offB = await Offer.create({ restaurantId: rid, label: 'Happy10', code: 'H10', type: 'percentage', value: 10, isActive: true });
    const offUnused = await Offer.create({ restaurantId: rid, label: 'NeverUsed', type: 'flat', value: 20, isActive: true });

    const ord1 = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', total: 450, status: 'served', items: [{ name: 'X', quantity: 1, price: 500 }] });
    const ord2 = await Order.create({ restaurantId: rid, orderNumber: 'O2', orderType: 'counter', total: 270, status: 'served', items: [{ name: 'Y', quantity: 1, price: 300 }] });

    // offA used twice (counter), offB once (counter)
    await OfferRedemption.create({ restaurantId: rid, offerId: offA._id, orderId: ord1._id, code: 'C50', label: 'Combo50', discountAmount: 50, source: 'counter', redeemedAt: at(10) });
    await OfferRedemption.create({ restaurantId: rid, offerId: offA._id, orderId: ord2._id, code: 'C50', label: 'Combo50', discountAmount: 50, source: 'counter', redeemedAt: at(11) });
    await OfferRedemption.create({ restaurantId: rid, offerId: offB._id, orderId: ord1._id, code: 'H10', label: 'Happy10', discountAmount: 30, source: 'counter', redeemedAt: at(12) });
    // out-of-window redemption — excluded
    await OfferRedemption.create({ restaurantId: rid, offerId: offA._id, orderId: ord2._id, discountAmount: 999, source: 'counter', redeemedAt: at(25) });

    const out = await buildOfferReport(rid, at(9), at(13));

    assert.equal(out.rows.length, 2);
    // sorted by redemptions desc → Combo50 first
    assert.equal(out.rows[0].label, 'Combo50');
    assert.equal(out.rows[0].redemptions, 2);
    assert.equal(out.rows[0].discountGiven, 100);
    assert.equal(out.rows[0].revenue, 720);           // 450 + 270
    assert.equal(out.rows[0].returnPerRupee, 7.2);    // 720 / 100
    const happy = out.rows.find((r) => r.label === 'Happy10');
    assert.equal(happy.redemptions, 1);
    assert.equal(happy.returnPerRupee, 15);           // 450 / 30

    assert.equal(out.totals.redemptions, 3);
    assert.equal(out.totals.discountGiven, 130);
    assert.equal(out.totals.revenue, 1170);           // 720 + 450

    assert.deepEqual(out.unused.map((u) => u.label), ['NeverUsed']);
  });

  it('returnPerRupee is null when discount is zero, and empty window yields empty rows', async () => {
    const rid = new mongoose.Types.ObjectId();
    const off = await Offer.create({ restaurantId: rid, label: 'Freebie', type: 'flat', value: 0, isActive: true });
    const ord = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', total: 100, status: 'served', items: [{ name: 'X', quantity: 1, price: 100 }] });
    await OfferRedemption.create({ restaurantId: rid, offerId: off._id, orderId: ord._id, discountAmount: 0, source: 'counter', redeemedAt: at(10) });

    const out = await buildOfferReport(rid, at(9), at(13));
    assert.equal(out.rows[0].returnPerRupee, null);

    const empty = await buildOfferReport(new mongoose.Types.ObjectId(), at(1), at(2));
    assert.deepEqual(empty.rows, []);
    assert.deepEqual(empty.totals, { redemptions: 0, discountGiven: 0, revenue: 0 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/offerReport.service.test.js`
Expected: FAIL — `Cannot find module './offerReport.service.js'`.

- [ ] **Step 3: Write minimal implementation**

Create `server/src/services/offerReport.service.js`:

```js
import Offer from '../models/Offer.js';
import { computeOfferReport } from '../utils/offerReport.js';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Single-store offer performance over [start, end). Reuses the tested
 * computeOfferReport (OfferRedemption-based, all channels incl. dine-in),
 * adds return-per-rupee, totals, and the list of active offers unused in
 * the window. Read-only.
 *
 * @param {import('mongoose').Types.ObjectId|string} restaurantId
 * @param {Date} start
 * @param {Date} end
 */
export async function buildOfferReport(restaurantId, start, end) {
  const base = await computeOfferReport(restaurantId, { start, end });

  const rows = base
    .map((r) => ({
      offerId: r.offerId,
      label: r.label,
      code: r.code || null,
      redemptions: r.redemptions,
      discountGiven: round2(r.discountGiven),
      revenue: round2(r.revenueOnOffer),
      returnPerRupee: r.discountGiven > 0 ? round2(r.revenueOnOffer / r.discountGiven) : null,
    }))
    .sort((a, b) => b.redemptions - a.redemptions);

  const totals = rows.reduce(
    (t, r) => ({
      redemptions: t.redemptions + r.redemptions,
      discountGiven: round2(t.discountGiven + r.discountGiven),
      revenue: round2(t.revenue + r.revenue),
    }),
    { redemptions: 0, discountGiven: 0, revenue: 0 },
  );

  const usedIds = new Set(rows.map((r) => String(r.offerId)));
  const active = await Offer.find({ restaurantId, isActive: true }).select('label code').lean();
  const unused = active
    .filter((o) => !usedIds.has(String(o._id)))
    .map((o) => ({ offerId: String(o._id), label: o.label, code: o.code || null }));

  return { rows, totals, unused };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/offerReport.service.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/offerReport.service.js server/src/services/offerReport.service.test.js
git commit -m "feat(reports): buildOfferReport service (return-per-rupee + unused list)"
```

---

## Task 4: Offers report endpoint + route

**Files:**
- Create: `server/src/controllers/offerReport.controller.js`
- Create: `server/src/routes/offerReport.routes.js`
- Create: `server/src/controllers/offerReport.controller.test.js`
- Modify: `server/src/app.js`

**Interfaces:**
- Consumes: `buildOfferReport` (Task 3); `resolveWindow`; `businessDayOffsetMinutes`.
- Produces: `getOfferReport(req, res, next)`; route `GET /:restaurantId/reports/offers`; JSON `{ rows, totals, unused, range: { from, to, label } }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/offerReport.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, Offer, OfferRedemption, Order, getOfferReport;
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ default: OfferRedemption } = await import('../models/OfferRedemption.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ getOfferReport } = await import('./offerReport.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('getOfferReport', () => {
  it('403s when caller is not the restaurant owner', async () => {
    const res = mockRes();
    await getOfferReport({ params: { restaurantId: String(new mongoose.Types.ObjectId()) }, user: { restaurantId: String(new mongoose.Types.ObjectId()) }, query: {} }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 403);
  });

  it('returns rows + unused for the resolved window', async () => {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const rid = r._id, ridStr = String(rid);
    const off = await Offer.create({ restaurantId: rid, label: 'Combo50', code: 'C50', type: 'flat', value: 50, isActive: true });
    await Offer.create({ restaurantId: rid, label: 'Unused', type: 'flat', value: 10, isActive: true });
    const ord = await Order.create({ restaurantId: rid, orderNumber: 'O1', orderType: 'counter', total: 450, status: 'served', items: [{ name: 'X', quantity: 1, price: 500 }] });
    await OfferRedemption.create({ restaurantId: rid, offerId: off._id, orderId: ord._id, discountAmount: 50, source: 'counter', redeemedAt: new Date() });

    const res = mockRes();
    await getOfferReport({ params: { restaurantId: ridStr }, user: { restaurantId: ridStr }, query: { preset: 'today' } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows[0].label, 'Combo50');
    assert.equal(res.body.rows[0].redemptions, 1);
    assert.deepEqual(res.body.unused.map((u) => u.label), ['Unused']);
    assert.ok(res.body.range.from);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/offerReport.controller.test.js`
Expected: FAIL — `Cannot find module './offerReport.controller.js'`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/offerReport.controller.js`:

```js
import Restaurant from '../models/Restaurant.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { resolveWindow } from './todayReport.controller.js';
import { buildOfferReport } from '../services/offerReport.service.js';

/** GET /restaurants/:restaurantId/reports/offers?preset|from&to */
export async function getOfferReport(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    if (req.user?.restaurantId?.toString() !== restaurantId) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.timezone settings.businessDayStart segment').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const timezone = (req.query.tz && String(req.query.tz).trim()) || restaurant.settings?.timezone || 'Asia/Kolkata';
    const offset = businessDayOffsetMinutes(restaurant);
    const win = resolveWindow(req.query, timezone, offset);
    if (win.error) return res.status(400).json({ error: win.error });

    const data = await buildOfferReport(restaurantId, win.start, win.end);
    res.json({ ...data, range: { from: win.fromYmd, to: win.toYmd, label: win.label } });
  } catch (e) { next(e); }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/offerReport.controller.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Create the route file**

Create `server/src/routes/offerReport.routes.js`:

```js
import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getOfferReport } from '../controllers/offerReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Owner/manager-only offer performance report — no plan gate (operational).
router.get('/:restaurantId/reports/offers', requireOwnerOrManager, getOfferReport);

export default router;
```

- [ ] **Step 6: Mount the route in app.js**

In `server/src/app.js`, next to the give-away import add:

```js
import offerReportRoutes from './routes/offerReport.routes.js';
```

and next to `app.use('/api/v1/restaurants', giveawayReportRoutes);` add:

```js
app.use('/api/v1/restaurants', offerReportRoutes);
```

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/offerReport.controller.js server/src/controllers/offerReport.controller.test.js server/src/routes/offerReport.routes.js server/src/app.js
git commit -m "feat(reports): GET /reports/offers endpoint"
```

---

## Task 5: Client shared date-range control + CSV helper + API helpers

**Files:**
- Create: `client/src/components/reports/ReportDateRange.jsx`
- Create: `client/src/components/reports/__tests__/ReportDateRange.test.jsx`
- Create: `client/src/utils/downloadCsv.js` (only if none exists)
- Modify: `client/src/api/reports.js`

**Interfaces:**
- Produces:
  - `<ReportDateRange value={{preset?, from?, to?}} onChange={(params) => void} />` — calls `onChange({ preset })` or `onChange({ from, to })`.
  - `downloadCsv(filename: string, header: string[], rows: Array<Array<string|number>>) => void`.
  - `fetchGiveawayReport(restaurantId, params) => Promise<data>`, `fetchOfferReport(restaurantId, params) => Promise<data>`.

- [ ] **Step 1: Check for an existing CSV helper**

Run: `cd client && grep -rl "URL.createObjectURL" src/utils src/api | head`

- If a reusable `downloadCsv`/CSV util already exists, use it in later tasks and SKIP creating `client/src/utils/downloadCsv.js` (adjust imports accordingly).
- Otherwise create it in Step 4 below.

- [ ] **Step 2: Write the failing test**

Create `client/src/components/reports/__tests__/ReportDateRange.test.jsx`:

```jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import ReportDateRange from '../ReportDateRange.jsx';

describe('ReportDateRange', () => {
  it('emits { preset } when a preset button is clicked', () => {
    const onChange = vi.fn();
    render(<ReportDateRange value={{ preset: 'today' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /this month/i }));
    expect(onChange).toHaveBeenCalledWith({ preset: 'this_month' });
  });

  it('emits { from, to } when a custom range is applied', () => {
    const onChange = vi.fn();
    render(<ReportDateRange value={{ preset: 'today' }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText(/from date/i), { target: { value: '2026-07-01' } });
    fireEvent.change(screen.getByLabelText(/to date/i), { target: { value: '2026-07-15' } });
    fireEvent.click(screen.getByRole('button', { name: /^apply$/i }));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-07-01', to: '2026-07-15' });
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd client && nvm use 22 >/dev/null; npx vitest run src/components/reports/__tests__/ReportDateRange.test.jsx`
Expected: FAIL — cannot resolve `../ReportDateRange.jsx`.

- [ ] **Step 4: Write the component (and CSV helper if needed)**

Create `client/src/components/reports/ReportDateRange.jsx`:

```jsx
import { useState } from 'react';

const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This week' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_7', label: 'Last 7 days' },
  { key: 'last_30', label: 'Last 30 days' },
];

export default function ReportDateRange({ value, onChange }) {
  const [custom, setCustom] = useState({ from: value?.from || '', to: value?.to || '' });
  const activePreset = value?.preset || null;
  const applyCustom = () => { if (custom.from && custom.to) onChange({ from: custom.from, to: custom.to }); };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {PRESETS.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={() => onChange({ preset: p.key })}
          className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
            activePreset === p.key
              ? 'border-primary-600 bg-primary-50 text-primary-700'
              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          {p.label}
        </button>
      ))}
      <span className="mx-1 h-5 w-px bg-gray-200" />
      <input
        type="date"
        aria-label="From date"
        value={custom.from}
        onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
        className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-800"
      />
      <span className="text-sm text-gray-400">to</span>
      <input
        type="date"
        aria-label="To date"
        value={custom.to}
        onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
        className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-800"
      />
      <button
        type="button"
        onClick={applyCustom}
        disabled={!custom.from || !custom.to}
        className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
      >
        Apply
      </button>
    </div>
  );
}
```

If Step 1 found no existing helper, create `client/src/utils/downloadCsv.js`:

```js
// Bearer-safe CSV download: build the CSV client-side and trigger a synthetic
// <a> click via an object URL (no server round-trip, no auth-header issues).
const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function downloadCsv(filename, header, rows) {
  const lines = [header, ...rows].map((r) => r.map(cell).join(','));
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && nvm use 22 >/dev/null; npx vitest run src/components/reports/__tests__/ReportDateRange.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 6: Add API helpers**

In `client/src/api/reports.js`, append:

```js
// ── Give-aways & Offers reports ──
export async function fetchGiveawayReport(restaurantId, params) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/giveaways`, { params });
  return data;
}

export async function fetchOfferReport(restaurantId, params) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/offers`, { params });
  return data;
}
```

- [ ] **Step 7: Commit**

```bash
git add client/src/components/reports/ReportDateRange.jsx client/src/components/reports/__tests__/ReportDateRange.test.jsx client/src/api/reports.js
git add client/src/utils/downloadCsv.js 2>/dev/null || true
git commit -m "feat(reports): shared ReportDateRange control + give-away/offer API helpers"
```

---

## Task 6: Give-aways page + route + tab

**Files:**
- Create: `client/src/pages/owner/ReportsGiveawaysPage.jsx`
- Create: `client/src/pages/owner/__tests__/ReportsGiveawaysPage.test.jsx`
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/ReportsLayout.jsx`

**Interfaces:**
- Consumes: `fetchGiveawayReport` (Task 5); `<ReportDateRange>` (Task 5); `downloadCsv` (Task 5); `useAuthStore`.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/__tests__/ReportsGiveawaysPage.test.jsx`:

```jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/reports.js', () => ({ fetchGiveawayReport: vi.fn() }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

import { fetchGiveawayReport } from '../../../api/reports.js';
import ReportsGiveawaysPage from '../ReportsGiveawaysPage.jsx';

const sample = {
  total: { count: 3, cost: 70, menu: 170 },
  byDish: [{ name: 'Samosa', qty: 3, menu: 140 }, { name: 'Tea', qty: 1, menu: 30 }],
  byStaff: [{ staffId: 's1', staffName: 'Ramesh', count: 2, cost: 60, menu: 140 }],
  byReason: [{ reason: 'staff_meal', count: 2, cost: 60, menu: 140 }],
  range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' },
};

beforeEach(() => { vi.clearAllMocks(); fetchGiveawayReport.mockResolvedValue(sample); });

describe('ReportsGiveawaysPage', () => {
  it('renders the by-dish, by-staff and by-reason breakdowns', async () => {
    render(<ReportsGiveawaysPage />);
    await waitFor(() => expect(screen.getByText(/Samosa/)).toBeInTheDocument());
    expect(screen.getByText(/Ramesh/)).toBeInTheDocument();
    expect(screen.getByText(/staff meal/i)).toBeInTheDocument();
    // total menu value surfaced
    expect(screen.getAllByText(/₹170/).length).toBeGreaterThanOrEqual(1);
  });

  it('shows an empty state when nothing was given away', async () => {
    fetchGiveawayReport.mockResolvedValue({ total: { count: 0, cost: 0, menu: 0 }, byDish: [], byStaff: [], byReason: [], range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' } });
    render(<ReportsGiveawaysPage />);
    await waitFor(() => expect(screen.getByText(/nothing given away/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 >/dev/null; npx vitest run src/pages/owner/__tests__/ReportsGiveawaysPage.test.jsx`
Expected: FAIL — cannot resolve `../ReportsGiveawaysPage.jsx`.

- [ ] **Step 3: Write the page**

Create `client/src/pages/owner/ReportsGiveawaysPage.jsx`:

```jsx
import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchGiveawayReport } from '../../api/reports.js';
import ReportDateRange from '../../components/reports/ReportDateRange.jsx';
import { downloadCsv } from '../../utils/downloadCsv.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake', other: 'Other' };

function Panel({ title, empty, rows }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <p className="mb-2 border-b border-gray-100 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</p>
      {rows.length === 0 ? (
        <p className="py-1 text-sm text-gray-400">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.key} className="flex items-baseline justify-between gap-2 text-sm text-gray-800">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate">{r.left}</span>
                {r.mid && <span className="shrink-0 text-[11px] text-gray-400">{r.mid}</span>}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{r.right}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ReportsGiveawaysPage() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [range, setRange] = useState({ preset: 'this_month' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true); setError('');
    fetchGiveawayReport(restaurantId, range)
      .then(setData)
      .catch((e) => setError(e?.response?.data?.error || 'Could not load give-aways'))
      .finally(() => setLoading(false));
  }, [restaurantId, range]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['— By dish —', '', ''],
      ...data.byDish.map((d) => [d.name, d.qty, d.menu]),
      ['— By staff —', '', ''],
      ...data.byStaff.map((s) => [s.staffName, s.count, s.menu]),
      ['— By reason —', '', ''],
      ...data.byReason.map((r) => [REASON_LABELS[r.reason] || r.reason, r.count, r.menu]),
    ];
    downloadCsv(`giveaways-${data.range.from}-to-${data.range.to}.csv`, ['Name', 'Qty/Count', 'Menu value'], rows);
  };

  const isEmpty = data && (data.total?.count || 0) === 0;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <ReportDateRange value={range} onChange={setRange} />
        {data && !isEmpty && (
          <button type="button" onClick={exportCsv} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Export CSV
          </button>
        )}
      </div>

      {error && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {loading && <p className="py-8 text-center text-sm text-gray-400">Loading…</p>}

      {data && !loading && (
        isEmpty ? (
          <p className="py-10 text-center text-sm text-gray-400">Nothing given away in this period.</p>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-gray-300">Total given away — {data.range.label}</p>
                <p className="text-xs text-gray-500">{data.total.count} punches · cost {money(data.total.cost)}</p>
              </div>
              <span className="text-2xl font-black tabular-nums text-white">{money(data.total.menu)}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Panel title="By dish" empty="None" rows={data.byDish.map((d) => ({ key: d.name, left: d.name, mid: `×${d.qty}`, right: money(d.menu) }))} />
              <Panel title="By staff" empty="None" rows={data.byStaff.map((s) => ({ key: s.staffId, left: s.staffName, mid: `×${s.count}`, right: money(s.menu) }))} />
              <Panel title="By reason" empty="None" rows={data.byReason.map((r) => ({ key: r.reason, left: REASON_LABELS[r.reason] || r.reason, mid: `×${r.count}`, right: money(r.menu) }))} />
            </div>
          </>
        )
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 >/dev/null; npx vitest run src/pages/owner/__tests__/ReportsGiveawaysPage.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Wire the route and tab**

In `client/src/App.jsx`:
1. Near the other reports lazy imports (`const ReportsSalesPage = lazy(...)`) add:

```js
const ReportsGiveawaysPage = lazy(() => import('./pages/owner/ReportsGiveawaysPage.jsx'));
```

2. Inside the `<Route path="reports" element={<ReportsLayout />}>` block, after the `expenses` route add:

```jsx
            <Route path="giveaways" element={<ReportsGiveawaysPage />} />
```

In `client/src/layouts/ReportsLayout.jsx`, add to the `TABS` array (after Expenses, before Master Register):

```js
  { to: '/reports/giveaways', label: 'Give-aways', roles: ['owner', 'manager'] },
```

- [ ] **Step 6: Verify the client build compiles**

Run: `cd client && nvm use 22 >/dev/null; npx vite build 2>&1 | tail -5`
Expected: build completes without errors referencing the new files.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/ReportsGiveawaysPage.jsx client/src/pages/owner/__tests__/ReportsGiveawaysPage.test.jsx client/src/App.jsx client/src/layouts/ReportsLayout.jsx
git commit -m "feat(reports): Give-aways report page + tab"
```

---

## Task 7: Offers page + route + tab

**Files:**
- Create: `client/src/pages/owner/ReportsOffersPage.jsx`
- Create: `client/src/pages/owner/__tests__/ReportsOffersPage.test.jsx`
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/ReportsLayout.jsx`

**Interfaces:**
- Consumes: `fetchOfferReport` (Task 5); `<ReportDateRange>`; `downloadCsv`; `useAuthStore`.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/__tests__/ReportsOffersPage.test.jsx`:

```jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/reports.js', () => ({ fetchOfferReport: vi.fn() }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

import { fetchOfferReport } from '../../../api/reports.js';
import ReportsOffersPage from '../ReportsOffersPage.jsx';

const sample = {
  rows: [
    { offerId: 'a', label: 'Combo50', code: 'C50', redemptions: 12, discountGiven: 600, revenue: 4320, returnPerRupee: 7.2 },
    { offerId: 'b', label: 'Happy10', code: null, redemptions: 4, discountGiven: 120, revenue: 1800, returnPerRupee: 15 },
  ],
  totals: { redemptions: 16, discountGiven: 720, revenue: 6120 },
  unused: [{ offerId: 'z', label: 'NeverUsed', code: null }],
  range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' },
};

beforeEach(() => { vi.clearAllMocks(); fetchOfferReport.mockResolvedValue(sample); });

describe('ReportsOffersPage', () => {
  it('renders per-offer rows, return-per-rupee, and the unused list', async () => {
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/Combo50/)).toBeInTheDocument());
    expect(screen.getByText(/Happy10/)).toBeInTheDocument();
    expect(screen.getByText(/7\.2/)).toBeInTheDocument();       // return per ₹1
    expect(screen.getByText(/NeverUsed/)).toBeInTheDocument();  // unused list
  });

  it('shows an empty state when no offers were used', async () => {
    fetchOfferReport.mockResolvedValue({ rows: [], totals: { redemptions: 0, discountGiven: 0, revenue: 0 }, unused: [], range: { from: '2026-07-01', to: '2026-07-21', label: 'Jul 2026' } });
    render(<ReportsOffersPage />);
    await waitFor(() => expect(screen.getByText(/no offers used/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 >/dev/null; npx vitest run src/pages/owner/__tests__/ReportsOffersPage.test.jsx`
Expected: FAIL — cannot resolve `../ReportsOffersPage.jsx`.

- [ ] **Step 3: Write the page**

Create `client/src/pages/owner/ReportsOffersPage.jsx`:

```jsx
import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchOfferReport } from '../../api/reports.js';
import ReportDateRange from '../../components/reports/ReportDateRange.jsx';
import { downloadCsv } from '../../utils/downloadCsv.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const ratio = (n) => (n == null ? '—' : `${n}×`);

export default function ReportsOffersPage() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [range, setRange] = useState({ preset: 'this_month' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true); setError('');
    fetchOfferReport(restaurantId, range)
      .then(setData)
      .catch((e) => setError(e?.response?.data?.error || 'Could not load offers'))
      .finally(() => setLoading(false));
  }, [restaurantId, range]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    const rows = data.rows.map((r) => [r.label, r.code || '', r.redemptions, r.discountGiven, r.revenue, r.returnPerRupee == null ? '' : r.returnPerRupee]);
    downloadCsv(`offers-${data.range.from}-to-${data.range.to}.csv`, ['Offer', 'Code', 'Redemptions', 'Discount given', 'Revenue', 'Return per ₹1'], rows);
  };

  const isEmpty = data && data.rows.length === 0;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <ReportDateRange value={range} onChange={setRange} />
        {data && !isEmpty && (
          <button type="button" onClick={exportCsv} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Export CSV
          </button>
        )}
      </div>

      {error && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {loading && <p className="py-8 text-center text-sm text-gray-400">Loading…</p>}

      {data && !loading && (
        isEmpty ? (
          <p className="py-10 text-center text-sm text-gray-400">No offers used in this period.</p>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-gray-300">Offers used — {data.range.label}</p>
                <p className="text-xs text-gray-500">{data.totals.redemptions} redemptions · discount given {money(data.totals.discountGiven)}</p>
              </div>
              <span className="text-2xl font-black tabular-nums text-white">{money(data.totals.revenue)}</span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="px-3 py-2">Offer</th>
                    <th className="px-3 py-2 text-right">Redemptions</th>
                    <th className="px-3 py-2 text-right">Discount given</th>
                    <th className="px-3 py-2 text-right">Revenue</th>
                    <th className="px-3 py-2 text-right">Return / ₹1</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={r.offerId} className={`border-b border-gray-100 ${i === 0 ? 'bg-emerald-50/60' : ''}`}>
                      <td className="px-3 py-2 font-medium text-gray-900">
                        {r.label}{r.code ? <span className="ml-1 text-xs text-gray-400">{r.code}</span> : null}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.redemptions}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.discountGiven)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.revenue)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{ratio(r.returnPerRupee)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {data.unused.length > 0 && (
              <div className="mt-4 rounded-xl border border-gray-200 bg-white p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Configured but unused this period</p>
                <div className="flex flex-wrap gap-1.5">
                  {data.unused.map((u) => (
                    <span key={u.offerId} className="rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-500">
                      {u.label}{u.code ? ` · ${u.code}` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 >/dev/null; npx vitest run src/pages/owner/__tests__/ReportsOffersPage.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Wire the route and tab**

In `client/src/App.jsx`:
1. Add the lazy import:

```js
const ReportsOffersPage = lazy(() => import('./pages/owner/ReportsOffersPage.jsx'));
```

2. Inside the reports route block, after the `giveaways` route add:

```jsx
            <Route path="offers" element={<ReportsOffersPage />} />
```

In `client/src/layouts/ReportsLayout.jsx`, add to `TABS` (after Give-aways, before Master Register):

```js
  { to: '/reports/offers', label: 'Offers', roles: ['owner', 'manager'] },
```

- [ ] **Step 6: Verify the client build compiles**

Run: `cd client && nvm use 22 >/dev/null; npx vite build 2>&1 | tail -5`
Expected: build completes without errors.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/ReportsOffersPage.jsx client/src/pages/owner/__tests__/ReportsOffersPage.test.jsx client/src/App.jsx client/src/layouts/ReportsLayout.jsx
git commit -m "feat(reports): Offers report page + tab"
```

---

## Final verification (after all tasks)

- [ ] Server: `cd server && MONGOMS_ARCH=arm64 node --test src/services/giveawayReport.service.test.js src/services/offerReport.service.test.js src/controllers/giveawayReport.controller.test.js src/controllers/offerReport.controller.test.js src/controllers/internalReport.test.js` — all PASS.
- [ ] Client: `cd client && nvm use 22 >/dev/null; npx vitest run src/components/reports src/pages/owner/__tests__/ReportsGiveawaysPage.test.jsx src/pages/owner/__tests__/ReportsOffersPage.test.jsx` — all PASS.
- [ ] Manual smoke (optional, on Sip & Kush prod-db dev): open `/reports/giveaways` and `/reports/offers`, switch presets, confirm dishes/offers render and CSV downloads.

## Deploy note

Ships with the by-dish give-away breakdown already on `main` (commit `5fd31d0d`) that is not yet on prod. No migration, no schema change. Standard client build + server (PM2) restart.
