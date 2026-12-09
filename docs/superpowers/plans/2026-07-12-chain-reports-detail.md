# Chain Reports — Detailed Suite — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the chain group owner the full report depth their branches have — Sales in all 7 views, Offers, Leaderboard, Discounts & cancellations, Payment/settlement — each combined + per-branch comparison + drill-to-branch + CSV/PDF export.

**Architecture:** Every report fans out over `forEachBranch` and reuses the existing per-branch report services (`runSalesReport`) or direct model aggregations, then merges into a combined chain view while keeping per-branch data for comparison. New endpoints under `/api/v1/group/*`, guarded `authenticate, requireGroupContext`. Client: `GroupReports` becomes a tabbed hub.

**Tech Stack:** Node/Express (ES modules, `node --test`), Mongoose, PDFKit (already present); React/Vite, vitest.

## Global Constraints

- **ES modules** server-side. **Server tests:** `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>` from `server/`. **Client:** `source ~/.nvm/nvm.sh && nvm use 22 && cd client && npx vitest run <file>`.
- **No emoji** in UI — inline `<svg>` only. Money via `toLocaleString('en-IN')`.
- All `/group/*` routes: `authenticate, requireGroupContext`. Reads degrade per branch (`live:false`); **view-only branches still APPEAR in reports** (read-only) — only writes skip them.
- `forEachBranch(group, fn)` returns `[{restaurantId,name,city,access,value?|error?}]` (from `server/src/services/groupFanout.js`). `resolveBranchWindow(r, from, to)` (in `group.controller.js`) → `{start,end}` in the branch tz.
- `runSalesReport(type, restaurantId, start, end, timezone, opts)` from `server/src/services/salesReport.service.js`. Return shapes: **summary** `{orders,itemSales,discounts,charges,roundOff,netSales,aov,covers,cancelled,cancelledAmount,byPayment,byChannel}`; **trend** `{granularity,series:[{bucket,orders,netSales}]}`; **hourly** `{hourly:[{hour,orders,netSales}],byTimeSlot}`; **items** `{items:[{name,qty,revenue,variants,addons}],eightySix}`; **category** `{categories:[{category,qty,revenue,items}]}`; **payments** `{payments:[{method,orders,revenue}]}`; **channels** `{byChannel:[{channel,orders,revenue}],bySource:[{source,orders,revenue}]}`.
- API error shape `{ error }`. Commit after every task. Work on branch `feat/chain-group`.

---

## File Structure

**Server — create:** `server/src/utils/salesMerge.js` (per-type combine), `server/src/utils/offerReport.js`, `server/src/utils/discountReport.js`, `server/src/utils/paymentReport.js`, `server/src/services/groupReportExport.js` (CSV+PDF), tests under `__tests__`.
**Server — modify:** `server/src/controllers/group.controller.js` (add report controllers), `server/src/routes/group.routes.js` (routes).
**Client — create:** `client/src/components/group/reports/` — one component per tab (`SalesReportTab.jsx`, `OffersReportTab.jsx`, `LeaderboardTab.jsx`, `DiscountsTab.jsx`, `PaymentsTab.jsx`), tests alongside.
**Client — modify:** `client/src/api/group.js` (helpers), `client/src/pages/group/GroupReports.jsx` (tab hub).

---

## PART 1 — SERVER

### Task 1: Sales `:type` fan-out (all 7 views)

**Files:**
- Create: `server/src/utils/salesMerge.js`, `server/src/utils/__tests__/salesMerge.test.js`
- Modify: `server/src/controllers/group.controller.js` (add `getGroupSalesReportByType`), `server/src/routes/group.routes.js`
- Test: `server/src/controllers/__tests__/groupSalesByType.test.js`

**Interfaces:**
- Produces `mergeSalesByType(type, rows) → combined` where `rows = [{ data }]` (each branch's `runSalesReport` result; skip null). Per type: **summary** sums `{orders,netSales,itemSales,discounts,cancelled,cancelledAmount}` and recomputes `aov`; **trend** sums `netSales`/`orders` per `bucket` (union of buckets); **hourly** sums per `hour` (24); **items** merges by `name` (sum qty+revenue), top 50 by revenue; **category** merges by `category`; **payments** merges by `method`; **channels** merges `byChannel` by `channel` + `bySource` by `source`.
- Produces `getGroupSalesReportByType(req,res)` → `{ type, range:{from,to}, combined, branches:[{restaurantId,name,city,access,live,data}] }`. `type` from `req.params.type` (default `summary` when the alias route is used); unknown type → 400. Routes: `GET /group/reports/sales/:type` and alias `GET /group/reports/sales` → summary.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupSalesByType.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupSalesReportByType } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

