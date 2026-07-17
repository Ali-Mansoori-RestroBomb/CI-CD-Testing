# Master Register Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A monthly owner/manager audit page (`/reports/master`) — one row per business day with all money in/out, cash expected vs counted, variance, float-continuity checks, and monthly leak panels — per spec `docs/superpowers/specs/2026-07-17-master-register-design.md`.

**Architecture:** New Node service `masterRegister.service.js` fetches lean month-window documents (ShiftReports, Orders, Expenses, TableSessions, PurchaseOrders) and groups them in JS with a single timezone-aware `jsDayKey` helper. Thin controller + route with `requireOwnerOrManager` + plan gate `shiftReports`. Client: one new page `MasterRegisterPage.jsx` in the Reports hub, reusing the existing `DailyReport` modal, `downloadCsv`, and `hasPlanFeature` utilities.

**Tech Stack:** Node ES modules, Express, Mongoose; server tests = `node:test` + `mongodb-memory-server`; React + Vite + Tailwind; client tests = vitest + @testing-library/react.

## Global Constraints

- Server is `"type": "module"` — `import`/`export` only.
- On this Mac, mongodb-memory-server needs `MONGOMS_ARCH=arm64` (env var, NOT baked into any script).
- API error shape: `{ error: 'message' }`.
- UI must use inline SVG icons, never emoji characters.
- Money values rounded with `Math.round(n * 100) / 100`.
- All commits on current branch (local `main`); do NOT push to origin.
- Copy rules from spec: tab label "Master Register"; statuses render as ✓/⚠/⛔ styled text per spec (SVG/text, not emoji glyphs in code — use styled abbreviations "OK", "SHORT", "OVER", "NOT COUNTED", "NO REGISTER", "OFF").

---

### Task 1: Service core — month window, day keys, shift rows, order rollup, statuses

**Files:**
- Create: `server/src/services/masterRegister.service.js`
- Test: `server/src/services/masterRegister.service.test.js`

**Interfaces:**
- Consumes: `dateRangeInTZ(raw, timeZone, 'monthly', startOffsetMinutes)` from `server/src/utils/dateRange.js`; `businessDayOffsetMinutes(restaurant)` from `server/src/utils/operatingHours.js`; models `ShiftReport`, `Order`.
- Produces (used by Tasks 2–4):
  - `export function jsDayKey(date, timeZone, offsetMinutes)` → `'YYYY-MM-DD'` business-day key.
  - `export async function buildMasterRegister(restaurantId, restaurant, month)` → `{ month, timezone, statement, days, leaks }`. After this task, `days[]` rows carry: `date, status ('clean'|'variance'|'not_counted'|'never_opened'|'off'), flags { autoClosed, neverOpened, floatBreak:false, floatGap:null }, shiftId, closedByName, openingFloat, sales, byMethod { cash, upi, card, online, unpaid }, orderCount, cashExpected, cashCounted, variance` (money-out fields arrive in Task 2, `statement`/`leaks` are `null` until Task 2, floatBreak until Task 3).

- [ ] **Step 1: Write the failing test**

Create `server/src/services/masterRegister.service.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// July 2026 in Asia/Kolkata, no business-day offset. All timestamps below are
// chosen at 06:00Z (= 11:30 IST) so the business-day key is unambiguous.
const at = (day, h = 6) => new Date(`2026-07-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

describe('masterRegister.service — core ledger', () => {
  let mongod, Restaurant, ShiftReport, Order, svc, rid, restaurant;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ShiftReport = (await import('../models/ShiftReport.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./masterRegister.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), ShiftReport.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    rid = r._id;
    restaurant = r.toObject();
  });

  test('jsDayKey maps a UTC instant to the business day in the restaurant TZ', () => {
    // 2026-07-01T20:00Z = 2026-07-02 01:30 IST → key 2026-07-02 with no offset
    assert.equal(svc.jsDayKey(new Date('2026-07-01T20:00:00.000Z'), 'Asia/Kolkata', 0), '2026-07-02');
    // with a 6h business-day offset (day starts 06:00), 01:30 IST still belongs to 2026-07-01
    assert.equal(svc.jsDayKey(new Date('2026-07-01T20:00:00.000Z'), 'Asia/Kolkata', 360), '2026-07-01');
  });

  test('statuses: clean, variance, not_counted, never_opened, off', async () => {
    // Day 1: clean close
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(1), openedAt: at(1, 3), closedAt: at(1, 16), closedByName: 'Ramesh', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 5000, actual: 5000, variance: 0 } } });
    // Day 2: short by 850
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(2), openedAt: at(2, 3), closedAt: at(2, 16), closedByName: 'Ramesh', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 6000, actual: 5150, variance: -850 } } });
    // Day 3: auto-closed (nobody counted; variance fake-zero)
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(3), openedAt: at(3, 3), closedAt: at(3, 22), closedByName: 'System', openingFloat: 1000, status: 'closed', autoClosed: true, paymentSummary: { cash: { expected: 4000, actual: 4000, variance: 0 } } });
    // Day 4: never opened — orders exist, no shift
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0001', orderType: 'counter', status: 'served', paymentMethod: 'cash', subtotal: 900, total: 900, createdAt: at(4), items: [{ name: 'Tea', quantity: 1, price: 900 }] });
    // Day 1 orders (for sales/byMethod on a clean day; 'manual' folds into cash)
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0002', orderType: 'counter', status: 'served', paymentMethod: 'manual', subtotal: 300, total: 300, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 300 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0003', orderType: 'counter', status: 'served', paymentMethod: 'upi', subtotal: 200, total: 200, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 200 }] });
    // Excluded from sales: internal punch + cancelled
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0004', orderType: 'counter', status: 'served', paymentMethod: null, subtotal: 0, total: 0, internal: { isInternal: true, reason: 'staff_meal', menuValue: 150, costValue: 60 }, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 0 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0005', orderType: 'counter', status: 'cancelled', paymentMethod: null, subtotal: 500, total: 500, createdAt: at(1), items: [{ name: 'Tea', quantity: 1, price: 500 }] });

    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    assert.equal(out.month, '2026-07');
    assert.equal(out.timezone, 'Asia/Kolkata');
    const byDate = Object.fromEntries(out.days.map((d) => [d.date, d]));

    const d1 = byDate['2026-07-01'];
    assert.equal(d1.status, 'clean');
    assert.equal(d1.sales, 500);                 // 300 manual→cash + 200 upi; internal + cancelled excluded
    assert.equal(d1.byMethod.cash, 300);
    assert.equal(d1.byMethod.upi, 200);
    assert.equal(d1.cashExpected, 5000);
    assert.equal(d1.cashCounted, 5000);
    assert.equal(d1.variance, 0);
    assert.equal(d1.closedByName, 'Ramesh');

    const d2 = byDate['2026-07-02'];
    assert.equal(d2.status, 'variance');
    assert.equal(d2.variance, -850);

    const d3 = byDate['2026-07-03'];
    assert.equal(d3.status, 'not_counted');
    assert.equal(d3.flags.autoClosed, true);
    assert.equal(d3.cashCounted, null);          // fake-zero must NOT render as a real count
    assert.equal(d3.variance, null);

    const d4 = byDate['2026-07-04'];
    assert.equal(d4.status, 'never_opened');
    assert.equal(d4.flags.neverOpened, true);
    assert.equal(d4.sales, 900);
    assert.equal(d4.cashExpected, null);

    const d5 = byDate['2026-07-05'];
    assert.equal(d5.status, 'off');
    assert.equal(d5.sales, 0);
  });

  test('days list covers the month oldest-first and omits future days', async () => {
    const out = await svc.buildMasterRegister(rid, restaurant, '2026-06');
    assert.equal(out.days.length, 30);           // June 2026 fully in the past → all 30 days
    assert.equal(out.days[0].date, '2026-06-01');
    assert.equal(out.days[29].date, '2026-06-30');
  });

  test('two closes on one day → two rows, order columns only on the first', async () => {
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(10), openedAt: at(10, 3), closedAt: at(10, 9), closedByName: 'A', openingFloat: 500, status: 'closed', paymentSummary: { cash: { expected: 2000, actual: 2000, variance: 0 } } });
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(10), openedAt: at(10, 10), closedAt: at(10, 16), closedByName: 'B', openingFloat: 500, status: 'closed', paymentSummary: { cash: { expected: 3000, actual: 2900, variance: -100 } } });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0010', orderType: 'counter', status: 'served', paymentMethod: 'cash', subtotal: 100, total: 100, createdAt: at(10), items: [{ name: 'Tea', quantity: 1, price: 100 }] });
    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const rows = out.days.filter((d) => d.date === '2026-07-10');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].closedByName, 'A');     // ordered by closedAt
    assert.equal(rows[1].closedByName, 'B');
    assert.equal(rows[0].sales, 100);
    assert.equal(rows[1].sales, null);           // no double counting
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js`
Expected: FAIL — `Cannot find module './masterRegister.service.js'`

- [ ] **Step 3: Write the implementation**

Create `server/src/services/masterRegister.service.js`:

```js
/**
 * Master Register — monthly drawer audit ledger.
 * Spec: docs/superpowers/specs/2026-07-17-master-register-design.md
 *
 * Closed-day cash figures come from the ShiftReport snapshot (the audit
 * record written at day close). Sales / expenses / give-aways are recomputed
 * from Orders/Expenses/TableSessions so the ledger stays complete on days
 * with thin or missing snapshots. All grouping happens in JS with one
 * timezone-aware day-key helper so Mongo pipelines and Intl can't disagree.
 */
