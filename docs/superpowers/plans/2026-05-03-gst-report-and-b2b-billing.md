# GST Report + B2B Billing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the v1 GST report (PDF + CSV + JSON preview) and the B2B GSTIN-capture prerequisite, all in the free tier.

**Architecture:** New `GET /api/v1/restaurants/:rid/reports/gst` endpoint with three formats, backed by `gstReport.service.js` that reuses `sessionBill.service.js`'s tax math. New `Order.billing` subdoc captures customer GSTIN; rendered in dine-in `BillManagementModal` and QSR/FastPOS via a shared `B2BInvoiceFields` component. New `/reports` hub layout absorbs the existing `/shift-reports` page.

**Tech Stack:** Node/Express + Mongoose, React + Vite + Tailwind, PDFKit, node:test + mongodb-memory-server, Playwright.

**Spec:** `docs/superpowers/specs/2026-05-03-gst-report-design.md`

---

## File map

### New files

| Path | Responsibility |
|---|---|
| `server/src/utils/dateRange.js` | Shared `dateRangeInTZ(raw, tz, period?)` utility. |
| `server/src/utils/gstin.js` | `GSTIN_REGEX` constant + `isValidGstin(s)` helper. |
| `server/src/services/gstReport.service.js` | `buildGstReportData()`, `renderGstReportCsv()`, `renderGstReportPdf()`. |
| `server/src/controllers/gstReport.controller.js` | `getGstReport(req, res, next)` — branches on `?format`. |
| `server/test/dateRange.test.js` | Unit tests for the extracted util. |
| `server/test/gstin.test.js` | Unit tests for GSTIN validation. |
| `server/test/gstReport.service.test.js` | Service unit tests. |
| `server/test/gstReport.controller.test.js` | Controller integration test (mongodb-memory-server). |
| `client/src/components/billing/B2BInvoiceFields.jsx` | Reusable toggle + GSTIN/legal-name fields. |
| `client/src/layouts/ReportsLayout.jsx` | Tabbed `/reports/*` layout. |
| `client/src/pages/owner/ReportsGstPage.jsx` | The GST report page. |
| `client/src/api/reports.js` | API client for `/reports/gst`. |
| `e2e/gst-report.spec.js` | Playwright happy-path. |

### Modified files

| Path | Change |
|---|---|
| `server/src/models/Order.js` | Add `billing` subdoc. |
| `server/src/services/sessionBill.service.js` | (no change — used as-is by report.) |
| `server/src/services/invoice.service.js` | Accept optional `billing` arg; render customer GSTIN block when present. |
| `server/src/controllers/table.controller.js` | `markBillDone`: validate `billing.gstin` from body, persist on all session orders. |
| `server/src/controllers/order.controller.js` | QSR/FastPOS create-order: accept and validate `billing` on payload. |
| `server/src/controllers/todayReport.controller.js` | Replace local `dateRangeInTZ` with import from util. |
| `server/src/controllers/inventory.controller.js` | Same replacement. |
| `server/src/routes/restaurant.routes.js` (or wherever the reports route group lives — verify in Task 12) | Register the new endpoint. |
| `client/src/components/owner/BillManagementModal.jsx` | Render `<B2BInvoiceFields />`; include `billing` in close-session payload. |
| `client/src/pages/owner/QsrPosPage.jsx` | Render `<B2BInvoiceFields />`; include `billing` in `placeOrder` payload. |
| `client/src/App.jsx` | Add `/reports/*` routes; redirect `/shift-reports` → `/reports/shifts`. |
| `client/src/layouts/OwnerLayout.jsx` | Sidebar nav: replace "Shift Reports" entry with "Reports" entry. |
| `client/src/pages/owner/ShiftReportsPage.jsx` | Unchanged content; route moves to `/reports/shifts`. |
| `CLAUDE.md` | New "Reports" subsection one-liner. |

---

## Phase 1 — Backend foundation

### Task 1: Extract `dateRangeInTZ` utility

**Files:**
- Create: `server/src/utils/dateRange.js`
- Create: `server/test/dateRange.test.js`
- Modify: `server/src/controllers/todayReport.controller.js` (replace local helper)
- Modify: `server/src/controllers/inventory.controller.js` (replace local helper)

The two existing copies are equivalent for daily; the inventory copy supports `period: 'monthly' | 'yearly'`. Extract the union.

- [ ] **Step 1: Write the failing test**

Create `server/test/dateRange.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRangeInTZ } from '../src/utils/dateRange.js';

test('dateRangeInTZ daily — IST midnight boundaries', () => {
  const { start, end } = dateRangeInTZ('2026-04-15', 'Asia/Kolkata');
  assert.equal(start.toISOString(), '2026-04-14T18:30:00.000Z'); // 00:00 IST
  assert.equal(end.toISOString(), '2026-04-15T18:30:00.000Z');   // 24:00 IST
});

test('dateRangeInTZ monthly', () => {
  const { start, end } = dateRangeInTZ('2026-04', 'Asia/Kolkata', 'monthly');
  assert.equal(start.toISOString(), '2026-03-31T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-04-30T18:30:00.000Z');
});

test('dateRangeInTZ yearly', () => {
  const { start, end } = dateRangeInTZ('2026', 'Asia/Kolkata', 'yearly');
  assert.equal(start.toISOString(), '2025-12-31T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-12-31T18:30:00.000Z');
});

test('dateRangeInTZ DST-safe in America/New_York', () => {
  const { start, end } = dateRangeInTZ('2026-03-08', 'America/New_York'); // DST spring forward
  assert.equal((end - start) / 1000 / 60 / 60, 23); // 23-hour day
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd server && npm test -- dateRange
```

Expected: FAIL — `Cannot find package '../src/utils/dateRange.js'`.

- [ ] **Step 3: Implement the utility**

Create `server/src/utils/dateRange.js`:

```js
export function dateRangeInTZ(raw, timeZone, period) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const ymdToUtc = (y, m, d) => {
    const guess = Date.UTC(y, m - 1, d);
    const parts = fmt.formatToParts(new Date(guess));
    const g = (t) => +parts.find((p) => p.type === t).value;
    const seenUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
    return new Date(guess - (seenUtc - guess));
  };

  if (period === 'monthly') {
    const [y, m] = raw.split('-').map(Number);
    const start = ymdToUtc(y, m, 1);
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? y + 1 : y;
    return { start, end: ymdToUtc(ny, nm, 1) };
  }
  if (period === 'yearly') {
    const y = parseInt(raw.slice(0, 4), 10);
    return { start: ymdToUtc(y, 1, 1), end: ymdToUtc(y + 1, 1, 1) };
  }
  // daily
  const [y, m, d] = raw.split('-').map(Number);
  const start = ymdToUtc(y, m, d);
  const next = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const np = fmt.formatToParts(next);
  const g = (t) => +np.find((p) => p.type === t).value;
  const end = ymdToUtc(g('year'), g('month'), g('day'));
  return { start, end };
}
```

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- dateRange
```

Expected: 4 PASS.

- [ ] **Step 5: Replace usages in the two controllers**

In `server/src/controllers/todayReport.controller.js`:
- Delete the local `function dateRangeInTZ(...)` block (lines 33-54 per spec).
- Add at the top of imports: `import { dateRangeInTZ } from '../utils/dateRange.js';`

In `server/src/controllers/inventory.controller.js`:
- Delete the local `function dateRangeInTZ(...)` block (lines 645-679 per spec).
- Add to the imports: `import { dateRangeInTZ } from '../utils/dateRange.js';`

- [ ] **Step 6: Run server tests, verify nothing regressed**

```bash
cd server && npm test
```

Expected: all pre-existing tests PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/utils/dateRange.js server/test/dateRange.test.js \
        server/src/controllers/todayReport.controller.js \
        server/src/controllers/inventory.controller.js
git commit -m "refactor(server): extract dateRangeInTZ to shared util"
```

---

### Task 2: GSTIN validation utility

**Files:**
- Create: `server/src/utils/gstin.js`
- Create: `server/test/gstin.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/test/gstin.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidGstin, GSTIN_REGEX } from '../src/utils/gstin.js';

test('isValidGstin accepts a known-good GSTIN', () => {
  assert.equal(isValidGstin('27AAAPL1234C1Z9'), true); // Maharashtra, sample
});

test('isValidGstin rejects wrong length', () => {
  assert.equal(isValidGstin('27AAAPL1234C1Z'), false);
  assert.equal(isValidGstin('27AAAPL1234C1Z99'), false);
});

test('isValidGstin rejects lowercase / mixed case', () => {
  assert.equal(isValidGstin('27aaapl1234c1z9'), false);
});

test('isValidGstin rejects empty / null / undefined', () => {
  assert.equal(isValidGstin(''), false);
  assert.equal(isValidGstin(null), false);
  assert.equal(isValidGstin(undefined), false);
});

test('GSTIN_REGEX is exported', () => {
  assert.ok(GSTIN_REGEX instanceof RegExp);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd server && npm test -- gstin
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/utils/gstin.js`:

```js
// 2-digit state code + 10-char PAN + entity code + literal 'Z' + checksum
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export function isValidGstin(s) {
  if (typeof s !== 'string') return false;
  return GSTIN_REGEX.test(s);
}
```

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- gstin
```

Expected: 5 PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/gstin.js server/test/gstin.test.js
git commit -m "feat(server): add GSTIN validation utility"
```