async function seedTwoBranches() {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', city:'Mumbai', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', city:'Pune', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status:'served', total:300, paymentMethod:'cash', orderType:'counter', tableType:'counter', createdAt: now, items:[{ name:'Tea', quantity:2, price:150 }] },
    { restaurantId: rB._id, status:'served', total:200, paymentMethod:'upi', orderType:'counter', tableType:'counter', createdAt: now, items:[{ name:'Tea', quantity:1, price:200 }] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  return { g, ymd };
}

test('sales summary type merges two branches', async () => {
  const { g, ymd } = await seedTwoBranches();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, params:{ type:'summary' }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupSalesReportByType(req, res, (e)=>{throw e;});
  assert.equal(res.body.type, 'summary');
  assert.equal(res.body.combined.netSales, 500);
  assert.equal(res.body.combined.orders, 2);
  assert.equal(res.body.branches.length, 2);
});

test('sales items type merges by name', async () => {
  const { g, ymd } = await seedTwoBranches();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, params:{ type:'items' }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupSalesReportByType(req, res, (e)=>{throw e;});
  const tea = res.body.combined.items.find((i)=>i.name==='Tea');
  assert.equal(tea.qty, 3);
});

test('unknown type → 400', async () => {
  const { g } = await seedTwoBranches();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, params:{ type:'nope' }, query:{} };
  const res = mkRes();
  await getGroupSalesReportByType(req, res, (e)=>{throw e;});
  assert.equal(res.code, 400);
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupSalesByType.test.js`
Expected: FAIL — `getGroupSalesReportByType` is not a function.

- [ ] **Step 3: Implement**

Create `server/src/utils/salesMerge.js`:

```js
// server/src/utils/salesMerge.js
export const SALES_TYPES = ['summary', 'trend', 'hourly', 'items', 'category', 'payments', 'channels'];
const round2 = (n) => Math.round((n || 0) * 100) / 100;

export function mergeSalesByType(type, datas) {
  const list = datas.filter(Boolean);
  switch (type) {
    case 'summary': {
      const c = { orders: 0, itemSales: 0, discounts: 0, netSales: 0, cancelled: 0, cancelledAmount: 0 };
      for (const d of list) { c.orders += d.orders || 0; c.itemSales += d.itemSales || 0; c.discounts += d.discounts || 0; c.netSales += d.netSales || 0; c.cancelled += d.cancelled || 0; c.cancelledAmount += d.cancelledAmount || 0; }
      return { ...c, itemSales: round2(c.itemSales), discounts: round2(c.discounts), netSales: round2(c.netSales), cancelledAmount: round2(c.cancelledAmount), aov: c.orders ? round2(c.netSales / c.orders) : 0 };
    }
    case 'trend': {
      const map = new Map();
      for (const d of list) for (const p of d.series || []) { const cur = map.get(p.bucket) || { bucket: p.bucket, orders: 0, netSales: 0 }; cur.orders += p.orders || 0; cur.netSales += p.netSales || 0; map.set(p.bucket, cur); }
      const series = [...map.values()].map((p) => ({ ...p, netSales: round2(p.netSales) })).sort((a, b) => a.bucket < b.bucket ? -1 : 1);
      return { series };
    }
    case 'hourly': {
      const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0, netSales: 0 }));
      for (const d of list) for (const p of d.hourly || []) { const h = p.hour; if (h >= 0 && h < 24) { hourly[h].orders += p.orders || 0; hourly[h].netSales += p.netSales || 0; } }
      hourly.forEach((p) => { p.netSales = round2(p.netSales); });
      return { hourly };
    }
    case 'items': {
      const map = new Map();
      for (const d of list) for (const it of d.items || []) { const cur = map.get(it.name) || { name: it.name, qty: 0, revenue: 0 }; cur.qty += it.qty || 0; cur.revenue += it.revenue || 0; map.set(it.name, cur); }
      const items = [...map.values()].map((it) => ({ ...it, revenue: round2(it.revenue) })).sort((a, b) => b.revenue - a.revenue).slice(0, 50);
      return { items };
    }
    case 'category': {
      const map = new Map();
      for (const d of list) for (const cat of d.categories || []) { const cur = map.get(cat.category) || { category: cat.category, qty: 0, revenue: 0 }; cur.qty += cat.qty || 0; cur.revenue += cat.revenue || 0; map.set(cat.category, cur); }
      const categories = [...map.values()].map((c) => ({ ...c, revenue: round2(c.revenue) })).sort((a, b) => b.revenue - a.revenue);
      return { categories };
    }
    case 'payments': {
      const map = new Map();
      for (const d of list) for (const p of d.payments || []) { const cur = map.get(p.method) || { method: p.method, orders: 0, revenue: 0 }; cur.orders += p.orders || 0; cur.revenue += p.revenue || 0; map.set(p.method, cur); }
      const payments = [...map.values()].map((p) => ({ ...p, revenue: round2(p.revenue) })).sort((a, b) => b.revenue - a.revenue);
      return { payments };
    }
    case 'channels': {
      const ch = new Map(), src = new Map();
      for (const d of list) { for (const c of d.byChannel || []) { const cur = ch.get(c.channel) || { channel: c.channel, orders: 0, revenue: 0 }; cur.orders += c.orders || 0; cur.revenue += c.revenue || 0; ch.set(c.channel, cur); } for (const s of d.bySource || []) { const cur = src.get(s.source) || { source: s.source, orders: 0, revenue: 0 }; cur.orders += s.orders || 0; cur.revenue += s.revenue || 0; src.set(s.source, cur); } }
      return { byChannel: [...ch.values()].map((c) => ({ ...c, revenue: round2(c.revenue) })), bySource: [...src.values()].map((s) => ({ ...s, revenue: round2(s.revenue) })) };
    }
    default: return null;
  }
}
```

Add to `group.controller.js` (imports: `import { forEachBranch } from '../services/groupFanout.js';` already present; add `import { runSalesReport } from '../services/salesReport.service.js';` and `import { SALES_TYPES, mergeSalesByType } from '../utils/salesMerge.js';`):

```js
export async function getGroupSalesReportByType(req, res, next) {
  try {
    const type = req.params.type || 'summary';
    if (!SALES_TYPES.includes(type)) return res.status(400).json({ error: `Unknown sales report type: ${type}` });
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const rows = await forEachBranch(group, async (r) => {
      const tz = r.settings?.timezone || 'Asia/Kolkata';
      const { start, end } = resolveBranchWindow(r, from, to);
      return runSalesReport(type, r._id, start, end, tz);
    });
    const combined = mergeSalesByType(type, rows.map((row) => row.value));
    const branches = rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, city: row.city ?? null, access: row.access, live: !row.error && !!row.value, data: row.value || null }));
    res.json({ type, range: { from, to }, combined, branches });
  } catch (err) { next(err); }
}
```

Routes in `group.routes.js` (import `getGroupSalesReportByType`):
```js
router.get('/group/reports/sales', authenticate, requireGroupContext, getGroupSalesReportByType);       // alias → summary
router.get('/group/reports/sales/:type', authenticate, requireGroupContext, getGroupSalesReportByType);
```
Remove the old `getGroupSalesReport` route registration if it conflicts on the same path (the new handler supersedes it; leave the old controller fn in place for now — the client stops calling it). If the old `getGroupSalesReport` route line exists for `/group/reports/sales`, replace it with the new handler.

- [ ] **Step 4: Run to verify pass**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupSalesByType.test.js`
Expected: PASS (3).