import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

const LIVE_STATUSES = ['received', 'preparing', 'ready', 'served', 'out_for_delivery', 'delivered'];
const round2 = (n) => Math.round((n || 0) * 100) / 100;

const keyFmtCache = new Map();
function keyFormatter(timeZone) {
  if (!keyFmtCache.has(timeZone)) {
    // en-CA gives YYYY-MM-DD directly
    keyFmtCache.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  }
  return keyFmtCache.get(timeZone);
}

/** Business-day key for an instant: shift back by the business-day offset, then format in the restaurant TZ. */
export function jsDayKey(date, timeZone, offsetMinutes) {
  return keyFormatter(timeZone).format(new Date(new Date(date).getTime() - (offsetMinutes || 0) * 60000));
}

function emptyByMethod() {
  return { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 };
}

function calendarDays(month, timeZone, offsetMinutes, now = new Date()) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); // day count of month
  const todayKey = jsDayKey(now, timeZone, offsetMinutes);
  const days = [];
  for (let d = 1; d <= last; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    if (key > todayKey) break; // omit future days
    days.push(key);
  }
  return days;
}

export async function buildMasterRegister(restaurantId, restaurant, month) {
  const timezone = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offsetMinutes = businessDayOffsetMinutes(restaurant);
  const { start, end } = dateRangeInTZ(month, timezone, 'monthly', offsetMinutes);
  const key = (d) => jsDayKey(d, timezone, offsetMinutes);

  const [shifts, orders] = await Promise.all([
    ShiftReport.find({ restaurantId, shiftDate: { $gte: start, $lt: end } })
      .select('shiftDate openedAt closedAt closedByName openingFloat autoClosed status paymentSummary')
      .sort({ closedAt: 1 }).lean(),
    Order.find({
      restaurantId, createdAt: { $gte: start, $lt: end },
      isPlaceholder: { $ne: true }, isDummy: { $ne: true },
    }).select('createdAt total paymentMethod status internal').lean(),
  ]);

  // ---- group orders by business day -------------------------------------
  const salesByDay = new Map();   // key -> { sales, byMethod, orderCount }
  for (const o of orders) {
    if (o.internal?.isInternal) continue;
    if (!LIVE_STATUSES.includes(o.status)) continue;
    const k = key(o.createdAt);
    const bucket = salesByDay.get(k) || { sales: 0, byMethod: emptyByMethod(), orderCount: 0 };
    const method = o.paymentMethod === 'manual' ? 'cash' : (o.paymentMethod || 'unpaid');
    bucket.sales += o.total || 0;
    bucket.byMethod[method] = (bucket.byMethod[method] || 0) + (o.total || 0);
    bucket.orderCount += 1;
    salesByDay.set(k, bucket);
  }

  // ---- group shifts by business day (anchor: shiftDate) -----------------
  const shiftsByDay = new Map();
  for (const s of shifts) {
    const k = key(s.shiftDate);
    (shiftsByDay.get(k) || shiftsByDay.set(k, []).get(k)).push(s);
  }

  // ---- assemble one row per day (extra rows on multi-close days) --------
  const days = [];
  for (const date of calendarDays(month, timezone, offsetMinutes)) {
    const dayShifts = shiftsByDay.get(date) || [];
    const sale = salesByDay.get(date) || null;

    if (dayShifts.length === 0) {
      const neverOpened = !!sale && sale.orderCount > 0;
      days.push({
        date,
        status: neverOpened ? 'never_opened' : 'off',
        flags: { autoClosed: false, neverOpened, floatBreak: false, floatGap: null },
        shiftId: null, closedByName: null, openingFloat: null,
        sales: round2(sale?.sales || 0),
        byMethod: sale ? mapRound(sale.byMethod) : emptyByMethod(),
        orderCount: sale?.orderCount || 0,
        cashExpected: null, cashCounted: null, variance: null,
      });
      continue;
    }

    dayShifts.forEach((s, i) => {
      const cash = s.paymentSummary?.cash || {};
      const autoClosed = !!s.autoClosed;
      const variance = autoClosed ? null : round2(cash.variance || 0);
      days.push({
        date,
        status: autoClosed ? 'not_counted' : (variance !== 0 ? 'variance' : 'clean'),
        flags: { autoClosed, neverOpened: false, floatBreak: false, floatGap: null },
        shiftId: String(s._id),
        closedByName: s.closedByName || null,
        openingFloat: s.openingFloat ?? null,
        // order-derived columns only on the first row of the day → no double counting
        sales: i === 0 ? round2(sale?.sales || 0) : null,
        byMethod: i === 0 ? mapRound(sale?.byMethod || emptyByMethod()) : null,
        orderCount: i === 0 ? (sale?.orderCount || 0) : null,
        cashExpected: round2(cash.expected || 0),
        // autoClosed mirrors expected into actual — that is NOT a real count
        cashCounted: autoClosed ? null : round2(cash.actual || 0),
        variance,
      });
    });
  }

  return { month, timezone, statement: null, days, leaks: null };
}