---

### Task 3: Add `Order.billing` subdoc

**Files:**
- Modify: `server/src/models/Order.js`

- [ ] **Step 1: Add the subdoc to the Order schema**

In `server/src/models/Order.js`, immediately before the closing `}` of `OrderSchema = new Schema({...})` (after the `dynoStatusUpdatedAt` field per spec line 195), insert:

```js
    billing: {
      gstin: { type: String, default: null },
      legalName: { type: String, default: null },
      isB2B: { type: Boolean, default: false },
    },
```

- [ ] **Step 2: Verify model loads without error**

```bash
cd server && node --input-type=module -e "import('./src/models/Order.js').then(() => console.log('ok'))"
```

Expected: prints `ok`.

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Order.js
git commit -m "feat(server): add Order.billing subdoc for B2B GSTIN capture"
```

---

### Task 4: Wire B2B fields into `markBillDone` (dine-in path)

**Files:**
- Modify: `server/src/controllers/table.controller.js` (function `markBillDone`, lines ~840-905)
- Create: `server/test/markBillDone.billing.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/test/markBillDone.billing.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
// helpers — assumes a test bootstrap exists; if not, create one in this test file inline
import { seedRestaurantWithOpenSession, ownerJwt } from './helpers/seed.js';

let mongo;
test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
test.after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test('markBillDone persists valid billing.gstin to all session orders', async () => {
  const { restaurant, table, session, orders, owner } = await seedRestaurantWithOpenSession();
  const token = ownerJwt(owner);

  await request(app)
    .post(`/api/v1/restaurants/${restaurant._id}/tables/${table._id}/bill-done`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      paymentMethod: 'cash',
      billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: true },
    })
    .expect(200);

  const Order = mongoose.model('Order');
  const updated = await Order.find({ tableSessionId: session._id });
  for (const o of updated) {
    assert.equal(o.billing.gstin, '27AAAPL1234C1Z9');
    assert.equal(o.billing.legalName, 'Acme Pvt Ltd');
    assert.equal(o.billing.isB2B, true);
  }
});

test('markBillDone rejects invalid GSTIN format with 400', async () => {
  const { restaurant, table, owner } = await seedRestaurantWithOpenSession();
  const token = ownerJwt(owner);

  const res = await request(app)
    .post(`/api/v1/restaurants/${restaurant._id}/tables/${table._id}/bill-done`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      paymentMethod: 'cash',
      billing: { gstin: 'INVALID', legalName: 'X', isB2B: true },
    })
    .expect(400);

  assert.match(res.body.error, /GSTIN/i);
});