- [ ] **Step 5: Add a focused merge unit test + commit**

Add `server/src/utils/__tests__/salesMerge.test.js` with 2 cases (summary sum, items merge-by-name) calling `mergeSalesByType` directly with literal inputs (no DB). Run it. Then:

```bash
git add server/src/utils/salesMerge.js server/src/utils/__tests__/salesMerge.test.js server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/controllers/__tests__/groupSalesByType.test.js
git commit -m "feat(chain): sales report fan-out across all 7 views"
```

---

### Task 2: Offers report

**Files:**
- Create: `server/src/utils/offerReport.js`, `server/src/utils/__tests__/offerReport.test.js`
- Modify: `group.controller.js` (`getGroupOffersReport`), `group.routes.js`
- Test: `server/src/controllers/__tests__/groupOffersReport.test.js`

**Interfaces:**
- `computeOfferReport(restaurantId, {start,end}) → [{ offerId, label, type, code, redemptions, discountGiven, revenueOnOffer, aovWithOffer }]`. From `OfferRedemption` (fields: `restaurantId, offerId, orderId, discountAmount, redeemedAt`) grouped by `offerId` in `[start,end)`; join `Offer` for `{label,type,value,code}`; join `Order` by the redemption's `orderId` for `revenueOnOffer = sum(order.total)`.
- `getGroupOffersReport(req,res)` → `{ range, combined:[{key,label,type,redemptions,discountGiven,revenueOnOffer}], branches:[{restaurantId,name,access,live,offers:[...]}] }`. Combined groups by `code || label`, summed, ranked by redemptions desc.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupOffersReport.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Offer from '../../models/Offer.js';
import Order from '../../models/Order.js';
import OfferRedemption from '../../models/OfferRedemption.js';
import { getGroupOffersReport } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('offers report aggregates redemptions + discount + revenue per offer', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const off = await Offer.create({ restaurantId: rA._id, label:'10% off', type:'percentage', value:10, code:'TEN', startAt:new Date(Date.now()-1e6), endAt:new Date(Date.now()+1e6), isActive:true });
  const o1 = await Order.create({ restaurantId: rA._id, status:'served', total:180, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:200}] });
  const o2 = await Order.create({ restaurantId: rA._id, status:'served', total:270, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:300}] });
  await OfferRedemption.create([
    { restaurantId: rA._id, offerId: off._id, orderId: o1._id, discountAmount: 20, redeemedAt: now },
    { restaurantId: rA._id, offerId: off._id, orderId: o2._id, discountAmount: 30, redeemedAt: now },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupOffersReport(req, res, (e)=>{throw e;});
  const c = res.body.combined.find((x)=>x.label==='10% off');
  assert.equal(c.redemptions, 2);
  assert.equal(c.discountGiven, 50);
  assert.equal(c.revenueOnOffer, 450);
});
```

- [ ] **Step 2: Run to verify fail** — `node --test src/controllers/__tests__/groupOffersReport.test.js` → FAIL (module/fn missing).

- [ ] **Step 3: Implement**

```js
// server/src/utils/offerReport.js
import mongoose from 'mongoose';
import OfferRedemption from '../models/OfferRedemption.js';
import Offer from '../models/Offer.js';
import Order from '../models/Order.js';