function mapRound(byMethod) {
  const out = emptyByMethod();
  for (const k of Object.keys(out)) out[k] = round2(byMethod[k] || 0);
  return out;
}
```

Note the `shiftsByDay` push line is dense; if it reads wrong during implementation use the plain form:

```js
const arr = shiftsByDay.get(k) || [];
arr.push(s);
shiftsByDay.set(k, arr);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/masterRegister.service.js server/src/services/masterRegister.service.test.js
git commit -m "feat(master-register): service core — month ledger with day statuses"
```

---

### Task 2: Service — money out, give-aways, statement totals, leak panels

**Files:**
- Modify: `server/src/services/masterRegister.service.js`
- Test: `server/src/services/masterRegister.service.test.js` (append a describe block)

**Interfaces:**
- Consumes: Task 1's `buildMasterRegister` internals; models `Expense`, `TableSession`, `PurchaseOrder` (fields verified: `Expense.type ∈ expense|withdrawal|deposit`, `Expense.paymentMode ∈ cash|upi|card|bank|credit`, `Expense.voided.isVoided`, `Expense.approval.status`, `Expense.occurredAt`, `Expense.category → ExpenseCategory.name`; `TableSession.discountAmount`, `TableSession.closedBy` (string name), `TableSession.payment.paidAt/status/method`; `PurchaseOrder.paymentStatus ∈ unpaid|paid`, `receivedAt`, `totalAmount`, `supplierId → Supplier.name`).
- Produces: each day row gains `expCash, expDigital, personalUse, depositsIn, bankOut, discounts, internalMenu, internalCount, cancelledAmount, cancelledCount` (numbers; on multi-close days these sit on the FIRST row like the order columns, `null` on subsequent rows). Top-level `statement` and `leaks` become non-null:
  - `statement = { in: { sales, byMethod: {cash,upi,card,online,unpaid}, depositsIn }, out: { expCash, expDigital, personalUse, bankOut }, giveaways: { discounts, internalMenu, internalCount, cancelledAmount, cancelledCount }, cashAudit: { expected, counted, variance, daysNotCounted, daysNeverOpened, floatBreaks } }`
  - `leaks = { discountsByStaff: [{ name, amount, bills }], internalByStaff: [{ staffName, count, menu, cost }], internalByReason: [{ reason, count, menu, cost }], creditPOs: { items: [{ poId, supplierName, amount, receivedAt }], total } }`

- [ ] **Step 1: Write the failing test**

Append to `server/src/services/masterRegister.service.test.js` (inside the top-level `describe`, after the existing tests — it reuses `mongod`/`rid`/`restaurant`/`at` from the shared scope; add the extra model handles in `before` by extending the existing destructure):

In `before`, after `Order = ...`, add:

```js
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    PurchaseOrder = (await import('../models/PurchaseOrder.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
```

Declare them in the `let` line, and extend the `beforeEach` cleanup `Promise.all` with `Expense.deleteMany({}), ExpenseCategory.deleteMany({}), TableSession.deleteMany({}), PurchaseOrder.deleteMany({}), Supplier.deleteMany({})`.

Then append this test:

```js
  test('money out, give-aways, statement and leak panels', async () => {
    const catUtil = await ExpenseCategory.create({ restaurantId: rid, name: 'Utilities', kind: 'expense' });
    const catBank = await ExpenseCategory.create({ restaurantId: rid, name: 'Bank Deposit', kind: 'withdrawal' });
    const catOwner = await ExpenseCategory.create({ restaurantId: rid, name: 'Owner Withdrawal / Drawings', kind: 'withdrawal' });

    await ShiftReport.create({ restaurantId: rid, shiftDate: at(6), openedAt: at(6, 3), closedAt: at(6, 16), closedByName: 'Ramesh', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 5000, actual: 5000, variance: 0 } } });

    // Money out on day 6: cash expense 400, UPI (digital) expense 250,
    // personal use 300 (owner drawing), deposit-in 500, bank-out 2000.
    await Expense.create([
      { restaurantId: rid, type: 'expense', amount: 400, paymentMode: 'cash', category: catUtil._id, occurredAt: at(6, 7), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'expense', amount: 250, paymentMode: 'upi', category: catUtil._id, occurredAt: at(6, 8), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'withdrawal', amount: 300, paymentMode: 'cash', category: catOwner._id, occurredAt: at(6, 9), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'deposit', amount: 500, paymentMode: 'cash', category: null, occurredAt: at(6, 10), approval: { status: 'approved' } },
      { restaurantId: rid, type: 'withdrawal', amount: 2000, paymentMode: 'cash', category: catBank._id, occurredAt: at(6, 17), approval: { status: 'approved' } },
      // voided + pending must be excluded
      { restaurantId: rid, type: 'expense', amount: 9999, paymentMode: 'cash', category: catUtil._id, occurredAt: at(6, 7), approval: { status: 'approved' }, voided: { isVoided: true } },
      { restaurantId: rid, type: 'expense', amount: 8888, paymentMode: 'cash', category: catUtil._id, occurredAt: at(6, 7), approval: { status: 'pending' } },
    ]);

    // Discounted cash bill settled by Suresh on day 6.
    // TableSession requires tableId, and its payment subdoc requires method+amount.
    await TableSession.create({ restaurantId: rid, tableId: new mongoose.Types.ObjectId(), status: 'closed', closedBy: 'Suresh', discountAmount: 120, payment: { status: 'paid', method: 'cash', amount: 1000, paidAt: at(6, 12) } });

    // Internal punch + cancelled order on day 6
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0100', orderType: 'counter', status: 'served', paymentMethod: null, subtotal: 0, total: 0, internal: { isInternal: true, reason: 'staff_meal', staffName: 'Amit', menuValue: 150, costValue: 60 }, createdAt: at(6, 13), items: [{ name: 'Tea', quantity: 1, price: 0 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-0101', orderType: 'counter', status: 'cancelled', paymentMethod: null, subtotal: 500, total: 500, createdAt: at(6, 14), items: [{ name: 'Tea', quantity: 1, price: 500 }] });

    // Credit PO received in the month
    const sup = await Supplier.create({ restaurantId: rid, name: 'VeggieCo' });
    await PurchaseOrder.create({ restaurantId: rid, supplierId: sup._id, paymentStatus: 'unpaid', receivedAt: at(6, 11), totalAmount: 3200 });

    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const d6 = out.days.find((d) => d.date === '2026-07-06');
    assert.equal(d6.expCash, 400);
    assert.equal(d6.expDigital, 250);
    assert.equal(d6.personalUse, 300);
    assert.equal(d6.depositsIn, 500);
    assert.equal(d6.bankOut, 2000);
    assert.equal(d6.discounts, 120);
    assert.equal(d6.internalMenu, 150);
    assert.equal(d6.internalCount, 1);
    assert.equal(d6.cancelledAmount, 500);
    assert.equal(d6.cancelledCount, 1);

    // Statement totals
    assert.equal(out.statement.out.expCash, 400);
    assert.equal(out.statement.out.expDigital, 250);
    assert.equal(out.statement.out.personalUse, 300);
    assert.equal(out.statement.out.bankOut, 2000);
    assert.equal(out.statement.in.depositsIn, 500);
    assert.equal(out.statement.giveaways.discounts, 120);
    assert.equal(out.statement.giveaways.internalMenu, 150);
    assert.equal(out.statement.giveaways.cancelledAmount, 500);
    assert.equal(out.statement.cashAudit.expected, 5000);
    assert.equal(out.statement.cashAudit.counted, 5000);
    assert.equal(out.statement.cashAudit.variance, 0);
    assert.equal(out.statement.cashAudit.daysNotCounted, 0);
    assert.equal(out.statement.cashAudit.daysNeverOpened, 0);

    // Leak panels
    assert.deepEqual(out.leaks.discountsByStaff, [{ name: 'Suresh', amount: 120, bills: 1 }]);
    assert.equal(out.leaks.internalByStaff[0].staffName, 'Amit');
    assert.equal(out.leaks.internalByStaff[0].menu, 150);
    assert.equal(out.leaks.internalByReason[0].reason, 'staff_meal');
    assert.equal(out.leaks.creditPOs.total, 3200);
    assert.equal(out.leaks.creditPOs.items[0].supplierName, 'VeggieCo');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js`
Expected: FAIL — `d6.expCash` is `undefined`

- [ ] **Step 3: Extend the implementation**

In `server/src/services/masterRegister.service.js`, add imports:

```js
import Expense from '../models/Expense.js';
import TableSession from '../models/TableSession.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
```

Extend the initial `Promise.all` with three more queries:

```js
    Expense.find({
      restaurantId, occurredAt: { $gte: start, $lt: end },
      'voided.isVoided': { $ne: true }, 'approval.status': 'approved',
    }).select('type amount paymentMode category occurredAt').populate('category', 'name').lean(),
    TableSession.find({
      restaurantId, 'payment.status': 'paid', 'payment.paidAt': { $gte: start, $lt: end },
      discountAmount: { $gt: 0 },
    }).select('discountAmount closedBy payment.paidAt').lean(),
    PurchaseOrder.find({
      restaurantId, paymentStatus: 'unpaid', receivedAt: { $gte: start, $lt: end },
    }).select('supplierId totalAmount receivedAt').populate('supplierId', 'name').lean(),