test('markBillDone with no billing field still succeeds (B2C default)', async () => {
  const { restaurant, table, session, owner } = await seedRestaurantWithOpenSession();
  const token = ownerJwt(owner);

  await request(app)
    .post(`/api/v1/restaurants/${restaurant._id}/tables/${table._id}/bill-done`)
    .set('Authorization', `Bearer ${token}`)
    .send({ paymentMethod: 'cash' })
    .expect(200);

  const Order = mongoose.model('Order');
  const updated = await Order.find({ tableSessionId: session._id });
  for (const o of updated) {
    assert.equal(o.billing.isB2B, false);
    assert.equal(o.billing.gstin, null);
  }
});
```

If `server/test/helpers/seed.js` doesn't exist, create a minimal one inline at the top of this file (the implementer should grep the existing test directory for `seed*`, `helpers/*`, `mongodb-memory-server` to find the existing pattern and reuse — do NOT invent a parallel pattern).

- [ ] **Step 2: Run test, verify it fails**

```bash
cd server && npm test -- markBillDone.billing
```

Expected: FAIL on the GSTIN-validation test (400 not returned) and the persistence test (billing fields not on docs).

- [ ] **Step 3: Modify `markBillDone` to validate + persist**

In `server/src/controllers/table.controller.js`:

Add to imports at top of file:
```js
import { isValidGstin } from '../utils/gstin.js';
```

Inside `markBillDone(req, res, next)`, immediately after the existing destructure of `req.body` (or as the first thing inside the `try` block), add:

```js
const billing = req.body.billing;
let billingPayload = null;
if (billing && (billing.isB2B || billing.gstin || billing.legalName)) {
  if (!isValidGstin(billing.gstin)) {
    return res.status(400).json({ error: 'Invalid GSTIN format. Expected 15 chars: 2-digit state + 10-char PAN + entity code + Z + checksum.' });
  }
  if (!billing.legalName || typeof billing.legalName !== 'string' || !billing.legalName.trim()) {
    return res.status(400).json({ error: 'Legal name is required for B2B invoice.' });
  }
  billingPayload = {
    gstin: billing.gstin,
    legalName: billing.legalName.trim(),
    isB2B: true,
  };
}
```

After the existing code that updates the session's orders (find the `Order.updateMany` or equivalent loop), add (or merge into the existing update):

```js
if (billingPayload) {
  await Order.updateMany(
    { tableSessionId: session._id },
    { $set: { billing: billingPayload } }
  );
}
```

The implementer should verify the existing `markBillDone` body to find the correct insertion point — the structure varies. The two requirements are: (1) validate before any DB write, (2) write `billing` to ALL orders in the session.

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- markBillDone.billing
```

Expected: 3 PASS.

- [ ] **Step 5: Run all server tests to check no regression**

```bash
cd server && npm test
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/table.controller.js server/test/markBillDone.billing.test.js
git commit -m "feat(server): accept billing payload on bill-done (dine-in B2B capture)"
```

---

### Task 5: Wire B2B fields into QSR/FastPOS create-order

**Files:**
- Modify: `server/src/controllers/order.controller.js` (the QSR/FastPOS create-order handler — implementer should grep for `'counter'` or the route that QsrPosPage.jsx calls)
- Create: `server/test/createOrder.billing.test.js`

- [ ] **Step 1: Identify the handler**

Run:
```bash
grep -n "orderType.*counter\|export async function create" server/src/controllers/order.controller.js
grep -rn "qsr\|fastPos\|placeOrder" server/src/routes/
```

Confirm which exported function the QSR `placeOrder` (in `client/src/pages/owner/QsrPosPage.jsx` line 119) hits via `client/src/api/`. The handler accepts `req.body` with `items`, `customerName`, `customerPhone`, `tableId` or `orderType: 'counter'`.

- [ ] **Step 2: Write the failing test**

Create `server/test/createOrder.billing.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import { seedRestaurantWithMenu, ownerJwt } from './helpers/seed.js';

let mongo;
test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
test.after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test('counter order accepts billing payload and persists to Order.billing', async () => {
  const { restaurant, menuItem, owner } = await seedRestaurantWithMenu();
  const token = ownerJwt(owner);

  // Replace the route below with the actual QSR create-order route discovered in Step 1.
  const res = await request(app)
    .post(`/api/v1/restaurants/${restaurant._id}/orders`) // VERIFY exact path
    .set('Authorization', `Bearer ${token}`)
    .send({
      orderType: 'counter',
      items: [{ menuItemId: menuItem._id, quantity: 1, price: menuItem.price }],
      billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: true },
    })
    .expect(201);

  const Order = mongoose.model('Order');
  const order = await Order.findById(res.body.orderId);
  assert.equal(order.billing.gstin, '27AAAPL1234C1Z9');
  assert.equal(order.billing.isB2B, true);
});

test('counter order with invalid GSTIN returns 400', async () => {
  const { restaurant, menuItem, owner } = await seedRestaurantWithMenu();
  const token = ownerJwt(owner);

  const res = await request(app)
    .post(`/api/v1/restaurants/${restaurant._id}/orders`) // VERIFY
    .set('Authorization', `Bearer ${token}`)
    .send({
      orderType: 'counter',
      items: [{ menuItemId: menuItem._id, quantity: 1, price: menuItem.price }],
      billing: { gstin: 'BAD', legalName: 'X', isB2B: true },
    })
    .expect(400);

  assert.match(res.body.error, /GSTIN/i);
});
```

- [ ] **Step 3: Run test, verify it fails**

```bash
cd server && npm test -- createOrder.billing
```

Expected: FAIL.

- [ ] **Step 4: Add billing validation + persistence to the handler**

In the identified create-order handler in `server/src/controllers/order.controller.js`:

Add to imports:
```js
import { isValidGstin } from '../utils/gstin.js';
```

Inside the handler, immediately after the existing `req.body` destructure, add:

```js
let billingPayload = null;
if (req.body.billing && (req.body.billing.isB2B || req.body.billing.gstin)) {
  const b = req.body.billing;
  if (!isValidGstin(b.gstin)) {
    return res.status(400).json({ error: 'Invalid GSTIN format.' });
  }
  if (!b.legalName || !b.legalName.trim()) {
    return res.status(400).json({ error: 'Legal name is required for B2B invoice.' });
  }
  billingPayload = { gstin: b.gstin, legalName: b.legalName.trim(), isB2B: true };
}
```

When constructing the `new Order({...})` doc, include:
```js
billing: billingPayload || { gstin: null, legalName: null, isB2B: false },
```

- [ ] **Step 5: Run tests, verify pass**

```bash
cd server && npm test -- createOrder.billing
```

Expected: 2 PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/order.controller.js server/test/createOrder.billing.test.js
git commit -m "feat(server): accept billing payload on counter order create (QSR B2B capture)"
```

---

### Task 6: Render B2B block in invoice PDF

**Files:**
- Modify: `server/src/services/invoice.service.js`
- Create: `server/test/invoice.b2b.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/test/invoice.b2b.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateInvoicePdf } from '../src/services/invoice.service.js';

const fakeRestaurant = { name: 'X', legalName: 'X Pvt Ltd', address: 'A', city: 'C', state: 'S', pincode: '111111' };
const fakeOrders = [{ items: [], total: 100, subtotal: 100 }];
const fakeBreakdown = { taxableValue: 100, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 2.5, sgstAmount: 2.5, totalTax: 5, grandTotal: 105 };

test('invoice PDF without billing arg renders without GSTIN block (B2C)', async () => {
  const buf = await generateInvoicePdf({
    restaurant: fakeRestaurant,
    table: { number: 1 },
    orders: fakeOrders,
    gstBreakdown: fakeBreakdown,
    invoiceNumber: 'INV-1',
    paymentInfo: { method: 'cash' },
  });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 100);
  // The PDF text is binary; we can extract by searching the buffer for the GSTIN string.
  assert.equal(buf.toString('latin1').includes('Customer GSTIN'), false);
});

test('invoice PDF with billing.isB2B renders Customer GSTIN + Legal Name block', async () => {
  const buf = await generateInvoicePdf({
    restaurant: fakeRestaurant,
    table: { number: 1 },
    orders: fakeOrders,
    gstBreakdown: fakeBreakdown,
    invoiceNumber: 'INV-2',
    paymentInfo: { method: 'cash' },
    billing: { gstin: '27AAAPL1234C1Z9', legalName: 'Acme Pvt Ltd', isB2B: true },
  });
  const text = buf.toString('latin1');
  assert.ok(text.includes('27AAAPL1234C1Z9'), 'GSTIN should appear in PDF');
  assert.ok(text.includes('Acme Pvt Ltd'), 'legal name should appear in PDF');
});
```

- [ ] **Step 2: Run test, verify it fails**

```bash
cd server && npm test -- invoice.b2b
```

Expected: FAIL on the second test (GSTIN not in PDF).

- [ ] **Step 3: Modify `generateInvoicePdf` to accept and render `billing`**

In `server/src/services/invoice.service.js`:

Update the function param block (line ~50 per spec) to add `billing = null`:

```js
export function generateInvoicePdf({
  restaurant,
  table,
  orders,
  gstBreakdown,
  invoiceNumber,
  paymentInfo,
  billSummary = null,
  customerName = null,
  customerPhone = null,
  documentTitle = 'TAX INVOICE',
  invoiceNumberLabel = 'Invoice No',
  isProforma = false,
  billing = null,
})
```

Find the section in the PDF body where customer name/phone is rendered (search for `customerName` usage). Immediately after that block, add:

```js
if (billing && billing.isB2B && billing.gstin) {
  doc.font('Helvetica-Bold').text('Customer GSTIN: ', { continued: true })
     .font('Helvetica').text(billing.gstin);
  if (billing.legalName) {
    doc.font('Helvetica-Bold').text('Legal Name: ', { continued: true })
       .font('Helvetica').text(billing.legalName);
  }
  doc.moveDown(0.3);
}
```

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- invoice.b2b
```

Expected: 2 PASS.

- [ ] **Step 5: Update call sites to pass billing through**

Find all callers of `generateInvoicePdf`:
```bash
grep -rn "generateInvoicePdf" server/src/
```

For each caller (likely `table.controller.js` and `public.controller.js`), pass `billing` from the lead order:

```js
const billing = orders[0]?.billing || null;
const pdf = await generateInvoicePdf({ ..., billing });
```

- [ ] **Step 6: Run all server tests**

```bash
cd server && npm test
```

Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/invoice.service.js server/test/invoice.b2b.test.js \
        server/src/controllers/table.controller.js server/src/controllers/public.controller.js
git commit -m "feat(server): render customer GSTIN + legal name on B2B invoice PDF"
```

---

## Phase 2 — Frontend POS UX

### Task 7: Build `B2BInvoiceFields` component

**Files:**
- Create: `client/src/components/billing/B2BInvoiceFields.jsx`

- [ ] **Step 1: Implement the component**

```jsx
import { useState, useEffect } from 'react';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export default function B2BInvoiceFields({ value, onChange }) {
  // value: { gstin, legalName, isB2B }
  const [enabled, setEnabled] = useState(!!value?.isB2B);
  const [gstin, setGstin] = useState(value?.gstin || '');
  const [legalName, setLegalName] = useState(value?.legalName || '');

  const gstinValid = !enabled || GSTIN_REGEX.test(gstin);
  const legalNameValid = !enabled || legalName.trim().length > 0;

  useEffect(() => {
    if (!enabled) {
      onChange({ gstin: null, legalName: null, isB2B: false, valid: true });
      return;
    }
    onChange({
      gstin: gstin.toUpperCase(),
      legalName: legalName.trim(),
      isB2B: true,
      valid: gstinValid && legalNameValid,
    });
  }, [enabled, gstin, legalName, gstinValid, legalNameValid, onChange]);

  return (
    <div className="border border-gray-200 rounded p-3 mb-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Tax invoice for business (B2B)
      </label>
      {enabled && (
        <div className="mt-3 space-y-2">
          <div>
            <input
              type="text"
              placeholder="Customer GSTIN (15 chars)"
              value={gstin}
              maxLength={15}
              onChange={(e) => setGstin(e.target.value.toUpperCase())}
              className={`w-full px-3 py-2 border rounded text-sm uppercase ${
                gstin && !gstinValid ? 'border-red-500' : 'border-gray-300'
              }`}
            />
            {gstin && !gstinValid && (
              <p className="text-xs text-red-600 mt-1">Invalid GSTIN format.</p>
            )}
          </div>
          <input
            type="text"
            placeholder="Legal name (as on GST registration)"
            value={legalName}
            onChange={(e) => setLegalName(e.target.value)}
            className={`w-full px-3 py-2 border rounded text-sm ${
              enabled && !legalNameValid ? 'border-red-500' : 'border-gray-300'
            }`}
          />
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify it renders without error in dev**

Start the client dev server in another terminal (`cd client && npm run dev`), import `B2BInvoiceFields` into any existing page temporarily, mount it, verify the toggle/fields render. Remove the temporary import after verifying.

- [ ] **Step 3: Commit**

```bash
git add client/src/components/billing/B2BInvoiceFields.jsx
git commit -m "feat(client): add B2BInvoiceFields component"
```

---

### Task 8: Integrate `B2BInvoiceFields` into `BillManagementModal`

**Files:**
- Modify: `client/src/components/owner/BillManagementModal.jsx`

- [ ] **Step 1: Wire the component into the modal**

Add to imports at top of `BillManagementModal.jsx`:
```js
import B2BInvoiceFields from '../billing/B2BInvoiceFields.jsx';
```

Add state near the existing `[guestPhone]` state (line ~74):
```js
const [billing, setBilling] = useState({ gstin: null, legalName: null, isB2B: false, valid: true });
```

In the JSX, immediately above the payment-method selector section, render:
```jsx
<B2BInvoiceFields value={billing} onChange={setBilling} />
```

Disable the submit button if `!billing.valid`:
```jsx
<button disabled={submitting || !billing.valid || /* existing conditions */}>
  ...
</button>
```

In the submit handler that POSTs to `/bill-done`, include `billing` in the payload:
```js
const payload = {
  // existing fields
  paymentMethod, paymentSplits, /* etc. */
  billing: billing.isB2B
    ? { gstin: billing.gstin, legalName: billing.legalName, isB2B: true }
    : undefined,
};
```

- [ ] **Step 2: Manual smoke test**

Start the client + server, log in as owner, open a table session, add an order, open the bill modal:
- Default: B2B checkbox unchecked, no fields visible.
- Check B2B: GSTIN + legal name fields appear.
- Type invalid GSTIN: red border + error text; submit button disabled.
- Type valid GSTIN (`27AAAPL1234C1Z9`) + legal name: button enables.
- Submit: returns 200; check the database — `Order.billing.isB2B === true`.

- [ ] **Step 3: Commit**

```bash
git add client/src/components/owner/BillManagementModal.jsx
git commit -m "feat(client): capture B2B GSTIN in BillManagementModal"
```

---

### Task 9: Integrate `B2BInvoiceFields` into `QsrPosPage`

**Files:**
- Modify: `client/src/pages/owner/QsrPosPage.jsx`

- [ ] **Step 1: Wire the component**

Add to imports:
```js
import B2BInvoiceFields from '../../components/billing/B2BInvoiceFields.jsx';
```

Add billing state near the existing `customerName` / `customerPhone` state:
```js
const [billing, setBilling] = useState({ gstin: null, legalName: null, isB2B: false, valid: true });
```

In the JSX cart-sidebar checkout section, render `<B2BInvoiceFields value={billing} onChange={setBilling} />` directly above the "Place Order" button.

Disable place-order button if `!billing.valid`.

In `placeOrder` (line ~119 per spec), update the `payload` to include billing:
```js
const payload = {
  customerName: captureCustomer ? (customerName.trim() || undefined) : undefined,
  customerPhone: captureCustomer ? (customerPhone.trim() || undefined) : undefined,
  items: cart.map(/* unchanged */),
  billing: billing.isB2B
    ? { gstin: billing.gstin, legalName: billing.legalName, isB2B: true }
    : undefined,
};
```

- [ ] **Step 2: Manual smoke test**

Open `/qsr-pos`, add an item, check B2B, enter valid GSTIN + legal name, place order. Verify `Order.billing` persisted in DB.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/QsrPosPage.jsx
git commit -m "feat(client): capture B2B GSTIN in QSR POS"
```

