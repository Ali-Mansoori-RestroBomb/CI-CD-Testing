# Cash Envelope Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track the cash each outlet moves into its "envelope" at drawer close, record bank deposits out of it, and show the balance on the Cash Register, daily report and chain Cash tab.

**Architecture:** Envelope additions are derived from closed `ShiftReport`s (`counted − retainedFloat`), never stored. Bank deposits are a new `EnvelopeDeposit` collection (void, never delete). One pure function computes the balance; one service reads closes + deposits. Deposits move money from cash-in-hand to cash-in-bank in `computeCashPosition` and are never expenses. Behind `Restaurant.flags.cashEnvelope`.

**Tech Stack:** Node 22 ESM + Express + Mongoose; node:test + mongodb-memory-server; React 18 + Vite + Tailwind; Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-10-07-cash-envelope-design.md`

## Global Constraints

- Flag `Restaurant.flags.cashEnvelope` (default `false`); routes 404 when off; with it off nothing changes anywhere.
- An envelope deposit is NOT an expense or withdrawal: never in P&L, expense totals, GST, drawer close, or `computeCashFlow`.
- Addition per closed shift = `max(0, (paymentSummary.cash.actual ?? paymentSummary.cash.expected) − retainedFloat)` only when `retainedFloat != null` and `closedAt >= settings.cashEnvelope.startedAt`.
- Balance = `openingBalance + Σ additions − Σ live deposits` (deposits with `depositedAt >= startedAt`). Money in paise for comparisons; stored rupees.
- A deposit may not exceed the balance (400 "The envelope only has ₹X"). Start may not change once a live deposit exists (409).
- Outlet routes under `/:restaurantId/expenses/envelope...` (cash module permission).
- `settings.cashEnvelope` is SERVER-MANAGED: `PATCH /restaurants/me` (`patchMe` in `server/src/controllers/restaurant.controller.js`) must DROP any incoming `settings.cashEnvelope` — several settings screens resend the whole `settings` object (e.g. UpsellSection spreads `...restaurant.settings`), which would otherwise overwrite `startedAt`/`openingBalance`/`rev` with a stale copy. Task 1 adds this guard with a test.
- No emoji; inline `<svg>` only; PDFs "Rs.".
- Stage files explicitly; never `git stash`; never push; commit trailer `Co-Authored-By: Claude <your model> <noreply@anthropic.com>`.
- Test DB only (`USE_DEV_DB=1`, `restrobomb_test`, Sip & Kush by exact `_id` `69a9a9afd8c7faa0e4f76bf3`). Never prod.

## Review Focus

1. **A close with no float typed** (`retainedFloat` null) adds nothing (not the whole drawer).
2. **Counted cash missing** (auto-closed drawer) falls back to expected.
3. **Depositing more than the balance** is refused; two deposits racing for the last rupees can't take the envelope negative.
4. **Closes before the start date** are ignored even if they had a float.
5. **Voiding a deposit** puts the money back in the envelope and back in cash-in-hand.

---

### Task 1: Model, flag, settings and the envelope service

**Files:**
- Create: `server/src/models/EnvelopeDeposit.js`, `server/src/services/cashEnvelope/envelope.service.js`, `server/src/services/cashEnvelope/envelope.service.test.js`
- Modify: `server/src/models/Restaurant.js` (flags: `cashEnvelope`; settings: `cashEnvelope { startedAt, openingBalance, rev }`), `server/src/controllers/restaurant.controller.js` (`patchMe`: `delete incoming.cashEnvelope` with a one-line comment why), test in `server/src/controllers/upsellSettings.test.js` style: patchMe with `settings: { cashEnvelope: { openingBalance: 999 } }` leaves the stored value unchanged.

**Interfaces — Produces:**
- `EnvelopeDeposit` model.
- `envelopeAddition(shift) → number` (rupees, ≥0; 0 when retainedFloat null).
- `getEnvelope(restaurantId, { from?, to? }) → { enabled, started, startedAt, openingBalance, balance, additions:[{shiftId, closedAt, amount}], deposits:[{id, amount, depositedAt, note, receiptUrl, recordedBy}] }` — `additions`/`deposits` lists limited to `[from,to)` when given (default last 30 days) but `balance` always all-since-start.
- `createDeposit(restaurantId, { amount, depositedAt, note, receiptUrl, recordedBy }) → doc`; throws `EnvelopeError(status, message)`.
- `voidDeposit(restaurantId, id, { by, byName, reason }) → doc`.
- `startEnvelope(restaurantId, { openingBalance, startedAt }) → settings`.
- `envelopeDepositsTotal(restaurantId, { from, to }) → rupees` (for cash position / daily report).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/cashEnvelope/envelope.service.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, ShiftReport, EnvelopeDeposit, svc;
const D = (s) => new Date(s);

describe('cash envelope service', () => {
  let r;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../../models/Restaurant.js')).default;
    ShiftReport = (await import('../../models/ShiftReport.js')).default;
    EnvelopeDeposit = (await import('../../models/EnvelopeDeposit.js')).default;
    svc = await import('./envelope.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, ShiftReport, EnvelopeDeposit].map((M) => M.deleteMany({})));
    r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { cashEnvelope: true } });
  });
  const close = (closedAt, actual, expected, retainedFloat) => ShiftReport.create({
    restaurantId: r._id, status: 'closed', openedAt: new Date(closedAt.getTime() - 3600e3), closedAt, shiftDate: closedAt,
    retainedFloat, paymentSummary: { cash: { actual, expected } },
  });

  it('addition = counted − float; expected when counted missing; 0 without float', () => {
    assert.equal(svc.envelopeAddition({ retainedFloat: 105, paymentSummary: { cash: { actual: 815, expected: 900 } } }), 710);
    assert.equal(svc.envelopeAddition({ retainedFloat: 100, paymentSummary: { cash: { expected: 400 } } }), 300);
    assert.equal(svc.envelopeAddition({ retainedFloat: null, paymentSummary: { cash: { actual: 815 } } }), 0);
    assert.equal(svc.envelopeAddition({ retainedFloat: 900, paymentSummary: { cash: { actual: 815 } } }), 0);
  });

  it('balance = opening + additions since start − deposits; earlier closes ignored', async () => {
    await close(D('2026-10-01T22:00:00Z'), 1000, 1000, 100); // before start
    await svc.startEnvelope(r._id, { openingBalance: 200, startedAt: D('2026-10-02T00:00:00Z') });
    await close(D('2026-10-02T22:00:00Z'), 815, 815, 105);   // +710
    await close(D('2026-10-03T22:00:00Z'), 300, 300, null);  // +0
    await svc.createDeposit(r._id, { amount: 500, recordedBy: { name: 'M' } });
    const e = await svc.getEnvelope(r._id);
    assert.equal(e.balance, 410);
    assert.equal(e.additions.length >= 1, true);
  });

  it('deposit over balance refused; void restores; start locked after a deposit', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 300, startedAt: D('2026-10-01T00:00:00Z') });
    await assert.rejects(svc.createDeposit(r._id, { amount: 300.01, recordedBy: {} }), (err) => err.status === 400 && /only has/i.test(err.message));
    const d = await svc.createDeposit(r._id, { amount: 300, recordedBy: {} });
    assert.equal((await svc.getEnvelope(r._id)).balance, 0);
    await assert.rejects(svc.startEnvelope(r._id, { openingBalance: 999 }), (err) => err.status === 409);
    await svc.voidDeposit(r._id, String(d._id), { byName: 'O', reason: 'wrong' });
    assert.equal((await svc.getEnvelope(r._id)).balance, 300);
  });

  it('concurrent deposits cannot overdraw', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-10-01T00:00:00Z') });
    const res = await Promise.allSettled([svc.createDeposit(r._id, { amount: 80, recordedBy: {} }), svc.createDeposit(r._id, { amount: 80, recordedBy: {} })]);
    assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
    assert.ok((await svc.getEnvelope(r._id)).balance >= 0);
  });

  it('not started → deposit refused', async () => {
    await assert.rejects(svc.createDeposit(r._id, { amount: 1, recordedBy: {} }), (err) => err.status === 400 && /start/i.test(err.message));
  });
});
```