```

(destructure as `const [shifts, orders, expenses, discountSessions, creditPOsRaw] = await Promise.all([...])`).

After the `salesByDay` loop, add the new day-bucket maps and month accumulators:

```js
  // ---- money out / give-aways per business day --------------------------
  const zeroOut = () => ({ expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 });
  const outByDay = new Map();
  const dayOut = (k) => { if (!outByDay.has(k)) outByDay.set(k, zeroOut()); return outByDay.get(k); };

  for (const e of expenses) {
    if (e.paymentMode === 'credit') continue;            // udhaar: no money moved — creditPOs panel covers it
    const b = dayOut(key(e.occurredAt));
    const isCash = e.paymentMode === 'cash';
    const isBankDeposit = /bank\s*deposit/i.test(e.category?.name || '');
    if (e.type === 'deposit') b.depositsIn += e.amount;
    else if (e.type === 'withdrawal') { if (isBankDeposit) b.bankOut += e.amount; else b.personalUse += e.amount; }
    else { if (isCash) b.expCash += e.amount; else b.expDigital += e.amount; }
  }
  for (const s of discountSessions) dayOut(key(s.payment.paidAt)).discounts += s.discountAmount || 0;

  const internalByStaff = new Map();
  const internalByReason = new Map();
  for (const o of orders) {
    const k = key(o.createdAt);
    if (o.status === 'cancelled') {
      const b = dayOut(k); b.cancelledAmount += o.total || 0; b.cancelledCount += 1; continue;
    }
    if (!o.internal?.isInternal) continue;
    const b = dayOut(k);
    b.internalMenu += o.internal.menuValue || 0; b.internalCount += 1;
    const sName = o.internal.staffName || 'Unknown';
    const st = internalByStaff.get(sName) || { staffName: sName, count: 0, menu: 0, cost: 0 };
    st.count += 1; st.menu += o.internal.menuValue || 0; st.cost += o.internal.costValue || 0;
    internalByStaff.set(sName, st);
    const rName = o.internal.reason || 'other';
    const rr = internalByReason.get(rName) || { reason: rName, count: 0, menu: 0, cost: 0 };
    rr.count += 1; rr.menu += o.internal.menuValue || 0; rr.cost += o.internal.costValue || 0;
    internalByReason.set(rName, rr);
  }

  const discountsByStaff = new Map();
  for (const s of discountSessions) {
    const name = s.closedBy || 'Unknown';
    const d = discountsByStaff.get(name) || { name, amount: 0, bills: 0 };
    d.amount += s.discountAmount || 0; d.bills += 1;
    discountsByStaff.set(name, d);
  }
```

In the day-assembly loop, attach the out-bucket to rows the same way as sales — the `outByDay.get(date)` values (run through `round2`) go on no-shift rows and on the **first** shift row of each day; subsequent shift rows get `null` for all ten fields. Concretely, build once per date:

```js
    const o = outByDay.get(date) || zeroOut();
    const outCols = { expCash: round2(o.expCash), expDigital: round2(o.expDigital), personalUse: round2(o.personalUse), depositsIn: round2(o.depositsIn), bankOut: round2(o.bankOut), discounts: round2(o.discounts), internalMenu: round2(o.internalMenu), internalCount: o.internalCount, cancelledAmount: round2(o.cancelledAmount), cancelledCount: o.cancelledCount };
    const nullOutCols = { expCash: null, expDigital: null, personalUse: null, depositsIn: null, bankOut: null, discounts: null, internalMenu: null, internalCount: null, cancelledAmount: null, cancelledCount: null };
```

and spread `...outCols` into the no-shift row and the `i === 0` shift row, `...nullOutCols` into `i > 0` rows.

After the day loop, compute `statement` and `leaks` (replace the `statement: null, leaks: null` return):

```js
  const statement = {
    in: { sales: 0, byMethod: emptyByMethod(), depositsIn: 0 },
    out: { expCash: 0, expDigital: 0, personalUse: 0, bankOut: 0 },
    giveaways: { discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    cashAudit: { expected: 0, counted: 0, variance: 0, daysNotCounted: 0, daysNeverOpened: 0, floatBreaks: 0 },
  };
  for (const d of days) {
    if (d.sales != null) {
      statement.in.sales += d.sales;
      for (const k of Object.keys(statement.in.byMethod)) statement.in.byMethod[k] += d.byMethod?.[k] || 0;
    }
    if (d.expCash != null) {
      statement.in.depositsIn += d.depositsIn;
      statement.out.expCash += d.expCash; statement.out.expDigital += d.expDigital;
      statement.out.personalUse += d.personalUse; statement.out.bankOut += d.bankOut;
      statement.giveaways.discounts += d.discounts; statement.giveaways.internalMenu += d.internalMenu;
      statement.giveaways.internalCount += d.internalCount;
      statement.giveaways.cancelledAmount += d.cancelledAmount; statement.giveaways.cancelledCount += d.cancelledCount;
    }
    if (d.cashExpected != null) statement.cashAudit.expected += d.cashExpected;
    if (d.cashCounted != null) { statement.cashAudit.counted += d.cashCounted; statement.cashAudit.variance += d.variance || 0; }
    if (d.status === 'not_counted') statement.cashAudit.daysNotCounted += 1;
    if (d.status === 'never_opened') statement.cashAudit.daysNeverOpened += 1;
  }
  for (const g of ['in', 'out', 'giveaways', 'cashAudit']) {
    for (const k of Object.keys(statement[g])) {
      if (typeof statement[g][k] === 'number') statement[g][k] = round2(statement[g][k]);
    }
  }
  statement.in.byMethod = mapRound(statement.in.byMethod);

  const byDesc = (field) => (a, b) => b[field] - a[field];
  const leaks = {
    discountsByStaff: [...discountsByStaff.values()].map((d) => ({ ...d, amount: round2(d.amount) })).sort(byDesc('amount')),
    internalByStaff: [...internalByStaff.values()].map((s) => ({ ...s, menu: round2(s.menu), cost: round2(s.cost) })).sort(byDesc('menu')),
    internalByReason: [...internalByReason.values()].map((r) => ({ ...r, menu: round2(r.menu), cost: round2(r.cost) })).sort(byDesc('menu')),
    creditPOs: {
      items: creditPOsRaw.map((p) => ({ poId: String(p._id), supplierName: p.supplierId?.name || 'Supplier', amount: round2(p.totalAmount || 0), receivedAt: p.receivedAt })),
      total: round2(creditPOsRaw.reduce((s, p) => s + (p.totalAmount || 0), 0)),
    },
  };

  return { month, timezone, statement, days, leaks };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/masterRegister.service.js server/src/services/masterRegister.service.test.js
git commit -m "feat(master-register): money in/out per day, statement totals, leak panels"
```

---

### Task 3: Service — float continuity check

**Files:**
- Modify: `server/src/services/masterRegister.service.js`
- Test: `server/src/services/masterRegister.service.test.js` (append)

**Interfaces:**
- Consumes: Task 1/2 row assembly; the raw `expenses` array (bank-deposit withdrawals carry `occurredAt`) and raw `shifts` (openedAt/closedAt).
- Produces: on a day whose opening float doesn't reconcile with the previous counted day, the FIRST row of that day gets `flags.floatBreak = true` and `flags.floatGap = <today openingFloat − explainable float>` (negative = missing cash). `statement.cashAudit.floatBreaks` counts flagged days.

**Rule (from spec):** for consecutive ledger days where the previous day has a real count (closed, not autoClosed) and today has a shift with `openingFloat != null`:
`expectedFloat = prevCounted − Σ(bank-deposit withdrawals with occurredAt in (prevClosedAt, todayOpenedAt])`. If `|openingFloat − expectedFloat| > 1` → float break with `floatGap = round2(openingFloat − expectedFloat)`. Skipped across not-counted / never-opened / off gaps and for the first report day of the month (no in-month predecessor).

- [ ] **Step 1: Write the failing test**

Append:

```js
  test('float continuity: flags a break, tolerates recorded bank deposits', async () => {
    const catBank = await ExpenseCategory.create({ restaurantId: rid, name: 'Bank Deposit', kind: 'withdrawal' });
    // Day 20 closes counted 8000
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(20), openedAt: at(20, 3), closedAt: at(20, 16), closedByName: 'R', openingFloat: 1000, status: 'closed', paymentSummary: { cash: { expected: 8000, actual: 8000, variance: 0 } } });
    // 6000 banked that evening (recorded) → 2000 should remain as float
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 6000, paymentMode: 'cash', category: catBank._id, occurredAt: at(20, 18), approval: { status: 'approved' } });
    // Day 21 opens with 2000 → continuous, no break
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(21), openedAt: at(21, 3), closedAt: at(21, 16), closedByName: 'R', openingFloat: 2000, status: 'closed', paymentSummary: { cash: { expected: 4000, actual: 4000, variance: 0 } } });
    // Day 22 opens with 1500 but day 21 counted 4000 and nothing was banked → break of −2500
    await ShiftReport.create({ restaurantId: rid, shiftDate: at(22), openedAt: at(22, 3), closedAt: at(22, 16), closedByName: 'R', openingFloat: 1500, status: 'closed', paymentSummary: { cash: { expected: 3000, actual: 3000, variance: 0 } } });

    const out = await svc.buildMasterRegister(rid, restaurant, '2026-07');
    const d21 = out.days.find((d) => d.date === '2026-07-21');
    const d22 = out.days.find((d) => d.date === '2026-07-22');
    assert.equal(d21.flags.floatBreak, false);
    assert.equal(d22.flags.floatBreak, true);
    assert.equal(d22.flags.floatGap, -2500);
    assert.equal(out.statement.cashAudit.floatBreaks, 1);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js`
Expected: FAIL — `d22.flags.floatBreak` is `false`

- [ ] **Step 3: Implement the continuity pass**

In `buildMasterRegister`, keep a list of bank-out expense instants when classifying expenses (inside the existing expenses loop, alongside `b.bankOut += e.amount`):

```js
  const bankOutEvents = []; // { at: Date, amount: number }
  // inside the loop where isBankDeposit && type === 'withdrawal':
  bankOutEvents.push({ at: e.occurredAt, amount: e.amount });