export async function computeOfferReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const redemptions = await OfferRedemption.aggregate([
    { $match: { restaurantId: rid, redeemedAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$offerId', redemptions: { $sum: 1 }, discountGiven: { $sum: { $ifNull: ['$discountAmount', 0] } }, orderIds: { $push: '$orderId' } } },
  ]);
  if (!redemptions.length) return [];
  const offerIds = redemptions.map((r) => r._id).filter(Boolean);
  const offers = await Offer.find({ _id: { $in: offerIds } }).select('label type value code').lean();
  const offerById = new Map(offers.map((o) => [String(o._id), o]));
  const allOrderIds = redemptions.flatMap((r) => r.orderIds).filter(Boolean);
  const orders = await Order.find({ _id: { $in: allOrderIds } }).select('_id total').lean();
  const orderTotal = new Map(orders.map((o) => [String(o._id), o.total || 0]));
  return redemptions.map((r) => {
    const o = offerById.get(String(r._id)) || {};
    const revenueOnOffer = (r.orderIds || []).reduce((s, oid) => s + (orderTotal.get(String(oid)) || 0), 0);
    return { offerId: String(r._id), label: o.label || 'Unknown offer', type: o.type || null, code: o.code || null, redemptions: r.redemptions, discountGiven: Math.round(r.discountGiven * 100) / 100, revenueOnOffer: Math.round(revenueOnOffer * 100) / 100, aovWithOffer: r.redemptions ? Math.round((revenueOnOffer / r.redemptions) * 100) / 100 : 0 };
  });
}
```

Add `getGroupOffersReport` to `group.controller.js` (import `computeOfferReport`):

```js
export async function getGroupOffersReport(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const rows = await forEachBranch(group, async (r) => { const { start, end } = resolveBranchWindow(r, from, to); return computeOfferReport(r._id, { start, end }); });
    const map = new Map();
    for (const row of rows) for (const off of row.value || []) { const key = off.code || off.label; const cur = map.get(key) || { key, label: off.label, type: off.type, redemptions: 0, discountGiven: 0, revenueOnOffer: 0 }; cur.redemptions += off.redemptions; cur.discountGiven += off.discountGiven; cur.revenueOnOffer += off.revenueOnOffer; map.set(key, cur); }
    const combined = [...map.values()].map((c) => ({ ...c, discountGiven: Math.round(c.discountGiven * 100) / 100, revenueOnOffer: Math.round(c.revenueOnOffer * 100) / 100 })).sort((a, b) => b.redemptions - a.redemptions);
    const branches = rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, access: row.access, live: !row.error, offers: row.value || [] }));
    res.json({ range: { from, to }, combined, branches });
  } catch (err) { next(err); }
}
```

Route: `router.get('/group/reports/offers', authenticate, requireGroupContext, getGroupOffersReport);`

- [ ] **Step 4: Run to verify pass** — same test file → PASS.
- [ ] **Step 5: Commit**

```bash
git add server/src/utils/offerReport.js server/src/utils/__tests__/offerReport.test.js server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/controllers/__tests__/groupOffersReport.test.js
git commit -m "feat(chain): offers performance report across branches"
```
(Include a direct `offerReport.test.js` unit test for `computeOfferReport` with a single-branch fixture.)

---

### Task 3: Leaderboard

**Files:** Modify `group.controller.js` (`getGroupLeaderboard`), `group.routes.js`. Test: `server/src/controllers/__tests__/groupLeaderboard.test.js`

**Interfaces:**
- `getGroupLeaderboard(req,res)` → `{ range, metric, branches:[{restaurantId,name,access,sales,orders,aov,growthPct,live}] (sorted by metric desc), best, worst }`. `metric ∈ {sales,orders,aov,growth}` default `sales`. Uses `computeTodaySummary` over the window; for `growth`, also the previous equal-length window → `growthPct=(cur-prev)/prev*100` (null if prev 0). `best`/`worst` = restaurantId of rank 1 / last by the metric.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupLeaderboard.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupLeaderboard } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('leaderboard ranks branches by sales', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status:'served', total:100, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:100}] },
    { restaurantId: rB._id, status:'served', total:500, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:500}] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, query:{ metric:'sales', from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupLeaderboard(req, res, (e)=>{throw e;});
  assert.equal(res.body.branches[0].name, 'B');   // 500 first
  assert.equal(String(res.body.best), String(rB._id));
  assert.equal(String(res.body.worst), String(rA._id));
});
```

