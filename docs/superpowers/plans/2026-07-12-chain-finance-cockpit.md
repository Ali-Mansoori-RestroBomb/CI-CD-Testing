# Chain Finance Cockpit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Finance section in the group console — P&L, GST, Cash, and Approvals across all branches, in the Ledger design.

**Architecture:** Each view fans out over `forEachBranch` and reuses the existing per-branch finance services (`buildPnlReport`, `buildGstReportData`) or direct aggregations (`computePaymentMixReport`, `Expense`), then merges combined + per-branch. New endpoints under `/api/v1/group/finance/*` guarded `authenticate, requireGroupContext`. The one write (approve/reject) is gated in-controller to full-access member branches. Client: a `GroupFinance` cockpit reusing the `ui.jsx` Ledger kit.

**Tech Stack:** Node/Express (ES modules, `node --test`), Mongoose, PDFKit; React/Vite, vitest.

## Global Constraints

- **ES modules** server-side. **Server tests:** `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>` from `server/`. **Client:** `source ~/.nvm/nvm.sh && nvm use 22 && cd client && npx vitest run <file>`.
- **No emoji** — inline `<svg>` only. Money via the kit's `inr`.
- All `/group/finance/*` routes: `authenticate, requireGroupContext`. Reads degrade per branch (`live:false`); view-only branches appear in reads. The approve/reject write is gated to `access === 'full'` member branches.
- `forEachBranch(group, fn)` → `[{restaurantId,name,city,access,value?|error?}]`; `resolveBranchWindow(r, from, to)` → `{start,end}`.
- **`buildPnlReport(rid, fromYmd, toYmd)`** returns `{ current, previous, deltas }`; figures are under **`.current`**: `{ netSales, cogs, grossProfit, labour, operating, netProfit, ratios:{ foodCostPct, labourPct, grossPct, netPct } }`.
- **`buildGstReportData(rid, fromYmd, toYmd)`** returns `{ directSales:{ b2c, b2b, total:{ bills, taxable, cgst, sgst, totalTax, grandTotal } }, byRate }`.
- `Expense` fields: `restaurantId, type ('expense'|'withdrawal'|'deposit'), amount, paymentMode, occurredAt, category (ref ExpenseCategory), subCategory, paidTo, approval:{status,by,byName,at,note}, voided:{isVoided}, loggedBy:{name}`.
- API error shape `{ error }`. Commit after every task. Branch `feat/chain-group`.

---

## File Structure

**Server — create:** `server/src/utils/cashFlow.js`, `server/src/controllers/groupFinance.controller.js`, tests under `__tests__`.
**Server — modify:** `server/src/routes/group.routes.js` (finance routes), `server/src/controllers/group.controller.js` + `server/src/services/groupReportExport.js` (add pnl/gst to export).
**Client — create:** `client/src/pages/group/GroupFinance.jsx`, `client/src/components/group/finance/{PnlTab,GstTab,CashTab,ApprovalsTab}.jsx` + tests.
**Client — modify:** `client/src/api/group.js` (helpers), `client/src/layouts/GroupLayout.jsx` (nav), `client/src/App.jsx` (route).

---

## PART 1 — SERVER

### Task 1: P&L endpoint

**Files:** Create `server/src/controllers/groupFinance.controller.js` (`getGroupPnl`); modify `group.routes.js`. Test `server/src/controllers/__tests__/groupPnl.test.js`.

**Interfaces:**
- `getGroupPnl(req,res)` → `{ range, combined:{ revenue, cogs, grossProfit, labour, operating, netProfit, grossMarginPct, netMarginPct, foodCostPct }, branches:[{ restaurantId, name, access, live, revenue, cogs, grossProfit, netProfit, netMarginPct, foodCostPct }] }`. Fans `buildPnlReport` per branch (use `.current`). `revenue = current.netSales`. Combined sums raw amounts and recomputes margins (`x/revenue*100`, 0 if revenue 0). Route `GET /group/finance/pnl`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupPnl.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupPnl } from '../groupFinance.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('group P&L merges revenue across branches + recomputes margins', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Order.create({ restaurantId: rA._id, status:'served', total:1000, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:1000}] });
  await Order.create({ restaurantId: rB._id, status:'served', total:500, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:500}] });
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const res = mkRes();
  await getGroupPnl({ user:{ role:'group_owner', groupId:String(g._id) }, query:{ from: ymd, to: ymd } }, res, (e)=>{throw e;});
  assert.equal(res.body.combined.revenue > 0, true);
  assert.equal(res.body.branches.length, 2);
  assert.ok('netMarginPct' in res.body.combined);
});
```

- [ ] **Step 2: Run to verify fail** — `node --test src/controllers/__tests__/groupPnl.test.js` → FAIL (module missing).

- [ ] **Step 3: Implement**

```js
// server/src/controllers/groupFinance.controller.js
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import { forEachBranch } from '../services/groupFanout.js';
import { buildPnlReport } from '../services/pnl.service.js';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const marginPct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 10000) / 100 : 0);