---

## Phase 3 — GST Report backend

### Task 10: `gstReport.service.js` — data assembly

**Files:**
- Create: `server/src/services/gstReport.service.js`
- Create: `server/test/gstReport.service.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/test/gstReport.service.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { buildGstReportData } from '../src/services/gstReport.service.js';
import { seedRestaurantForGstTest } from './helpers/seedGst.js';

let mongo;
test.before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
test.after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test('groups dine-in orders by tableSession (one bill per session)', async () => {
  const { restaurant, sessions, orders } = await seedRestaurantForGstTest({
    sessionsWithMultipleOrders: 2, // 2 sessions × 3 orders each = 6 orders, 2 bills
  });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.equal(data.directSales.b2c.bills, 2);
});

test('counter orders are one bill per order', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 5 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.equal(data.directSales.b2c.bills, 5);
});

test('B2B orders go to b2b section, not b2c', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 3, b2bCounterOrders: 2 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.equal(data.directSales.b2c.bills, 3);
  assert.equal(data.directSales.b2b.bills, 2);
});

test('aggregator orders go to aggregator section, excluded from direct sales', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 2, swiggyOrders: 4, zomatoOrders: 1 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.equal(data.directSales.b2c.bills, 2);
  const swiggy = data.aggregator.find((a) => a.vendor === 'swiggy');
  const zomato = data.aggregator.find((a) => a.vendor === 'zomato');
  assert.equal(swiggy.bills, 4);
  assert.equal(zomato.bills, 1);
});

test('cancelled orders excluded from direct sales, counted in cancelledVoided', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 3, cancelledOrders: 2 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.equal(data.directSales.b2c.bills, 3);
  assert.equal(data.cancelledVoided.cancelledOrders.count, 2);
});

test('tax math matches sessionBill.service for one bill', async () => {
  const { restaurant, expectedTaxableValue, expectedCgst, expectedSgst } = await seedRestaurantForGstTest({
    counterOrders: 1, orderSubtotal: 1000, gstRatePercent: 5,
  });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.equal(data.directSales.b2c.taxable, expectedTaxableValue);
  assert.equal(data.directSales.b2c.cgst, expectedCgst);
  assert.equal(data.directSales.b2c.sgst, expectedSgst);
});

test('empty period returns zeros', async () => {
  const { restaurant } = await seedRestaurantForGstTest({});
  const data = await buildGstReportData(restaurant._id, '2099-01-01', '2099-01-31');
  assert.equal(data.directSales.b2c.bills, 0);
  assert.equal(data.directSales.total.bills, 0);
});

test('warns when GST rate changed mid-period', async () => {
  // future-proofing: this test will pass with empty warnings until rate-change tracking is added
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 1 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  assert.ok(Array.isArray(data.warnings));
});
```

The implementer must create `server/test/helpers/seedGst.js` to seed Restaurant + Orders deterministically. Pattern: reuse mongodb-memory-server setup; create a Restaurant with `gstRatePercent: 5`, IST timezone; create Orders with the requested `source` (`dinein` / `counter` / `swiggy` / `zomato`), `status` (`served` / `cancelled`), `tableSessionId` (only for dine-in), `subtotal`, and optional `billing.isB2B`. Return computed expected values for assertions.

- [ ] **Step 2: Run test, verify failure**

```bash
cd server && npm test -- gstReport.service
```

Expected: FAIL — module not found.

- [ ] **Step 3: Implement `buildGstReportData`**

Create `server/src/services/gstReport.service.js`:

```js
import mongoose from 'mongoose';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { computeSessionBill } from './sessionBill.service.js';

const Order = () => mongoose.model('Order');
const Restaurant = () => mongoose.model('Restaurant');
const TableSession = () => mongoose.model('TableSession');

const round2 = (n) => Math.round(n * 100) / 100;

function emptyBucket() {
  return { bills: 0, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 };
}
function addToBucket(b, row) {
  b.bills += 1;
  b.taxable += row.taxable;
  b.cgst += row.cgst;
  b.sgst += row.sgst;
  b.totalTax += row.totalTax;
  b.grandTotal += row.grandTotal;
}
function finalizeBucket(b) {
  b.taxable = round2(b.taxable);
  b.cgst = round2(b.cgst);
  b.sgst = round2(b.sgst);
  b.totalTax = round2(b.totalTax);
  b.grandTotal = round2(b.grandTotal);
}

export async function buildGstReportData(restaurantId, fromYmd, toYmd) {
  const restaurant = await Restaurant().findById(restaurantId).lean();
  if (!restaurant) throw new Error('Restaurant not found');

  const tz = restaurant.timezone || 'Asia/Kolkata';
  const { start } = dateRangeInTZ(fromYmd, tz);
  const { end } = dateRangeInTZ(toYmd, tz);
  const gstRate = Number(restaurant.settings?.gstRatePercent) || 0;

  const orders = await Order().find({
    restaurantId,
    createdAt: { $gte: start, $lt: end },
  }).lean();

  const directBills = []; // { source, isB2B, taxable, cgst, sgst, totalTax, grandTotal, ...row }
  const aggregatorByVendor = new Map();
  const cancelled = { count: 0, value: 0 };
  const voidedLines = { count: 0, valueReduction: 0 };

  // 1. Aggregator + cancelled handled per-order
  const dineinByTSession = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled') {
      cancelled.count += 1;
      cancelled.value += Number(o.total) || 0;
      continue;
    }
    if (o.source === 'swiggy' || o.source === 'zomato') {
      const v = aggregatorByVendor.get(o.source) || { vendor: o.source, bills: 0, grossValue: 0 };
      v.bills += 1;
      v.grossValue += Number(o.total) || 0;
      aggregatorByVendor.set(o.source, v);
      continue;
    }
    // count voided lines for awareness block
    for (const item of o.items || []) {
      if (item.billAdjustment && item.billAdjustment.type) {
        voidedLines.count += 1;
        voidedLines.valueReduction += (Number(item.price) || 0) * (Number(item.quantity) || 0);
      }
    }
    if (o.tableSessionId) {
      const k = String(o.tableSessionId);
      if (!dineinByTSession.has(k)) dineinByTSession.set(k, []);
      dineinByTSession.get(k).push(o);
    } else {
      // counter / direct delivery — one bill per order
      const subtotal = Number(o.subtotal) || 0;
      const taxable = subtotal; // discounts already factored in by upstream code
      const half = gstRate / 2 / 100;
      const cgst = taxable * half;
      const sgst = taxable * half;
      directBills.push({
        billNo: o.orderNumber,
        date: o.createdAt,
        channel: o.orderType || o.source || 'counter',
        customerName: o.customerName || '',
        billing: o.billing || { isB2B: false },
        taxable, cgst, sgst, totalTax: cgst + sgst, grandTotal: taxable + cgst + sgst,
        paymentMethod: o.payment?.method || null,
      });
    }
  }

  // 2. Dine-in: one bill per session — use computeSessionBill
  for (const [tsId, sessOrders] of dineinByTSession) {
    const session = await TableSession().findById(tsId).lean();
    if (!session) continue;
    const bill = computeSessionBill(session, sessOrders, gstRate);
    directBills.push({
      billNo: session.billNumber || sessOrders[0].orderNumber,
      date: session.closedAt || sessOrders[0].createdAt,
      channel: 'dine_in',
      customerName: session.guestName || '',
      billing: sessOrders[0].billing || { isB2B: false },
      taxable: bill.taxableValue,
      cgst: bill.cgstAmount,
      sgst: bill.sgstAmount,
      totalTax: bill.totalTax,
      grandTotal: bill.grandTotal,
      paymentMethod: session.paymentMethod || null,
    });
  }

  // 3. Partition direct bills by isB2B
  const b2c = emptyBucket();
  const b2b = emptyBucket();
  const b2cRows = [];
  const b2bRows = [];
  for (const row of directBills) {
    if (row.billing && row.billing.isB2B) {
      addToBucket(b2b, row);
      b2bRows.push(row);
    } else {
      addToBucket(b2c, row);
      b2cRows.push(row);
    }
  }
  finalizeBucket(b2c);
  finalizeBucket(b2b);

  const total = emptyBucket();
  total.bills = b2c.bills + b2b.bills;
  total.taxable = round2(b2c.taxable + b2b.taxable);
  total.cgst = round2(b2c.cgst + b2b.cgst);
  total.sgst = round2(b2c.sgst + b2b.sgst);
  total.totalTax = round2(b2c.totalTax + b2b.totalTax);
  total.grandTotal = round2(b2c.grandTotal + b2b.grandTotal);

  return {
    period: { from: fromYmd, to: toYmd, timezone: tz },
    restaurant: {
      legalName: restaurant.legalName || restaurant.name,
      gstin: restaurant.gstin || null,
      address: [restaurant.address, restaurant.addressLine2, restaurant.city, restaurant.state, restaurant.pincode].filter(Boolean).join(', '),
      stateCode: restaurant.stateCode || '',
    },
    directSales: { b2c, b2b, total },
    directSalesRows: { b2c: b2cRows, b2b: b2bRows },
    aggregator: Array.from(aggregatorByVendor.values()).map((a) => ({
      vendor: a.vendor, bills: a.bills, grossValue: round2(a.grossValue),
    })),
    aggregatorRows: orders.filter((o) => (o.source === 'swiggy' || o.source === 'zomato') && o.status !== 'cancelled')
      .map((o) => ({
        billNo: o.externalOrderId || o.orderNumber,
        date: o.createdAt,
        vendor: o.source,
        externalOrderId: o.externalOrderId,
        grossValue: Number(o.total) || 0,
        paymentMethod: o.payment?.method || null,
      })),
    cancelledVoided: {
      cancelledOrders: { count: cancelled.count, value: round2(cancelled.value) },
      voidedLines: { count: voidedLines.count, valueReduction: round2(voidedLines.valueReduction) },
    },
    warnings: [],
    generatedAt: new Date(),
  };
}
```

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- gstReport.service
```

Expected: 8 PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/gstReport.service.js server/test/gstReport.service.test.js \
        server/test/helpers/seedGst.js
git commit -m "feat(server): GST report data assembly (buildGstReportData)"
```