- [ ] **Step 2: Run to verify fail** → FAIL.
- [ ] **Step 3: Implement**

```js
export async function getGroupLeaderboard(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const metric = ['sales', 'orders', 'aov', 'growth'].includes(req.query.metric) ? req.query.metric : 'sales';
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const rows = await forEachBranch(group, async (r) => {
      const { start, end } = resolveBranchWindow(r, from, to);
      const cur = await computeTodaySummary(r._id, { start, end });
      let growthPct = null;
      if (metric === 'growth') {
        const span = end - start;
        const prev = await computeTodaySummary(r._id, { start: new Date(start.getTime() - span), end: new Date(start.getTime()) });
        const p = prev.totals.revenue || 0;
        growthPct = p > 0 ? Math.round(((cur.totals.revenue - p) / p) * 10000) / 100 : null;
      }
      return { sales: cur.totals.revenue, orders: cur.totals.orders, aov: cur.totals.aov, growthPct };
    });
    const branches = rows.map((row) => ({ restaurantId: row.restaurantId, name: row.name, access: row.access, live: !row.error && !!row.value, sales: row.value?.sales || 0, orders: row.value?.orders || 0, aov: row.value?.aov || 0, growthPct: row.value?.growthPct ?? null }));
    const key = metric === 'growth' ? 'growthPct' : metric;
    branches.sort((a, b) => ((b[key] ?? -Infinity) - (a[key] ?? -Infinity)) || (b.sales - a.sales));
    res.json({ range: { from, to }, metric, branches, best: branches[0]?.restaurantId || null, worst: branches[branches.length - 1]?.restaurantId || null });
  } catch (err) { next(err); }
}
```

Route: `router.get('/group/reports/leaderboard', authenticate, requireGroupContext, getGroupLeaderboard);`

- [ ] **Step 4: Run to verify pass** → PASS.
- [ ] **Step 5: Commit** — `feat(chain): branch leaderboard report`.

---

### Task 4: Discounts & cancellations report

**Files:** Create `server/src/utils/discountReport.js` + `__tests__/discountReport.test.js`; modify `group.controller.js` (`getGroupDiscountsReport`), `group.routes.js`. Test `server/src/controllers/__tests__/groupDiscounts.test.js`.