- [ ] **Step 2: Run** `cd server && node --test src/services/cashEnvelope/envelope.service.test.js` → FAIL (module not found).

- [ ] **Step 3: Implement**

`Restaurant.js` flags (beside `supplierCredit`): `cashEnvelope: { type: Boolean, default: false },`. Settings (beside `businessPage`):

```js
      /** Cash envelope (flags.cashEnvelope): where the count starts. See services/cashEnvelope. */
      cashEnvelope: {
        startedAt: { type: Date, default: null },
        openingBalance: { type: Number, default: 0 },
        /** Bumped on every deposit/void so concurrent deposits serialize (see envelope.service). */
        rev: { type: Number, default: 0 },
      },
```

`server/src/models/EnvelopeDeposit.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Cash taken from an outlet's envelope to the bank. Void, never delete. Only envelope.service writes it. */
const EnvelopeDepositSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    depositedAt: { type: Date, required: true },
    note: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },
    recordedBy: { userId: { type: Schema.Types.ObjectId, default: null }, name: { type: String, default: '' }, role: { type: String, default: '' } },
    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true },
);
EnvelopeDepositSchema.index({ restaurantId: 1, depositedAt: -1 });

export default mongoose.models.EnvelopeDeposit || mongoose.model('EnvelopeDeposit', EnvelopeDepositSchema);
```