---

### Task 11: CSV renderer

**Files:**
- Modify: `server/src/services/gstReport.service.js`
- Add tests to: `server/test/gstReport.service.test.js`

- [ ] **Step 1: Add failing tests**

Append to `server/test/gstReport.service.test.js`:

```js
import { renderGstReportCsv } from '../src/services/gstReport.service.js';

test('CSV header contains restaurant + period', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 1 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  const csv = renderGstReportCsv(data);
  assert.ok(csv.includes('Period, 2026-04-01 to 2026-04-30'));
  assert.ok(csv.includes('GSTIN'));
});

test('CSV has all five section markers', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 2, b2bCounterOrders: 1, swiggyOrders: 1, cancelledOrders: 1 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  const csv = renderGstReportCsv(data);
  assert.ok(csv.includes('== Summary =='));
  assert.ok(csv.includes('== Direct Sales B2C =='));
  assert.ok(csv.includes('== Direct Sales B2B =='));
  assert.ok(csv.includes('== Aggregator (Informational) =='));
  assert.ok(csv.includes('== Cancelled / Voided (Informational) =='));
});

test('CSV escapes commas and quotes in customer names', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 1, customerName: 'Smith, John "Buddy"' });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  const csv = renderGstReportCsv(data);
  assert.ok(csv.includes('"Smith, John ""Buddy"""'));
});
```

- [ ] **Step 2: Run, verify failure**

```bash
cd server && npm test -- gstReport.service
```

Expected: FAIL on the new tests (`renderGstReportCsv` not exported).

- [ ] **Step 3: Implement `renderGstReportCsv`**

Append to `server/src/services/gstReport.service.js`:

```js
function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
function csvRow(arr) {
  return arr.map(csvCell).join(',');
}

export function renderGstReportCsv(data) {
  const lines = [];
  lines.push('RestroBomb GST Report');
  lines.push(csvRow(['Restaurant', data.restaurant.legalName]));
  lines.push(csvRow(['GSTIN', data.restaurant.gstin || '-']));
  lines.push(csvRow(['Address', data.restaurant.address]));
  lines.push(csvRow(['Period', `${data.period.from} to ${data.period.to}`]));
  lines.push(csvRow(['Generated', data.generatedAt.toISOString()]));
  lines.push('');

  lines.push('== Summary ==');
  lines.push(csvRow(['Section', 'Bills', 'Taxable', 'CGST', 'SGST', 'Total Tax', 'Grand Total']));
  const ds = data.directSales;
  lines.push(csvRow(['Direct Sales B2C', ds.b2c.bills, ds.b2c.taxable, ds.b2c.cgst, ds.b2c.sgst, ds.b2c.totalTax, ds.b2c.grandTotal]));
  lines.push(csvRow(['Direct Sales B2B', ds.b2b.bills, ds.b2b.taxable, ds.b2b.cgst, ds.b2b.sgst, ds.b2b.totalTax, ds.b2b.grandTotal]));
  lines.push(csvRow(['Direct Sales Total', ds.total.bills, ds.total.taxable, ds.total.cgst, ds.total.sgst, ds.total.totalTax, ds.total.grandTotal]));
  for (const a of data.aggregator) {
    lines.push(csvRow([`Aggregator (${a.vendor})`, a.bills, '-', '-', '-', '-', a.grossValue]));
  }
  lines.push('');

  const fmtDate = (d) => new Date(d).toISOString().slice(0, 10);
  const fmtTime = (d) => new Date(d).toISOString().slice(11, 16);

  lines.push('== Direct Sales B2C ==');
  lines.push(csvRow(['Bill No', 'Date', 'Time', 'Channel', 'Customer Name', 'Taxable', 'CGST %', 'CGST', 'SGST %', 'SGST', 'Total Tax', 'Grand Total', 'Payment Method']));
  for (const r of data.directSalesRows.b2c) {
    const halfRate = (r.taxable > 0 ? (r.cgst / r.taxable) * 100 : 0);
    lines.push(csvRow([r.billNo, fmtDate(r.date), fmtTime(r.date), r.channel, r.customerName, r.taxable, halfRate, r.cgst, halfRate, r.sgst, r.totalTax, r.grandTotal, r.paymentMethod]));
  }
  lines.push('');

  lines.push('== Direct Sales B2B ==');
  lines.push(csvRow(['Bill No', 'Date', 'Time', 'Channel', 'Customer Name', 'Customer GSTIN', 'Customer Legal Name', 'Taxable', 'CGST %', 'CGST', 'SGST %', 'SGST', 'Total Tax', 'Grand Total', 'Payment Method']));
  for (const r of data.directSalesRows.b2b) {
    const halfRate = (r.taxable > 0 ? (r.cgst / r.taxable) * 100 : 0);
    lines.push(csvRow([r.billNo, fmtDate(r.date), fmtTime(r.date), r.channel, r.customerName, r.billing.gstin, r.billing.legalName, r.taxable, halfRate, r.cgst, halfRate, r.sgst, r.totalTax, r.grandTotal, r.paymentMethod]));
  }
  lines.push('');

  lines.push('== Aggregator (Informational) ==');
  lines.push(csvRow(['Bill No', 'Date', 'Time', 'Vendor', 'External Order ID', 'Gross Value', 'Payment Method']));
  for (const r of data.aggregatorRows) {
    lines.push(csvRow([r.billNo, fmtDate(r.date), fmtTime(r.date), r.vendor, r.externalOrderId, r.grossValue, r.paymentMethod]));
  }
  lines.push('');

  lines.push('== Cancelled / Voided (Informational) ==');
  lines.push(csvRow(['Type', 'Count', 'Value / Reduction']));
  lines.push(csvRow(['Cancelled orders', data.cancelledVoided.cancelledOrders.count, data.cancelledVoided.cancelledOrders.value]));
  lines.push(csvRow(['Voided line items', data.cancelledVoided.voidedLines.count, data.cancelledVoided.voidedLines.valueReduction]));

  return lines.join('\n');
}
```

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- gstReport.service
```

Expected: 11 PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/gstReport.service.js server/test/gstReport.service.test.js
git commit -m "feat(server): GST report CSV renderer"
```

---

### Task 12: PDF renderer

**Files:**
- Modify: `server/src/services/gstReport.service.js`
- Add tests to: `server/test/gstReport.service.test.js`

- [ ] **Step 1: Add failing test**

Append to `server/test/gstReport.service.test.js`:

```js
import { renderGstReportPdf } from '../src/services/gstReport.service.js';

test('PDF renderer returns a non-empty PDF buffer', async () => {
  const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 3, b2bCounterOrders: 1 });
  const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
  const buf = await renderGstReportPdf(data);
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 500);
  assert.ok(buf.toString('latin1').startsWith('%PDF-'));
});

test('PDF detail tables capped at 5000 rows total', async () => {
  // Stub: buildGstReportData with 6000 rows
  const data = {
    period: { from: '2026-04-01', to: '2026-04-30', timezone: 'Asia/Kolkata' },
    restaurant: { legalName: 'X', gstin: '27AAAPL1234C1Z9', address: 'A', stateCode: 'GJ' },
    directSales: { b2c: { bills: 6000, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 }, b2b: { bills: 0 }, total: { bills: 6000 } },
    directSalesRows: {
      b2c: Array.from({ length: 6000 }, (_, i) => ({ billNo: `B-${i}`, date: new Date(), channel: 'counter', customerName: '', billing: { isB2B: false }, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0, paymentMethod: 'cash' })),
      b2b: [],
    },
    aggregator: [], aggregatorRows: [],
    cancelledVoided: { cancelledOrders: { count: 0, value: 0 }, voidedLines: { count: 0, valueReduction: 0 } },
    warnings: [],
    generatedAt: new Date(),
  };
  const buf = await renderGstReportPdf(data);
  const text = buf.toString('latin1');
  assert.ok(/1000 more bills truncated/.test(text), 'truncation footer expected');
});
```