**Interfaces:**
- `computeDiscountReport(rid,{start,end}) → { discountTotal, discountedOrders, cancelledCount, cancelledAmount, refundedCount, refundedAmount }`. From `Order` in `[start,end)`: `discountTotal=sum(discountAmount)` over non-cancelled; `cancelledCount/Amount` (status `cancelled`); `refundedCount/Amount` (`payment.status === 'refunded'`). Use `LIVE_STATUSES` from `orderRollup.js` for the discount base.
- `getGroupDiscountsReport(req,res)` → `{ range, totals:{discountTotal,cancelledCount,cancelledAmount,refundedCount,refundedAmount,branchCount}, branches:[{restaurantId,name,access,live,...}] }`.

- [ ] **Step 1: Write the failing test** — seed orders: one with discountAmount:50 served, one cancelled total:99, one served with payment.status:'refunded' total:80. Assert discountTotal=50, cancelledCount=1, refundedAmount=80.

```js
// server/src/controllers/__tests__/groupDiscounts.test.js  (abbreviated — mirror the seed style above)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupDiscountsReport } from '../group.controller.js';
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }
test('discounts report sums discount/cancel/refund', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status:'served', total:150, discountAmount:50, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:200}] },
    { restaurantId: rA._id, status:'cancelled', total:99, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:99}] },
    { restaurantId: rA._id, status:'served', total:80, orderType:'counter', tableType:'counter', payment:{ status:'refunded' }, createdAt: now, items:[{name:'x',quantity:1,price:80}] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const res = mkRes();
  await getGroupDiscountsReport({ user:{ role:'group_owner', groupId:String(g._id) }, query:{ from: ymd, to: ymd } }, res, (e)=>{throw e;});
  assert.equal(res.body.totals.discountTotal, 50);
  assert.equal(res.body.totals.cancelledCount, 1);
  assert.equal(res.body.totals.refundedAmount, 80);
});
```

- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** `computeDiscountReport` (Order aggregation with `$facet` for discount/cancel/refund) + `getGroupDiscountsReport` (fan-out + sum). Route `GET /group/reports/discounts`.

```js
// server/src/utils/discountReport.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { LIVE_STATUSES } from './orderRollup.js';
export async function computeDiscountReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const base = { restaurantId: rid, createdAt: { $gte: start, $lt: end } };
  const [agg] = await Order.aggregate([
    { $match: base },
    { $facet: {
      disc: [ { $match: { status: { $in: LIVE_STATUSES } } }, { $group: { _id: null, discountTotal: { $sum: { $ifNull: ['$discountAmount', 0] } }, discountedOrders: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$discountAmount', 0] }, 0] }, 1, 0] } } } } ],
      cancelled: [ { $match: { status: 'cancelled' } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } } ],
      refunded: [ { $match: { 'payment.status': 'refunded' } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } } ],
    } },
  ]);
  const d = agg?.disc?.[0] || {}, c = agg?.cancelled?.[0] || {}, r = agg?.refunded?.[0] || {};
  const r2 = (n) => Math.round((n || 0) * 100) / 100;
  return { discountTotal: r2(d.discountTotal), discountedOrders: d.discountedOrders || 0, cancelledCount: c.count || 0, cancelledAmount: r2(c.amount), refundedCount: r.count || 0, refundedAmount: r2(r.amount) };
}
```
`getGroupDiscountsReport`: fan out, sum each field into `totals` (+ `branchCount`), keep per-branch. Full merge mirrors the expense controller's shape.

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** — `feat(chain): discounts & cancellations report`.

---

### Task 5: Payment / settlement report

**Files:** Create `server/src/utils/paymentReport.js` + `__tests__/paymentReport.test.js`; modify `group.controller.js` (`getGroupPaymentsReport`), `group.routes.js`. Test `server/src/controllers/__tests__/groupPayments.test.js`.

**Interfaces:**
- `computePaymentMixReport(rid,{start,end}) → { byMethod:{cash,upi,card,online,unpaid}(each {orders,revenue}), bySource:{direct,swiggy,zomato,other}(revenue), aggregatorSharePct, unsettledCount, unsettledAmount, total }`. From `Order` in window, live statuses; method via `paymentMethod` (`manual`→cash, null→unpaid); source via `Order.source`; unsettled = `paymentMethod == null`.
- `getGroupPaymentsReport(req,res)` → `{ range, combined:{ byMethod, bySource, aggregatorSharePct, unsettledAmount, total }, branches:[{restaurantId,name,access,live, ...}] }`.