export async function getGroupPnl(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const from = req.query.from ? String(req.query.from).trim() : null;
    const to = req.query.to ? String(req.query.to).trim() : null;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const f = from || today, t = to || from || today;
    const rows = await forEachBranch(group, async (rst) => {
      const rep = await buildPnlReport(rst._id, f, t);
      return rep.current;
    });
    const combined = { revenue: 0, cogs: 0, grossProfit: 0, labour: 0, operating: 0, netProfit: 0 };
    const branches = rows.map((row) => {
      const c = row.value;
      const live = !row.error && !!c;
      const revenue = c?.netSales || 0;
      if (c) { combined.revenue += revenue; combined.cogs += c.cogs || 0; combined.grossProfit += c.grossProfit || 0; combined.labour += c.labour || 0; combined.operating += c.operating || 0; combined.netProfit += c.netProfit || 0; }
      return { restaurantId: row.restaurantId, name: row.name, access: row.access, live, revenue: r2(revenue), cogs: r2(c?.cogs), grossProfit: r2(c?.grossProfit), netProfit: r2(c?.netProfit), netMarginPct: marginPct(c?.netProfit, revenue), foodCostPct: marginPct(c?.cogs, revenue) };
    });
    for (const k of Object.keys(combined)) combined[k] = r2(combined[k]);
    combined.grossMarginPct = marginPct(combined.grossProfit, combined.revenue);
    combined.netMarginPct = marginPct(combined.netProfit, combined.revenue);
    combined.foodCostPct = marginPct(combined.cogs, combined.revenue);
    res.json({ range: { from, to }, combined, branches });
  } catch (err) { next(err); }
}
```

Route in `group.routes.js` (import `getGroupPnl`): `router.get('/group/finance/pnl', authenticate, requireGroupContext, getGroupPnl);`

- [ ] **Step 4: Run to verify pass** → PASS.
- [ ] **Step 5: Commit** — `feat(chain): consolidated group P&L endpoint`.

---

### Task 2: GST endpoint

**Files:** modify `groupFinance.controller.js` (`getGroupGst`), `group.routes.js`. Test `server/src/controllers/__tests__/groupGst.test.js`.

**Interfaces:**
- `getGroupGst(req,res)` → `{ range, combined:{ taxable, cgst, sgst, totalTax, grandTotal }, branches:[{ restaurantId, name, access, gstin, live, taxable, cgst, sgst, totalTax, grandTotal }] }`. Fans `buildGstReportData`; per branch uses `.directSales.total`; reads `Restaurant.gstin`. Route `GET /group/finance/gst`.

- [ ] **Step 1: Write the failing test** — 1-branch fixture with a served order; assert `res.body.combined` has `taxable`/`totalTax` keys and `branches[0].gstin` present (seed `gstin` on the restaurant). (GST amounts depend on the service's tax logic; assert structure + that a branch row exists, not exact tax.)
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** `getGroupGst`: fan out `buildGstReportData(rst._id, f, t)`, read gstin from the `rst` (add `gstin` to the `Restaurant.find(...).select(...)` in `forEachBranch`? No — `forEachBranch` selects `name city settings`; instead the fn receives `rst` which is a lean doc with those fields only. To get `gstin`, either extend `forEachBranch`'s select to include `gstin`, OR query it in the fn. Extend `forEachBranch`'s `.select('name city settings gstin')` — it's a shared read primitive, adding a field is safe and benefits future finance reads.). Merge combined (sum total.*) + per-branch (with gstin). Route it.
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** — `feat(chain): consolidated group GST endpoint (per-branch by GSTIN + combined)`.

---

### Task 3: Cash flow

**Files:** Create `server/src/utils/cashFlow.js` + `__tests__/cashFlow.test.js`; modify `groupFinance.controller.js` (`getGroupCash`), `group.routes.js`. Test `server/src/controllers/__tests__/groupCash.test.js`.

**Interfaces:**
- `computeCashFlow(restaurantId, {start,end}) → { cashSales, cashOutExpense, cashOutWithdrawal, cashInDeposit, netCash }`. `cashSales` from `Order` (live statuses, `paymentMethod ∈ {cash, manual}`) sum(total); the three cash-mode `Expense` buckets by `type` where `paymentMode:'cash'` and not rejected/voided. `netCash = cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal`.
- `getGroupCash(req,res)` → `{ range, combined, branches:[{restaurantId,name,access,live, ...cashFlow}] }`. Route `GET /group/finance/cash`.

- [ ] **Step 1: Write the failing tests** — `cashFlow.test.js`: seed 1 cash order (total 500) + 1 cash expense (100) + 1 cash withdrawal (50); assert cashSales=500, cashOutExpense=100, cashOutWithdrawal=50, netCash=350. Use SEQUENTIAL `Order.create({...})` / `Expense.create({...})` (avoid orderNumber race). `groupCash.test.js`: 1-branch group asserts combined.netCash.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement**

```js
// server/src/utils/cashFlow.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import { LIVE_STATUSES } from './orderRollup.js';
export async function computeCashFlow(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [salesAgg] = await Order.aggregate([
    { $match: { restaurantId: rid, createdAt: { $gte: start, $lt: end }, status: { $in: LIVE_STATUSES }, paymentMethod: { $in: ['cash', 'manual'] } } },
    { $group: { _id: null, total: { $sum: { $ifNull: ['$total', 0] } } } },
  ]);
  const expAgg = await Expense.aggregate([
    { $match: { restaurantId: rid, occurredAt: { $gte: start, $lt: end }, paymentMode: 'cash', 'approval.status': { $ne: 'rejected' }, 'voided.isVoided': { $ne: true } } },
    { $group: { _id: '$type', amount: { $sum: '$amount' } } },
  ]);
  const byType = Object.fromEntries(expAgg.map((r) => [r._id, r.amount]));
  const cashSales = salesAgg?.total || 0;
  const cashOutExpense = byType.expense || 0;
  const cashOutWithdrawal = byType.withdrawal || 0;
  const cashInDeposit = byType.deposit || 0;
  const r2 = (n) => Math.round((n || 0) * 100) / 100;
  return { cashSales: r2(cashSales), cashOutExpense: r2(cashOutExpense), cashOutWithdrawal: r2(cashOutWithdrawal), cashInDeposit: r2(cashInDeposit), netCash: r2(cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal) };
}
```
`getGroupCash`: fan out `computeCashFlow` over `resolveBranchWindow`; combined sums each field + recompute netCash; per-branch kept. Route it. (Import `resolveBranchWindow` — it lives in `group.controller.js`; move it to a shared util `server/src/utils/branchWindow.js` and import in both, OR re-implement the 4-line helper in groupFinance. Cleanest: extract `resolveBranchWindow` to `server/src/utils/branchWindow.js` and re-import in `group.controller.js` + `groupFinance.controller.js`. Do that extraction here; re-run the existing group report tests after to confirm no regression.)

- [ ] **Step 4: Run → PASS** (+ re-run `groupSalesByType.test.js` to confirm the resolveBranchWindow extraction didn't regress).
- [ ] **Step 5: Commit** — `feat(chain): chain cash-flow endpoint + shared branchWindow util`.

---

### Task 4: Approvals — list + act

**Files:** modify `groupFinance.controller.js` (`getGroupApprovals`, `actGroupApproval`), `group.routes.js`. Test `server/src/controllers/__tests__/groupApprovals.test.js`.

**Interfaces:**
- `getGroupApprovals(req,res)` → `{ branches:[{ restaurantId, name, access, live, pending:[{ id, amount, type, subCategory, categoryName, paidTo, occurredAt, loggedByName }] }], totalPending }`. Fans `Expense.find({restaurantId,'approval.status':'pending','voided.isVoided':{$ne:true}})` + joins `ExpenseCategory` for name.
- `actGroupApproval(req,res)` — `req.params.rid`, `req.params.expenseId`, body `{ action:'approve'|'reject', note? }`. Verify rid ∈ group.branches AND `access==='full'` (else 403); load Expense (that rid, pending, not voided; else 404); set `approval.status`, `approval.by=req.user.id`, `approval.byName='Group owner'`, `approval.at=new Date()`, `approval.note=note`; save. Return `{ ok:true, id, status }`.
- Routes: `GET /group/finance/approvals`, `POST /group/finance/approvals/:rid/:expenseId`.

- [ ] **Step 1: Write the failing test** — seed group with rA(full)+rB(view), a pending Expense in each. `getGroupApprovals` → both branches, totalPending=2. `actGroupApproval` approve on rA's expense → status 'approved' in DB. `actGroupApproval` on rB (view) → 403 and expense still pending. Approve on a non-member rid → 403.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** both controllers (import `Expense`, `ExpenseCategory`). Routes.
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** — `feat(chain): group expense approvals queue + approve/reject (full-access only)`.

---

### Task 5: Export P&L + GST

**Files:** modify `server/src/controllers/group.controller.js` (`exportGroupReport` — add pnl/gst), `server/src/services/groupReportExport.js` (csv/pdf for pnl/gst). Test: extend `server/src/services/__tests__/groupReportExport.test.js`.

**Interfaces:**
- `exportGroupReport` accepts `report ∈ {sales,offers,leaderboard,discounts,payments,pnl,gst}`. For `pnl`/`gst`, build the data via `getGroupPnl`/`getGroupGst`'s builders — extract each into `buildPnlData(group,{from,to})` / `buildGstData(group,{from,to})` in `groupFinance.controller.js` (the controllers become thin wrappers) so the exporter reuses them. `groupReportToCsv` gains `pnl` (Branch, Revenue, COGS, Gross, Net, Net%) and `gst` (Branch, GSTIN, Taxable, CGST, SGST, Tax) column maps; `groupReportToPdf` handles them via the same table path.

- [ ] **Step 1: Write the failing test** — `groupReportToCsv('pnl', { branches:[{name:'A',revenue:1000,cogs:300,grossProfit:700,netProfit:200,netMarginPct:20}] })` → header + one row containing 'A' and '1000'. Same for `gst`.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** — extract `buildPnlData`/`buildGstData`; wire into `exportGroupReport`; add the two column maps + PDF. (Import the builders into `group.controller.js`.)
- [ ] **Step 4: Run → PASS** (+ re-run existing `groupReportExport.test.js` + `groupPnl.test.js` to confirm the builder extraction didn't change JSON output).
- [ ] **Step 5: Commit** — `feat(chain): CSV/PDF export for chain P&L + GST`.

---

## PART 2 — CLIENT

### Task 6: API helpers + Finance nav + route + cockpit shell

**Files:** modify `client/src/api/group.js`, `client/src/layouts/GroupLayout.jsx`, `client/src/App.jsx`; create `client/src/pages/group/GroupFinance.jsx`. Test `client/src/pages/group/GroupFinance.test.jsx`.

**Interfaces:**
- `api/group.js` adds: `getGroupPnl(from,to)` → `/group/finance/pnl`, `getGroupGst(from,to)` → `/group/finance/gst`, `getGroupCash(from,to)` → `/group/finance/cash`, `getGroupApprovals()` → `/group/finance/approvals`, `actGroupApproval(rid, expenseId, action, note)` → `POST /group/finance/approvals/${rid}/${expenseId}`.
- `GroupLayout.jsx`: add a **Finance** nav item (`/group/finance`, wallet SVG) between Reports and Offers.
- `App.jsx`: `/group/finance` → `GroupFinance` (lazy, inside GroupLayout).
- `GroupFinance.jsx`: the same shell as `GroupReports` — a warm-paper page, header ("Chain finance" eyebrow + "The money" title), a shared date-range control (copy the preset logic from GroupReports), a Ledger tab-strip with **P&L · GST · Cash · Approvals**, renders the active sub-tab with `{ range }`. Approvals sub-tab ignores range.

- [ ] **Step 1: Write the failing test** — `GroupFinance.test.jsx`: render inside MemoryRouter; assert the four tab labels (P&L, GST, Cash, Approvals) render; stub the sub-tabs' api calls (mock `../../api/group.js`). Assert default tab is P&L.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement** the helpers, nav item, route, and the cockpit shell. Create minimal stub sub-tab files (`export default () => <div/>`) so the shell compiles; Tasks 7–8 fill them.
- [ ] **Step 4: Run test + `npm run build` → PASS + build ok.**
- [ ] **Step 5: Commit** — `feat(chain): Finance cockpit shell + nav + api helpers`.

---

### Task 7: P&L + GST + Cash tabs

**Files:** create `client/src/components/group/finance/{PnlTab,GstTab,CashTab}.jsx` + tests; wire into `GroupFinance.jsx`.

**Interfaces:** each `(props {range})` fetches its endpoint and renders with the Ledger kit (`StatBand, CompareBars, LedgerTable, ExportBar, Panel, SectionTitle, inr, num, ReportHead` from `../reports/ui.jsx`), plus per-branch drill (reuse the `openBranch` pattern from the reports tabs: `enterBranchApi` → `enterBranchSession` → `navigate('/reports/sales?...')`).
- **PnlTab**: `StatBand` (Revenue hero + Net margin %, Gross margin %, Food cost %); a combined P&L `LedgerTable` (Revenue, COGS, Gross profit, Labour, Operating, Net profit — label/amount rows); `CompareBars` by branch net profit; per-branch `LedgerTable` (Branch, Revenue, Net profit, Net %, Food cost %) with drill. Export via `groupReportExportUrl('pnl', {from,to,format})`.
- **GstTab**: `StatBand` (Tax payable total); per-branch `LedgerTable` (Branch, GSTIN, Taxable, CGST, SGST, Tax payable) with drill; a one-line note "Each branch files its own return." Export `gst`.
- **CashTab**: `StatBand` (Net cash hero + Cash in, Cash out); `CompareBars` by branch net cash; per-branch `LedgerTable` (Branch, Cash sales, Expenses, Withdrawals, Deposits, Net) with drill.

- [ ] **Step 1: Write failing tests** — each tab renders combined + a branch row from a mocked payload (PnlTab asserts a margin %, GstTab a GSTIN, CashTab net cash). Mock `../../../api/group.js`. Wrap in MemoryRouter.
- [ ] **Step 2–4: RED → implement → PASS + build.**
- [ ] **Step 5: Commit** — `feat(chain): P&L, GST, Cash finance tabs`.

---

### Task 8: Approvals tab

**Files:** create `client/src/components/group/finance/ApprovalsTab.jsx` + test; wire into `GroupFinance.jsx`.

**Interfaces:** fetches `getGroupApprovals()`; renders per-branch `Panel`s each listing pending expenses (amount `inr`, category, paidTo, date, loggedBy). For `full` branches, each row has **Approve** / **Reject** buttons → `actGroupApproval(rid, id, action)` then optimistic-remove + refresh; for `view` branches, a read-only "View only — approve from the branch" note, no buttons. A header shows total pending count. Loading/error via kit. No emoji.

- [ ] **Step 1: Write the failing test** — mock `getGroupApprovals` → one full branch with a pending expense + one view branch with a pending expense; assert the expense amount renders; assert the full branch has an Approve button and clicking it calls `actGroupApproval` with `'approve'`; assert the view branch shows no Approve button.
- [ ] **Step 2–4: RED → implement → PASS + build.**
- [ ] **Step 5: Commit** — `feat(chain): expense approvals queue tab`.

---

## PART 3 — VERIFICATION

### Task 9: Full suite + build + boot

- [ ] **Step 1: Server** — run all finance tests (groupPnl, groupGst, cashFlow, groupCash, groupApprovals, groupReportExport) + the prior group suite (group.controller, groupSalesByType, groupSummary) → all PASS.
- [ ] **Step 2: App import** — `JWT_SECRET=… PAYMENT_ENCRYPTION_KEY=… MONGODB_URI=… node -e "import('./src/app.js').then(()=>console.log('APP OK'))"` → APP OK.
- [ ] **Step 3: Client** — vitest the finance + reports test dirs + `npm run build` → PASS + build ok.
- [ ] **Step 4: Commit any fixups.**

---

## Self-Review (coverage map)

- Spec A1 P&L → Task 1. A2 GST → Task 2. A3 Cash → Task 3. A4/A5 Approvals → Task 4. A6 Export → Task 5.
- Spec B client (nav, route, cockpit, 4 tabs) → Tasks 6, 7, 8.
- Spec C testing → every task TDD; Task 9 full gate. Spec D safety (approve gated to full) → Task 4.

**Adaptation points (read neighbors):** whether `resolveBranchWindow` is exported from `group.controller.js` (extract to `utils/branchWindow.js` in Task 3, re-import in both); `forEachBranch` select extended with `gstin` (Task 2); the `buildPnlReport` `.current` nesting; `ExpenseCategory` name field; the `openBranch`/`enterBranchSession` payload shape from the reports tabs; the GroupReports preset date logic to copy into GroupFinance; the export builder-extraction pattern already used in `group.controller.js`.