```

After the day-assembly loop and before computing `statement`, run:

```js
  // ---- float continuity: cash must survive the night --------------------
  // prev = last day with a REAL count; carry its closedAt + counted forward.
  let prev = null; // { counted, closedAt }
  for (const d of days) {
    if (d.shiftId && d.openingFloat != null && prev) {
      const banked = bankOutEvents
        .filter((ev) => ev.at > prev.closedAt && (!d.openedAtForCheck || ev.at <= d.openedAtForCheck))
        .reduce((s, ev) => s + ev.amount, 0);
      const expectedFloat = prev.counted - banked;
      const gap = round2(d.openingFloat - expectedFloat);
      if (Math.abs(gap) > 1) { d.flags.floatBreak = true; d.flags.floatGap = gap; }
    }
    if (d.status === 'clean' || d.status === 'variance') prev = { counted: d.cashCounted, closedAt: d.closedAtForCheck };
    else if (d.status === 'not_counted' || d.status === 'never_opened') prev = null; // can't assert across audit gaps
  }
```

For this to work, each shift row must carry the raw instants: in the shift-row construction add `closedAtForCheck: s.closedAt, openedAtForCheck: s.openedAt` (internal fields; delete them before returning, or keep them — they are harmless, but the spec response shape doesn't include them, so strip with a final map):

```js
  for (const d of days) { delete d.closedAtForCheck; delete d.openedAtForCheck; }
```

(run the deletion AFTER the statement pass; also count `statement.cashAudit.floatBreaks` inside the statement loop: `if (d.flags.floatBreak) statement.cashAudit.floatBreaks += 1;` — ensure the continuity pass runs BEFORE the statement pass so the count is right; order in code: assemble days → continuity pass → statement pass → strip internals → return).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/masterRegister.service.js server/src/services/masterRegister.service.test.js
git commit -m "feat(master-register): float continuity check between counted days"
```

---

### Task 4: Controller, route, app mount

**Files:**
- Create: `server/src/controllers/masterRegister.controller.js`
- Create: `server/src/routes/masterRegister.routes.js`
- Modify: `server/src/app.js` (two lines: import + `app.use`)
- Test: `server/src/controllers/masterRegister.controller.test.js`

**Interfaces:**
- Consumes: `buildMasterRegister(restaurantId, restaurant, month)` from Task 1-3.
- Produces: `GET /api/v1/restaurants/:restaurantId/reports/master?month=YYYY-MM` → the service's response JSON. Client (Task 5) calls exactly this path.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/masterRegister.controller.test.js` (pure unit test — fake req/res, no HTTP server):

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function fakeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