`server/src/services/cashEnvelope/envelope.service.js`:

```js
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ShiftReport from '../../models/ShiftReport.js';
import EnvelopeDeposit from '../../models/EnvelopeDeposit.js';

/**
 * Cash envelope: cash moved out of the drawer at close (counted − float kept) waits
 * here until it is deposited at the bank. Additions are DERIVED from closed shifts;
 * deposits are EnvelopeDeposit rows. Spec: docs/superpowers/specs/2026-10-07-cash-envelope-design.md
 * Concurrency: every deposit/void bumps settings.cashEnvelope.rev with a conditional
 * update, so two deposits racing for the last rupees serialize (one gets 409).
 */
export class EnvelopeError extends Error { constructor(status, message) { super(message); this.status = status; } }
const P = (r) => Math.round((Number(r) || 0) * 100);
const R = (p) => Math.round(p) / 100;
const oid = (v) => {
  if (!mongoose.Types.ObjectId.isValid(String(v))) throw new EnvelopeError(400, 'Invalid id');
  return new mongoose.Types.ObjectId(String(v));
};

export function envelopeAddition(shift) {
  if (shift?.retainedFloat == null) return 0;
  const cash = shift.paymentSummary?.cash || {};
  const base = cash.actual != null ? Number(cash.actual) : Number(cash.expected) || 0;
  return R(Math.max(0, P(base) - P(shift.retainedFloat)));
}

async function loadSettings(restaurantId) {
  const r = await Restaurant.findById(oid(restaurantId)).select('flags.cashEnvelope settings.cashEnvelope').lean();
  if (!r) throw new EnvelopeError(404, 'Restaurant not found');
  return { enabled: r.flags?.cashEnvelope === true, s: r.settings?.cashEnvelope || {} };
}

async function balancePaise(restaurantId, s) {
  if (!s.startedAt) return 0;
  const rid = oid(restaurantId);
  const [closes, deps] = await Promise.all([
    ShiftReport.find({ restaurantId: rid, status: 'closed', closedAt: { $gte: s.startedAt }, retainedFloat: { $ne: null } })
      .select('retainedFloat paymentSummary.cash').lean(),
    EnvelopeDeposit.aggregate([
      { $match: { restaurantId: rid, 'voided.isVoided': { $ne: true }, depositedAt: { $gte: new Date(s.startedAt) } } },
      { $group: { _id: null, t: { $sum: '$amount' } } },
    ]),
  ]);
  const added = closes.reduce((sum, c) => sum + P(envelopeAddition(c)), 0);
  return P(s.openingBalance) + added - P(deps[0]?.t || 0);
}

export async function getEnvelope(restaurantId, { from, to } = {}) {
  const { enabled, s } = await loadSettings(restaurantId);
  const rid = oid(restaurantId);
  const lo = from || new Date(Date.now() - 30 * 86400e3);
  const hi = to || new Date(Date.now() + 60e3);
  const startLo = s.startedAt && new Date(s.startedAt) > lo ? new Date(s.startedAt) : lo;
  const [closes, deposits, bal] = await Promise.all([
    s.startedAt ? ShiftReport.find({ restaurantId: rid, status: 'closed', retainedFloat: { $ne: null }, closedAt: { $gte: startLo, $lt: hi } })
      .select('closedAt retainedFloat paymentSummary.cash').sort({ closedAt: -1 }).lean() : [],
    EnvelopeDeposit.find({ restaurantId: rid, depositedAt: { $gte: lo, $lt: hi } }).sort({ depositedAt: -1 }).lean(),
    balancePaise(restaurantId, s),
  ]);
  return {
    enabled,
    started: !!s.startedAt,
    startedAt: s.startedAt || null,
    openingBalance: s.openingBalance || 0,
    balance: R(bal),
    additions: closes.map((c) => ({ shiftId: String(c._id), closedAt: c.closedAt, amount: envelopeAddition(c) })).filter((a) => a.amount > 0),
    deposits: deposits.map((d) => ({
      id: String(d._id), amount: d.amount, depositedAt: d.depositedAt, note: d.note, receiptUrl: d.receiptUrl,
      recordedBy: d.recordedBy?.name || '', voided: !!d.voided?.isVoided,
    })),
  };
}

export async function startEnvelope(restaurantId, { openingBalance, startedAt } = {}) {
  const amt = Number(openingBalance);
  if (!Number.isFinite(amt) || amt < 0 || amt > 10_000_000) throw new EnvelopeError(400, 'Enter how much is in the envelope now');
  const rid = oid(restaurantId);
  if (await EnvelopeDeposit.exists({ restaurantId: rid, 'voided.isVoided': { $ne: true } })) {
    throw new EnvelopeError(409, 'The envelope already has deposits — its starting amount can no longer change');
  }
  const at = startedAt ? new Date(startedAt) : new Date();
  if (Number.isNaN(at.getTime())) throw new EnvelopeError(400, 'Invalid start date');
  await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.cashEnvelope.startedAt': at, 'settings.cashEnvelope.openingBalance': R(P(amt)) }, $inc: { 'settings.cashEnvelope.rev': 1 } });
  return (await loadSettings(restaurantId)).s;
}

export async function createDeposit(restaurantId, { amount, depositedAt, note, receiptUrl, recordedBy } = {}) {
  const amt = R(P(amount));
  if (!(amt > 0)) throw new EnvelopeError(400, 'Amount must be greater than 0');
  const at = depositedAt ? new Date(depositedAt) : new Date();
  if (Number.isNaN(at.getTime())) throw new EnvelopeError(400, 'Invalid date');
  if (at.getTime() > Date.now() + 5 * 60e3) throw new EnvelopeError(400, 'Date cannot be in the future');
  const { s } = await loadSettings(restaurantId);
  if (!s.startedAt) throw new EnvelopeError(400, 'Start the envelope first');
  if (at < new Date(s.startedAt)) throw new EnvelopeError(400, 'Date is before the envelope was started');
  const bal = await balancePaise(restaurantId, s);
  if (P(amt) > bal) throw new EnvelopeError(400, `The envelope only has ₹${R(bal).toLocaleString('en-IN')}`);
  // Serialize: claim the rev we read; a concurrent deposit that bumped it first makes this 409.
  const claimed = await Restaurant.updateOne(
    { _id: oid(restaurantId), 'settings.cashEnvelope.rev': s.rev || 0 },
    { $inc: { 'settings.cashEnvelope.rev': 1 } },
  );
  if (claimed.modifiedCount !== 1) throw new EnvelopeError(409, 'Someone else just changed the envelope — please try again');
  const doc = await EnvelopeDeposit.create({
    restaurantId: oid(restaurantId), amount: amt, depositedAt: at,
    note: String(note || '').slice(0, 500), receiptUrl: String(receiptUrl || ''), recordedBy: recordedBy || {},
  });
  return doc.toObject();
}

export async function voidDeposit(restaurantId, id, { by, byName, reason } = {}) {
  const doc = await EnvelopeDeposit.findOneAndUpdate(
    { _id: oid(id), restaurantId: oid(restaurantId), 'voided.isVoided': { $ne: true } },
    { $set: { voided: { isVoided: true, by: by || null, byName: byName || '', at: new Date(), reason: String(reason || '').slice(0, 500) } } },
    { new: true },
  ).lean();
  if (!doc) throw new EnvelopeError(404, 'Deposit not found or already voided');
  await Restaurant.updateOne({ _id: oid(restaurantId) }, { $inc: { 'settings.cashEnvelope.rev': 1 } });
  return doc;
}

/** Live deposits in [from, to) — for cash position / daily report. Not flag-gated (money already moved). */
export async function envelopeDepositsTotal(restaurantId, { from, to, inclusiveEnd = false } = {}) {
  const match = { restaurantId: oid(restaurantId), 'voided.isVoided': { $ne: true } };
  if (from || to) { match.depositedAt = {}; if (from) match.depositedAt.$gte = from; if (to) match.depositedAt[inclusiveEnd ? '$lte' : '$lt'] = to; }
  const [a] = await EnvelopeDeposit.aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: '$amount' } } }]);
  return R(P(a?.t || 0));
}
```