- [ ] **Step 1: Write the failing test** — seed 2 orders (cash direct 300, upi swiggy 200); assert combined.byMethod.cash.revenue=300, bySource.swiggy=200, aggregatorSharePct=40.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** `computePaymentMixReport` (one `$facet`: byMethod, bySource) + `getGroupPaymentsReport` (fan-out, sum method/source across branches, recompute aggregatorSharePct on combined). Route `GET /group/reports/payments`.
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** — `feat(chain): payment & settlement mix report`.

---

### Task 6: Export (CSV + PDF)

**Files:** Create `server/src/services/groupReportExport.js` + `__tests__/groupReportExport.test.js`; modify `group.controller.js` (`exportGroupReport`), `group.routes.js`.

**Interfaces:**
- `exportGroupReport(req,res)` — `req.params.report ∈ {sales,offers,leaderboard,discounts,payments}`, `req.query.format ∈ {csv,pdf}` (default csv), `from/to`, and `type` for sales. Rebuilds the report data by calling the same controller-internal logic (extract each report's data-building into a helper the controller and exporter share, OR have the exporter re-run the fan-out), then:
  - `groupReportToCsv(report, data)` in `groupReportExport.js` → a CSV string (header + combined row + per-branch rows).
  - `groupReportToPdf(report, data, groupName)` → a Buffer via PDFKit (title + range + combined + per-branch table).
  Sets `Content-Type` (`text/csv` / `application/pdf`) + `Content-Disposition: attachment; filename="chain_<report>_<from>_<to>.<ext>"`.
- Route `GET /group/reports/:report/export`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/__tests__/groupReportExport.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupReportToCsv } from '../groupReportExport.js';