describe('masterRegister.controller', () => {
  let mongod, Restaurant, ctrl, rid;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ctrl = await import('./masterRegister.controller.js');
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' } });
    rid = String(r._id);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  test('rejects a foreign restaurantId with 403', async () => {
    const res = fakeRes();
    await ctrl.getMasterRegister({ params: { restaurantId: rid }, query: { month: '2026-07' }, user: { restaurantId: new mongoose.Types.ObjectId().toString() } }, res, () => {});
    assert.equal(res.statusCode, 403);
  });

  test('rejects a malformed month with 400', async () => {
    const res = fakeRes();
    await ctrl.getMasterRegister({ params: { restaurantId: rid }, query: { month: 'July-2026' }, user: { restaurantId: rid } }, res, () => {});
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /YYYY-MM/);
  });

  test('returns the ledger for a valid month', async () => {
    const res = fakeRes();
    await ctrl.getMasterRegister({ params: { restaurantId: rid }, query: { month: '2026-06' }, user: { restaurantId: rid } }, res, () => {});
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.month, '2026-06');
    assert.equal(res.body.days.length, 30);
    assert.ok(res.body.statement);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/masterRegister.controller.test.js`
Expected: FAIL — `Cannot find module './masterRegister.controller.js'`

- [ ] **Step 3: Write controller + route + mount**

Create `server/src/controllers/masterRegister.controller.js`:

```js
import Restaurant from '../models/Restaurant.js';
import { buildMasterRegister } from '../services/masterRegister.service.js';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function getMasterRegister(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.user.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const month = String(req.query.month || '');
    if (!MONTH_RE.test(month)) {
      return res.status(400).json({ error: 'month must be YYYY-MM' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(await buildMasterRegister(restaurantId, restaurant, month));
  } catch (err) { next(err); }
}
```

Create `server/src/routes/masterRegister.routes.js`:

```js
import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getMasterRegister } from '../controllers/masterRegister.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

// Monthly audit ledger — owner/manager only (accountant deliberately excluded), Growth+ (shiftReports).
router.get('/:restaurantId/reports/master', requireOwnerOrManager, requireActivePlan, requirePlanFeature('shiftReports'), getMasterRegister);

export default router;
```

Modify `server/src/app.js`: next to the existing report-route imports (~line 43) add

```js
import masterRegisterRoutes from './routes/masterRegister.routes.js';
```

and next to the existing `app.use('/api/v1/restaurants', salesReportRoutes);` mount add

```js
app.use('/api/v1/restaurants', masterRegisterRoutes);
```

- [ ] **Step 4: Run tests to verify they pass, plus boot check**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/masterRegister.controller.test.js`
Expected: PASS (3 tests)

Run: `cd server && node --check src/app.js && node --check src/routes/masterRegister.routes.js`
Expected: no output (syntax OK)

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/masterRegister.controller.js server/src/routes/masterRegister.routes.js server/src/controllers/masterRegister.controller.test.js server/src/app.js
git commit -m "feat(master-register): GET /reports/master endpoint (owner/manager, shiftReports gate)"
```

---

### Task 5: Client — API fetcher + MasterRegisterPage (header, ledger, DailyReport drill-in)

**Files:**
- Modify: `client/src/api/reports.js` (append one function)
- Create: `client/src/pages/owner/MasterRegisterPage.jsx`
- Test: `client/src/pages/owner/MasterRegisterPage.test.jsx`

**Interfaces:**
- Consumes: Task 4's endpoint; `useRestaurant()` from `client/src/context/RestaurantContext.jsx`; `useAuthStore` (`s.user.restaurantId`); `hasPlanFeature(restaurant, 'shiftReports')` from `client/src/config/plans.js`; `DailyReport({ rid, shiftId, onClose })` from `client/src/pages/owner/cash-register/DailyReport.jsx`.
- Produces: default-export React component `MasterRegisterPage` (route added in Task 7); `fetchMasterRegister(restaurantId, month)` in `api/reports.js` (Task 6 CSV also uses the fetched data).

- [ ] **Step 1: Add the API fetcher**

Append to `client/src/api/reports.js`:

```js
// ── Master Register (monthly drawer audit ledger) ──
export async function fetchMasterRegister(restaurantId, month) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/master`, { params: { month } });
  return data;
}
```

- [ ] **Step 2: Write the failing page test**

Create `client/src/pages/owner/MasterRegisterPage.test.jsx`:

```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RestaurantProvider } from '../../context/RestaurantContext.jsx';

const fetchMock = vi.fn();
vi.mock('../../api/reports.js', () => ({ fetchMasterRegister: (...a) => fetchMock(...a) }));
vi.mock('../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }) }));
vi.mock('./cash-register/DailyReport.jsx', () => ({ default: ({ shiftId }) => <div data-testid="daily-report">DR:{shiftId}</div> }));

import MasterRegisterPage from './MasterRegisterPage.jsx';

const growth = { plan: { tier: 'growth', isActive: true } };
const DATA = {
  month: '2026-07', timezone: 'Asia/Kolkata',
  statement: {
    in: { sales: 500, byMethod: { cash: 300, upi: 200, card: 0, online: 0, unpaid: 0 }, depositsIn: 0 },
    out: { expCash: 400, expDigital: 250, personalUse: 300, bankOut: 2000 },
    giveaways: { discounts: 120, internalMenu: 150, internalCount: 1, cancelledAmount: 500, cancelledCount: 1 },
    cashAudit: { expected: 5000, counted: 4150, variance: -850, daysNotCounted: 1, daysNeverOpened: 1, floatBreaks: 1 },
  },
  days: [
    { date: '2026-07-01', status: 'clean', flags: { autoClosed: false, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: 's1', closedByName: 'Ramesh', openingFloat: 1000, sales: 500, byMethod: { cash: 300, upi: 200, card: 0, online: 0, unpaid: 0 }, orderCount: 2, cashExpected: 5000, cashCounted: 5000, variance: 0, expCash: 400, expDigital: 250, personalUse: 300, depositsIn: 0, bankOut: 0, discounts: 120, internalMenu: 150, internalCount: 1, cancelledAmount: 500, cancelledCount: 1 },
    { date: '2026-07-02', status: 'variance', flags: { autoClosed: false, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: 's2', closedByName: 'Ramesh', openingFloat: 1000, sales: 0, byMethod: { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 0, cashExpected: 6000, cashCounted: 5150, variance: -850, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    { date: '2026-07-03', status: 'not_counted', flags: { autoClosed: true, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: 's3', closedByName: 'System', openingFloat: 1000, sales: 0, byMethod: { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 0, cashExpected: 4000, cashCounted: null, variance: null, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    { date: '2026-07-04', status: 'never_opened', flags: { autoClosed: false, neverOpened: true, floatBreak: false, floatGap: null }, shiftId: null, closedByName: null, openingFloat: null, sales: 900, byMethod: { cash: 900, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 1, cashExpected: null, cashCounted: null, variance: null, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
    { date: '2026-07-05', status: 'off', flags: { autoClosed: false, neverOpened: false, floatBreak: false, floatGap: null }, shiftId: null, closedByName: null, openingFloat: null, sales: 0, byMethod: { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 }, orderCount: 0, cashExpected: null, cashCounted: null, variance: null, expCash: 0, expDigital: 0, personalUse: 0, depositsIn: 0, bankOut: 0, discounts: 0, internalMenu: 0, internalCount: 0, cancelledAmount: 0, cancelledCount: 0 },
  ],
  leaks: {
    discountsByStaff: [{ name: 'Suresh', amount: 120, bills: 1 }],
    internalByStaff: [{ staffName: 'Amit', count: 1, menu: 150, cost: 60 }],
    internalByReason: [{ reason: 'staff_meal', count: 1, menu: 150, cost: 60 }],
    creditPOs: { items: [{ poId: 'p1', supplierName: 'VeggieCo', amount: 3200, receivedAt: '2026-07-06T11:00:00.000Z' }], total: 3200 },
  },
};

beforeEach(() => { fetchMock.mockReset(); fetchMock.mockResolvedValue(DATA); });

const renderPage = () => render(
  <RestaurantProvider restaurant={growth}><MasterRegisterPage /></RestaurantProvider>
);

describe('MasterRegisterPage', () => {
  it('fetches the month and renders one row per day with statuses', async () => {
    renderPage();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(await screen.findByText('NOT COUNTED')).toBeInTheDocument();
    expect(screen.getByText('NO REGISTER')).toBeInTheDocument();
    expect(screen.getByText('−850')).toBeInTheDocument();       // variance formatted with minus sign
    expect(screen.getByText('Ramesh')).toBeInTheDocument();
  });

  it('clicking a closed day opens the DailyReport with its shiftId', async () => {
    renderPage();
    const row = await screen.findByText('Ramesh');
    fireEvent.click(row.closest('tr'));
    expect(await screen.findByTestId('daily-report')).toHaveTextContent('DR:s1');
  });

  it('shows the upgrade alert when the plan lacks shiftReports', () => {
    render(
      <RestaurantProvider restaurant={{ plan: { tier: 'starter', isActive: true } }}><MasterRegisterPage /></RestaurantProvider>
    );
    expect(screen.getByText(/Growth plans and above/i)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/MasterRegisterPage.test.jsx`
Expected: FAIL — `Cannot find module './MasterRegisterPage.jsx'`

- [ ] **Step 4: Write the page**

Create `client/src/pages/owner/MasterRegisterPage.jsx`:

```jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { fetchMasterRegister } from '../../api/reports.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import DailyReport from './cash-register/DailyReport.jsx';

const money = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
const signed = (n) => (n == null ? '—' : (n < 0 ? `−${Math.abs(n).toLocaleString('en-IN')}` : n.toLocaleString('en-IN')));
const monthLabel = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const thisMonth = () => new Date().toISOString().slice(0, 7);
const stepMonth = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const STATUS = {
  clean: { label: 'OK', cls: 'bg-emerald-50 text-emerald-700' },
  variance: { label: 'VARIANCE', cls: 'bg-red-50 text-red-700' },
  not_counted: { label: 'NOT COUNTED', cls: 'bg-amber-50 text-amber-800' },
  never_opened: { label: 'NO REGISTER', cls: 'bg-red-100 text-red-800' },
  off: { label: 'OFF', cls: 'bg-gray-50 text-gray-400' },
};

export default function MasterRegisterPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const rid = user?.restaurantId;
  const gated = restaurant && !hasPlanFeature(restaurant, 'shiftReports');

  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openShiftId, setOpenShiftId] = useState(null);

  const load = useCallback(() => {
    if (!rid || gated) return;
    setLoading(true); setError('');
    fetchMasterRegister(rid, month)
      .then(setData)
      .catch((e) => setError(e.response?.data?.error || 'Could not load the master register'))
      .finally(() => setLoading(false));
  }, [rid, month, gated]);
  useEffect(load, [load]);

  const canGoNext = useMemo(() => month < thisMonth(), [month]);

  if (gated) {
    return (
      <div>
        <PageHeader title="Master Register" subtitle="Monthly cash audit — every day, every rupee" />
        <Alert variant="info">The Master Register is available on Growth plans and above. Please upgrade to access this feature.</Alert>
      </div>
    );
  }

  const s = data?.statement;
  return (
    <div>
      <PageHeader title="Master Register" subtitle="Monthly cash audit — every day, every rupee" />

      <div className="mb-4 flex items-center gap-3">
        <button type="button" aria-label="Previous month" onClick={() => setMonth((m) => stepMonth(m, -1))}
          className="rounded-lg border border-gray-200 p-2 hover:bg-gray-50">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <span className="min-w-[10rem] text-center text-base font-bold">{monthLabel(month)}</span>
        <button type="button" aria-label="Next month" disabled={!canGoNext} onClick={() => setMonth((m) => stepMonth(m, 1))}
          className="rounded-lg border border-gray-200 p-2 hover:bg-gray-50 disabled:opacity-30">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {loading && <p className="py-8 text-center text-sm text-gray-400">Loading…</p>}

      {!loading && data && (
        <>
          {s && (
            <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard label="Money in (sales)" value={money(s.in.sales)}
                sub={`Cash ${money(s.in.byMethod.cash)} · UPI ${money(s.in.byMethod.upi)} · Card ${money(s.in.byMethod.card)} · Online ${money(s.in.byMethod.online)}`} />
              <StatCard label="Money out" value={money(s.out.expCash + s.out.expDigital + s.out.personalUse)}
                sub={`Cash exp ${money(s.out.expCash)} · Digital exp ${money(s.out.expDigital)} · Personal ${money(s.out.personalUse)} · Banked ${money(s.out.bankOut)}`} />
              <StatCard label="Give-aways" value={money(s.giveaways.discounts + s.giveaways.internalMenu)}
                sub={`Discounts ${money(s.giveaways.discounts)} · Internal ${money(s.giveaways.internalMenu)} · Cancelled ${money(s.giveaways.cancelledAmount)}`} />
              <StatCard label="Cash audit" value={<span className={s.cashAudit.variance < 0 ? 'text-red-600' : ''}>{signed(s.cashAudit.variance)}</span>}
                sub={`Expected ${money(s.cashAudit.expected)} · Counted ${money(s.cashAudit.counted)}`}
                chips={[
                  s.cashAudit.daysNotCounted > 0 && `${s.cashAudit.daysNotCounted} not counted`,
                  s.cashAudit.daysNeverOpened > 0 && `${s.cashAudit.daysNeverOpened} no register`,
                  s.cashAudit.floatBreaks > 0 && `${s.cashAudit.floatBreaks} float breaks`,
                ].filter(Boolean)} />
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-gray-50 text-left text-xs uppercase text-gray-500">
                  <th className="px-3 py-2">Date</th><th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Sales</th><th className="px-3 py-2 text-right">Cash</th>
                  <th className="px-3 py-2 text-right">UPI</th><th className="px-3 py-2 text-right">Card/Online</th>
                  <th className="px-3 py-2 text-right">Counted</th><th className="px-3 py-2 text-right">Variance</th>
                  <th className="px-3 py-2 text-right">Exp cash</th><th className="px-3 py-2 text-right">Exp digital</th>
                  <th className="px-3 py-2 text-right">Personal</th><th className="px-3 py-2 text-right">Discounts</th>
                  <th className="px-3 py-2 text-right">Internal</th><th className="px-3 py-2 text-right">Cancelled</th>
                  <th className="px-3 py-2">Closed by</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d, i) => {
                  const st = STATUS[d.status] || STATUS.off;
                  return (
                    <tr key={`${d.date}-${i}`}
                      onClick={() => d.shiftId && setOpenShiftId(d.shiftId)}
                      className={`border-b last:border-0 ${d.shiftId ? 'cursor-pointer hover:bg-gray-50' : ''} ${d.status === 'off' ? 'text-gray-300' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{d.date.slice(8)}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
                        {d.flags.floatBreak && (
                          <span className="ml-1 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-bold text-red-700">FLOAT {signed(d.flags.floatGap)}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.sales)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.byMethod ? money(d.byMethod.cash) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.byMethod ? money(d.byMethod.upi) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.byMethod ? money(d.byMethod.card + d.byMethod.online) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.status === 'not_counted' ? <span className="font-semibold text-amber-700">not counted</span> : money(d.cashCounted)}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${d.variance < 0 ? 'text-red-600' : d.variance > 0 ? 'text-amber-600' : ''}`}>{signed(d.variance)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.expCash)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.expDigital)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.personalUse)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.discounts)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.internalMenu)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.cancelledAmount)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{d.closedByName || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-xs text-gray-400">
            Expected cash is bookkeeping — it is only as real as what was recorded. The physical count at day close is the
            ground truth. Digital totals are what staff marked, not bank-settled money.
          </p>
        </>
      )}

      {openShiftId && <DailyReport rid={rid} shiftId={openShiftId} onClose={() => setOpenShiftId(null)} />}
    </div>
  );
}

function StatCard({ label, value, sub, chips = [] }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <p className="text-xs font-medium uppercase text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-bold tabular-nums">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-gray-400">{sub}</p>}
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {chips.map((c) => <span key={c} className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">{c}</span>)}
        </div>
      )}
    </div>
  );
}
```

Before running the test, confirm the two UI imports exist: `ls client/src/components/ui/PageHeader.jsx client/src/components/ui/Alert.jsx` — if either has a different name/casing, match what `ShiftReportsPage.jsx` imports (it uses both).

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/MasterRegisterPage.test.jsx`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add client/src/api/reports.js client/src/pages/owner/MasterRegisterPage.jsx client/src/pages/owner/MasterRegisterPage.test.jsx
git commit -m "feat(master-register): page — month stepper, statement strip, day ledger, DailyReport drill-in"
```

---

### Task 6: Client — leak panels + CSV export

**Files:**
- Modify: `client/src/pages/owner/MasterRegisterPage.jsx`
- Test: `client/src/pages/owner/MasterRegisterPage.test.jsx` (append)

**Interfaces:**
- Consumes: `data.leaks` shape from Task 2; `downloadCsv(filename, csvText)` from `client/src/utils/downloadCsv.js`.
- Produces: leak panels below the ledger; an "Export CSV" button producing `master-register-<month>.csv`.

- [ ] **Step 1: Write the failing test**

Append to `MasterRegisterPage.test.jsx` — mock downloadCsv at the top of the file with the other mocks:

```jsx
const downloadCsvMock = vi.fn();
vi.mock('../../utils/downloadCsv.js', () => ({ downloadCsv: (...a) => downloadCsvMock(...a) }));
```

and add:

```jsx
  it('renders leak panels and exports CSV', async () => {
    renderPage();
    expect(await screen.findByText('Suresh')).toBeInTheDocument();       // discounts by staff
    expect(screen.getByText('Amit')).toBeInTheDocument();                // internal by staff
    expect(screen.getByText('VeggieCo')).toBeInTheDocument();            // credit POs
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(downloadCsvMock).toHaveBeenCalledOnce();
    const [filename, csv] = downloadCsvMock.mock.calls[0];
    expect(filename).toBe('master-register-2026-07.csv');
    expect(csv).toContain('2026-07-01');
    expect(csv).toContain('NOT COUNTED');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/MasterRegisterPage.test.jsx`
Expected: FAIL — no element with text 'VeggieCo' / no button "Export CSV"

- [ ] **Step 3: Implement panels + export**

In `MasterRegisterPage.jsx` add the import:

```jsx
import { downloadCsv } from '../../utils/downloadCsv.js';
```

Add the export handler inside the component (above `return`):

```jsx
  const exportCsv = () => {
    if (!data) return;
    const st = (d) => (STATUS[d.status] || STATUS.off).label + (d.flags.floatBreak ? ` FLOAT ${d.flags.floatGap}` : '');
    const lines = [
      ['Date', 'Status', 'Sales', 'Cash', 'UPI', 'Card/Online', 'Expected', 'Counted', 'Variance', 'Exp cash', 'Exp digital', 'Personal', 'Deposits in', 'Banked', 'Discounts', 'Internal', 'Cancelled', 'Closed by'].join(','),
      ...data.days.map((d) => [
        d.date, st(d), d.sales ?? '', d.byMethod?.cash ?? '', d.byMethod?.upi ?? '',
        d.byMethod ? d.byMethod.card + d.byMethod.online : '', d.cashExpected ?? '', d.cashCounted ?? '', d.variance ?? '',
        d.expCash ?? '', d.expDigital ?? '', d.personalUse ?? '', d.depositsIn ?? '', d.bankOut ?? '',
        d.discounts ?? '', d.internalMenu ?? '', d.cancelledAmount ?? '', `"${d.closedByName || ''}"`,
      ].join(',')),
      '',
      `Month totals,,${data.statement.in.sales},${data.statement.in.byMethod.cash},${data.statement.in.byMethod.upi},${data.statement.in.byMethod.card + data.statement.in.byMethod.online},${data.statement.cashAudit.expected},${data.statement.cashAudit.counted},${data.statement.cashAudit.variance},${data.statement.out.expCash},${data.statement.out.expDigital},${data.statement.out.personalUse},${data.statement.in.depositsIn},${data.statement.out.bankOut},${data.statement.giveaways.discounts},${data.statement.giveaways.internalMenu},${data.statement.giveaways.cancelledAmount},`,
    ];
    downloadCsv(`master-register-${month}.csv`, lines.join('\n'));
  };
```

Add the button next to the month stepper (inside the stepper flex div, after the next-month button):

```jsx
        <button type="button" onClick={exportCsv} disabled={!data}
          className="ml-auto rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-40">
          Export CSV
        </button>
```

Add the leak panels after the footnote `<p>` (still inside the `!loading && data` fragment):

```jsx
          {data.leaks && (
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
              <LeakPanel title="Discounts by staff" empty="No discounts this month"
                rows={data.leaks.discountsByStaff.map((d) => ({ key: d.name, left: d.name, mid: `${d.bills} bills`, right: money(d.amount) }))} />
              <LeakPanel title="Internal punches" empty="No internal punches"
                rows={[
                  ...data.leaks.internalByStaff.map((r) => ({ key: `s-${r.staffName}`, left: r.staffName, mid: `${r.count}×`, right: money(r.menu) })),
                  ...data.leaks.internalByReason.map((r) => ({ key: `r-${r.reason}`, left: r.reason.replace(/_/g, ' '), mid: `${r.count}×`, right: money(r.menu), muted: true })),
                ]} />
              <LeakPanel title={`Credit purchases (owed ${money(data.leaks.creditPOs.total)})`} empty="No unpaid credit purchases"
                rows={data.leaks.creditPOs.items.map((p) => ({ key: p.poId, left: p.supplierName, mid: new Date(p.receivedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), right: money(p.amount) }))} />
            </div>
          )}
```

And the panel component at the bottom of the file:

```jsx
function LeakPanel({ title, rows, empty }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3">
      <p className="mb-2 text-xs font-semibold uppercase text-gray-500">{title}</p>
      {rows.length === 0 && <p className="text-sm text-gray-400">{empty}</p>}
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.key} className={`flex items-center justify-between text-sm ${r.muted ? 'text-gray-400' : ''}`}>
            <span className="truncate">{r.left}</span>
            <span className="ml-2 shrink-0 text-xs text-gray-400">{r.mid}</span>
            <span className="ml-3 shrink-0 font-semibold tabular-nums">{r.right}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/MasterRegisterPage.test.jsx`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/MasterRegisterPage.jsx client/src/pages/owner/MasterRegisterPage.test.jsx
git commit -m "feat(master-register): leak panels (discounts/internal/credit) + CSV export"
```

---

### Task 7: Wire the route + role-aware tab, full verification

**Files:**
- Modify: `client/src/App.jsx` (lazy import + route)
- Modify: `client/src/layouts/ReportsLayout.jsx` (role-aware tab)
- Test: `client/src/layouts/ReportsLayout.test.jsx` (create)

**Interfaces:**
- Consumes: `MasterRegisterPage` default export (Task 5); `useAuthStore` role (`'owner' | 'manager' | 'accountant' | ...`).
- Produces: `/reports/master` route; "Master Register" tab visible ONLY to owner/manager.

- [ ] **Step 1: Write the failing layout test**

Create `client/src/layouts/ReportsLayout.test.jsx`:

```jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

let role = 'owner';
vi.mock('../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { role } }) }));

import ReportsLayout from './ReportsLayout.jsx';

const renderLayout = () => render(<MemoryRouter initialEntries={['/reports/sales']}><ReportsLayout /></MemoryRouter>);

describe('ReportsLayout — Master Register tab visibility', () => {
  it('owner sees the Master Register tab', () => {
    role = 'owner';
    renderLayout();
    expect(screen.getByText('Master Register')).toBeInTheDocument();
  });
  it('manager sees it too', () => {
    role = 'manager';
    renderLayout();
    expect(screen.getByText('Master Register')).toBeInTheDocument();
  });
  it('accountant does NOT see it (other tabs unaffected)', () => {
    role = 'accountant';
    renderLayout();
    expect(screen.queryByText('Master Register')).not.toBeInTheDocument();
    expect(screen.getByText('Sales')).toBeInTheDocument();
    expect(screen.getByText('P&L')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/layouts/ReportsLayout.test.jsx`
Expected: FAIL — no element with text 'Master Register'

- [ ] **Step 3: Make the layout role-aware and wire the route**

Replace `client/src/layouts/ReportsLayout.jsx` content with:

```jsx
import { NavLink, Outlet } from 'react-router-dom';
import { useAuthStore } from '../store/authStore.js';

const TABS = [
  { to: '/reports/sales', label: 'Sales' },
  { to: '/reports/gst', label: 'GST' },
  { to: '/reports/pnl', label: 'P&L' },
  { to: '/reports/shifts', label: 'Day Close' },
  { to: '/reports/expenses', label: 'Expenses' },
  // Owner/manager-only monthly audit ledger — hidden from accountant.
  { to: '/reports/master', label: 'Master Register', roles: ['owner', 'manager'] },
];

export default function ReportsLayout() {
  const role = useAuthStore((s) => s.user?.role);
  const tabs = TABS.filter((t) => !t.roles || t.roles.includes(role));
  return (
    <div>
      <div className="border-b border-gray-200 mb-4">
        <nav className="flex gap-6 px-4">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `py-3 text-sm font-medium border-b-2 ${
                  isActive
                    ? 'border-primary-600 text-primary-600'
                    : 'border-transparent text-gray-600 hover:text-gray-900'
                }`
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet />
    </div>
  );
}
```

In `client/src/App.jsx`, add next to the other Reports lazy imports (~line 25):

```jsx
const MasterRegisterPage = lazy(() => import('./pages/owner/MasterRegisterPage.jsx'));
```

and inside the `<Route path="reports" element={<ReportsLayout />}>` block (after the `expenses` route):

```jsx
            <Route path="master" element={<MasterRegisterPage />} />
```

- [ ] **Step 4: Run the full verification suite**

Run: `cd client && npx vitest run src/layouts/ReportsLayout.test.jsx src/pages/owner/MasterRegisterPage.test.jsx`
Expected: PASS (7 tests)

Run: `cd client && npm run build`
Expected: build completes (`dist/sw.js` generated)

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/masterRegister.service.test.js src/controllers/masterRegister.controller.test.js`
Expected: PASS (9 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/App.jsx client/src/layouts/ReportsLayout.jsx client/src/layouts/ReportsLayout.test.jsx
git commit -m "feat(master-register): /reports/master route + owner/manager-only tab"
```

---

## Post-implementation notes (not tasks)

- **Live verify** (superpowers:verify / manual): run dev servers, log in as a 9 Teas-like dev account, open `/reports/master`, step to a month with day-close data, click a day, export CSV. Check an accountant login does NOT see the tab and a direct URL hit returns the server 403 (requireOwnerOrManager).
- **Deploy**: server restart + client build on the prod box (new endpoint + new page). No data migration needed.
- **Known non-goals** (spec): settlement reconciliation, PDF, custom ranges, petty-fund panel, per-day drill-in for never-opened days.