Note on the concurrency test: both deposits read `rev` 0 → one `updateOne` matches, the other gets 409. A deposit that loses must not have created a row (the claim happens before `create`).

- [ ] **Step 4: Run** the test → PASS (5 tests). `ShiftReport.create` may need more required fields — add them to the fixture.
- [ ] **Step 5: Commit** `git add server/src/models/Restaurant.js server/src/models/EnvelopeDeposit.js server/src/services/cashEnvelope/` → `feat(cash-envelope): model, flag, envelope service`.

---

### Task 2: Outlet routes

**Files:**
- Create: `server/src/controllers/cashEnvelope.controller.js`, `server/src/controllers/cashEnvelope.controller.test.js`
- Modify: `server/src/routes/expenses.routes.js`, `server/src/config/modules.js` (cash module action matches)

**Interfaces — Produces:** `GET /:rid/expenses/envelope?from&to` (YYYY-MM-DD business range, like supplier credit's `businessRange`), `PUT /:rid/expenses/envelope/start` (owner), `POST /:rid/expenses/envelope/deposits` (expense access), `POST /:rid/expenses/envelope/deposits/:id/void` (owner/manager). All `requireCashEnvelope` (404 when `flags.cashEnvelope` off) AFTER auth; registered ABOVE `/:restaurantId/expenses/:id`.

- [ ] **Step 1: Failing test** — controller-level with mongodb-memory-server (copy the harness shape of `supplierCredit.controller.test.js`): GET returns `started:false` initially; PUT start as manager → 403 (route-level) / as owner → ok; POST deposit as cashier → 201 and GET balance falls; over-balance → 400 with message; another outlet's user → 403; void as owner → balance restored; flag off → `requireCashEnvelope` answers 404.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** `cashEnvelope.controller.js` (`assertAccess` like supplierCredit.controller; map `EnvelopeError` → status + `{ error }`; `recordedBy` from req.user; reuse `businessRange` exported from `supplierCredit.controller.js` for `from/to`); `requireCashEnvelope` middleware in `server/src/services/cashEnvelope/flag.js` mirroring `supplierCredit/flag.js`. Routes:

```js
router.get('/:restaurantId/expenses/envelope', requireExpenseAccess, requireCashEnvelope, getEnvelopeHandler);
router.put('/:restaurantId/expenses/envelope/start', requireRestaurantOwner, requireCashEnvelope, startEnvelopeHandler);
router.post('/:restaurantId/expenses/envelope/deposits', requireExpenseAccess, requireCashEnvelope, createDepositHandler);
router.post('/:restaurantId/expenses/envelope/deposits/:id/void', requireOwnerOrManager, requireCashEnvelope, validateObjectId('id'), voidDepositHandler);
```

`modules.js` cash actions: add `['POST', /^\/[^/]+\/expenses\/envelope\/deposits$/]` to `expense` and `['POST', /^\/[^/]+\/expenses\/envelope\/deposits\/[^/]+\/void$/]` to `approve`.
- [ ] **Step 4:** run new test + `node --test src/config/*.test.js` → PASS.
- [ ] **Step 5: Commit** → `feat(cash-envelope): outlet routes`.

---

### Task 3: Cash position and daily report

**Files:** Modify `server/src/services/cashPosition.service.js`, `server/src/controllers/shift.controller.js` (`getDailyReport`); Test: `server/src/services/cashEnvelope/envelopeCash.test.js`.

**Behaviour:**
- `computeCashPosition`: `cashInHand.total −= envelopeDepositsTotal(rid, {})`, `cashInHand.today −= envelopeDepositsTotal(rid, { from: dayStart })`; `cashInBank.total/today +=` the same amounts.
- `getDailyReport` (only when `extendedReport`): `cashBlock.envelopeDeposited = envelopeDepositsTotal(rid, { from, to, inclusiveEnd: true })`; when `flags.cashEnvelope` is on and the envelope is started, `cashBlock.envelopeBalance = (await getEnvelope(rid)).balance` (balance now — after this close if it is closed). Drawer math (`cashInHand` of the drawer block) is NOT changed.
- [ ] **Step 1: Failing test:** with one deposit ₹500 today: cash position hand −500 / bank +500 (all-time and today); `expensesSummary` total unchanged; drawer close `expected` unchanged; daily report (restaurant with `dailyReportBankOut` + `cashEnvelope`) has `cash.envelopeDeposited === 500` and `cash.envelopeBalance` equal to the service balance; flag-off restaurant's daily report has neither key.
- [ ] **Step 2–4:** fail → implement → pass; also run `node --test src/services/cashPosition.test.js src/controllers/currentShift.test.js src/services/drawerClose.service.test.js src/services/supplierCredit/supplierCashOut.test.js`.
- [ ] **Step 5: Commit** → `feat(cash-envelope): deposits move cash in hand to bank; daily report lines`.

---

### Task 4: Chain Cash tab envelope column

**Files:** Modify `server/src/controllers/groupFinance.controller.js` (`buildCashData`: per branch `envelopeBalance` when that branch has `flags.cashEnvelope` and a started envelope, else `null`; `combined.envelopeBalance` = sum of non-null), `client/src/components/group/finance/CashTab.jsx` (column "Envelope", shown only when any branch value is non-null; "—" for null), and the chain CSV export builder (grep `groupReportExport`) — add the column. Tests: server buildCashData with one flag-on branch; client CashTab renders the column only when present.
- [ ] Steps: failing tests → implement → pass → commit `feat(cash-envelope): chain cash envelope column`.

---

### Task 5: Cash Register "Envelope" card and daily report screen/PDF lines

**Files:**
- Create: `client/src/api/cashEnvelope.js`, `client/src/pages/owner/cash-register/EnvelopeCard.jsx`, `client/src/pages/owner/cash-register/__tests__/EnvelopeCard.test.jsx`
- Modify: `client/src/pages/owner/cash-register/CashRegisterPage.jsx` (render `<EnvelopeCard rid={rid} canStart={isOwner} canVoid={owner||manager} />` below the 3-card grid when `restaurant.flags.cashEnvelope`), `DailyReport.jsx` + `dailyReportPdf.js` (lines "Deposited to bank" when `cash.envelopeDeposited > 0`, "Envelope balance" when `cash.envelopeBalance != null`).

API helpers (`r.data`): `getEnvelope(rid, params)`, `startEnvelope(rid, body)`, `createEnvelopeDeposit(rid, body)`, `voidEnvelopeDeposit(rid, id, reason)`.

EnvelopeCard states:
1. Not started (owner): "Start the envelope — how much cash is in it right now?" amount input + Start. Non-owner: "Ask the owner to start the envelope."
2. Started: big balance; "+₹710 from close on 4 Oct" for the latest addition; "Deposit to bank" button → sheet with amount (prefilled with balance), date (≤ today), note, receipt photo (reuse `uploadReceipt` from `client/src/api/expenses.js`, URL from `r.data.url`), Save disabled while uploading; server errors shown inline.
3. Recent list (last 30 days): additions (green "+") and deposits (red "−", "voided" struck through); Void on a live deposit for owner/manager (`window.confirm` + fixed reason, like ExpenseLedger).
Use the `Card` component and `money()` style of `OnlineDrawer.jsx`; inline `<svg>` only.

- [ ] **Step 1: Failing tests:** not-started owner sees Start and calls `startEnvelope`; non-owner sees the ask-owner line; started shows balance and latest addition; deposit sheet prefills balance, sends `{ amount, depositedAt?, note, receiptUrl }`, shows a 400 message inline; void calls `voidEnvelopeDeposit` after confirm; daily report renders both new lines and the PDF section contains them with "Rs.".
- [ ] **Steps 2–4:** fail → implement → `cd client && npx vitest run src/pages/owner/cash-register` pass.
- [ ] **Step 5: Commit** → `feat(cash-envelope): Cash Register envelope card, daily report lines`.

---

### Task 6: Rollout on the test DB and docs

- [ ] `CLAUDE.md`: short "Cash envelope" subsection under Data Model Quick Reference (derived additions; `EnvelopeDeposit` void-never-delete; deposits move cash-in-hand → bank, never expenses; flag `cashEnvelope` needs `dailyReportBankOut`; routes under `/:rid/expenses/envelope`; start locked after first deposit).
- [ ] On `restrobomb_test` only, by exact `_id` `69a9a9afd8c7faa0e4f76bf3` (NOT `set-store-flag.js` — it matches by substring): set `flags.cashEnvelope = true` and `flags.dailyReportBankOut = true` with a small one-off update run with `USE_DEV_DB=1` after a dry run that prints the db name `restrobomb_test`. Delete the one-off script after use.
- [ ] Commit CLAUDE.md → `docs(cash-envelope): CLAUDE.md notes`.