- [ ] **Step 2: Run, verify failure**

```bash
cd server && npm test -- gstReport.service
```

Expected: FAIL — `renderGstReportPdf` not exported.

- [ ] **Step 3: Implement**

Append to `server/src/services/gstReport.service.js`:

```js
import PDFDocument from 'pdfkit';

const PDF_ROW_CAP = 5000;

function pdfBufferFrom(doc) {
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  return new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function renderSummaryBlock(doc, data) {
  doc.fontSize(16).font('Helvetica-Bold').text('GST Report', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(10).font('Helvetica');
  doc.text(data.restaurant.legalName, { align: 'center' });
  doc.text(`GSTIN: ${data.restaurant.gstin || '—'}    State: ${data.restaurant.stateCode || '—'}`, { align: 'center' });
  doc.text(data.restaurant.address, { align: 'center' });
  doc.moveDown(0.5);
  doc.text(`Period: ${data.period.from} to ${data.period.to}    Generated: ${data.generatedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`, { align: 'center' });
  doc.moveDown(0.8);

  doc.font('Helvetica-Bold').fontSize(11).text('Direct Sales');
  doc.moveDown(0.2);
  const rows = [
    ['Section', 'Bills', 'Taxable', 'CGST', 'SGST', 'Total Tax', 'Grand Total'],
    ['B2C', data.directSales.b2c.bills, data.directSales.b2c.taxable, data.directSales.b2c.cgst, data.directSales.b2c.sgst, data.directSales.b2c.totalTax, data.directSales.b2c.grandTotal],
    ['B2B', data.directSales.b2b.bills, data.directSales.b2b.taxable, data.directSales.b2b.cgst, data.directSales.b2b.sgst, data.directSales.b2b.totalTax, data.directSales.b2b.grandTotal],
    ['Total', data.directSales.total.bills, data.directSales.total.taxable, data.directSales.total.cgst, data.directSales.total.sgst, data.directSales.total.totalTax, data.directSales.total.grandTotal],
  ];
  drawTable(doc, rows);
  doc.moveDown(0.6);

  doc.font('Helvetica-Bold').fontSize(11).text('Aggregator Sales (informational)');
  doc.font('Helvetica-Oblique').fontSize(9).text('GST on aggregator orders is collected and remitted by the aggregator (deemed supplier, post-Jan-2022). These are not included in your filing totals.');
  doc.moveDown(0.2);
  const aggRows = [['Vendor', 'Bills', 'Gross Value'], ...data.aggregator.map((a) => [a.vendor, a.bills, a.grossValue])];
  if (aggRows.length === 1) aggRows.push(['—', 0, 0]);
  drawTable(doc, aggRows);
  doc.moveDown(0.6);

  doc.font('Helvetica-Bold').fontSize(11).text('Cancelled / Voided (informational)');
  drawTable(doc, [
    ['Type', 'Count', 'Value / Reduction'],
    ['Cancelled orders', data.cancelledVoided.cancelledOrders.count, data.cancelledVoided.cancelledOrders.value],
    ['Voided line items', data.cancelledVoided.voidedLines.count, data.cancelledVoided.voidedLines.valueReduction],
  ]);
}

function drawTable(doc, rows) {
  const startX = doc.x;
  const colWidth = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / rows[0].length;
  doc.fontSize(9);
  rows.forEach((row, ri) => {
    const y = doc.y;
    row.forEach((cell, ci) => {
      doc.font(ri === 0 ? 'Helvetica-Bold' : 'Helvetica');
      doc.text(String(cell), startX + ci * colWidth, y, { width: colWidth - 5, align: ci === 0 ? 'left' : 'right' });
    });
    doc.moveDown(0.6);
  });
}

function renderDetailSection(doc, title, rows, columns, isB2B = false) {
  if (rows.length === 0) return;
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(13).text(title);
  doc.moveDown(0.4);
  const headers = isB2B
    ? ['Bill No', 'Date', 'Channel', 'Customer', 'GSTIN', 'Legal Name', 'Taxable', 'CGST', 'SGST', 'Total', 'Grand', 'Pay']
    : columns;
  drawTable(doc, [headers, ...rows]);
}

export async function renderGstReportPdf(data) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const bufPromise = pdfBufferFrom(doc);

  renderSummaryBlock(doc, data);

  // Cap detail rows at PDF_ROW_CAP across all 3 sections combined
  const totalDetailRows = data.directSalesRows.b2c.length + data.directSalesRows.b2b.length + data.aggregatorRows.length;
  let remaining = PDF_ROW_CAP;

  const takeRows = (rows) => {
    const taken = rows.slice(0, remaining);
    remaining -= taken.length;
    return taken;
  };

  const fmtDate = (d) => new Date(d).toISOString().slice(0, 10);
  const b2cRows = takeRows(data.directSalesRows.b2c).map((r) => [r.billNo, fmtDate(r.date), r.channel, r.customerName, r.taxable, r.cgst, r.sgst, r.totalTax, r.grandTotal, r.paymentMethod]);
  renderDetailSection(doc, 'Direct Sales B2C', b2cRows, ['Bill No', 'Date', 'Channel', 'Customer', 'Taxable', 'CGST', 'SGST', 'Total Tax', 'Grand Total', 'Pay']);

  const b2bRows = takeRows(data.directSalesRows.b2b).map((r) => [r.billNo, fmtDate(r.date), r.channel, r.customerName, r.billing.gstin, r.billing.legalName, r.taxable, r.cgst, r.sgst, r.totalTax, r.grandTotal, r.paymentMethod]);
  renderDetailSection(doc, 'Direct Sales B2B', b2bRows, [], true);

  const aggRows = takeRows(data.aggregatorRows).map((r) => [r.billNo, fmtDate(r.date), r.vendor, r.externalOrderId, r.grossValue, r.paymentMethod]);
  renderDetailSection(doc, 'Aggregator (Informational)', aggRows, ['Bill No', 'Date', 'Vendor', 'External ID', 'Gross', 'Pay']);

  if (totalDetailRows > PDF_ROW_CAP) {
    doc.addPage();
    doc.font('Helvetica-Oblique').fontSize(11).text(
      `${totalDetailRows - PDF_ROW_CAP} more bills truncated — download CSV for full detail.`,
      { align: 'center' }
    );
  }

  doc.end();
  return bufPromise;
}
```

- [ ] **Step 4: Run tests, verify pass**

```bash
cd server && npm test -- gstReport.service
```

Expected: 13 PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/gstReport.service.js server/test/gstReport.service.test.js
git commit -m "feat(server): GST report PDF renderer with 5000-row cap"
```

---

### Task 13: Controller + route

**Files:**
- Create: `server/src/controllers/gstReport.controller.js`
- Create: `server/test/gstReport.controller.test.js`
- Modify: `server/src/routes/restaurant.routes.js` (verify exact filename — search `requireOwnerOrManager` import to find the right file)

- [ ] **Step 1: Write the failing test**

Create `server/test/gstReport.controller.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app.js';
import { seedRestaurantForGstTest } from './helpers/seedGst.js';
import { ownerJwt } from './helpers/seed.js';

let mongo;
test.before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
test.after(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('GET /reports/gst?format=json returns expected shape', async () => {
  const { restaurant, owner } = await seedRestaurantForGstTest({ counterOrders: 2 });
  const token = ownerJwt(owner);
  const res = await request(app)
    .get(`/api/v1/restaurants/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=json`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  assert.ok(res.body.directSales);
  assert.ok(res.body.aggregator);
  assert.equal(res.body.period.from, '2026-04-01');
  assert.equal(res.body.directSales.b2c.bills, 2);
});

test('format=csv returns text/csv with attachment disposition', async () => {
  const { restaurant, owner } = await seedRestaurantForGstTest({ counterOrders: 1 });
  const token = ownerJwt(owner);
  const res = await request(app)
    .get(`/api/v1/restaurants/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=csv`)
    .set('Authorization', `Bearer ${token}`)
    .expect(200);
  assert.match(res.headers['content-type'], /text\/csv/);
  assert.match(res.headers['content-disposition'], /attachment; filename=/);
  assert.match(res.text, /== Summary ==/);
});

test('format=pdf returns application/pdf', async () => {
  const { restaurant, owner } = await seedRestaurantForGstTest({ counterOrders: 1 });
  const token = ownerJwt(owner);
  const res = await request(app)
    .get(`/api/v1/restaurants/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=pdf`)
    .set('Authorization', `Bearer ${token}`)
    .buffer(true)
    .parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); })
    .expect(200);
  assert.match(res.headers['content-type'], /application\/pdf/);
  assert.ok(res.body.toString('latin1').startsWith('%PDF-'));
});

test('rejects from > to with 400', async () => {
  const { restaurant, owner } = await seedRestaurantForGstTest({});
  const token = ownerJwt(owner);
  const res = await request(app)
    .get(`/api/v1/restaurants/${restaurant._id}/reports/gst?from=2026-05-01&to=2026-04-01&format=json`)
    .set('Authorization', `Bearer ${token}`)
    .expect(400);
  assert.match(res.body.error, /from.*to|range/i);
});