test('leaderboard CSV has header + one row per branch', () => {
  const data = { branches: [ { name: 'Bandra', sales: 730, orders: 4, aov: 182.5 }, { name: 'Andheri', sales: 1100, orders: 4, aov: 275 } ] };
  const csv = groupReportToCsv('leaderboard', data);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /Branch/);
  assert.equal(lines.length, 3); // header + 2 branches
  assert.match(csv, /Bandra/);
});
```

- [ ] **Step 2: Run → FAIL** (module missing).
- [ ] **Step 3: Implement** `groupReportExport.js` with `groupReportToCsv(report, data)` (a per-report column mapping) and `groupReportToPdf(report, data, groupName)` (PDFKit; mirror `invoice.service.js` doc setup — `new PDFDocument()`, pipe to a buffer via chunks). Then `exportGroupReport` in the controller: build data (reuse the report builders — extract them into internal functions returning the data object so both the JSON endpoint and the exporter call them), pick csv/pdf, set headers, send. Route it.
- [ ] **Step 4: Run → PASS** (csv unit test). Also verify PDF returns a Buffer with a quick inline check if feasible.
- [ ] **Step 5: Commit** — `feat(chain): CSV/PDF export for chain reports`.

---

## PART 2 — CLIENT

### Task 7: API helpers + Sales tab (7-view selector + comparison)

**Files:** Modify `client/src/api/group.js`; create `client/src/components/group/reports/SalesReportTab.jsx` + test; modify `client/src/pages/group/GroupReports.jsx` (tab hub scaffolding).

**Interfaces:**
- `client/src/api/group.js` adds: `getGroupSalesReport(type, from, to)` (GET `/group/reports/sales/${type}`), `getGroupOffersReport(from,to)`, `getGroupLeaderboard(metric,from,to)`, `getGroupDiscountsReport(from,to)`, `getGroupPaymentsReport(from,to)`, and `groupReportExportUrl(report,{from,to,format,type})` returning the absolute URL string (base from `axiosInstance.defaults.baseURL`).
- `GroupReports.jsx` — a tab bar (Sales · Offers · Leaderboard · Discounts · Payments · Expenses) + a shared range control; renders the active tab component. Sales/Expenses use the new/old components. (Keep the existing Expenses view working — move it into `PaymentsTab`? No: keep an `ExpensesReportTab` wrapping the current expenses code, or leave Expenses inline. Simplest: extract current Expenses JSX into `ExpensesReportTab.jsx` unchanged.)
- `SalesReportTab.jsx` — a 7-view selector (summary/trend/hourly/items/category/payments/channels); fetches `getGroupSalesReport(view, from, to)`; renders the combined view (summary cards / trend rows / hourly / items table / category / payments / channels) + a per-branch comparison table (branch, sales, orders) from `branches`. Loading + error. No emoji.

- [ ] **Step 1: Write the failing test** — `SalesReportTab.test.jsx`: mock `getGroupSalesReport` → summary combined + 2 branches; assert combined sales + branch names render; clicking "Items" refetches with type `items` (assert the mock called with 'items').
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** the api helpers, `GroupReports` tab hub, and `SalesReportTab`. Extract the current Expenses view into `ExpensesReportTab.jsx`.
- [ ] **Step 4: Run test + `npm run build` → PASS + build ok.**
- [ ] **Step 5: Commit** — `feat(chain): sales report tab with 7 views + comparison`.

---

### Task 8: Offers + Leaderboard tabs

**Files:** Create `client/src/components/group/reports/OffersReportTab.jsx`, `LeaderboardTab.jsx` + tests; modify `GroupReports.jsx` to mount them.

**Interfaces:**
- `OffersReportTab` — `getGroupOffersReport(from,to)`; combined offer table (offer, redemptions, discount ₹, revenue ₹, AOV) + per-branch breakdown. `LeaderboardTab` — metric selector (sales/orders/aov/growth); `getGroupLeaderboard(metric,from,to)`; ranked list with best/worst badges (a text "Top"/"Bottom" pill, not emoji). No emoji.

- [ ] **Step 1: Write failing tests** (each renders from a mocked payload; leaderboard asserts rank order + a Top badge).
- [ ] **Step 2–4: RED → implement → PASS + build.**
- [ ] **Step 5: Commit** — `feat(chain): offers + leaderboard report tabs`.

---

### Task 9: Discounts + Payments tabs + drill + export

**Files:** Create `client/src/components/group/reports/DiscountsTab.jsx`, `PaymentsTab.jsx` + tests; modify `GroupReports.jsx`; add drill + export controls (shared, in `GroupReports` or each tab).

**Interfaces:**
- `DiscountsTab` — `getGroupDiscountsReport`; totals cards + per-branch table (discount, cancelled, refunded). `PaymentsTab` — `getGroupPaymentsReport`; combined method split + aggregator share + per-branch table.
- **Drill**: a per-branch "View full report" action (in each report's per-branch table) → `enterBranchApi(rid)` → `useAuthStore.getState().enterBranchSession({...})` → `navigate('/reports/sales?from&to')` (the branch's own report page). Reuse the enterBranchSession payload shape from GroupHome.
- **Export**: on each tab, "Export CSV" / "Export PDF" buttons → `window.open(groupReportExportUrl(report, {from,to,format,type}), '_blank')` (cookie auth carries).

- [ ] **Step 1: Write failing tests** (DiscountsTab + PaymentsTab render; an export button calls window.open with a URL containing `/export` and `format=csv` — spy on window.open).
- [ ] **Step 2–4: RED → implement → PASS + build.**
- [ ] **Step 5: Commit** — `feat(chain): discounts + payments tabs, branch drill, CSV/PDF export`.

---

## PART 3 — VERIFICATION

### Task 10: Full suite + build + boot

- [ ] **Step 1: Server test set** — run all new server tests (groupSalesByType, salesMerge, offerReport, groupOffersReport, groupLeaderboard, discountReport, groupDiscounts, paymentReport, groupPayments, groupReportExport) + the prior group tests (group.controller, groupSummary, groupOffers, viewOnly) → all PASS.
- [ ] **Step 2: App import** — `JWT_SECRET=… PAYMENT_ENCRYPTION_KEY=… MONGODB_URI=… node -e "import('./src/app.js').then(()=>console.log('APP OK'))"` → APP OK.
- [ ] **Step 3: Client** — vitest all new report tab tests + `npm run build` → PASS + build ok.
- [ ] **Step 4: Commit any fixups.**

---

## Self-Review (coverage map)

- Spec A1 sales `:type` → Task 1. A2 offers → Task 2. A3 leaderboard → Task 3. A4 discounts → Task 4. A5 payments → Task 5. A6 export → Task 6.
- Spec B client tabs (sales 7-view, offers, leaderboard, discounts, payments, drill, export) → Tasks 7, 8, 9.
- Spec C testing → every task TDD; Task 10 full gate.

**Adaptation points (read neighbors, not placeholders):** whether `runSalesReport`/`computeTodaySummary`/`resolveBranchWindow`/`forEachBranch` are already imported in `group.controller.js` (add missing); the exact `Order.payment.status` path (confirm `payment.status` vs `payment[].status`); PDFKit buffer pattern in `invoice.service.js`; `axiosInstance.defaults.baseURL` for export URLs; the current Expenses JSX to extract into `ExpensesReportTab`; the enterBranchSession payload shape from `GroupHome.jsx`.