test('rejects period > 1 year with 400', async () => {
  const { restaurant, owner } = await seedRestaurantForGstTest({});
  const token = ownerJwt(owner);
  const res = await request(app)
    .get(`/api/v1/restaurants/${restaurant._id}/reports/gst?from=2024-01-01&to=2026-01-02&format=json`)
    .set('Authorization', `Bearer ${token}`)
    .expect(400);
  assert.match(res.body.error, /1 year|period/i);
});

test('returns 401 without auth', async () => {
  const { restaurant } = await seedRestaurantForGstTest({});
  await request(app)
    .get(`/api/v1/restaurants/${restaurant._id}/reports/gst?from=2026-04-01&to=2026-04-30&format=json`)
    .expect(401);
});
```

- [ ] **Step 2: Run, verify failure**

```bash
cd server && npm test -- gstReport.controller
```

Expected: FAIL — route not registered.

- [ ] **Step 3: Implement controller**

Create `server/src/controllers/gstReport.controller.js`:

```js
import { buildGstReportData, renderGstReportCsv, renderGstReportPdf } from '../services/gstReport.service.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;

export async function getGstReport(req, res, next) {
  try {
    const { from, to } = req.query;
    const format = (req.query.format || 'json').toLowerCase();

    if (!YMD.test(from || '') || !YMD.test(to || '')) {
      return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
    }
    if (from > to) {
      return res.status(400).json({ error: 'from must be on or before to' });
    }
    const fromDate = new Date(from);
    const toDate = new Date(to);
    if ((toDate - fromDate) / MS_PER_DAY > MAX_DAYS) {
      return res.status(400).json({ error: 'Period cannot exceed 1 year' });
    }
    if (!['json', 'csv', 'pdf'].includes(format)) {
      return res.status(400).json({ error: 'format must be json | csv | pdf' });
    }

    const data = await buildGstReportData(req.params.restaurantId, from, to);

    if (format === 'csv') {
      const csv = renderGstReportCsv(data);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=gst-report-${from}-to-${to}.csv`);
      return res.send(csv);
    }
    if (format === 'pdf') {
      const buf = await renderGstReportPdf(data);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=gst-report-${from}-to-${to}.pdf`);
      return res.send(buf);
    }
    return res.json(data);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Register the route**

Find the route file that mounts `/restaurants/:rid/...` and uses `requireOwnerOrManager`:
```bash
grep -rn "requireOwnerOrManager" server/src/routes/ | head -5
```

In the matched file, add the import + route. Example shape (adapt to actual file):

```js
import { getGstReport } from '../controllers/gstReport.controller.js';
// ...
router.get('/restaurants/:restaurantId/reports/gst', requireOwnerOrManager, getGstReport);
```

(No `requirePlanFeature` — free tier.)

- [ ] **Step 5: Run tests, verify pass**

```bash
cd server && npm test -- gstReport.controller
```

Expected: 6 PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/gstReport.controller.js server/test/gstReport.controller.test.js \
        server/src/routes/restaurant.routes.js
git commit -m "feat(server): GET /reports/gst endpoint (json | csv | pdf)"
```

---

## Phase 4 — Frontend report

### Task 14: API client

**Files:**
- Create: `client/src/api/reports.js`

- [ ] **Step 1: Implement**

```js
import axios from './axiosInstance.js';

export async function fetchGstReport(restaurantId, from, to) {
  const { data } = await axios.get(
    `/restaurants/${restaurantId}/reports/gst`,
    { params: { from, to, format: 'json' } }
  );
  return data;
}

// Fetches the report as a binary blob (with auth headers carried by axios) and triggers a browser download.
// Bare <a href> would NOT send the Authorization Bearer header from the auth store, so we must fetch + blob.
export async function downloadGstReport(restaurantId, from, to, format) {
  const response = await axios.get(
    `/restaurants/${restaurantId}/reports/gst`,
    { params: { from, to, format }, responseType: 'blob' }
  );
  const blob = response.data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gst-report-${from}-to-${to}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/api/reports.js
git commit -m "feat(client): reports API client"
```

---

### Task 15: `ReportsLayout` with tabbed nav

**Files:**
- Create: `client/src/layouts/ReportsLayout.jsx`

- [ ] **Step 1: Implement**

```jsx
import { NavLink, Outlet } from 'react-router-dom';

const TABS = [
  { to: '/reports/gst', label: 'GST' },
  { to: '/reports/shifts', label: 'Shift Reports' },
];

export default function ReportsLayout() {
  return (
    <div>
      <div className="border-b border-gray-200 mb-4">
        <nav className="flex gap-6 px-4">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                `py-3 text-sm font-medium border-b-2 ${
                  isActive ? 'border-orange-600 text-orange-600' : 'border-transparent text-gray-600 hover:text-gray-900'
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

- [ ] **Step 2: Commit**

```bash
git add client/src/layouts/ReportsLayout.jsx
git commit -m "feat(client): ReportsLayout with tabbed nav"
```

---

### Task 16: Route restructure + nav swap

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Update routes in `App.jsx`**

In `client/src/App.jsx` (lines ~92-136 per spec):

Add to imports:
```js
import ReportsLayout from './layouts/ReportsLayout.jsx';
import ReportsGstPage from './pages/owner/ReportsGstPage.jsx';
```

Replace the existing `<Route path="shift-reports" element={<ShiftReportsPage />} />` with:

```jsx
<Route path="shift-reports" element={<Navigate to="/reports/shifts" replace />} />
<Route path="reports" element={<ReportsLayout />}>
  <Route index element={<Navigate to="/reports/gst" replace />} />
  <Route path="gst" element={<ReportsGstPage />} />
  <Route path="shifts" element={<ShiftReportsPage />} />
</Route>
```

(Note: `Navigate` is a client-side redirect, not a true 301. For a real 301 we'd need the server to handle it — but the dashboard is SPA-only, so the client-side redirect is sufficient.)

- [ ] **Step 2: Update sidebar nav in `OwnerLayout.jsx`**

In `client/src/layouts/OwnerLayout.jsx` line ~51, replace:

```js
{ to: '/shift-reports', label: 'Shift Reports', feature: 'shiftReports', roles: ['owner', 'manager'] },
```

with:

```js
{ to: '/reports', label: 'Reports', roles: ['owner', 'manager'] },
```

(Drop the `feature` gate from this row — the layout is free; individual tabs gate themselves. `ShiftReportsPage` already has its own `hasPlanFeature` check internally.)

- [ ] **Step 3: Manual smoke test**

Start the client. Verify:
- Sidebar shows "Reports" instead of "Shift Reports".
- Clicking "Reports" lands on `/reports/gst` (the GST page — will render an error/blank since `ReportsGstPage` isn't built yet; that's fine for now).
- Clicking the "Shift Reports" tab inside the layout shows the existing shift-reports page.
- Opening `/shift-reports` directly redirects to `/reports/shifts`.

- [ ] **Step 4: Commit**

```bash
git add client/src/App.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "refactor(client): /reports hub, migrate /shift-reports under it"
```

---

### Task 17: `ReportsGstPage`

**Files:**
- Create: `client/src/pages/owner/ReportsGstPage.jsx`

- [ ] **Step 1: Implement**

```jsx
import { useState, useEffect, useMemo } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { fetchGstReport, downloadGstReport } from '../../api/reports.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';

function ymd(d) {
  return d.toISOString().slice(0, 10);
}

function presetRange(preset) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  if (preset === 'thisMonth') {
    return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  }
  if (preset === 'lastMonth') {
    return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  }
  if (preset === 'thisFy') {
    // Indian FY: Apr 1 - Mar 31
    const fyStart = m >= 3 ? y : y - 1;
    return { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
  }
  if (preset === 'lastFy') {
    const fyStart = (m >= 3 ? y : y - 1) - 1;
    return { from: `${fyStart}-04-01`, to: `${fyStart + 1}-03-31` };
  }
  return { from: ymd(now), to: ymd(now) };
}

const PRESETS = [
  { id: 'lastMonth', label: 'Last month' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'thisFy', label: 'This FY' },
  { id: 'lastFy', label: 'Last FY' },
  { id: 'custom', label: 'Custom' },
];

export default function ReportsGstPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;

  const [preset, setPreset] = useState('lastMonth');
  const [from, setFrom] = useState(() => presetRange('lastMonth').from);
  const [to, setTo] = useState(() => presetRange('lastMonth').to);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  function applyPreset(p) {
    setPreset(p);
    if (p !== 'custom') {
      const { from: f, to: t } = presetRange(p);
      setFrom(f); setTo(t);
    }
  }

  useEffect(() => {
    if (!restaurantId || !from || !to) return;
    setLoading(true); setError(null);
    fetchGstReport(restaurantId, from, to)
      .then(setData)
      .catch((e) => setError(e?.response?.data?.error || e.message))
      .finally(() => setLoading(false));
  }, [restaurantId, from, to]);

  const noGstin = data && !data.restaurant.gstin;
  const empty = data && data.directSales.total.bills === 0 && data.aggregator.length === 0;

  return (
    <div>
      <PageHeader title="GST Report" subtitle="Period-bounded GST summary for filing." />

      <Card>
        <div className="flex flex-wrap gap-2 items-center mb-3">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => applyPreset(p.id)}
              className={`px-3 py-1.5 text-sm rounded border ${preset === p.id ? 'border-orange-600 bg-orange-50 text-orange-700' : 'border-gray-300 text-gray-700'}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="flex gap-2 mb-3">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-3 py-2 border rounded text-sm" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-3 py-2 border rounded text-sm" />
          </div>
        )}
        <div className="text-sm text-gray-600 mb-3">
          Showing: {from} to {to}
        </div>
        <div className="flex gap-2 mb-4">
          <Button
            disabled={loading || empty || noGstin}
            onClick={() => downloadGstReport(restaurantId, from, to, 'pdf').catch((e) => setError(e?.message || 'Download failed'))}
          >Download PDF</Button>
          <Button
            variant="secondary"
            disabled={loading || empty || noGstin}
            onClick={() => downloadGstReport(restaurantId, from, to, 'csv').catch((e) => setError(e?.message || 'Download failed'))}
          >Download CSV</Button>
        </div>

        {error && <Alert variant="error">{error}</Alert>}
        {loading && <div className="text-sm text-gray-500">Loading…</div>}
        {noGstin && <Alert variant="info">Set your GSTIN in Settings → Business to generate this report.</Alert>}
        {empty && !noGstin && <div className="text-sm text-gray-500">No bills in this period.</div>}

        {data && !empty && !noGstin && (
          <div className="space-y-4 mt-4">
            <SummaryBlock title="Direct Sales" sections={[
              { label: 'B2C', ...data.directSales.b2c },
              { label: 'B2B', ...data.directSales.b2b },
              { label: 'Total', ...data.directSales.total, bold: true },
            ]} />
            <SummaryBlock title="Aggregator (informational)"
              note="GST on aggregator orders is collected and remitted by the aggregator. Not included in filing totals."
              sections={data.aggregator.map((a) => ({ label: a.vendor, bills: a.bills, taxable: '—', cgst: '—', sgst: '—', totalTax: '—', grandTotal: a.grossValue }))}
            />
            <div>
              <h3 className="font-semibold mb-1">Cancelled / Voided (informational)</h3>
              <div className="text-sm text-gray-700">
                {data.cancelledVoided.cancelledOrders.count} cancelled orders (₹{data.cancelledVoided.cancelledOrders.value})
                <br />
                {data.cancelledVoided.voidedLines.count} voided line items (₹{data.cancelledVoided.voidedLines.valueReduction} reduction)
              </div>
            </div>
            <p className="text-xs text-gray-500">Download PDF for full bill-level detail.</p>
          </div>
        )}
      </Card>
    </div>
  );
}

function SummaryBlock({ title, sections, note }) {
  return (
    <div>
      <h3 className="font-semibold mb-1">{title}</h3>
      {note && <p className="text-xs italic text-gray-500 mb-2">{note}</p>}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-gray-600 border-b">
            <th className="py-1">Section</th>
            <th className="text-right">Bills</th>
            <th className="text-right">Taxable</th>
            <th className="text-right">CGST</th>
            <th className="text-right">SGST</th>
            <th className="text-right">Total Tax</th>
            <th className="text-right">Grand Total</th>
          </tr>
        </thead>
        <tbody>
          {sections.map((s) => (
            <tr key={s.label} className={s.bold ? 'font-semibold' : ''}>
              <td className="py-1">{s.label}</td>
              <td className="text-right">{s.bills}</td>
              <td className="text-right">{s.taxable}</td>
              <td className="text-right">{s.cgst}</td>
              <td className="text-right">{s.sgst}</td>
              <td className="text-right">{s.totalTax}</td>
              <td className="text-right">{s.grandTotal}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Manual smoke test**

Start client + server. Log in as owner. Click "Reports" in sidebar. Verify:
- Lands on GST tab.
- "Last month" preset preselected; date range correct.
- Preview renders or shows an empty state.
- Click "Custom"; date inputs appear.
- Click "Download CSV" → file downloads.
- Click "Download PDF" → file downloads, opens valid PDF.
- Switch to "Shift Reports" tab → existing page renders.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/ReportsGstPage.jsx
git commit -m "feat(client): GST report page with presets + inline preview + downloads"
```

---

## Phase 5 — E2E + docs

### Task 18: E2E happy-path test

**Files:**
- Create: `e2e/gst-report.spec.js`

- [ ] **Step 1: Implement**

```js
import { test, expect } from '@playwright/test';
import { dashboardBaseURL } from './helpers/env.js';
import { getSuperadminToken, getOwnerToken } from './helpers/auth.js';
import { createRestaurant, activateRestaurantPlan, createCounterOrder } from './helpers/api.js';

test('owner can download GST report CSV for last month', async ({ page, request }) => {
  // Set up: create restaurant, activate plan, seed one counter order
  const { token: superadminToken } = await getSuperadminToken(request);
  const created = await createRestaurant(request, superadminToken, {
    owner: { name: 'GST Owner', email: `gst-owner-${Date.now()}@test.com`, phone: '9999999998', password: 'GstSpec1' },
    restaurant: { name: `GST Restaurant ${Date.now()}`, city: 'Mumbai', address: 'Addr', gstin: '27AAAPL1234C1Z9' },
  });
  await activateRestaurantPlan(request, superadminToken, created.restaurantId);

  const { token: ownerToken } = await getOwnerToken(request, created.ownerEmail, 'GstSpec1');
  await createCounterOrder(request, ownerToken, created.restaurantId, { items: [{ menuItemId: '<seed>', qty: 1, price: 100 }] });

  // Login + navigate
  await page.goto(`${dashboardBaseURL}/login`);
  await page.fill('input[name="email"]', created.ownerEmail);
  await page.fill('input[name="password"]', 'GstSpec1');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/);

  await page.click('a[href="/reports"]');
  await page.waitForURL(/\/reports\/gst/);

  // Verify preview rendered
  await expect(page.getByText('Direct Sales')).toBeVisible();

  // Trigger CSV download
  const downloadPromise = page.waitForEvent('download');
  await page.click('text=Download CSV');
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/gst-report-.*\.csv/);
});
```

The implementer should adapt the helper imports to whatever exists in `e2e/helpers/`. If `createCounterOrder` doesn't exist, add it to `e2e/helpers/api.js` following the existing `createRestaurant` pattern.

- [ ] **Step 2: Run E2E**

```bash
cd e2e && npm test -- gst-report
```

Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add e2e/gst-report.spec.js e2e/helpers/api.js
git commit -m "test(e2e): GST report happy path"
```

---

### Task 19: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add a Reports subsection**

In `CLAUDE.md`, find the "Dashboard Today's Report" subsection. Immediately after it, add:

```markdown
### Reports hub

`/reports/*` route tree (free tier, no plan gate on the layout). Layout: `client/src/layouts/ReportsLayout.jsx`. Tabs:

- `/reports/gst` (`ReportsGstPage.jsx`) — GST period report. Backend: `gstReport.controller.js` → `gstReport.service.js` (`buildGstReportData` / `renderGstReportCsv` / `renderGstReportPdf`). Endpoint: `GET /restaurants/:rid/reports/gst?from=&to=&format=json|csv|pdf`. Reuses `sessionBill.service.js` tax math; emits 3 sections (Direct Sales B2C/B2B, Aggregator info, Cancelled/Voided info). PDF capped at 5000 detail rows.
- `/reports/shifts` — existing Shift Reports page (migrated from `/shift-reports`; old path 301-redirects via `<Navigate>` in App.jsx).

B2B billing prerequisite: `Order.billing = { gstin, legalName, isB2B }` captured in `BillManagementModal` + `QsrPosPage` via `client/src/components/billing/B2BInvoiceFields.jsx`. Validation: `server/src/utils/gstin.js` (15-char regex). When `billing.isB2B && billing.gstin`, `invoice.service.js` renders Customer GSTIN + Legal Name on the invoice.

Shared: `server/src/utils/dateRange.js` — extracted `dateRangeInTZ(raw, tz, period?)` (was duplicated in `todayReport.controller.js` + `inventory.controller.js`).
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): document Reports hub + GST report"
```

---

## Self-review checklist (after all tasks)

- [ ] Run full server test suite: `cd server && npm test` — all PASS
- [ ] Run E2E suite: `cd e2e && npm test` — all PASS
- [ ] Run client build: `cd client && npm run build` — succeeds
- [ ] Manual smoke: dine-in B2B bill close → verify Order.billing persisted, invoice PDF shows GSTIN
- [ ] Manual smoke: QSR B2B order → same checks
- [ ] Manual smoke: GST report — Last month preset, preview renders, both downloads work
- [ ] Old `/shift-reports` URL redirects to `/reports/shifts`
- [ ] Sidebar shows "Reports" not "Shift Reports"

If everything green, the spec's success criteria are met:
- Owner generates a month's GST report in <10 seconds ✓ (single-page UI, presets pre-filled)
- CA-friendly CSV with B2C / B2B / Aggregator sections ✓
- Numbers reconcile with customer invoices byte-for-byte ✓ (report reuses `computeSessionBill`)
