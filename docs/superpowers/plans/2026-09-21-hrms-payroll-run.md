# HRMS C3 — The Pay Run — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a month of locked attendance into a net figure per person — a `PayRun` the owner computes, approves and pays, a payslip that explains each line, a payout sheet to pay from, and one `Expense` under `Salary / Wages` that makes Labour % true.

**Architecture:** C2's `payrollRules.service.js` is already built and stays pure. C3 is the impure half around it: a loader that reads locked `DailyAttendance`, `StaffEmployment` and the C1 `StaffAdjustment` ledger and calls `computePayLine` per person; a `PayRun` document that freezes the result together with the rules that produced it; and an approval step that writes back to the C1 ledger under the existing per-person lease (`ledgerLock.service.js`). Every endpoint is owner-only, including the reads, because every line carries a wage and the `hr` permission module has exactly one segment.

**Tech Stack:** Node 20+, ES modules (`"type": "module"`), Mongoose, PDFKit (as `invoice.service.js` uses it), `csv-stringify/sync` (as `dataExport.controller.js` uses it), `node:test` + `node:assert/strict` on the server, Vitest + Testing Library on the client. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-09-18-hrms-payroll-run-design.md` (C2 + C3 share it). Programme context: `docs/superpowers/specs/2026-08-18-hrms-payroll-overview.md`. C1: `docs/superpowers/specs/2026-09-02-hrms-pay-adjustments-design.md`.

## Global Constraints

- **The engine is finished and is not edited by this plan.** `server/src/services/payrollRules.service.js` exists, is pure, and exports `computePayLine`, `resolvePayrollRules`, `PAYROLL_RULE_DEFAULTS`, `toPaise`, plus the pipeline functions. C3 calls it; C3 does not reimplement any arithmetic it already does, and does not add a database import to it.
- **Money is rounded with `toPaise`** re-exported from `payrollRules.service.js` (which re-exports `adjustmentBalance.service.js`'s). Never `toFixed`, never a second private rounding helper — that is how two modules that decide the same money start disagreeing.
- **Owner-only, every payroll endpoint, including the GETs.** Gate chain, in this order: `requireOwner` → `requireOutletMatch` → `requireHrFlag` → `requireActivePlan` → `requirePlanFeature('hr')`. `requireOutletMatch` must precede `requireHrFlag`, or the 404-vs-403 split becomes an oracle telling a cross-tenant caller whether another outlet has HRMS.
- **Two gates on the feature, both required:** the `hr` plan feature (Growth+, already in `config/plans.js`) AND `Restaurant.flags.hrms` per outlet. No new flag, no new plan key.
- **Only LOCKED attendance days count.** A draft day is not payroll input. `status: 'locked'` is part of every attendance query in this plan.
- **`rulesSnapshot` is written on every compute and never recomputed after approval.** Opening March's approved run in June must restate nothing.
- **The two `gross` figures must never be added to each other.** `computePayLine().gross` means *everything owed before advance recovery* (base + overtime + incentives − deductions). `PayRun.totals.gross` sits beside `totals.deductions` and means *earnings before deductions*. C3 stores the engine's figure on each line as **`grossBeforeRecovery`** so the names cannot be confused.
- **Every ledger row a run writes carries `payRunId` and `paymentMode: 'payroll'`**, and is attributed to the owner who approved the run (`recordedBy` = that person). No synthetic `system` actor: approving a pay run is a decision a person made.
- **Nothing in C1 is deleted or rewritten.** The ledger is append-only. Recovery is a new `repayment` row; a returned over-recovery is a new row too (see Task 6 for why its `kind` is `advance`).
- **Payout ends at a sheet.** **[DECIDED 2026-09-21]** There is no bank connection and no automated transfer, now or planned, so there are no per-bank file formats to choose between: C3 ships ONE generic payout-sheet CSV the owner uses to pay however they already pay. The spec's `[OPEN]` on HDFC/ICICI/SBI/Axis layouts is closed by not needing an answer. `StaffEmployment` still gains the optional `bankAccountNumber` / `bankIfsc` fields, owner-only, because the sheet is what the owner reads the numbers off.
- **Test runner split matters.** `npm run test:node` runs every `*.test.js` under `server/src` containing the literal `from 'node:test'`; `npm run test:vitest` runs the rest. Every server test file in this plan imports from `node:test`.
- The repo's full `npm test` does not complete — it hangs in `getPublicMenu (customer PWA)`, unrelated to this work. Run the targeted commands each task gives. **Never pipe test output through `tail`**: it buffers until exit and looks exactly like a hang.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/models/PayRun.js` | **Create.** One document per restaurant per calendar month. Lines, totals, blockers, `rulesSnapshot`, lifecycle stamps. Unique on `(restaurantId, period.year, period.month)`. |
| `server/src/models/Restaurant.js` | **Modify.** `settings.payroll` — the ten knobs, defaults mirroring `PAYROLL_RULE_DEFAULTS`. |
| `server/src/models/StaffEmployment.js` | **Modify.** Optional `bankAccountNumber` / `bankIfsc`. |
| `server/src/services/payrollPeriod.service.js` | **Create.** Pure calendar helpers: month bounds, `daysInMonth`, the leave-entitlement window start for each `leaveResetOn` policy. |
| `server/src/services/payrollRun.service.js` | **Create.** The impure loader and assembler: reads employments, locked attendance, prior paid leave and unpaid incentives, calls `computePayLine` per person, returns draft lines + totals + blockers. Also exports the pure `recoveryFor`. |
| `server/src/services/payrollLedger.service.js` | **Create.** The only writer to the C1 ledger from a run. Per person, under `withLedgerLock`: recover the advance, return an over-recovery, stamp consumed incentives. Idempotent on `payRunId`. |
| `server/src/services/payslip.service.js` | **Create.** PDFKit payslip for one line, following `invoice.service.js`'s buffer-collect shape. |
| `server/src/services/payoutSheet.service.js` | **Create.** Pure: run + employments → `{ name, accountNumber, ifsc, amount, reference }` rows. |
| `server/src/controllers/payroll.controller.js` | **Create.** All nine endpoints. |
| `server/src/controllers/attendance.controller.js` | **Modify.** `reopenDay` refuses with 409 inside an approved or paid run. |
| `server/src/controllers/restaurant.controller.js` | **Modify, three lines.** `patchMe` drops `settings.payroll` — that route is owner-or-manager and has no settings whitelist. |
| `server/src/controllers/staffEmployment.controller.js` | **Modify.** Bank fields join the owner-only per-field guard and get validated. |
| `server/src/routes/hr.routes.js` | **Modify.** Nine payroll routes, all on an owner-only gate. |
| `client/src/api/payroll.js` | **Create.** The nine calls plus the two binary downloads. |
| `client/src/pages/owner/hr/PayrollPage.jsx` | **Create.** One page, three states. |
| `client/src/App.jsx`, `client/src/layouts/OwnerLayout.jsx` | **Modify.** Route + owner-only, flag-gated nav entry. |

Tests created alongside: `payRun.test.js` (model), `payrollPeriod.service.test.js`, `payrollRun.service.test.js`, `payrollLedger.service.test.js`, `payrollRules.endpoint.test.js`, `payrollSettingsGuard.test.js`, `payroll.lifecycle.test.js`, `payroll.pay.test.js`, `attendanceReopenCollision.test.js`, `payslip.service.test.js`, `payoutSheet.service.test.js`, `payrollRouteGates.test.js`, `PayrollPage.test.jsx`, plus additions to `hrFlagGate.test.js`, `hrNav.test.jsx` and `staffEmployment.controller.test.js`.

---

## Shared server test fixtures

Tasks 4, 6, 7, 8 and 9 all need a restaurant, a couple of people and a month of locked attendance. **Create this helper in Task 4 and import it from the later tasks** rather than copying the setup four times.

```js
// server/src/services/__tests__/payrollFixtures.js
//
// Not a *.test.js file on purpose: the runner globs `*.test.js`, and a helper
// with no tests in it would report as an empty suite.
import Restaurant from '../../models/Restaurant.js';
import Staff from '../../models/Staff.js';
import StaffEmployment from '../../models/StaffEmployment.js';
import DailyAttendance from '../../models/DailyAttendance.js';
import StaffAdjustment from '../../models/StaffAdjustment.js';
import PayRun from '../../models/PayRun.js';
import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';

/** September 2026: 30 days, the 1st is a Tuesday. */
export const PERIOD = { year: 2026, month: 9 };
export const utc = (d, y = 2026, m = 9) => new Date(Date.UTC(y, m - 1, d));

export async function wipe() {
  await Promise.all([
    Restaurant.deleteMany({}), Staff.deleteMany({}), StaffEmployment.deleteMany({}),
    DailyAttendance.deleteMany({}), StaffAdjustment.deleteMany({}), PayRun.deleteMany({}),
    Expense.deleteMany({}), ExpenseCategory.deleteMany({}),
  ]);
}

export async function seedRestaurant(payroll = {}) {
  const r = await Restaurant.create({
    name: 'Sip & Kush', segment: 'cafe',
    owner: { name: 'Owner', email: `o${Date.now()}${Math.random()}@test.com`, phone: '9999999999', passwordHash: 'hash' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    settings: { payroll },
  });
  return r._id.toString();
}

/** A person with an employment record. `over` overrides the employment. */
export async function seedPerson(restaurantId, name, over = {}) {
  const s = await Staff.create({
    restaurantId, name, phone: `9${Math.floor(Math.random() * 1e9)}`, passwordHash: 'x', role: 'kitchen',
  });
  const emp = await StaffEmployment.create({
    restaurantId, staffId: s._id, designation: 'Cook',
    wageBasis: 'monthly', wageAmount: 30000,
    dutyStart: '09:00', dutyEnd: '18:00', weeklyOff: [], ...over,
  });
  return { staffId: s._id.toString(), staff: s, employment: emp };
}

/**
 * One LOCKED register per date in `days`. `days` is a map of day-of-month to
 * an array of `{ staffId, ...entryOverrides }`.
 */
export async function seedLockedDays(restaurantId, days) {
  for (const [dom, entries] of Object.entries(days)) {
    await DailyAttendance.create({
      restaurantId, date: utc(Number(dom)), status: 'locked', lockedAt: new Date(),
      entries: entries.map((e) => ({
        status: 'present', leaveType: null, leavePaid: null,
        inTime: '09:00', outTime: null, shiftCount: null, lateMinutes: 0, incomplete: false,
        ...e,
      })),
    });
  }
}

/** Every day of September 2026 locked, everyone present, nobody late. */
export async function seedWholeMonth(restaurantId, staffIds, over = {}) {
  const days = {};
  for (let d = 1; d <= 30; d += 1) days[d] = staffIds.map((staffId) => ({ staffId, ...over }));
  await seedLockedDays(restaurantId, days);
}

export const salaryCategory = (restaurantId) => ExpenseCategory.create({
  restaurantId: null, name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour', isDefault: true,
});

export const mockRes = () => ({
  statusCode: 200, body: null, headers: {},
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  setHeader(k, v) { this.headers[k] = v; return this; },
  send(b) { this.body = b; return this; },
  end(b) { this.body = b; return this; },
});
export const next = (err) => { if (err) throw err; };
export const ownerReq = (restaurantId, over = {}) => ({
  params: { restaurantId, ...(over.params || {}) },
  query: over.query || {},
  body: over.body || {},
  user: { id: restaurantId, role: 'owner', restaurantId, name: 'Owner' },
});
```

---

### Task 1: `settings.payroll`, the rules endpoints, and the door `patchMe` leaves open

**Files:**
- Modify: `server/src/models/Restaurant.js` (inside `settings`, beside `hrSelfMarking` at ~line 624)
- Create: `server/src/controllers/payroll.controller.js`
- Modify: `server/src/routes/hr.routes.js`
- Modify: `server/src/controllers/restaurant.controller.js` (`patchMe`, inside the `req.body.settings` block)
- Test: `server/src/controllers/payrollRules.endpoint.test.js`, `server/src/controllers/payrollSettingsGuard.test.js`

**Interfaces:**
- Consumes: `resolvePayrollRules`, `PAYROLL_RULE_DEFAULTS` from `services/payrollRules.service.js`
- Produces: `GET|PUT /:restaurantId/hr/payroll/rules`; controller exports `getRules(req, res, next)`, `putRules(req, res, next)`, and the constant `RULE_LIMITS`

- [ ] **Step 1: Write the failing tests**

```js
// server/src/controllers/payrollRules.endpoint.test.js
//
// The rules are the only settings in this module with their own endpoint, and
// they are owner-only. They are also the input to every figure on a payslip,
// so an unusable value is refused at the door rather than coerced: a silently
// clamped rule is a wrong payslip nobody can trace back to a save.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { PAYROLL_RULE_DEFAULTS } from '../services/payrollRules.service.js';
import * as ctrl from './payroll.controller.js';

let mongo, rid;
const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };
const req = (body = {}, role = 'owner') => ({
  params: { restaurantId: rid }, body, query: {},
  user: { id: rid, role, restaurantId: rid, name: 'Owner' },
});

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true }, flags: { hrms: true },
  });
  rid = r._id.toString();
});

describe('GET /hr/payroll/rules', () => {
  test('a restaurant that has never saved rules reads the defaults', async () => {
    const res = mockRes();
    await ctrl.getRules(req(), res, next);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.rules, { ...PAYROLL_RULE_DEFAULTS });
  });

  test('a stored rule overrides its default and the rest stay', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.latesPerDayCut': 4 } });
    const res = mockRes();
    await ctrl.getRules(req(), res, next);
    assert.equal(res.body.rules.latesPerDayCut, 4);
    assert.equal(res.body.rules.paidLeavePerYear, PAYROLL_RULE_DEFAULTS.paidLeavePerYear);
  });
});

describe('PUT /hr/payroll/rules', () => {
  test('saves the knobs and round-trips them to Mongo', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { latesPerDayCut: 4, absenceDeduction: 'none', monthlyDaysBasis: 'fixed_30' } }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.settings.payroll.latesPerDayCut, 4);
    assert.equal(doc.settings.payroll.absenceDeduction, 'none');
    assert.equal(doc.settings.payroll.monthlyDaysBasis, 'fixed_30');
    // Unmentioned knobs are written at their resolved value, not left absent —
    // `rulesSnapshot` on a run must be a complete set of rules.
    assert.equal(doc.settings.payroll.paidLeavePerYear, PAYROLL_RULE_DEFAULTS.paidLeavePerYear);
  });

  test('a value outside the enum is refused with 400 and nothing is written', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { absenceDeduction: 'half' } }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /absenceDeduction/);
    const doc = await Restaurant.findById(rid).lean();
    assert.equal(doc.settings?.payroll?.absenceDeduction ?? undefined, undefined);
  });

  test('a negative number is refused', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { paidLeavePerYear: -1 } }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // The engine only refuses values BELOW zero. An overtime multiplier of 400
  // or a 900% recovery cap resolve happily and quietly produce a payslip
  // nobody can defend, so the ceilings live here.
  test('an absurd-but-positive value is refused by the ceiling', async () => {
    for (const [key, value] of [
      ['overtimeMultiplier', 40], ['advanceRecoveryMaxPercent', 900],
      ['halfDayThresholdHours', 30], ['paidLeavePerYear', 400], ['lateGraceMinutes', 2000],
    ]) {
      const res = mockRes();
      await ctrl.putRules(req({ rules: { [key]: value } }), res, next);
      assert.equal(res.statusCode, 400, `${key}=${value} must be refused`);
    }
  });

  test('an unknown key is refused rather than stored as a rule nothing reads', async () => {
    const res = mockRes();
    await ctrl.putRules(req({ rules: { pfDeduction: true } }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /pfDeduction/);
  });

  test('a caller pointed at another restaurant is refused', async () => {
    const res = mockRes();
    const foreign = { ...req({ rules: { latesPerDayCut: 4 } }) };
    foreign.user = { ...foreign.user, restaurantId: new mongoose.Types.ObjectId().toString() };
    await ctrl.putRules(foreign, res, next);
    assert.equal(res.statusCode, 403);
  });
});
```

```js
// server/src/controllers/payrollSettingsGuard.test.js
//
// `PATCH /restaurants/me` is owner-OR-MANAGER and its settings block has no
// whitelist: `updates.settings = { ...current.settings, ...incoming }`, so any
// key a caller invents is written. Payroll rules decide what everybody is paid
// and have their own owner-only endpoint; reaching them through this route
// would make that gate decorative.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Cafe', segment: 'cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    settings: { payroll: { latesPerDayCut: 3 } },
  });
  rid = r._id.toString();
});

async function patch(role, body) {
  const req = { user: { restaurantId: rid, id: rid, role }, body };
  const res = {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
  await patchMe(req, res, (e) => { if (e) throw e; });
  return { res, doc: await Restaurant.findById(rid).lean() };
}

describe('settings.payroll cannot be reached through PATCH /restaurants/me', () => {
  test('a manager cannot rewrite the deduction rules', async () => {
    const { res, doc } = await patch('manager', { settings: { payroll: { latesPerDayCut: 99 } } });
    assert.equal(res.statusCode, 200, 'the save itself succeeds; the payroll key is dropped');
    assert.equal(doc.settings.payroll.latesPerDayCut, 3, 'stored rules must be untouched');
  });

  test('not even the owner edits them here — there is one door, and it is /hr/payroll/rules', async () => {
    const { doc } = await patch('owner', { settings: { payroll: { latesPerDayCut: 7 } } });
    assert.equal(doc.settings.payroll.latesPerDayCut, 3);
  });

  test('the rest of a settings save still lands', async () => {
    const { res, doc } = await patch('owner', { settings: { payroll: { latesPerDayCut: 7 }, tableSessionIdleTimeoutMinutes: 45 } });
    assert.equal(res.statusCode, 200);
    assert.equal(doc.settings.tableSessionIdleTimeoutMinutes, 45);
    assert.equal(doc.settings.payroll.latesPerDayCut, 3);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/controllers/payrollRules.endpoint.test.js src/controllers/payrollSettingsGuard.test.js`
Expected: FAIL — `Cannot find module './payroll.controller.js'`, and the guard test writes `latesPerDayCut: 99`.

- [ ] **Step 3: Add `settings.payroll` to the schema**

In `server/src/models/Restaurant.js`, inside `settings`, immediately after the `hrSelfMarking` block:

```js
      /**
       * C2's deduction rules (spec: 2026-09-18-hrms-payroll-run-design.md).
       *
       * A closed set of named knobs, not a rule list and not a condition
       * builder: adding a rule means shipping code, which is the trade taken
       * deliberately — a general DSL is where this feature reliably balloons
       * and no restaurant has asked for one.
       *
       * The defaults MIRROR `PAYROLL_RULE_DEFAULTS` in
       * services/payrollRules.service.js and must stay identical. They are
       * restated rather than imported because that module is pure and must
       * never be reachable from a mongoose file; the guard against drift is
       * payrollRules.endpoint.test.js, which asserts an unsaved restaurant
       * reads exactly the engine's defaults.
       *
       * Owner-only, through GET/PUT /:restaurantId/hr/payroll/rules. NOT
       * through PATCH /restaurants/me, which is owner-or-manager and whose
       * settings block has no whitelist — see the `delete incoming.payroll`
       * in restaurant.controller.js and payrollSettingsGuard.test.js.
       */
      payroll: {
        lateGraceMinutes: { type: Number, default: 10, min: 0, max: 720 },
        latesPerDayCut: { type: Number, default: 3, min: 0, max: 31 },
        absenceDeduction: { type: String, enum: ['full_day', 'none'], default: 'full_day' },
        halfDayThresholdHours: { type: Number, default: 4, min: 0, max: 24 },
        overtimeMultiplier: { type: Number, default: 1.5, min: 0, max: 5 },
        paidLeavePerYear: { type: Number, default: 12, min: 0, max: 365 },
        leaveResetOn: {
          type: String,
          enum: ['financial_year', 'calendar_year', 'joining_anniversary'],
          default: 'financial_year',
        },
        monthlyDaysBasis: { type: String, enum: ['calendar', 'fixed_30'], default: 'calendar' },
        advanceRecoveryMode: { type: String, enum: ['full', 'capped_percent'], default: 'full' },
        advanceRecoveryMaxPercent: { type: Number, default: 50, min: 0, max: 100 },
      },
```

- [ ] **Step 4: Create the controller with the two rules handlers**

```js
// server/src/controllers/payroll.controller.js
import Restaurant from '../models/Restaurant.js';
import { PAYROLL_RULE_DEFAULTS, resolvePayrollRules } from '../services/payrollRules.service.js';

const RULE_KEYS = Object.keys(PAYROLL_RULE_DEFAULTS);

/**
 * Ceilings the ENGINE does not impose.
 *
 * `resolvePayrollRules` refuses a value below zero or outside an enum, which
 * is all a pure module can reasonably assert. It cannot know that an overtime
 * multiplier of 40, or a recovery cap of 900%, is not a policy anybody meant —
 * and both resolve happily, then produce a payslip that cannot be defended.
 * The upper bounds live at the door instead, matching the `min`/`max` on the
 * schema so a value refused here is also a value the schema would refuse.
 */
export const RULE_LIMITS = {
  lateGraceMinutes: 720,
  latesPerDayCut: 31,
  halfDayThresholdHours: 24,
  overtimeMultiplier: 5,
  paidLeavePerYear: 365,
  advanceRecoveryMaxPercent: 100,
};

export function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * The one place an error in this file becomes a status code.
 *
 * `LedgerBusyError` (409) reaches here from Task 6's approval path — the same
 * contention signal C1's controller maps, for the same reason: the caller is
 * being asked to retry a write that is momentarily unsafe, not told the server
 * is broken.
 */
export function respondToError(err, res, next) {
  if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
  if (err.status === 409) return res.status(409).json({ error: err.message });
  if (err.name === 'ValidationError' || err.name === 'CastError') {
    return res.status(400).json({ error: err.message });
  }
  return next(err);
}

/** Stored rules resolved over the defaults, so a caller always sees a complete set. */
export async function getRules(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const r = await Restaurant.findById(restaurantId).select('settings.payroll').lean();
    if (!r) return res.status(404).json({ error: 'No such restaurant' });
    return res.json({ rules: resolvePayrollRules(r.settings?.payroll) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/**
 * Edit the knobs. Touches no existing run: every run carries its own
 * `rulesSnapshot`, so March stays computed under March's rules for ever.
 */
export async function putRules(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const incoming = (req.body?.rules && typeof req.body.rules === 'object' && !Array.isArray(req.body.rules))
      ? req.body.rules
      : null;
    if (!incoming) return res.status(400).json({ error: 'rules must be an object' });

    const unknown = Object.keys(incoming).filter((k) => !RULE_KEYS.includes(k));
    if (unknown.length) {
      return res.status(400).json({ error: `Unknown payroll rule: ${unknown.join(', ')}` });
    }

    const stored = (await Restaurant.findById(restaurantId).select('settings.payroll').lean())?.settings?.payroll;
    if (!stored && !(await Restaurant.exists({ _id: restaurantId }))) {
      return res.status(404).json({ error: 'No such restaurant' });
    }

    let rules;
    try {
      rules = resolvePayrollRules({ ...stored, ...incoming });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    for (const [key, max] of Object.entries(RULE_LIMITS)) {
      if (rules[key] > max) {
        return res.status(400).json({ error: `${key} must be ${max} or less, got ${rules[key]}` });
      }
    }

    // Every knob is written, not only the ones sent: a partially stored rule
    // set is one whose meaning changes when a default changes in code.
    const $set = {};
    for (const key of RULE_KEYS) $set[`settings.payroll.${key}`] = rules[key];
    await Restaurant.updateOne({ _id: restaurantId }, { $set }, { runValidators: true });

    return res.json({ rules });
  } catch (err) {
    return respondToError(err, res, next);
  }
}
```

- [ ] **Step 5: Shut the `patchMe` door**

In `server/src/controllers/restaurant.controller.js`, immediately after `const incoming = { ...req.body.settings };`:

```js
      /**
       * Payroll rules are NOT editable here.
       *
       * This route is owner-or-manager and its settings block has no
       * whitelist — `updates.settings = { ...current.settings, ...incoming }`
       * below writes whatever arrives. `settings.payroll` decides what every
       * member of staff is paid and has its own owner-only endpoint
       * (`PUT /:restaurantId/hr/payroll/rules`), so accepting it here would
       * make that gate decorative. Dropped rather than refused: the settings
       * screen may legitimately echo a whole `settings` object back, and a
       * 403 on an unrelated save would be a bug of its own.
       */
      delete incoming.payroll;
```

- [ ] **Step 6: Mount the two routes**

In `server/src/routes/hr.routes.js`, after the adjustments block:

```js
import * as payroll from '../controllers/payroll.controller.js';
```

```js
/**
 * Payroll (C3). OWNER-ONLY, every route, INCLUDING THE READS.
 *
 * Not the usual `requireOwnerOrManager`: every payroll line carries a wage,
 * and the `hr` permission module declares exactly one segment, so `hr:view`
 * grants every GET in the module — there is no tick a restaurant could clear
 * that hides the wage column from a manager. A route gate is the only place
 * that distinction can be made. Same reasoning that put compensation in
 * `StaffEmployment` instead of `Staff`.
 *
 * `moduleForPath` still resolves these to the `hr` module: it keys off the
 * first path segment after the restaurant id, which is literally `hr`. No
 * config change, and routeCoverage passes unaltered.
 */
router.get('/:restaurantId/hr/payroll/rules', ...gate(...requireOwner), payroll.getRules);
router.put('/:restaurantId/hr/payroll/rules', ...gate(...requireOwner), payroll.putRules);
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/payrollRules.endpoint.test.js src/controllers/payrollSettingsGuard.test.js src/config/routeCoverage.test.js src/routes/hrRouteGates.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/payroll.controller.js \
  server/src/controllers/restaurant.controller.js server/src/routes/hr.routes.js \
  server/src/controllers/payrollRules.endpoint.test.js server/src/controllers/payrollSettingsGuard.test.js
git commit -m "feat(hr): payroll rules on settings.payroll, owner-only, and closed off from patchMe"
```

---

### Task 2: The `PayRun` model

**Files:**
- Create: `server/src/models/PayRun.js`
- Test: `server/src/models/payRun.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: default export `PayRun`; named exports `PAY_RUN_STATUSES = ['draft','approved','paid']`, `PAY_RUN_PAYMENT_MODES = ['cash','upi','card','bank','credit']`, `BLOCKER_REASONS = ['no_wage','no_attendance','partial_attendance','incomplete_attendance','missing_hours']`

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/payRun.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun, { PAY_RUN_STATUSES, PAY_RUN_PAYMENT_MODES, BLOCKER_REASONS } from './PayRun.js';

let mongo;
const rid = () => new mongoose.Types.ObjectId();
const base = (over = {}) => ({
  restaurantId: rid(), period: { year: 2026, month: 9 },
  rulesSnapshot: { latesPerDayCut: 3 }, ...over,
});

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init(); // the unique index must exist before the test relies on it
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await PayRun.deleteMany({}); });

describe('PayRun', () => {
  test('a run starts as a draft', async () => {
    const doc = await PayRun.create(base());
    assert.equal(doc.status, 'draft');
    assert.equal(doc.paidAt, null);
    assert.equal(doc.expenseId, null);
    assert.equal(doc.approval.ledgerApplied, false);
  });

  test('one run per restaurant per month', async () => {
    const restaurantId = rid();
    await PayRun.create(base({ restaurantId }));
    await assert.rejects(
      () => PayRun.create(base({ restaurantId })),
      (err) => err.code === 11000,
    );
  });

  test('the same month for a DIFFERENT restaurant is fine', async () => {
    await PayRun.create(base());
    await PayRun.create(base());
    assert.equal(await PayRun.countDocuments(), 2);
  });

  test('month is 1-12 and year is a real year', async () => {
    await assert.rejects(() => PayRun.create(base({ period: { year: 2026, month: 13 } })));
    await assert.rejects(() => PayRun.create(base({ period: { year: 2026, month: 0 } })));
  });

  test('status, blocker reasons and payment modes are closed sets', async () => {
    assert.deepEqual(PAY_RUN_STATUSES, ['draft', 'approved', 'paid']);
    assert.deepEqual(PAY_RUN_PAYMENT_MODES, ['cash', 'upi', 'card', 'bank', 'credit']);
    assert.deepEqual(BLOCKER_REASONS, [
      'no_wage', 'no_attendance', 'partial_attendance', 'incomplete_attendance', 'missing_hours',
    ]);
    await assert.rejects(() => PayRun.create(base({ status: 'cancelled' })));
    await assert.rejects(() => PayRun.create(base({ blockers: [{ staffId: rid(), reason: 'vibes' }] })));
    await assert.rejects(() => PayRun.create(base({ paymentMode: 'payroll' })));
  });

  test('a line keeps its deduction rows, its consumed ledger ids and both recovery figures', async () => {
    const staffId = rid();
    const adjId = rid();
    const doc = await PayRun.create(base({
      lines: [{
        staffId, name: 'Ramesh', designation: 'Cook', wageBasis: 'monthly', wageAmount: 30000,
        dayCounts: { present: 26, absent: 2, lateDays: 6 },
        hoursWorked: 0, shiftCount: 0,
        earnings: { base: 30000, overtime: 0, incentives: 500 },
        deductions: [{ ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 }, days: 2, amount: 2000 }],
        grossBeforeRecovery: 26500,
        advanceRecovered: 1000, overRecoveryReturned: 0, netPay: 25500,
        adjustmentIds: [adjId],
        payable: true, blockers: [],
      }],
      totals: { gross: 30500, deductions: 2000, incentives: 500, advanceRecovered: 1000, netPay: 25500, headcount: 1 },
    }));
    const line = doc.lines[0];
    assert.equal(line.deductions[0].ruleKey, 'late_to_absence');
    assert.deepEqual(line.deductions[0].basis, { lates: 6, per: 3 });
    assert.equal(String(line.adjustmentIds[0]), String(adjId));
    // The two figures the spec warns must never be summed into each other.
    assert.equal(line.grossBeforeRecovery, 26500);
    assert.equal(doc.totals.gross, 30500);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/models/payRun.test.js`
Expected: FAIL — `Cannot find module './PayRun.js'`.

- [ ] **Step 3: Write the model**

```js
// server/src/models/PayRun.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PAY_RUN_STATUSES = ['draft', 'approved', 'paid'];

/**
 * Mirrors `Expense.paymentMode`, because that is the document this run
 * eventually posts. Deliberately NOT `StaffAdjustment`'s list: `payroll` is
 * how a recovery moves inside the ledger, never how the business paid the
 * wages out.
 */
export const PAY_RUN_PAYMENT_MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

/**
 * Closed vocabulary, matching what `computePayLine` returns. Approval refuses
 * while any line carries one.
 */
export const BLOCKER_REASONS = [
  'no_wage', 'no_attendance', 'partial_attendance', 'incomplete_attendance', 'missing_hours',
];

/** One rule, one count, one amount — never a lump sum. The shape is the whole
 *  reason the rules engine exists: "deductions ₹1,200" starts arguments,
 *  "6 lates → 2 days, ₹1,200" ends them. */
const DeductionSchema = new Schema({
  ruleKey: { type: String, required: true },
  label: { type: String, default: '' },
  basis: { type: Schema.Types.Mixed, default: {} },
  days: { type: Number, default: 0 },
  amount: { type: Number, default: 0 },
}, { _id: false });

const LineSchema = new Schema({
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  /** Copied at compute time. A person renamed in December must not change
   *  what September's payslip says. */
  name: { type: String, default: '' },
  designation: { type: String, default: '' },
  wageBasis: { type: String, default: null },
  wageAmount: { type: Number, default: null },
  dayCounts: { type: Schema.Types.Mixed, default: {} },
  hoursWorked: { type: Number, default: 0 },
  shiftCount: { type: Number, default: 0 },
  earnings: {
    base: { type: Number, default: 0 },
    overtime: { type: Number, default: 0 },
    incentives: { type: Number, default: 0 },
  },
  deductions: { type: [DeductionSchema], default: () => [] },
  /**
   * The ENGINE's `gross`: everything owed before advance recovery — base plus
   * overtime plus incentives, less deductions.
   *
   * Named `grossBeforeRecovery` and not `gross` on purpose. `totals.gross`
   * below means something different (earnings BEFORE deductions), and the two
   * were one rename away from being summed into each other.
   */
  grossBeforeRecovery: { type: Number, default: 0 },
  advanceRecovered: { type: Number, default: 0 },
  overRecoveryReturned: { type: Number, default: 0 },
  netPay: { type: Number, default: 0 },
  /** Every C1 row this line consumed — incentives it paid out, the repayment
   *  it wrote, the over-recovery it returned. The audit trail from a payslip
   *  figure back to the exact ledger rows behind it. */
  adjustmentIds: { type: [Schema.Types.ObjectId], default: () => [] },
  payable: { type: Boolean, default: true },
  blockers: {
    type: [{
      _id: false,
      date: { type: Date, default: null },
      reason: { type: String, enum: BLOCKER_REASONS, required: true },
    }],
    default: () => [],
  },
}, { _id: false });

/**
 * One document per restaurant per calendar month.
 *
 * There is no `cancelled` state and no run history per period: a draft has
 * written nothing and is freely deletable, and once approved a run is
 * permanent because it has moved money in the C1 ledger. A correction is next
 * month's business — the same argument C1 makes for never deleting a row.
 */
const PayRunSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    period: {
      year: { type: Number, required: true, min: 2000, max: 2200 },
      month: { type: Number, required: true, min: 1, max: 12 },
    },
    status: { type: String, enum: PAY_RUN_STATUSES, default: 'draft' },
    /**
     * `settings.payroll` AS IT WAS when this run was computed. LOAD-BEARING:
     * rules live on the restaurant and get edited, so without a frozen copy,
     * opening March's approved run in June restates it under June's rules and
     * the payslip stops matching the money that left the bank.
     */
    rulesSnapshot: { type: Schema.Types.Mixed, required: true },
    lines: { type: [LineSchema], default: () => [] },
    totals: {
      /** Earnings BEFORE deductions — base + overtime + incentives, summed
       *  over every line. Not the engine's `gross`; see `grossBeforeRecovery`. */
      gross: { type: Number, default: 0 },
      deductions: { type: Number, default: 0 },
      incentives: { type: Number, default: 0 },
      advanceRecovered: { type: Number, default: 0 },
      netPay: { type: Number, default: 0 },
      headcount: { type: Number, default: 0 },
    },
    blockers: {
      type: [{
        _id: false,
        date: { type: Date, default: null },
        staffId: { type: Schema.Types.ObjectId, default: null },
        reason: { type: String, enum: BLOCKER_REASONS, required: true },
      }],
      default: () => [],
    },
    approval: {
      status: { type: String, enum: ['pending', 'approved'], default: 'pending' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      /**
       * Not in the spec; it exists because of an ordering the spec does not
       * discuss. The `draft → approved` compare-and-set MUST happen before any
       * ledger row is written — otherwise two concurrent approvals could both
       * write recovery rows before either lost the CAS. That leaves a window
       * where the run is approved and the ledger is not yet consumed, and a
       * crash in it would strand the run for ever. This flag is how the
       * approve endpoint knows to RESUME instead of refusing, and the
       * `payRunId` guard in payrollLedger.service.js is what makes resuming
       * safe: a row this run already wrote is reused, never written twice.
       */
      ledgerApplied: { type: Boolean, default: false },
    },
    paidAt: { type: Date, default: null },
    paymentMode: { type: String, enum: [...PAY_RUN_PAYMENT_MODES, null], default: null },
    expenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    computedAt: { type: Date, default: Date.now },
    computedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

/** One run per month, enforced by the database rather than by a check that can
 *  be raced. `POST /compute` replaces the draft in place on the strength of it. */
PayRunSchema.index({ restaurantId: 1, 'period.year': 1, 'period.month': 1 }, { unique: true });
/** The list screen: newest first, per restaurant. */
PayRunSchema.index({ restaurantId: 1, 'period.year': -1, 'period.month': -1 });

export default mongoose.model('PayRun', PayRunSchema);
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd server && node --test src/models/payRun.test.js`
Expected: PASS — 6 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/PayRun.js server/src/models/payRun.test.js
git commit -m "feat(hr): PayRun model — one run per month, rulesSnapshot frozen, lines itemised"
```

---

### Task 3: `payrollPeriod.service.js` — the calendar, kept pure

**Files:**
- Create: `server/src/services/payrollPeriod.service.js`
- Test: `server/src/services/payrollPeriod.service.test.js`

**Interfaces:**
- Consumes: nothing (pure — no database, no argument-less `new Date()`)
- Produces:
  - `daysInMonth(year, month) → number` (month is 1-12)
  - `monthBounds(year, month) → { from: Date, to: Date }` (UTC-midnight markers, `to` inclusive)
  - `entitlementWindowStart({ rules, period, joinedOn }) → Date` (UTC-midnight marker)
  - `periodLabel({ year, month }) → string` e.g. `'September 2026'`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/payrollPeriod.service.test.js
//
// Pure, so no MongoMemoryServer and no hooks — this suite runs in
// milliseconds. It exists because every one of these boundaries is a place a
// month of somebody's pay can silently go missing.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  daysInMonth, monthBounds, entitlementWindowStart, periodLabel,
} from './payrollPeriod.service.js';

const ymd = (d) => d.toISOString().slice(0, 10);

describe('daysInMonth', () => {
  test('knows the ordinary months', () => {
    assert.equal(daysInMonth(2026, 9), 30);
    assert.equal(daysInMonth(2026, 1), 31);
    assert.equal(daysInMonth(2026, 2), 28);
  });

  test('knows a leap February', () => {
    assert.equal(daysInMonth(2028, 2), 29);
  });

  test('refuses a month it cannot measure rather than returning NaN', () => {
    // NaN here becomes a NaN day rate, then a NaN payslip.
    assert.throws(() => daysInMonth(2026, 0), /month/);
    assert.throws(() => daysInMonth(2026, 13), /month/);
    assert.throws(() => daysInMonth('2026', 9), /year/);
  });
});

describe('monthBounds', () => {
  test('spans the first to the last day, inclusive, at UTC midnight', () => {
    const { from, to } = monthBounds(2026, 9);
    assert.equal(ymd(from), '2026-09-01');
    assert.equal(ymd(to), '2026-09-30');
    assert.equal(from.getUTCHours(), 0);
    assert.equal(to.getUTCHours(), 0);
  });

  test('February 2028 ends on the 29th', () => {
    assert.equal(ymd(monthBounds(2028, 2).to), '2028-02-29');
  });
});

describe('entitlementWindowStart', () => {
  const period = { year: 2026, month: 9 };

  test('financial_year: the 1st of April of the year the period falls in', () => {
    const at = entitlementWindowStart({ rules: { leaveResetOn: 'financial_year' }, period, joinedOn: null });
    assert.equal(ymd(at), '2026-04-01');
  });

  test('financial_year: a March period belongs to the PREVIOUS April', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'financial_year' }, period: { year: 2026, month: 3 }, joinedOn: null,
    });
    assert.equal(ymd(at), '2025-04-01');
  });

  test('calendar_year: the 1st of January', () => {
    const at = entitlementWindowStart({ rules: { leaveResetOn: 'calendar_year' }, period, joinedOn: null });
    assert.equal(ymd(at), '2026-01-01');
  });

  test('joining_anniversary: the most recent anniversary on or before the period start', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' }, period, joinedOn: new Date(Date.UTC(2023, 5, 12)),
    });
    assert.equal(ymd(at), '2026-06-12');
  });

  test('joining_anniversary: an anniversary later in the year falls back to last year', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' }, period, joinedOn: new Date(Date.UTC(2023, 10, 20)),
    });
    assert.equal(ymd(at), '2025-11-20');
  });

  // A joining date is optional on StaffEmployment, and "no anniversary" is not
  // "no entitlement year" — falling through to zero would hand everybody a
  // fresh allowance every month.
  test('joining_anniversary with no joining date uses the financial year', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' }, period, joinedOn: null,
    });
    assert.equal(ymd(at), '2026-04-01');
  });

  test('a 29 February joining date does not vanish in a non-leap year', () => {
    const at = entitlementWindowStart({
      rules: { leaveResetOn: 'joining_anniversary' },
      period: { year: 2026, month: 6 }, joinedOn: new Date(Date.UTC(2024, 1, 29)),
    });
    assert.equal(ymd(at), '2026-02-28');
  });
});

describe('periodLabel', () => {
  test('reads the way an owner would say it', () => {
    assert.equal(periodLabel({ year: 2026, month: 9 }), 'September 2026');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/services/payrollPeriod.service.test.js`
Expected: FAIL — `Cannot find module './payrollPeriod.service.js'`.

- [ ] **Step 3: Write the service**

```js
// server/src/services/payrollPeriod.service.js
/**
 * The calendar a pay run is measured against.
 *
 * PURE — no database, no clock. Same discipline as payrollRules.service.js and
 * adjustmentBalance.service.js: every one of these boundaries decides whether
 * a day of somebody's pay exists, and a boundary that depends on ambient state
 * cannot be reproduced when they dispute it.
 *
 * Dates are UTC-midnight markers for IST business dates, the same convention
 * `DailyAttendance.date` stores and `attendancePrefill.service.js` reads. IST
 * has no DST, so whole-day arithmetic in UTC is exact.
 */

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function assertYearMonth(year, month) {
  if (!Number.isInteger(year) || year < 2000 || year > 2200) {
    throw new Error(`year must be a whole year between 2000 and 2200, got ${year} (${typeof year})`);
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`month must be a whole number from 1 to 12, got ${month} (${typeof month})`);
  }
}

/**
 * Length of the month, 1-12.
 *
 * Throwing beats returning NaN: `daysInMonth` is the divisor for a monthly day
 * rate, and a NaN divisor makes a NaN payslip that `Math.max(0, NaN)` will not
 * clamp. Same call `computePayLine`'s own `assertPeriod` makes.
 */
export function daysInMonth(year, month) {
  assertYearMonth(year, month);
  // Day 0 of the NEXT month is the last day of this one.
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `from` is the 1st, `to` is the last day — both inclusive, both UTC midnight. */
export function monthBounds(year, month) {
  assertYearMonth(year, month);
  return {
    from: new Date(Date.UTC(year, month - 1, 1)),
    to: new Date(Date.UTC(year, month - 1, daysInMonth(year, month))),
  };
}

/**
 * When the current leave-entitlement year began, for counting how much paid
 * leave a person has already used before this period.
 *
 * `joining_anniversary` with no joining date falls back to the financial year.
 * "No anniversary" is not "no entitlement year": returning the epoch would
 * count every leave the person has ever taken, and returning the period start
 * would hand them a fresh allowance every month. The financial year is the
 * same answer the default policy gives, so the fallback is boring rather than
 * surprising.
 */
export function entitlementWindowStart({ rules, period, joinedOn }) {
  const { year, month } = period;
  assertYearMonth(year, month);
  const policy = rules?.leaveResetOn || 'financial_year';

  if (policy === 'calendar_year') return new Date(Date.UTC(year, 0, 1));

  if (policy === 'joining_anniversary' && joinedOn) {
    const j = new Date(joinedOn);
    const jm = j.getUTCMonth();
    const jd = j.getUTCDate();
    const periodStart = Date.UTC(year, month - 1, 1);
    // A 29 February anniversary in a non-leap year rolls back to the 28th
    // rather than forward into March — the anniversary must never land AFTER
    // the period it is supposed to precede.
    const clamp = (y) => {
      const last = new Date(Date.UTC(y, jm + 1, 0)).getUTCDate();
      return new Date(Date.UTC(y, jm, Math.min(jd, last)));
    };
    const thisYear = clamp(year);
    return thisYear.getTime() <= periodStart ? thisYear : clamp(year - 1);
  }

  // financial_year (the default), and the anniversary fallback.
  // The Indian financial year runs 1 April to 31 March.
  return new Date(Date.UTC(month >= 4 ? year : year - 1, 3, 1));
}

/** How an owner says it on a screen or a payslip. */
export function periodLabel({ year, month }) {
  assertYearMonth(year, month);
  return `${MONTHS[month - 1]} ${year}`;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd server && node --test src/services/payrollPeriod.service.test.js`
Expected: PASS — 14 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollPeriod.service.js server/src/services/payrollPeriod.service.test.js
git commit -m "feat(hr): pure payroll calendar — month bounds and the entitlement window"
```

---

### Task 4: `payrollRun.service.js` — load the month and build the draft lines

**Files:**
- Create: `server/src/services/payrollRun.service.js`
- Create: `server/src/services/__tests__/payrollFixtures.js` (the shared fixtures printed above, verbatim)
- Test: `server/src/services/payrollRun.service.test.js`

**Interfaces:**
- Consumes: `computePayLine`, `resolvePayrollRules`, `toPaise` (`payrollRules.service.js`); `computeBalances` (`adjustmentBalance.service.js`); `monthBounds`, `daysInMonth`, `entitlementWindowStart` (`payrollPeriod.service.js`); models `Staff`, `StaffEmployment`, `DailyAttendance`, `StaffAdjustment`, `Restaurant`
- Produces:
  - `recoveryFor({ grossBeforeRecovery, advanceOutstanding, overRecovered, rules }) → { advanceRecovered, overRecoveryReturned, netPay }` — **pure**
  - `loadRules(restaurantId) → Promise<rules>`
  - `buildDraft({ restaurantId, period, rules? }) → Promise<{ rulesSnapshot, lines, totals, blockers }>`, where each line is exactly the `PayRun.lines` shape from Task 2 (including `grossBeforeRecovery`, `advanceRecovered`, `overRecoveryReturned`, `netPay`, `adjustmentIds`, `payable`, `blockers`)

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/payrollRun.service.test.js
//
// The engine is already tested to death, purely. THIS file tests the part that
// cannot be pure: which rows the month is built from. Every bug that has been
// found in this feature so far lived here — a day that should not have counted,
// a window derived from the rows instead of the calendar, a balance read from
// the wrong side of an approval.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import DailyAttendance from '../models/DailyAttendance.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import Restaurant from '../models/Restaurant.js';
import { recoveryFor, buildDraft } from './payrollRun.service.js';
import {
  PERIOD, utc, wipe, seedRestaurant, seedPerson, seedLockedDays, seedWholeMonth,
} from './__tests__/payrollFixtures.js';

let mongo, rid;
before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await wipe(); rid = await seedRestaurant(); });

const lineFor = (draft, staffId) => draft.lines.find((l) => String(l.staffId) === String(staffId));
const reasons = (draft) => draft.blockers.map((b) => b.reason);

describe('recoveryFor (pure)', () => {
  const rules = { advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50 };

  test('full mode recovers everything outstanding, up to the pay itself', () => {
    assert.deepEqual(
      recoveryFor({ grossBeforeRecovery: 20000, advanceOutstanding: 5000, overRecovered: 0, rules }),
      { advanceRecovered: 5000, overRecoveryReturned: 0, netPay: 15000 },
    );
  });

  test('recovery never exceeds the pay, so net never goes below zero', () => {
    const out = recoveryFor({ grossBeforeRecovery: 3000, advanceOutstanding: 9000, overRecovered: 0, rules });
    assert.equal(out.advanceRecovered, 3000);
    assert.equal(out.netPay, 0);
  });

  test('capped_percent recovers at most its share of the pay', () => {
    const out = recoveryFor({
      grossBeforeRecovery: 20000, advanceOutstanding: 18000, overRecovered: 0,
      rules: { advanceRecoveryMode: 'capped_percent', advanceRecoveryMaxPercent: 50 },
    });
    assert.equal(out.advanceRecovered, 10000);
    assert.equal(out.netPay, 10000);
  });

  test('an over-recovery is added back and named, never netted away', () => {
    const out = recoveryFor({ grossBeforeRecovery: 20000, advanceOutstanding: 0, overRecovered: 750, rules });
    assert.equal(out.overRecoveryReturned, 750);
    assert.equal(out.netPay, 20750);
  });

  test('nothing owed, nothing owing', () => {
    const out = recoveryFor({ grossBeforeRecovery: 20000, advanceOutstanding: 0, overRecovered: 0, rules });
    assert.deepEqual(out, { advanceRecovered: 0, overRecoveryReturned: 0, netPay: 20000 });
  });
});

describe('buildDraft — the month', () => {
  test('a full month present on a monthly wage pays the whole wage', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.payable, true);
    assert.deepEqual(line.blockers, []);
    assert.equal(line.earnings.base, 30000);
    assert.equal(line.grossBeforeRecovery, 30000);
    assert.equal(line.netPay, 30000);
    assert.equal(line.name, 'Ramesh');
    assert.equal(line.designation, 'Cook');
    assert.equal(draft.totals.headcount, 1);
    assert.equal(draft.totals.gross, 30000);
    assert.equal(draft.totals.netPay, 30000);
    assert.equal(draft.totals.deductions, 0);
  });

  // The whole point of locking. A draft day is a register somebody is still
  // editing, and paying off it is paying off a number that can still change.
  test('a DRAFT day is not payroll input', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne({ restaurantId: rid, date: utc(10) }, { $set: { status: 'draft' } });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.ok(reasons(draft).includes('partial_attendance'), 'a month missing a locked day is partial');
    assert.equal(lineFor(draft, staffId).payable, false);
  });

  // An empty register produces no deductions, so a monthly salary computes at
  // its FULL amount — a month nobody locked would pay everybody in full and
  // look entirely normal doing it.
  test('a month with no register at all is blocked, not quietly paid in full', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.deepEqual(reasons(draft), ['no_attendance']);
    assert.equal(lineFor(draft, staffId).payable, false);
  });

  test('a mid-month joiner is pro-rated from the calendar, not from the rows', async () => {
    const { staffId } = await seedPerson(rid, 'Late', { joinedOn: utc(15) });
    const days = {};
    for (let d = 15; d <= 30; d += 1) days[d] = [{ staffId }];
    await seedLockedDays(rid, days);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    // 16 employed days of a 30-day month at 30000 -> 1000/day.
    assert.equal(line.earnings.base, 16000);
    assert.equal(line.payable, true, 'sixteen locked days out of sixteen employed is a complete month');
  });

  test('somebody who left before the month is not a line at all', async () => {
    const { staffId: gone } = await seedPerson(rid, 'Gone', { joinedOn: utc(1, 2025, 1), exitedOn: utc(30, 2026, 8) });
    const { staffId: here } = await seedPerson(rid, 'Here');
    await seedWholeMonth(rid, [here]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(draft.lines.length, 1);
    assert.equal(String(draft.lines[0].staffId), String(here));
    assert.equal(lineFor(draft, gone), undefined);
  });

  test('a person with no wage is surfaced, never priced at zero', async () => {
    const { staffId } = await seedPerson(rid, 'Unpriced', { wageBasis: undefined, wageAmount: undefined });
    await seedWholeMonth(rid, [staffId]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const line = lineFor(draft, staffId);
    assert.equal(line.payable, false);
    assert.ok(line.blockers.some((b) => b.reason === 'no_wage'));
    assert.equal(line.grossBeforeRecovery, 0);
    assert.deepEqual(line.deductions, []);
  });

  test('a row project A flagged incomplete blocks the run and names its date', async () => {
    const { staffId } = await seedPerson(rid, 'Hourly', { wageBasis: 'hourly', wageAmount: 100 });
    await seedWholeMonth(rid, [staffId], { inTime: '09:00', outTime: '18:00' });
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(12) },
      { $set: { 'entries.0.incomplete': true } },
    );

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    const flagged = draft.blockers.find((b) => b.reason === 'incomplete_attendance');
    assert.ok(flagged, 'an incomplete row must reach the run as a blocker');
    assert.equal(new Date(flagged.date).toISOString().slice(0, 10), '2026-09-12');
    assert.equal(String(flagged.staffId), String(staffId));
  });
});

describe('buildDraft — the C1 ledger', () => {
  test('an approved, unpaid incentive is added and its row id recorded', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    const inc = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.earnings.incentives, 500);
    assert.equal(line.grossBeforeRecovery, 30500);
    assert.ok(line.adjustmentIds.map(String).includes(String(inc._id)));
  });

  test('a PENDING incentive is a request and is not paid', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'pending' },
    });
    assert.equal(lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId).earnings.incentives, 0);
  });

  test('an incentive already paid is not paid again', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' }, paidAt: new Date(),
    });
    assert.equal(lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId).earnings.incentives, 0);
  });

  test('an outstanding advance is previewed as a recovery and reduces net', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 4000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.advanceRecovered, 4000);
    assert.equal(line.netPay, 26000);
    assert.equal((await buildDraft({ restaurantId: rid, period: PERIOD })).totals.advanceRecovered, 4000);
  });

  test('capped_percent limits what one month can take back', async () => {
    await Restaurant.updateOne({ _id: rid }, {
      $set: { 'settings.payroll.advanceRecoveryMode': 'capped_percent', 'settings.payroll.advanceRecoveryMaxPercent': 25 },
    });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 20000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.advanceRecovered, 7500);
    assert.equal(line.netPay, 22500);
  });

  test('an over-recovery is returned as its own figure', async () => {
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);
    // A voided advance with its repayment left standing — C1's documented
    // route to an over-recovery.
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 2000, paymentMode: 'cash',
      approval: { status: 'approved' }, voided: { isVoided: true, at: new Date(), reason: 'wrong person' },
    });
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'repayment', amount: 800, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.overRecoveryReturned, 800);
    assert.equal(line.advanceRecovered, 0);
    assert.equal(line.netPay, 30800);
  });

  test("another restaurant's ledger and register are invisible", async () => {
    const other = await seedRestaurant();
    const { staffId } = await seedPerson(rid, 'Ramesh');
    const { staffId: theirs } = await seedPerson(other, 'Theirs');
    await seedWholeMonth(rid, [staffId]);
    await seedWholeMonth(other, [theirs]);
    await StaffAdjustment.create({
      restaurantId: other, staffId: theirs, kind: 'advance', amount: 9000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(draft.lines.length, 1);
    assert.equal(draft.totals.advanceRecovered, 0);
  });
});

describe('buildDraft — leave entitlement across the year', () => {
  test('paid leave taken earlier in the entitlement year is already spent', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 2 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');

    // Two paid leaves in August, inside the same financial year.
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 8), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    await DailyAttendance.create({
      restaurantId: rid, date: utc(5, 2026, 8), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    // September: present all month except one leave day, which must now be unpaid.
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.dayCounts.unpaidLeave, 1, 'the allowance was spent in August');
    assert.ok(line.deductions.some((d) => d.ruleKey === 'unpaid_leave'));
  });

  test('leave from BEFORE the entitlement window does not count against it', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 1 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    // March 2026 is the PREVIOUS financial year (which ended 31 March 2026).
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 3), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: null }],
    });
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.dayCounts.paidLeave, 1, 'this financial year had its full allowance');
    assert.equal(line.dayCounts.unpaidLeave, 0);
  });

  test('a manager marking a leave UNPAID never consumes the allowance', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.paidLeavePerYear': 1 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await DailyAttendance.create({
      restaurantId: rid, date: utc(4, 2026, 8), status: 'locked',
      entries: [{ staffId, status: 'leave', leaveType: 'casual', leavePaid: false }],
    });
    await seedWholeMonth(rid, [staffId]);
    await DailyAttendance.updateOne(
      { restaurantId: rid, date: utc(9) },
      { $set: { 'entries.0.status': 'leave', 'entries.0.leaveType': 'casual', 'entries.0.leavePaid': null } },
    );

    const line = lineFor(await buildDraft({ restaurantId: rid, period: PERIOD }), staffId);
    assert.equal(line.dayCounts.paidLeave, 1, 'August was on the person, not on the allowance');
  });
});

describe('buildDraft — the snapshot', () => {
  test('the rules it computed under travel with it, resolved in full', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.latesPerDayCut': 4 } });
    const { staffId } = await seedPerson(rid, 'Ramesh');
    await seedWholeMonth(rid, [staffId]);

    const draft = await buildDraft({ restaurantId: rid, period: PERIOD });
    assert.equal(draft.rulesSnapshot.latesPerDayCut, 4);
    assert.equal(draft.rulesSnapshot.paidLeavePerYear, 12, 'unset knobs are snapshotted at their default');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/services/payrollRun.service.test.js`
Expected: FAIL — `Cannot find module './payrollRun.service.js'`.

- [ ] **Step 3: Create the fixtures file**

Create `server/src/services/__tests__/payrollFixtures.js` with the contents printed in **Shared server test fixtures** above, unchanged. Tasks 6, 7, 8 and 9 import from it.

- [ ] **Step 4: Write the service**

```js
// server/src/services/payrollRun.service.js
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { computePayLine, resolvePayrollRules, toPaise } from './payrollRules.service.js';
import { computeBalances } from './adjustmentBalance.service.js';
import { monthBounds, daysInMonth, entitlementWindowStart } from './payrollPeriod.service.js';

/**
 * Turning a gross figure plus two ledger balances into what actually gets paid.
 *
 * PURE, and exported, because two callers must agree to the rupee: the draft
 * previews it from balances read WITHOUT the lease, and approval commits it
 * from balances re-derived INSIDE the lease (payrollLedger.service.js). One
 * function, one arithmetic.
 *
 * `netPay` can only be zero at worst. A month whose recovery would exceed the
 * pay recovers the pay and no more — the remainder stays outstanding and rides
 * the next run, which is the whole reason the balance is derived from history
 * rather than stored.
 */
export function recoveryFor({ grossBeforeRecovery, advanceOutstanding, overRecovered, rules }) {
  const gross = Number.isFinite(grossBeforeRecovery) ? Math.max(0, grossBeforeRecovery) : 0;
  const recoverable = rules?.advanceRecoveryMode === 'capped_percent'
    ? toPaise(gross * ((rules.advanceRecoveryMaxPercent || 0) / 100))
    : gross;
  const advanceRecovered = toPaise(Math.max(0, Math.min(advanceOutstanding || 0, recoverable)));
  const overRecoveryReturned = toPaise(Math.max(0, overRecovered || 0));
  const netPay = toPaise(Math.max(0, gross - advanceRecovered) + overRecoveryReturned);
  return { advanceRecovered, overRecoveryReturned, netPay };
}

/** The restaurant's stored rules, resolved over the defaults. */
export async function loadRules(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.payroll').lean();
  return resolvePayrollRules(r?.settings?.payroll);
}

const atMidnightUTC = (d) => {
  const x = new Date(d);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
};

/**
 * Did this employment overlap the period at all?
 *
 * Derived from the CALENDAR, exactly as `computeBase` derives the employed
 * window — never by asking whether the person has attendance rows.
 * `attendancePrefill.service.js` builds the register through `isEmployedOn`,
 * so somebody who joined on the 15th has no row for the 1st-14th, and any
 * reasoning that counts rows concludes they were never employed at all.
 */
function overlapsPeriod(employment, from, to) {
  const joined = employment.joinedOn ? atMidnightUTC(employment.joinedOn) : null;
  const exited = employment.exitedOn ? atMidnightUTC(employment.exitedOn) : null;
  if (joined !== null && joined > atMidnightUTC(to)) return false;
  if (exited !== null && exited < atMidnightUTC(from)) return false;
  return true;
}

/**
 * How much paid leave each person has already used this entitlement year,
 * before this period began.
 *
 * Counted as "a leave day the manager did not mark UNPAID": `leavePaid: true`
 * is a manager saying this one's on me, which the spec says still consumes the
 * allowance, and `null` means the rules decided — and they decide in date
 * order, so an earlier month's `null` leave was paid unless the allowance was
 * already gone. Counting it this way can only ever over-count a person who
 * exhausted their allowance mid-year, which is the same answer the engine
 * reaches anyway once `leaveUsed >= paidLeavePerYear`.
 *
 * ONE query for everybody, from the earliest window any of them has. Per-person
 * windows differ only under `joining_anniversary`, so each person's own start
 * is applied while counting rather than by querying twenty times.
 */
async function paidLeaveByStaff({ restaurantId, employments, rules, period, from }) {
  const windowByStaff = new Map(
    employments.map((e) => [String(e.staffId), entitlementWindowStart({ rules, period, joinedOn: e.joinedOn })])
  );
  const earliest = [...windowByStaff.values()].reduce(
    (min, d) => (min === null || d < min ? d : min), null
  );
  const used = new Map();
  if (!earliest || earliest >= from) return used;

  const priorDays = await DailyAttendance.find({
    restaurantId, status: 'locked', date: { $gte: earliest, $lt: from },
  }).select('date entries').lean();

  for (const day of priorDays) {
    for (const entry of day.entries || []) {
      if (entry.status !== 'leave' || entry.leavePaid === false) continue;
      const key = String(entry.staffId);
      const windowStart = windowByStaff.get(key);
      if (!windowStart || new Date(day.date) < windowStart) continue;
      used.set(key, (used.get(key) || 0) + 1);
    }
  }
  return used;
}

/**
 * One month, one restaurant, every payable person — computed, never persisted.
 *
 * Reads the C1 balances WITHOUT the lease, deliberately: a draft moves no
 * money, and queueing a preview behind a per-person lease would make opening
 * a month contend with an owner approving an advance. Approval re-derives them
 * under the lease, and the draft's figure is never an input to it.
 */
export async function buildDraft({ restaurantId, period, rules: rawRules }) {
  const rules = rawRules ? resolvePayrollRules(rawRules) : await loadRules(restaurantId);
  const { from, to } = monthBounds(period.year, period.month);
  const enginePeriod = { year: period.year, month: period.month, daysInMonth: daysInMonth(period.year, period.month) };

  const [allEmployments, staff, lockedDays, ledgerRows] = await Promise.all([
    StaffEmployment.find({ restaurantId }).lean(),
    Staff.find({ restaurantId }).select('name').lean(),
    DailyAttendance.find({ restaurantId, status: 'locked', date: { $gte: from, $lte: to } })
      .select('date entries').lean(),
    // Unpaginated, like C1's own list: a balance derived from a PAGE of the
    // history is not a balance. A restaurant records a handful of advances a
    // month, not a stream of orders.
    StaffAdjustment.find({ restaurantId }).lean(),
  ]);

  const employments = allEmployments.filter((e) => overlapsPeriod(e, from, to));
  const nameById = new Map(staff.map((s) => [String(s._id), s.name || '']));

  // Attendance entries, per person, each carrying the date of the day it came
  // from — the engine classifies by date and cannot see the parent document.
  const entriesByStaff = new Map();
  for (const day of lockedDays) {
    for (const entry of day.entries || []) {
      const key = String(entry.staffId);
      if (!entriesByStaff.has(key)) entriesByStaff.set(key, []);
      entriesByStaff.get(key).push({ ...entry, date: new Date(day.date) });
    }
  }

  const rowsByStaff = new Map();
  for (const row of ledgerRows) {
    const key = String(row.staffId);
    if (!rowsByStaff.has(key)) rowsByStaff.set(key, []);
    rowsByStaff.get(key).push(row);
  }

  const leaveUsed = await paidLeaveByStaff({ restaurantId, employments, rules, period, from });

  const lines = [];
  const blockers = [];

  for (const employment of employments) {
    const key = String(employment.staffId);
    const rows = rowsByStaff.get(key) || [];
    const { advanceOutstanding, overRecovered } = computeBalances(rows);

    // Approved, unpaid, un-voided incentives — the same test C1's
    // `computeBalances` applies for `incentiveOwed`, kept here because the run
    // also needs the row IDS so approval can stamp exactly these.
    const incentiveRows = rows.filter(
      (r) => r.kind === 'incentive' && r.paidAt == null
        && r.approval?.status === 'approved' && !r.voided?.isVoided
    );
    const incentiveTotal = toPaise(incentiveRows.reduce((sum, r) => sum + r.amount, 0));

    const computed = computePayLine({
      employment,
      days: entriesByStaff.get(key) || [],
      rules,
      period: enginePeriod,
      paidLeaveAlreadyTaken: leaveUsed.get(key) || 0,
      incentiveTotal,
    });

    const recovery = recoveryFor({
      grossBeforeRecovery: computed.gross, advanceOutstanding, overRecovered, rules,
    });

    lines.push({
      staffId: employment.staffId,
      name: nameById.get(key) || '',
      designation: employment.designation || '',
      wageBasis: employment.wageBasis ?? null,
      wageAmount: Number.isFinite(employment.wageAmount) ? employment.wageAmount : null,
      dayCounts: computed.dayCounts,
      hoursWorked: computed.work.hoursWorked,
      shiftCount: computed.work.shiftCount,
      earnings: computed.earnings,
      deductions: computed.deductions,
      grossBeforeRecovery: computed.gross,
      ...recovery,
      adjustmentIds: incentiveRows.map((r) => r._id),
      payable: computed.payable,
      blockers: computed.blockers.map((b) => ({ date: b.date ?? null, reason: b.reason })),
    });

    for (const b of computed.blockers) {
      blockers.push({ date: b.date ?? null, staffId: employment.staffId, reason: b.reason });
    }
  }

  const sum = (fn) => toPaise(lines.reduce((total, l) => total + fn(l), 0));

  return {
    rulesSnapshot: rules,
    lines,
    totals: {
      // Earnings BEFORE deductions. NOT a sum of `grossBeforeRecovery`, which
      // is already net of them — adding the two meanings together is the trap
      // the spec names explicitly.
      gross: sum((l) => l.earnings.base + l.earnings.overtime + l.earnings.incentives),
      deductions: sum((l) => l.deductions.reduce((s, d) => s + d.amount, 0)),
      incentives: sum((l) => l.earnings.incentives),
      advanceRecovered: sum((l) => l.advanceRecovered),
      netPay: sum((l) => l.netPay),
      headcount: lines.length,
    },
    blockers,
  };
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd server && node --test src/services/payrollRun.service.test.js`
Expected: PASS — 22 tests.

- [ ] **Step 6: Run the engine's own suite to prove it is untouched**

Run: `cd server && node --test src/services/payrollRules.service.test.js src/services/adjustmentBalance.service.test.js`
Expected: PASS, unchanged.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/payrollRun.service.js server/src/services/payrollRun.service.test.js \
  server/src/services/__tests__/payrollFixtures.js
git commit -m "feat(hr): build a pay run's draft lines from locked attendance and the C1 ledger"
```

---

### Task 5: Compute, list, read and delete a run

**Files:**
- Modify: `server/src/controllers/payroll.controller.js`
- Modify: `server/src/routes/hr.routes.js`
- Test: `server/src/controllers/payroll.compute.test.js`

**Interfaces:**
- Consumes: `buildDraft` (Task 4), `PayRun` (Task 2), `periodLabel` (Task 3)
- Produces: `computeRun`, `listRuns`, `getRun`, `deleteRun`; routes `POST /:year/:month/compute`, `GET /`, `GET /:runId`, `DELETE /:runId`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/payroll.compute.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const compute = (y = 2026, m = 9) => {
  const res = mockRes();
  return ctrl.computeRun(ownerReq(rid, { params: { year: String(y), month: String(m) } }), res, next).then(() => res);
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
});

describe('POST /compute', () => {
  test('creates a draft with lines, totals and the rules it used', async () => {
    const res = await compute();
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'draft');
    assert.equal(res.body.run.lines.length, 1);
    assert.equal(res.body.run.totals.netPay, 30000);
    assert.equal(res.body.run.rulesSnapshot.latesPerDayCut, 3);
    assert.equal(String(res.body.run.computedBy), rid);
  });

  test('recomputing replaces the draft in place — never a second run for the month', async () => {
    await compute();
    const first = await PayRun.findOne({ restaurantId: rid }).lean();
    await seedPerson(rid, 'Sunita');
    const res = await compute();
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1);
    assert.equal(String(res.body.run._id), String(first._id));
    assert.equal(res.body.run.lines.length, 2);
  });

  test('a future month is refused — attendance records what happened', async () => {
    const res = await compute(2099, 1);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /future/i);
  });

  test('a malformed period is refused before anything is read', async () => {
    for (const [y, m] of [['abcd', '9'], ['2026', '13'], ['2026', '0']]) {
      const res = mockRes();
      await ctrl.computeRun(ownerReq(rid, { params: { year: y, month: m } }), res, next);
      assert.equal(res.statusCode, 400, `${y}-${m} must be refused`);
    }
  });

  test('an APPROVED run is not recomputable — its figures are the money that moved', async () => {
    await compute();
    await PayRun.updateOne({ restaurantId: rid }, { $set: { status: 'approved' } });
    const res = await compute();
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /approved/i);
  });
});

describe('GET /, GET /:runId, DELETE /:runId', () => {
  test('the list is newest first and carries no lines', async () => {
    await compute(2026, 8);
    await compute(2026, 9);
    const res = mockRes();
    await ctrl.listRuns(ownerReq(rid), res, next);
    assert.deepEqual(res.body.runs.map((r) => r.period.month), [9, 8]);
    assert.equal(res.body.runs[0].lines, undefined, 'the list must not ship every wage in the store');
    assert.equal(res.body.runs[0].totals.netPay, 30000);
  });

  test('reading one run returns its lines', async () => {
    const created = (await compute()).body.run;
    const res = mockRes();
    await ctrl.getRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.body.run.lines.length, 1);
  });

  test("another restaurant's run does not resolve", async () => {
    const created = (await compute()).body.run;
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.getRun(ownerReq(other, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 404);
  });

  test('a draft is deletable — it has written nothing', async () => {
    const created = (await compute()).body.run;
    const res = mockRes();
    await ctrl.deleteRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 0);
  });

  test('an approved run is permanent', async () => {
    const created = (await compute()).body.run;
    await PayRun.updateOne({ _id: created._id }, { $set: { status: 'approved' } });
    const res = mockRes();
    await ctrl.deleteRun(ownerReq(rid, { params: { runId: String(created._id) } }), res, next);
    assert.equal(res.statusCode, 409);
    assert.equal(await PayRun.countDocuments({ restaurantId: rid }), 1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/controllers/payroll.compute.test.js`
Expected: FAIL — `ctrl.computeRun is not a function`.

- [ ] **Step 3: Add the four handlers**

Append to `server/src/controllers/payroll.controller.js` (and add the imports at the top):

```js
import mongoose from 'mongoose';
import PayRun from '../models/PayRun.js';
import { buildDraft } from '../services/payrollRun.service.js';
import { periodLabel } from '../services/payrollPeriod.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';
```

```js
/** `:year/:month` off the path, or null when they are not a real period. */
function parsePeriod(params) {
  const year = Number(params?.year);
  const month = Number(params?.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
}

/**
 * A month that has not started yet has no attendance and never will have any
 * for this period. Project A refuses a future DATE for the same reason: what
 * is planned belongs to the roster project, which is not built.
 *
 * The CURRENT month is allowed — a mid-month draft is a legitimate preview,
 * and its blockers will say the register is incomplete.
 */
function isFuturePeriod({ year, month }) {
  const today = new Date(businessDateIST(new Date()));
  const thisMonth = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1);
  return Date.UTC(year, month - 1, 1) > thisMonth;
}

const scopedRun = (req) => PayRun.findOne({
  _id: mongoose.Types.ObjectId.isValid(String(req.params.runId)) ? req.params.runId : new mongoose.Types.ObjectId(),
  restaurantId: req.params.restaurantId,
});

/**
 * Create or replace the month's draft.
 *
 * Replacement is deliberate and free: a draft has written nothing, and the
 * window before approval is exactly when corrections are cheap. Once approved,
 * the figures ARE the money that moved, so recomputing is refused rather than
 * silently restating a payslip somebody has been handed.
 */
export async function computeRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const period = parsePeriod(req.params);
    if (!period) return res.status(400).json({ error: 'Period must be /:year/:month, year 2000-2200 and month 1-12' });
    if (isFuturePeriod(period)) {
      return res.status(400).json({ error: 'Cannot run payroll for a future month' });
    }

    const existing = await PayRun.findOne({
      restaurantId, 'period.year': period.year, 'period.month': period.month,
    }).select('status').lean();
    if (existing && existing.status !== 'draft') {
      return res.status(409).json({
        error: `${periodLabel(period)} is already ${existing.status} and cannot be recomputed. A correction rides the next period.`,
      });
    }

    const draft = await buildDraft({ restaurantId, period });

    const fields = {
      status: 'draft',
      rulesSnapshot: draft.rulesSnapshot,
      lines: draft.lines,
      totals: draft.totals,
      blockers: draft.blockers,
      approval: { status: 'pending', by: null, byName: '', at: null, ledgerApplied: false },
      paidAt: null, paymentMode: null, expenseId: null,
      computedAt: new Date(),
      computedBy: req.user?.id ?? null,
    };

    /**
     * The write is CONDITIONAL, and an upsert here was a real bug.
     *
     * The status check above happens before `buildDraft`, which is a
     * multi-collection read and takes real time. An upsert filtered on
     * `(restaurantId, period)` alone would therefore overwrite an approval
     * that landed in that window — status back to draft, approval back to
     * pending, `paidAt`/`paymentMode`/`expenseId` cleared — while the C1
     * ledger rows written against that approval stayed behind. Same hazard
     * `deleteRun` below closes, same way.
     */
    let run;
    if (existing) {
      run = await PayRun.findOneAndUpdate(
        { _id: existing._id, restaurantId, status: 'draft' },
        { $set: fields },
        { new: true, runValidators: true }
      ).lean();
      if (!run) {
        return res.status(409).json({
          error: `${periodLabel(period)} stopped being a draft while this was computing. A correction rides the next period.`,
        });
      }
    } else {
      try {
        const created = await PayRun.create({
          restaurantId, period: { year: period.year, month: period.month }, ...fields,
        });
        run = created.toObject();
      } catch (err) {
        // The unique (restaurantId, period.year, period.month) index IS the
        // contention signal, the same way ledgerLock.service.js treats a
        // duplicate key as its own lock: another request created this month's
        // run while this one was computing. A 409, never a 500.
        if (err.code === 11000) {
          return res.status(409).json({
            error: `${periodLabel(period)} was just computed by another request. Refresh and try again.`,
          });
        }
        throw err;
      }
    }

    return res.json({ run, label: periodLabel(period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/**
 * The month picker's history. `lines` are projected OUT: the list is the one
 * payroll response that does not need them, and shipping every wage in the
 * store to render a row of totals is a habit worth not forming.
 */
export async function listRuns(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const runs = await PayRun.find({ restaurantId })
      .select('-lines')
      .sort({ 'period.year': -1, 'period.month': -1 })
      .limit(36)
      .lean();
    return res.json({ runs: runs.map((r) => ({ ...r, label: periodLabel(r.period) })) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function getRun(req, res, next) {
  try {
    assertRestaurantMatch(req);
    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    return res.json({ run, label: periodLabel(run.period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/** Draft only. Anything further along has moved money in the C1 ledger. */
export async function deleteRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const head = await scopedRun(req).select('status period').lean();
    if (!head) return res.status(404).json({ error: 'No such pay run' });
    if (head.status !== 'draft') {
      return res.status(409).json({ error: `A ${head.status} pay run cannot be deleted` });
    }
    // Conditional, not `deleteOne({_id})`: an approval landing between the read
    // and the delete must not lose to it.
    const gone = await PayRun.findOneAndDelete({ _id: head._id, restaurantId, status: 'draft' }).lean();
    if (!gone) return res.status(409).json({ error: 'This pay run is no longer a draft' });
    return res.json({ deleted: true });
  } catch (err) {
    return respondToError(err, res, next);
  }
}
```

- [ ] **Step 4: Mount the four routes**

In `server/src/routes/hr.routes.js`, after the two rules routes:

```js
router.get('/:restaurantId/hr/payroll', ...gate(...requireOwner), payroll.listRuns);
router.post('/:restaurantId/hr/payroll/:year/:month/compute', ...gate(...requireOwner), payroll.computeRun);
router.get('/:restaurantId/hr/payroll/:runId', ...gate(...requireOwner), validateObjectId('runId'), payroll.getRun);
router.delete('/:restaurantId/hr/payroll/:runId', ...gate(...requireOwner), validateObjectId('runId'), payroll.deleteRun);
```

> Order matters: `/payroll/rules` is mounted **before** `/payroll/:runId`, or `GET /payroll/rules` matches the `:runId` route and `validateObjectId` rejects the word "rules" with a 400.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/payroll.compute.test.js src/config/routeCoverage.test.js`
Expected: PASS — 10 new tests, route coverage unchanged.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/payroll.controller.js server/src/routes/hr.routes.js \
  server/src/controllers/payroll.compute.test.js
git commit -m "feat(hr): compute, list, read and delete a pay run draft"
```

---

### Task 6: Approve — the only step that writes to the C1 ledger

**Files:**
- Create: `server/src/services/payrollLedger.service.js`
- Modify: `server/src/controllers/payroll.controller.js`
- Modify: `server/src/routes/hr.routes.js`
- Test: `server/src/services/payrollLedger.service.test.js`, `server/src/controllers/payroll.approve.test.js`

**Interfaces:**
- Consumes: `withLedgerLock` (`ledgerLock.service.js`), `computeBalances` (`adjustmentBalance.service.js`), `recoveryFor` + `buildDraft` (Task 4), `StaffAdjustment`, `PayRun`
- Produces:
  - `applyLedgerForLine({ restaurantId, payRunId, line, rules, actor }) → Promise<{ advanceRecovered, overRecoveryReturned, netPay, adjustmentIds }>`
  - `approveRun(req, res, next)`; route `POST /:runId/approve`
  - `actor` is `{ userId, name }` — the approving owner, never a synthetic system user

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/payrollLedger.service.test.js
//
// The one place a pay run writes money. Everything here is about not writing it
// twice: the lease serialises a concurrent human approval, the `payRunId` stamp
// makes a replay visible, and reusing a row this run already wrote is what
// makes resuming a half-finished approval safe.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import StaffAdjustment from '../models/StaffAdjustment.js';
import LedgerLock from '../models/LedgerLock.js';
import { applyLedgerForLine } from './payrollLedger.service.js';
import { wipe, seedRestaurant, seedPerson } from './__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const payRunId = new mongoose.Types.ObjectId();
const RULES = { advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50 };
const actor = () => ({ userId: new mongoose.Types.ObjectId(), name: 'Owner' });
const line = (over = {}) => ({ staffId, grossBeforeRecovery: 20000, adjustmentIds: [], ...over });

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  // The lease is only exclusive once its unique index exists.
  await LedgerLock.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  await LedgerLock.deleteMany({});
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
});

const advance = (amount, over = {}) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'advance', amount, paymentMode: 'cash',
  approval: { status: 'approved' }, ...over,
});

describe('applyLedgerForLine', () => {
  test('recovers the outstanding advance and writes one repayment row', async () => {
    await advance(5000);
    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });

    assert.equal(out.advanceRecovered, 5000);
    assert.equal(out.netPay, 15000);
    const rows = await StaffAdjustment.find({ restaurantId: rid, kind: 'repayment' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].amount, 5000);
    assert.equal(rows[0].paymentMode, 'payroll');
    assert.equal(String(rows[0].payRunId), String(payRunId));
    assert.equal(rows[0].approval.status, 'approved');
    assert.equal(rows[0].recordedBy.name, 'Owner', 'attributed to the owner who approved the run');
  });

  test('recovery never exceeds the outstanding advance', async () => {
    await advance(1200);
    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    assert.equal(out.advanceRecovered, 1200);
  });

  test('recovery never drives net pay below zero, and the rest stays outstanding', async () => {
    await advance(50000);
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line({ grossBeforeRecovery: 20000 }), rules: RULES, actor: actor(),
    });
    assert.equal(out.advanceRecovered, 20000);
    assert.equal(out.netPay, 0);
    const rows = await StaffAdjustment.find({ restaurantId: rid }).lean();
    const { advanceOutstanding } = (await import('./adjustmentBalance.service.js')).computeBalances(rows);
    assert.equal(advanceOutstanding, 30000, 'the remainder rides the next run');
  });

  test('a PENDING advance is not recovered — it is a request, not a debt', async () => {
    await advance(5000, { approval: { status: 'pending' } });
    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    assert.equal(out.advanceRecovered, 0);
    assert.equal(await StaffAdjustment.countDocuments({ kind: 'repayment' }), 0);
  });

  test('capped_percent takes back only its share', async () => {
    await advance(20000);
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line(),
      rules: { advanceRecoveryMode: 'capped_percent', advanceRecoveryMaxPercent: 25 },
      actor: actor(),
    });
    assert.equal(out.advanceRecovered, 5000);
  });

  test('an over-recovery is returned as a row and the balance nets to zero', async () => {
    await advance(2000, { voided: { isVoided: true, at: new Date(), reason: 'wrong person' } });
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'repayment', amount: 800, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const out = await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    assert.equal(out.overRecoveryReturned, 800);
    assert.equal(out.netPay, 20800);

    const rows = await StaffAdjustment.find({ restaurantId: rid }).lean();
    const returned = rows.find((r) => String(r.payRunId || '') === String(payRunId));
    assert.equal(returned.kind, 'advance', 'the reversing row is an advance paid through payroll');
    assert.equal(returned.paymentMode, 'payroll');
    const { advanceOutstanding, overRecovered } = (await import('./adjustmentBalance.service.js')).computeBalances(rows);
    assert.equal(overRecovered, 0, 'nothing is still owed back to the person');
    assert.equal(advanceOutstanding, 0, 'and nothing is now owed BY them either');
  });

  test('consumed incentives are stamped paid with the run that paid them', async () => {
    const inc = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line({ adjustmentIds: [inc._id] }), rules: RULES, actor: actor(),
    });

    const after = await StaffAdjustment.findById(inc._id).lean();
    assert.ok(after.paidAt, 'an incentive the run paid is no longer owed');
    assert.equal(String(after.payRunId), String(payRunId));
    assert.ok(out.adjustmentIds.map(String).includes(String(inc._id)));
  });

  test('a VOIDED incentive is not stamped paid, even if the draft counted it', async () => {
    const inc = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'incentive', amount: 500, paymentMode: 'cash',
      approval: { status: 'approved' }, voided: { isVoided: true, at: new Date(), reason: 'no' },
    });
    await applyLedgerForLine({
      restaurantId: rid, payRunId, line: line({ adjustmentIds: [inc._id] }), rules: RULES, actor: actor(),
    });
    assert.equal((await StaffAdjustment.findById(inc._id).lean()).paidAt, null);
  });

  // THE REPLAY TEST. Approval takes the run's CAS before it writes anything
  // here, so a crash in between leaves an approved run with an unconsumed
  // ledger — and the retry must claim nothing twice.
  test('running it twice for the same run claims nothing twice', async () => {
    await advance(5000);
    const args = { restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() };
    const first = await applyLedgerForLine(args);
    const second = await applyLedgerForLine(args);

    assert.deepEqual(
      { a: second.advanceRecovered, n: second.netPay },
      { a: first.advanceRecovered, n: first.netPay },
      'the second pass reports the same figures',
    );
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1);
  });

  test('a DIFFERENT run cannot recover what this one already took', async () => {
    await advance(5000);
    await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    const out = await applyLedgerForLine({
      restaurantId: rid, payRunId: new mongoose.Types.ObjectId(), line: line(), rules: RULES, actor: actor(),
    });
    assert.equal(out.advanceRecovered, 0, 'the advance is already repaid');
  });

  test('it holds the per-person lease while it works', async () => {
    await advance(5000);
    let sawLock = false;
    const real = StaffAdjustment.find;
    StaffAdjustment.find = function (...args) {
      // Inside the body, the lease document must exist.
      return (async () => {
        const rows = await real.apply(this, args);
        sawLock = sawLock || (await LedgerLock.countDocuments({ key: `${rid}:${staffId}` })) === 1;
        return rows;
      })();
    };
    try {
      await applyLedgerForLine({ restaurantId: rid, payRunId, line: line(), rules: RULES, actor: actor() });
    } finally {
      StaffAdjustment.find = real;
    }
    assert.equal(sawLock, true, 'the ledger write must be serialised per person');
    assert.equal(await LedgerLock.countDocuments({ key: `${rid}:${staffId}` }), 0, 'and released afterwards');
  });
});
```

```js
// server/src/controllers/payroll.approve.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import Restaurant from '../models/Restaurant.js';
import * as ctrl from './payroll.controller.js';
import * as adjustments from './staffAdjustment.controller.js';
import {
  utc, wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;

const compute = async () => {
  const res = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), res, next);
  return res.body.run;
};
const approve = async (runId) => {
  const res = mockRes();
  await ctrl.approveRun(ownerReq(rid, { params: { runId: String(runId) } }), res, next);
  return res;
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([PayRun.init(), LedgerLock.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  await LedgerLock.deleteMany({});
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
});

describe('POST /:runId/approve', () => {
  test('freezes the figures and marks the ledger consumed', async () => {
    const draft = await compute();
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'approved');
    assert.equal(res.body.run.approval.ledgerApplied, true);
    assert.equal(res.body.run.approval.byName, 'Owner');
    assert.ok(res.body.run.approval.at);
  });

  test('a rules edit AFTER approval does not restate the run', async () => {
    const draft = await compute();
    await approve(draft._id);
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.payroll.monthlyDaysBasis': 'fixed_30', 'settings.payroll.absenceDeduction': 'none' } });

    const res = mockRes();
    await ctrl.getRun(ownerReq(rid, { params: { runId: String(draft._id) } }), res, next);
    assert.equal(res.body.run.rulesSnapshot.monthlyDaysBasis, 'calendar');
    assert.equal(res.body.run.totals.netPay, 30000);
  });

  test('the second approval is refused by the compare-and-set', async () => {
    const draft = await compute();
    await approve(draft._id);
    const again = await approve(draft._id);
    assert.equal(again.statusCode, 409);
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 0);
  });

  test('recovery happens once, from balances re-derived at approval — not from the draft', async () => {
    const draft = await compute();
    // An advance approved AFTER the draft was previewed: approval must see it.
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 4000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });

    const res = await approve(draft._id);
    const line = res.body.run.lines[0];
    assert.equal(line.advanceRecovered, 4000, 'the draft previewed 0; approval commits what is true now');
    assert.equal(line.netPay, 26000);
    assert.equal(res.body.run.totals.advanceRecovered, 4000);
    assert.equal(res.body.run.totals.netPay, 26000);
  });

  test('a blocker refuses approval and names the dates', async () => {
    await DailyAttendance.updateOne({ restaurantId: rid, date: utc(12) }, { $set: { 'entries.0.incomplete': true } });
    const draft = await compute();
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /incomplete/i);
    assert.ok(res.body.blockers.some((b) => String(b.date).startsWith('2026-09-12')));
    assert.equal((await PayRun.findById(draft._id).lean()).status, 'draft', 'nothing is frozen');
  });

  test('a month nobody locked cannot be approved', async () => {
    await DailyAttendance.deleteMany({ restaurantId: rid });
    const draft = await compute();
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 400);
    assert.match(JSON.stringify(res.body.blockers), /no_attendance/);
  });

  test('an already-paid run is refused', async () => {
    const draft = await compute();
    await approve(draft._id);
    await PayRun.updateOne({ _id: draft._id }, { $set: { status: 'paid', paidAt: new Date() } });
    const res = await approve(draft._id);
    assert.equal(res.statusCode, 409);
  });

  // The window the `ledgerApplied` flag exists for: the CAS landed, the ledger
  // did not. A retry must finish the job rather than leave the month stranded.
  test('resumes an approved run whose ledger was never consumed', async () => {
    const draft = await compute();
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 3000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    await PayRun.updateOne({ _id: draft._id }, {
      $set: { status: 'approved', 'approval.status': 'approved', 'approval.at': new Date(), 'approval.ledgerApplied': false },
    });

    const res = await approve(draft._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.approval.ledgerApplied, true);
    assert.equal(await StaffAdjustment.countDocuments({ restaurantId: rid, kind: 'repayment' }), 1);
  });

  // The assertion shape staffAdjustment.lifecycle.test.js uses: exactly one
  // write lands first, and the money reconciles whichever order they arrive in.
  test('a repayment approved by a human at the same moment cannot double-recover', async () => {
    const adv = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 5000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const pendingRepayment = await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'repayment', amount: 5000, paymentMode: 'cash',
      approval: { status: 'pending' },
    });
    const draft = await compute();

    const humanRes = mockRes();
    const [runRes] = await Promise.all([
      approve(draft._id),
      adjustments.approveAdjustment(
        ownerReq(rid, { params: { id: String(pendingRepayment._id) } }), humanRes, next,
      ),
    ]);

    const rows = await StaffAdjustment.find({ restaurantId: rid }).lean();
    const { computeBalances } = await import('../services/adjustmentBalance.service.js');
    const { advanceOutstanding, overRecovered } = computeBalances(rows);
    const repaid = rows
      .filter((r) => r.kind === 'repayment' && r.approval.status === 'approved' && !r.voided.isVoided)
      .reduce((s, r) => s + r.amount, 0);

    assert.ok(repaid <= adv.amount, `repayments (${repaid}) must never exceed the advance (${adv.amount})`);
    assert.equal(overRecovered, 0);
    assert.equal(advanceOutstanding, adv.amount - repaid);
    assert.equal(runRes.statusCode, 200);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/services/payrollLedger.service.test.js src/controllers/payroll.approve.test.js`
Expected: FAIL — `Cannot find module './payrollLedger.service.js'`.

- [ ] **Step 3: Write the ledger service**

```js
// server/src/services/payrollLedger.service.js
import mongoose from 'mongoose';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { computeBalances } from './adjustmentBalance.service.js';
import { withLedgerLock } from './ledgerLock.service.js';
import { recoveryFor } from './payrollRun.service.js';

/**
 * The only place a pay run writes to the C1 ledger.
 *
 * Per person, inside `withLedgerLock`: re-read the whole history, derive what
 * is owed each way, recover what this month can, return an over-recovery, and
 * stamp the incentives this line paid out. The draft's figures are a preview
 * and are never an input here — an advance approved in between changes the
 * number, and approval's number is the one that moves money.
 *
 * IDEMPOTENT ON `payRunId`. Approval takes the run's compare-and-set BEFORE
 * calling this (otherwise two concurrent approvals could both write rows
 * before either lost the CAS), which leaves a window where the run is approved
 * and the ledger is not. A retry lands back here and finds the rows this run
 * already wrote, reuses their amounts, and writes nothing new.
 */
export async function applyLedgerForLine({ restaurantId, payRunId, line, rules, actor }) {
  const staffId = line.staffId;

  return withLedgerLock(restaurantId, staffId, async () => {
    const rows = await StaffAdjustment.find({ restaurantId, staffId }).lean();
    const mine = rows.filter((r) => String(r.payRunId || '') === String(payRunId));
    const existingRepayment = mine.find((r) => r.kind === 'repayment');
    const existingReturn = mine.find((r) => r.kind === 'advance');

    // Balances already include anything this run wrote on an earlier attempt,
    // so a reused row's own amount is the figure to report — recomputing from
    // the reduced balance would report a second, smaller recovery.
    const { advanceOutstanding, overRecovered } = computeBalances(rows);
    const fresh = recoveryFor({
      grossBeforeRecovery: line.grossBeforeRecovery, advanceOutstanding, overRecovered, rules,
    });

    const advanceRecovered = existingRepayment ? existingRepayment.amount : fresh.advanceRecovered;
    const overRecoveryReturned = existingReturn ? existingReturn.amount : fresh.overRecoveryReturned;

    const now = new Date();
    const stamp = {
      payRunId,
      paymentMode: 'payroll',
      occurredAt: now,
      approval: {
        status: 'approved', by: actor?.userId ?? null, byName: actor?.name || '', at: now, note: '',
      },
      // Attributed to the OWNER who approved the run, not to a synthetic
      // `system` actor: a wage deduction filed against nobody is a row nobody
      // can be asked about, and approving a pay run is a decision a person made.
      recordedBy: { userId: actor?.userId ?? null, name: actor?.name || '', role: 'owner' },
    };

    const writtenIds = mine.map((r) => r._id);

    if (!existingRepayment && advanceRecovered > 0) {
      const row = await StaffAdjustment.create({
        restaurantId, staffId, kind: 'repayment', amount: advanceRecovered,
        note: 'Recovered from wages by payroll', ...stamp,
      });
      writtenIds.push(row._id);
    }

    /**
     * Returning an over-recovery.
     *
     * `kind: 'advance'`, because there is deliberately no `refund` kind: the
     * three kinds are the ledger's whole vocabulary and adding a fourth would
     * mean revisiting every reader of it. An `advance` of exactly the
     * over-recovered amount makes `advances - repayments` come to zero, so
     * nothing is owed in either direction afterwards — and `paymentMode:
     * 'payroll'` says it left through the wages, so it is not money anybody can
     * be asked for again. The payslip line ("excess recovery returned") is the
     * document that explains it, which is the point of a ledger whose
     * justification is being explainable in a dispute.
     */
    if (!existingReturn && overRecoveryReturned > 0) {
      const row = await StaffAdjustment.create({
        restaurantId, staffId, kind: 'advance', amount: overRecoveryReturned,
        note: 'Excess recovery returned in payroll', ...stamp,
      });
      writtenIds.push(row._id);
    }

    /**
     * Incentives this line paid out.
     *
     * Only the ids the line actually counted, and only those STILL eligible —
     * a row voided between the compute and the approval must not be stamped
     * paid. `paidAt: null` in the filter makes this idempotent on a replay;
     * `payRunId` records which run paid it.
     */
    const countedIncentives = (line.adjustmentIds || []).map(String);
    const eligible = rows.filter(
      (r) => r.kind === 'incentive' && countedIncentives.includes(String(r._id))
        && r.paidAt == null && r.approval?.status === 'approved' && !r.voided?.isVoided
    );
    if (eligible.length) {
      await StaffAdjustment.updateMany(
        { _id: { $in: eligible.map((r) => r._id) }, restaurantId, staffId, paidAt: null },
        { $set: { paidAt: now, payRunId } }
      );
    }
    const alreadyPaidByThisRun = rows
      .filter((r) => r.kind === 'incentive' && String(r.payRunId || '') === String(payRunId))
      .map((r) => r._id);

    const netPay = recoveryFor({
      grossBeforeRecovery: line.grossBeforeRecovery,
      advanceOutstanding: advanceRecovered,
      overRecovered: overRecoveryReturned,
      rules: { advanceRecoveryMode: 'full' },
    }).netPay;

    return {
      advanceRecovered,
      overRecoveryReturned,
      netPay,
      adjustmentIds: [
        ...new Set([
          ...eligible.map((r) => String(r._id)),
          ...alreadyPaidByThisRun.map(String),
          ...writtenIds.map(String),
        ]),
      ].map((id) => new mongoose.Types.ObjectId(id)),
    };
  });
}
```

- [ ] **Step 4: Add the approve handler**

Append to `server/src/controllers/payroll.controller.js`:

```js
import { applyLedgerForLine } from '../services/payrollLedger.service.js';
import { toPaise } from '../services/payrollRules.service.js';
```

```js
const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/** Human wording for a refusal, naming what has to be fixed and where. */
function describeBlockers(blockers) {
  const byReason = new Map();
  for (const b of blockers) {
    if (!byReason.has(b.reason)) byReason.set(b.reason, []);
    if (b.date) byReason.get(b.reason).push(ymd(b.date));
  }
  const phrase = {
    no_wage: 'somebody has no wage set',
    no_attendance: 'no attendance is locked for this month',
    partial_attendance: 'some days of this month are not locked yet',
    incomplete_attendance: 'attendance is incomplete',
    missing_hours: 'an hourly worker has no out-time',
  };
  return [...byReason.entries()]
    .map(([reason, dates]) => {
      const where = dates.length ? ` (${[...new Set(dates)].sort().join(', ')})` : '';
      return `${phrase[reason] || reason}${where}`;
    })
    .join('; ');
}

/**
 * Freeze the month and consume the C1 ledger. Owner only.
 *
 * Order is load-bearing:
 *
 *  1. RECOMPUTE from locked attendance. The stored draft is a preview — it may
 *     have been computed before an advance was approved, or before a day was
 *     locked — and a preview must never be what gets paid.
 *  2. Refuse while any line carries a blocker, naming the dates. Guessing an
 *     hourly worker's hours is inventing the number this whole system exists
 *     to stop people inventing.
 *  3. Compare-and-set `draft -> approved`, BEFORE any ledger write. Two
 *     approvals racing must not both reach the ledger; the loser gets a 409.
 *  4. Per person, under the per-person lease, write the recovery rows.
 *  5. Persist the committed figures and set `approval.ledgerApplied`.
 *
 * A crash between 3 and 5 leaves an approved run whose ledger is unconsumed.
 * Calling this again resumes from step 4, and `applyLedgerForLine` is
 * idempotent on `payRunId`, so nothing is claimed twice.
 */
export async function approveRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    let run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'paid') {
      return res.status(409).json({ error: 'This pay run is already paid' });
    }
    if (run.status === 'approved' && run.approval?.ledgerApplied) {
      return res.status(409).json({ error: 'This pay run is already approved' });
    }

    const actor = { userId: req.user?.id ?? null, name: req.user?.name || '' };

    if (run.status === 'draft') {
      const fresh = await buildDraft({ restaurantId, period: run.period });
      if (fresh.blockers.length) {
        return res.status(400).json({
          error: `This month cannot be approved yet — ${describeBlockers(fresh.blockers)}.`,
          blockers: fresh.blockers,
        });
      }

      const at = new Date();
      const cas = await PayRun.findOneAndUpdate(
        { _id: run._id, restaurantId, status: 'draft' },
        {
          $set: {
            status: 'approved',
            rulesSnapshot: fresh.rulesSnapshot,
            lines: fresh.lines,
            totals: fresh.totals,
            blockers: [],
            computedAt: at,
            computedBy: actor.userId,
            approval: {
              status: 'approved', by: actor.userId, byName: actor.name, at, ledgerApplied: false,
            },
          },
        },
        { new: true, runValidators: true }
      ).lean();
      if (!cas) return res.status(409).json({ error: 'This pay run is no longer a draft' });
      run = cas;
    }

    const lines = [];
    for (const line of run.lines) {
      // Sequential, not Promise.all: each call takes a lease and does two or
      // three round trips, and a store's whole team is twenty people. Parallel
      // leases would buy milliseconds and lose the readable failure.
      // eslint-disable-next-line no-await-in-loop
      const applied = await applyLedgerForLine({
        restaurantId, payRunId: run._id, line, rules: run.rulesSnapshot, actor,
      });
      lines.push({
        ...line,
        advanceRecovered: applied.advanceRecovered,
        overRecoveryReturned: applied.overRecoveryReturned,
        netPay: applied.netPay,
        adjustmentIds: applied.adjustmentIds,
      });
    }

    const totals = {
      ...run.totals,
      advanceRecovered: toPaise(lines.reduce((s, l) => s + l.advanceRecovered, 0)),
      netPay: toPaise(lines.reduce((s, l) => s + l.netPay, 0)),
    };

    const final = await PayRun.findOneAndUpdate(
      { _id: run._id, restaurantId, status: 'approved' },
      { $set: { lines, totals, 'approval.ledgerApplied': true } },
      { new: true, runValidators: true }
    ).lean();
    if (!final) return res.status(409).json({ error: 'This pay run changed while it was being approved' });

    return res.json({ run: final, label: periodLabel(final.period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}
```

- [ ] **Step 5: Mount the route**

```js
router.post('/:restaurantId/hr/payroll/:runId/approve', ...gate(...requireOwner), validateObjectId('runId'), payroll.approveRun);
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd server && node --test src/services/payrollLedger.service.test.js src/controllers/payroll.approve.test.js src/controllers/staffAdjustment.lifecycle.test.js`
Expected: PASS — 12 + 9 new tests, and C1's own lifecycle suite still green.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/payrollLedger.service.js server/src/services/payrollLedger.service.test.js \
  server/src/controllers/payroll.controller.js server/src/controllers/payroll.approve.test.js \
  server/src/routes/hr.routes.js
git commit -m "feat(hr): approve a pay run — freeze the figures, consume the ledger under the lease"
```

---

### Task 7: Pay — one `Expense` under Salary / Wages, and Labour % stops being a guess

**Files:**
- Modify: `server/src/controllers/payroll.controller.js`
- Modify: `server/src/routes/hr.routes.js`
- Test: `server/src/controllers/payroll.pay.test.js`

**Interfaces:**
- Consumes: `Expense`, `ExpenseCategory`, `PayRun`, `periodLabel`
- Produces: `payRun(req, res, next)`; route `POST /:runId/pay`, body `{ paymentMode }` where `paymentMode ∈ PAY_RUN_PAYMENT_MODES`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/payroll.pay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, salaryCategory, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;

const approvedRun = async () => {
  const c = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
  const a = mockRes();
  await ctrl.approveRun(ownerReq(rid, { params: { runId: String(c.body.run._id) } }), a, next);
  return a.body.run;
};
const pay = async (runId, body = { paymentMode: 'bank' }) => {
  const res = mockRes();
  await ctrl.payRun(ownerReq(rid, { params: { runId: String(runId) }, body }), res, next);
  return res;
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([PayRun.init(), LedgerLock.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  await LedgerLock.deleteMany({});
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
  await salaryCategory(rid);
});

describe('POST /:runId/pay', () => {
  test('posts ONE expense for the net total, under the labour category', async () => {
    const run = await approvedRun();
    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'paid');
    assert.ok(res.body.run.paidAt);
    assert.equal(res.body.run.paymentMode, 'bank');

    const expenses = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(expenses.length, 1, 'one expense for the run, not one per person');
    assert.equal(expenses[0].amount, 30000);
    assert.equal(expenses[0].type, 'expense');
    assert.equal(expenses[0].paymentMode, 'bank');
    assert.equal(expenses[0].approval.status, 'approved');
    const cat = await ExpenseCategory.findById(expenses[0].category).lean();
    assert.equal(cat.pnlGroup, 'labour', 'this is the whole point — Labour % stops being typed in');
    assert.equal(String(res.body.run.expenseId), String(expenses[0]._id));
  });

  test('paying twice is refused and posts no second expense', async () => {
    const run = await approvedRun();
    await pay(run._id);
    const again = await pay(run._id);
    assert.equal(again.statusCode, 409);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 1);
  });

  test('a DRAFT run cannot be paid', async () => {
    const c = mockRes();
    await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
    const res = await pay(c.body.run._id);
    assert.equal(res.statusCode, 409);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  test('an approved run whose ledger was never consumed cannot be paid', async () => {
    const run = await approvedRun();
    await PayRun.updateOne({ _id: run._id }, { $set: { 'approval.ledgerApplied': false } });
    const res = await pay(run._id);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /approv/i);
  });

  test('an invalid payment mode is refused — including the ledger-only one', async () => {
    const run = await approvedRun();
    for (const mode of ['payroll', 'crypto', '', undefined]) {
      const res = await pay(run._id, { paymentMode: mode });
      assert.equal(res.statusCode, 400, `${mode} must be refused`);
    }
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  test('a missing Salary / Wages category is a 400 that says what to do, and the run stays approved', async () => {
    await ExpenseCategory.deleteMany({});
    const run = await approvedRun();
    const res = await pay(run._id);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Salary \/ Wages/);
    assert.equal((await PayRun.findById(run._id).lean()).status, 'approved');
  });

  test('a run with nothing to pay is marked paid and posts no expense', async () => {
    const run = await approvedRun();
    await PayRun.updateOne({ _id: run._id }, { $set: { 'totals.netPay': 0, 'lines.0.netPay': 0 } });
    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.run.status, 'paid');
    assert.equal(res.body.run.expenseId, null);
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
  });

  // Same window as approve's: the status CAS lands, the expense does not.
  test('re-paying a paid run with no expense posts the missing one', async () => {
    const run = await approvedRun();
    await pay(run._id);
    const expense = await Expense.findOne({ restaurantId: rid }).lean();
    await Expense.deleteMany({});
    await PayRun.updateOne({ _id: run._id }, { $set: { expenseId: null } });

    const res = await pay(run._id);
    assert.equal(res.statusCode, 200);
    const posted = await Expense.find({ restaurantId: rid }).lean();
    assert.equal(posted.length, 1);
    assert.equal(posted[0].amount, expense.amount);
    assert.ok(res.body.run.expenseId);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/controllers/payroll.pay.test.js`
Expected: FAIL — `ctrl.payRun is not a function`.

- [ ] **Step 3: Add the pay handler**

Append to `server/src/controllers/payroll.controller.js`:

```js
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import { PAY_RUN_PAYMENT_MODES } from '../models/PayRun.js';
```

```js
const SALARY_CATEGORY_NAME = 'Salary / Wages';

/**
 * Mark the run paid and post it to the books. Owner only. Terminal.
 *
 * ONE expense for the run's net total, not one per person: per-person detail
 * lives on the run and its payslips, and twenty expense rows a month would
 * bury the rest of the P&L to duplicate data that is already better held
 * elsewhere. `pnlGroup: 'labour'` picks it up, and Labour % stops being a
 * figure the owner types in by hand — which is the reason this whole programme
 * exists.
 *
 * Ordering matches `approveRun`: the status compare-and-set first (so two
 * clicks cannot post two expenses), then the expense, then the link. A crash
 * in between leaves a paid run with `expenseId: null`, which this endpoint
 * repairs when called again.
 */
export async function payRun(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const paymentMode = String(req.body?.paymentMode || '');
    // `payroll` is excluded by the enum on purpose: that mode describes a
    // recovery moving INSIDE the C1 ledger, never how the business paid wages
    // out. `Expense.paymentMode` would refuse it anyway.
    if (!PAY_RUN_PAYMENT_MODES.includes(paymentMode)) {
      return res.status(400).json({ error: `paymentMode must be one of ${PAY_RUN_PAYMENT_MODES.join(', ')}` });
    }

    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'draft') {
      return res.status(409).json({ error: 'Approve this pay run before paying it' });
    }
    if (run.status === 'approved' && !run.approval?.ledgerApplied) {
      return res.status(409).json({ error: 'This pay run is not fully approved yet — approve it again to finish' });
    }
    // "Already paid" only really means done once the expense it claimed
    // actually exists — a claimed-but-uncreated id (see doc comment above)
    // must stay recoverable, never be read as finished.
    if (run.status === 'paid' && run.expenseId) {
      const settled = await Expense.exists({ _id: run.expenseId, restaurantId });
      if (settled) return res.status(409).json({ error: 'This pay run is already paid' });
    }

    const needsExpense = (run.totals?.netPay || 0) > 0;
    let category = null;
    if (needsExpense) {
      category = await ExpenseCategory.findOne({
        name: SALARY_CATEGORY_NAME, archived: { $ne: true },
        $or: [{ restaurantId: null }, { restaurantId }],
      }).select('_id').lean();
      if (!category) {
        // Checked BEFORE any claim or write: a run marked paid (or left
        // claiming an id) with no expense behind it is a month missing from
        // the P&L, and nothing on the screen would say so.
        return res.status(400).json({
          error: `The "${SALARY_CATEGORY_NAME}" expense category is missing. Run \`npm run seed:expense-categories\` and pay this run again.`,
        });
      }
    }

    const paidAt = new Date();
    let final = run;
    let claimedId = null;

    if (run.status !== 'paid') {
      // Fresh pay: mint the id now and fold the claim into the SAME
      // compare-and-set that flips the status, so "flip to paid" and "win the
      // right to create the expense" are one atomic write, not two.
      claimedId = needsExpense ? new mongoose.Types.ObjectId() : null;
      final = await PayRun.findOneAndUpdate(
        { _id: run._id, restaurantId, status: 'approved' },
        { $set: { status: 'paid', paidAt, paymentMode, expenseId: claimedId } },
        { new: true, runValidators: true }
      ).lean();
      if (!final) return res.status(409).json({ error: 'This pay run changed while it was being paid' });
    } else if (run.expenseId) {
      // Orphaned claim: `run.expenseId` is set but `Expense.exists` above
      // found nothing under it. Reuse the SAME id — never mint a new one —
      // so the create below is a repair, not a second expense.
      claimedId = needsExpense ? run.expenseId : null;
    } else if (needsExpense) {
      // Paid, but never claimed at all (an earlier attempt crashed before
      // any claim landed). Claim with its own conditional update so two
      // concurrent repairs cannot both win the right to create.
      const mintedId = new mongoose.Types.ObjectId();
      const claim = await PayRun.findOneAndUpdate(
        { _id: run._id, restaurantId, expenseId: null },
        { $set: { expenseId: mintedId } },
        { new: true }
      ).lean();
      if (claim) {
        final = claim;
        claimedId = mintedId;
      } else {
        // Someone else claimed it first — the expense is theirs to create.
        final = await scopedRun(req).lean();
      }
    }
    // else: paid, expenseId null, nothing owed — nothing to claim or create.

    if (claimedId) {
      try {
        await Expense.create({
          _id: claimedId,
          restaurantId,
          type: 'expense',
          // CORRECTED after the whole-branch review (findings I1, N4, N1) —
          // the code below is what SHIPPED; this plan originally said
          // `amount: run.totals.netPay` and `occurredAt: paidAt` and set no
          // `cashSource`. All three were wrong: net books the cost net of a
          // loan repayment, `paidAt` buckets every run into the month AFTER
          // the one it pays for, and the schema default `'drawer'` made a
          // cash run a same-day till shortfall. See the ledger's Fix wave.
          amount: grossEarned, // toPaise(sum of lines' grossBeforeRecovery)
          occurredAt: monthBounds(run.period.year, run.period.month).to,
          cashSource: 'reserve',
          category: category._id,
          subCategory: `Payroll ${periodLabel(run.period)}`,
          paymentMode,
          paidTo: `Team payroll — ${periodLabel(run.period)}`,
          recordedBy: { userId: req.user?.id ?? null, name: req.user?.name || '', role: req.user?.role || '' },
          approval: {
            status: 'approved', by: req.user?.id ?? null, byName: req.user?.name || '', at: paidAt, note: '',
          },
          notes: `Pay run for ${periodLabel(run.period)} — ${run.totals.headcount} people`,
        });
      } catch (err) {
        if (err.code !== 11000) throw err;
        // Already created under this id — a concurrent claimant (or an
        // earlier attempt) beat us to the insert. Nothing further to do.
      }
    }

    return res.json({ run: final, label: periodLabel(final.period) });
  } catch (err) {
    return respondToError(err, res, next);
  }
}
```

- [ ] **Step 4: Mount the route**

```js
router.post('/:restaurantId/hr/payroll/:runId/pay', ...gate(...requireOwner), validateObjectId('runId'), payroll.payRun);
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/payroll.pay.test.js src/services/pnl.service.test.js`
Expected: PASS — 8 new tests, and the P&L service (which reads the category this posts to) unchanged.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/payroll.controller.js server/src/controllers/payroll.pay.test.js \
  server/src/routes/hr.routes.js
git commit -m "feat(hr): pay a run — one Salary / Wages expense, and Labour % becomes real"
```

---

### Task 8: The attendance collision — a locked day inside a paid month stays locked

**Files:**
- Modify: `server/src/controllers/attendance.controller.js` (`reopenDay`)
- Test: `server/src/controllers/attendanceReopenCollision.test.js`

**Interfaces:**
- Consumes: `PayRun` (Task 2)
- Produces: nothing new — `reopenDay` gains a 409

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/attendanceReopenCollision.test.js
//
// The known collision between projects A and C. A's reopen endpoint can unlock
// a day inside a period that has already been paid, and re-marking it would
// leave the register disagreeing with the payslip and the bank. A draft run
// imposes nothing — that window is exactly when corrections are cheap.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import DailyAttendance from '../models/DailyAttendance.js';
import PayRun from '../models/PayRun.js';
import { reopenDay } from './attendance.controller.js';
import { utc, wipe, seedRestaurant, seedPerson, mockRes, next } from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const req = (date) => ({
  params: { restaurantId: rid, date },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' },
  body: {},
});
const run = (status) => PayRun.create({
  restaurantId: rid, period: { year: 2026, month: 9 }, status, rulesSnapshot: {},
});

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await DailyAttendance.create({
    restaurantId: rid, date: utc(12), status: 'locked', lockedAt: new Date(),
    entries: [{ staffId, status: 'present', inTime: '09:00' }],
  });
});

describe('reopenDay inside a pay run', () => {
  test('with no run at all, the day re-opens as before', async () => {
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'draft');
  });

  test('a DRAFT run imposes nothing', async () => {
    await run('draft');
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
  });

  test('an APPROVED run refuses with 409 and the day stays locked', async () => {
    await run('approved');
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /September 2026/);
    assert.match(res.body.error, /approved/);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'locked');
  });

  test('a PAID run refuses too', async () => {
    await run('paid');
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /paid/);
  });

  test("a run for a DIFFERENT month does not lock this day", async () => {
    await PayRun.create({
      restaurantId: rid, period: { year: 2026, month: 8 }, status: 'paid', rulesSnapshot: {},
    });
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
  });

  test("another restaurant's paid run does not lock this day", async () => {
    const other = await seedRestaurant();
    await PayRun.create({
      restaurantId: other, period: { year: 2026, month: 9 }, status: 'paid', rulesSnapshot: {},
    });
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/controllers/attendanceReopenCollision.test.js`
Expected: FAIL — the approved and paid cases return 200 and unlock the day.

- [ ] **Step 3: Add the guard**

In `server/src/controllers/attendance.controller.js`, add the imports:

```js
import PayRun from '../models/PayRun.js';
import { periodLabel } from '../services/payrollPeriod.service.js';
```

and in `reopenDay`, between the `doc.status !== 'locked'` check and `doc.status = 'draft'`:

```js
    /**
     * A locked day inside an approved or paid pay run cannot be re-opened.
     *
     * The run has frozen this day's figures — and if it is paid, the money has
     * left. Re-marking the register afterwards leaves it disagreeing with a
     * payslip somebody has been handed, silently. Corrections ride the NEXT
     * period as an explicit pay adjustment, which is the same argument C1
     * makes for never deleting a ledger row: the wrong number was paid, and
     * the record should say so rather than quietly stop being wrong.
     *
     * A DRAFT run imposes nothing. That window is exactly when corrections are
     * cheap — the draft is recomputed from whatever the register says next.
     */
    const run = await PayRun.findOne({
      restaurantId,
      'period.year': date.getUTCFullYear(),
      'period.month': date.getUTCMonth() + 1,
      status: { $in: ['approved', 'paid'] },
    }).select('status period').lean();
    if (run) {
      return res.status(409).json({
        error: `${periodLabel(run.period)} payroll is already ${run.status}, so this day cannot be re-opened. Record the correction as a pay adjustment in the next period.`,
        payRun: { status: run.status, period: run.period },
      });
    }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/attendanceReopenCollision.test.js src/controllers/attendance.getDay.test.js src/controllers/attendance.patchDay.test.js src/services/attendanceLock.service.test.js`
Expected: PASS — 6 new tests, project A's own suites unchanged.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/attendance.controller.js server/src/controllers/attendanceReopenCollision.test.js
git commit -m "fix(hr): a locked day inside an approved or paid pay run refuses to re-open"
```

---

### Task 9: The payslip

**Files:**
- Create: `server/src/services/payslip.service.js`
- Modify: `server/src/controllers/payroll.controller.js`, `server/src/routes/hr.routes.js`
- Test: `server/src/services/payslip.service.test.js`, `server/src/controllers/payroll.payslip.test.js`

**Interfaces:**
- Consumes: `pdfkit`, a `PayRun` line, the `Restaurant` (name/address), `periodLabel`
- Produces:
  - `generatePayslipPdf({ restaurant, period, line }) → Promise<Buffer>`
  - `payslip(req, res, next)`; route `GET /:runId/payslip/:staffId`

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/payslip.service.test.js
//
// A PDF is hard to assert on, so this checks the two things that actually
// matter: it is a PDF, and it does not throw on any line shape the run can
// produce — including the awkward ones (no wage, a deduction bigger than the
// pay, an over-recovery). A payslip that crashes on the one person whose month
// was complicated is worse than no payslip.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generatePayslipPdf } from './payslip.service.js';

const restaurant = { name: 'Sip & Kush', address: '12 MG Road, Bengaluru', gstin: '29ABCDE1234F1Z5' };
const period = { year: 2026, month: 9 };
const line = (over = {}) => ({
  staffId: 'S1', name: 'Ramesh', designation: 'Cook', wageBasis: 'monthly', wageAmount: 30000,
  dayCounts: { present: 26, halfDay: 0, weekOff: 4, paidLeave: 0, unpaidLeave: 0, absent: 0, lateDays: 6 },
  hoursWorked: 0, shiftCount: 0,
  earnings: { base: 30000, overtime: 0, incentives: 500 },
  deductions: [{ ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 }, days: 2, amount: 2000 }],
  grossBeforeRecovery: 28500, advanceRecovered: 1000, overRecoveryReturned: 0, netPay: 27500,
  adjustmentIds: [], payable: true, blockers: [],
  ...over,
});

describe('generatePayslipPdf', () => {
  test('produces a PDF', async () => {
    const buf = await generatePayslipPdf({ restaurant, period, line: line() });
    assert.ok(Buffer.isBuffer(buf));
    assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    assert.ok(buf.length > 1000, 'a payslip with content is not 200 bytes');
  });

  test('survives every awkward line the run can hand it', async () => {
    const shapes = [
      line({ deductions: [] }),
      line({ earnings: { base: 0, overtime: 0, incentives: 0 }, grossBeforeRecovery: 0, netPay: 0 }),
      line({ overRecoveryReturned: 800, netPay: 29300 }),
      line({ wageBasis: 'hourly', wageAmount: 100, hoursWorked: 180, earnings: { base: 17000, overtime: 1500, incentives: 0 } }),
      line({ wageBasis: null, wageAmount: null, payable: false, blockers: [{ date: null, reason: 'no_wage' }] }),
      line({ name: '', designation: '' }),
      line({ deductions: Array.from({ length: 8 }, (_, i) => ({ ruleKey: `r${i}`, label: `Rule ${i}`, basis: {}, days: 1, amount: 100 })) }),
    ];
    for (const l of shapes) {
      // eslint-disable-next-line no-await-in-loop
      const buf = await generatePayslipPdf({ restaurant, period, line: l });
      assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    }
  });

  test('a restaurant with no address or GSTIN still gets a payslip', async () => {
    const buf = await generatePayslipPdf({ restaurant: { name: 'Cafe' }, period, line: line() });
    assert.equal(buf.subarray(0, 4).toString(), '%PDF');
  });
});
```

```js
// server/src/controllers/payroll.payslip.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const draftRun = async () => {
  const res = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), res, next);
  return res.body.run;
};
const slip = async (runId, sid) => {
  const res = mockRes();
  await ctrl.payslip(ownerReq(rid, { params: { runId: String(runId), staffId: String(sid) } }), res, next);
  return res;
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([PayRun.init(), LedgerLock.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await seedWholeMonth(rid, [staffId]);
});

describe('GET /:runId/payslip/:staffId', () => {
  // A draft payslip is a document that can change after somebody has been
  // handed it.
  test('a draft run has no payslips', async () => {
    const run = await draftRun();
    const res = await slip(run._id, staffId);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /approved/i);
  });

  test('an approved run returns a PDF with a filename', async () => {
    const run = await draftRun();
    const a = mockRes();
    await ctrl.approveRun(ownerReq(rid, { params: { runId: String(run._id) } }), a, next);

    const res = await slip(run._id, staffId);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Content-Type'], 'application/pdf');
    assert.match(res.headers['Content-Disposition'], /attachment; filename="payslip-.*2026-09\.pdf"/);
    assert.equal(res.body.subarray(0, 4).toString(), '%PDF');
  });

  test('somebody with no line on this run gets a 404, not an empty slip', async () => {
    const run = await draftRun();
    const a = mockRes();
    await ctrl.approveRun(ownerReq(rid, { params: { runId: String(run._id) } }), a, next);
    const res = await slip(run._id, new mongoose.Types.ObjectId());
    assert.equal(res.statusCode, 404);
  });

  test("another restaurant's run does not resolve", async () => {
    const run = await draftRun();
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.payslip(
      ownerReq(other, { params: { runId: String(run._id), staffId: String(staffId) } }), res, next,
    );
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/services/payslip.service.test.js src/controllers/payroll.payslip.test.js`
Expected: FAIL — `Cannot find module './payslip.service.js'`.

- [ ] **Step 3: Write the payslip service**

```js
// server/src/services/payslip.service.js
import PDFDocument from 'pdfkit';
import { periodLabel } from './payrollPeriod.service.js';

/**
 * One person, one month, on one page.
 *
 * Follows `invoice.service.js`: PDFKit, chunks collected off the stream, a
 * Buffer resolved on 'end' — the controller sends bytes and nothing touches
 * the disk.
 *
 * Every deduction is its own labelled line, which is the entire reason the
 * rules engine produces rows instead of a total. A payslip reading "deductions
 * ₹1,200" starts arguments; one reading "6 lates → 2 days · ₹1,200" ends them.
 */
const INK = '#0f172a';
const BODY = '#334155';
const MUTED = '#64748b';
const RULE = '#e2e8f0';
const M = 44;

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const BASIS_LABEL = {
  monthly: 'Monthly salary', daily: 'Daily wage', per_shift: 'Per shift', hourly: 'Hourly',
};

export function generatePayslipPdf({ restaurant, period, line }) {
  const doc = new PDFDocument({ size: 'A4', margin: M });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const buffer = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const RIGHT = doc.page.width - M;
  const label = periodLabel(period);

  // Header
  doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(restaurant?.name || 'Payslip', M, M);
  doc.font('Helvetica').fontSize(9).fillColor(MUTED);
  if (restaurant?.address) doc.text(String(restaurant.address), M, doc.y + 2, { width: 300 });
  if (restaurant?.gstin) doc.text(`GSTIN: ${restaurant.gstin}`, M, doc.y + 1, { width: 300 });
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK)
    .text('PAYSLIP', RIGHT - 200, M, { width: 200, align: 'right', characterSpacing: 1.2 });
  doc.font('Helvetica').fontSize(10).fillColor(BODY)
    .text(label, RIGHT - 200, M + 16, { width: 200, align: 'right' });

  let y = Math.max(doc.y, M + 56) + 14;
  doc.moveTo(M, y).lineTo(RIGHT, y).strokeColor(RULE).lineWidth(1).stroke();
  y += 14;

  // Who
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(line.name || '—', M, y);
  doc.font('Helvetica').fontSize(9.5).fillColor(MUTED)
    .text([line.designation, line.wageBasis ? BASIS_LABEL[line.wageBasis] || line.wageBasis : 'No wage set']
      .filter(Boolean).join(' · '), M, y + 15);
  if (Number.isFinite(line.wageAmount)) {
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED)
      .text(`Rate: ${money(line.wageAmount)}`, RIGHT - 220, y, { width: 220, align: 'right' });
  }
  y += 40;

  // Attendance summary — the figures every deduction below is derived from.
  const dc = line.dayCounts || {};
  const summary = [
    ['Present', dc.present], ['Half days', dc.halfDay], ['Weekly off', dc.weekOff],
    ['Paid leave', dc.paidLeave], ['Unpaid leave', dc.unpaidLeave], ['Absent', dc.absent],
    ['Late days', dc.lateDays],
  ].filter(([, v]) => Number.isFinite(v));
  if (line.hoursWorked) summary.push(['Hours', line.hoursWorked]);
  if (line.shiftCount) summary.push(['Shifts', line.shiftCount]);

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text('ATTENDANCE', M, y, { characterSpacing: 0.6 });
  y += 14;
  const colW = (RIGHT - M) / 4;
  summary.forEach(([k, v], i) => {
    const cx = M + (i % 4) * colW;
    const cy = y + Math.floor(i / 4) * 26;
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(k, cx, cy, { width: colW - 8 });
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(String(v), cx, cy + 11, { width: colW - 8 });
  });
  y += Math.ceil(summary.length / 4) * 26 + 12;

  // The money, one row at a time.
  const row = (labelText, value, opts = {}) => {
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.big ? 11.5 : 9.5)
      .fillColor(opts.color || (opts.bold ? INK : BODY));
    doc.text(labelText, M, y, { width: RIGHT - M - 130 });
    doc.text(value, RIGHT - 130, y, { width: 130, align: 'right' });
    y += opts.big ? 20 : 16;
  };
  const divider = () => {
    doc.moveTo(M, y + 2).lineTo(RIGHT, y + 2).strokeColor(RULE).lineWidth(1).stroke();
    y += 10;
  };

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text('EARNINGS', M, y, { characterSpacing: 0.6 });
  y += 15;
  row('Basic', money(line.earnings?.base));
  if (line.earnings?.overtime) row('Overtime', money(line.earnings.overtime));
  if (line.earnings?.incentives) row('Incentives', money(line.earnings.incentives));
  divider();

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text('DEDUCTIONS', M, y, { characterSpacing: 0.6 });
  y += 15;
  if (!(line.deductions || []).length) {
    row('None', money(0));
  } else {
    for (const d of line.deductions) row(d.label || d.ruleKey, `- ${money(d.amount)}`);
  }
  divider();

  row('Gross for the month', money(line.grossBeforeRecovery), { bold: true });
  if (line.advanceRecovered) row('Advance recovered', `- ${money(line.advanceRecovered)}`);
  if (line.overRecoveryReturned) row('Excess recovery returned', money(line.overRecoveryReturned));
  divider();
  row('Net pay', money(line.netPay), { bold: true, big: true });

  if (!line.payable) {
    y += 6;
    doc.font('Helvetica-Oblique').fontSize(9).fillColor('#b45309')
      .text('This month could not be fully calculated — see the payroll screen.', M, y, { width: RIGHT - M });
    y += 16;
  }

  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(
    'Computed from the locked attendance register for this period. Not a statutory document — no PF, ESI, PT or TDS is computed.',
    M, doc.page.height - M - 24, { width: RIGHT - M, align: 'center' },
  );

  doc.end();
  return buffer;
}
```

- [ ] **Step 4: Add the endpoint**

Append to `server/src/controllers/payroll.controller.js`:

```js
import { generatePayslipPdf } from '../services/payslip.service.js';
```

```js
/**
 * One person's payslip. Approved or paid runs only — a draft payslip is a
 * document that can change after somebody has been handed it.
 *
 * Delivery is out of scope: sending salary data over the Baileys WhatsApp
 * transport needs an opt-out and a failure path, and the surface staff would
 * read it on is project B.
 */
export async function payslip(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'draft') {
      return res.status(400).json({ error: 'A payslip is only available once the run is approved' });
    }

    const line = (run.lines || []).find((l) => String(l.staffId) === String(req.params.staffId));
    if (!line) return res.status(404).json({ error: 'This person has no line on this pay run' });

    const restaurant = await Restaurant.findById(restaurantId).select('name address gstin').lean();
    const buffer = await generatePayslipPdf({ restaurant, period: run.period, line });

    const slug = String(line.name || 'staff').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'staff';
    const stamp = `${run.period.year}-${String(run.period.month).padStart(2, '0')}`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="payslip-${slug}-${stamp}.pdf"`);
    return res.send(buffer);
  } catch (err) {
    return respondToError(err, res, next);
  }
}
```

- [ ] **Step 5: Mount the route**

```js
router.get('/:restaurantId/hr/payroll/:runId/payslip/:staffId', ...gate(...requireOwner), validateObjectId('runId'), payroll.payslip);
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd server && node --test src/services/payslip.service.test.js src/controllers/payroll.payslip.test.js`
Expected: PASS — 3 + 4 new tests.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/payslip.service.js server/src/services/payslip.service.test.js \
  server/src/controllers/payroll.controller.js server/src/controllers/payroll.payslip.test.js \
  server/src/routes/hr.routes.js
git commit -m "feat(hr): payslip PDF — every deduction as its own labelled line"
```

---

### Task 10: The payout sheet, and the bank fields it reads

**Files:**
- Create: `server/src/services/payoutSheet.service.js`
- Modify: `server/src/models/StaffEmployment.js`, `server/src/controllers/staffEmployment.controller.js`
- Modify: `server/src/controllers/payroll.controller.js`, `server/src/routes/hr.routes.js`
- Test: `server/src/services/payoutSheet.service.test.js`, `server/src/controllers/payroll.payoutSheet.test.js`, and a new describe block in `server/src/controllers/staffEmployment.controller.test.js`

**Interfaces:**
- Consumes: a `PayRun`, `StaffEmployment` rows, `csvSafe` from `controllers/dataExport.controller.js`
- Produces:
  - `buildPayoutRows({ run, employments }) → [{ name, accountNumber, ifsc, amount, reference }]` — **pure**
  - `PAYOUT_COLUMNS` — the CSV header order
  - `payoutSheet(req, res, next)`; route `GET /:runId/payout-sheet`
  - `StaffEmployment.bankAccountNumber`, `StaffEmployment.bankIfsc` — optional, owner-only to change

> **Scope note.** **[DECIDED 2026-09-21]** Payouts end at this sheet: there is no bank connection and no automated transfer, so there is nothing per-bank to choose. One generic CSV, in the shape the spec already fixed (`{ name, accountNumber, ifsc, amount, reference }`), and the owner pays however they already pay. The spec's `[OPEN]` on HDFC/ICICI/SBI/Axis column layouts is closed by the feature not needing them.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/payoutSheet.service.test.js
//
// Pure. The sheet is what the owner actually pays from, so the rules about
// what does NOT appear on it matter as much as the columns: a zero line is not
// a payment, and somebody with no bank details still has to be visible or they
// get silently skipped on payday.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayoutRows, PAYOUT_COLUMNS } from './payoutSheet.service.js';

const run = (lines) => ({
  _id: 'R1', period: { year: 2026, month: 9 }, lines,
});
const line = (over = {}) => ({ staffId: 'S1', name: 'Ramesh', netPay: 27500, ...over });
const emp = (over = {}) => ({ staffId: 'S1', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234', ...over });

describe('buildPayoutRows', () => {
  test('one row per person, with the net figure and a reference', () => {
    const rows = buildPayoutRows({ run: run([line()]), employments: [emp()] });
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], {
      name: 'Ramesh', accountNumber: '123456789012', ifsc: 'HDFC0001234',
      amount: 27500, reference: 'PAYROLL-2026-09-Ramesh',
    });
  });

  test('the columns are fixed and in a stated order', () => {
    assert.deepEqual(PAYOUT_COLUMNS, ['name', 'accountNumber', 'ifsc', 'amount', 'reference']);
  });

  test('somebody with no bank details is still listed, with the cells blank', () => {
    const rows = buildPayoutRows({ run: run([line()]), employments: [emp({ bankAccountNumber: undefined, bankIfsc: undefined })] });
    assert.equal(rows[0].accountNumber, '');
    assert.equal(rows[0].ifsc, '');
    assert.equal(rows[0].amount, 27500, 'they are still owed the money');
  });

  test('a person with an employment record missing entirely still appears', () => {
    const rows = buildPayoutRows({ run: run([line()]), employments: [] });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].accountNumber, '');
  });

  test('a zero net line is not a payment and is left off', () => {
    const rows = buildPayoutRows({
      run: run([line(), line({ staffId: 'S2', name: 'Sunita', netPay: 0 })]),
      employments: [emp()],
    });
    assert.deepEqual(rows.map((r) => r.name), ['Ramesh']);
  });

  test('the reference is unique per person within the month', () => {
    const rows = buildPayoutRows({
      run: run([line(), line({ staffId: 'S2', name: 'Sunita', netPay: 100 })]),
      employments: [emp(), emp({ staffId: 'S2' })],
    });
    assert.equal(new Set(rows.map((r) => r.reference)).size, 2);
  });

  test('two people with the same name still get distinct references', () => {
    const rows = buildPayoutRows({
      run: run([line(), line({ staffId: 'S2', netPay: 100 })]),
      employments: [emp(), emp({ staffId: 'S2' })],
    });
    assert.equal(new Set(rows.map((r) => r.reference)).size, 2);
  });
});
```

```js
// server/src/controllers/payroll.payoutSheet.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import PayRun from '../models/PayRun.js';
import LedgerLock from '../models/LedgerLock.js';
import StaffEmployment from '../models/StaffEmployment.js';
import * as ctrl from './payroll.controller.js';
import {
  wipe, seedRestaurant, seedPerson, seedWholeMonth, mockRes, next, ownerReq,
} from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const approvedRun = async () => {
  const c = mockRes();
  await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
  const a = mockRes();
  await ctrl.approveRun(ownerReq(rid, { params: { runId: String(c.body.run._id) } }), a, next);
  return a.body.run;
};
const sheet = async (runId) => {
  const res = mockRes();
  await ctrl.payoutSheet(ownerReq(rid, { params: { runId: String(runId) } }), res, next);
  return res;
};

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await Promise.all([PayRun.init(), LedgerLock.init()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' } });
  await seedWholeMonth(rid, [staffId]);
});

describe('GET /:runId/payout-sheet', () => {
  test('an approved run exports a CSV with a header and one row per person', async () => {
    const run = await approvedRun();
    const res = await sheet(run._id);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Content-Type'], 'text/csv; charset=utf-8');
    assert.match(res.headers['Content-Disposition'], /attachment; filename="payout-2026-09\.csv"/);
    const lines = String(res.body).trim().split('\n');
    assert.equal(lines[0].trim(), 'name,accountNumber,ifsc,amount,reference');
    assert.equal(lines.length, 2);
    assert.match(lines[1], /Ramesh,123456789012,HDFC0001234,30000/);
  });

  test('a draft run has no sheet — a draft is not a thing to pay from', async () => {
    const c = mockRes();
    await ctrl.computeRun(ownerReq(rid, { params: { year: '2026', month: '9' } }), c, next);
    const res = await sheet(c.body.run._id);
    assert.equal(res.statusCode, 400);
  });

  // dataExport.controller.js's csvSafe exists for exactly this: a name is
  // free text, and Excel executes a cell that starts with `=`.
  test('a name that looks like a formula is neutralised', async () => {
    const { staffId: sneaky } = await seedPerson(rid, '=HYPERLINK("http://x","clickme")');
    await seedWholeMonth(rid, [sneaky]);
    const run = await approvedRun();
    const res = await sheet(run._id);
    assert.match(String(res.body), /"'=HYPERLINK/, 'the cell must be prefixed so a spreadsheet treats it as text');
  });

  test("another restaurant's run does not resolve", async () => {
    const run = await approvedRun();
    const other = await seedRestaurant();
    const res = mockRes();
    await ctrl.payoutSheet(ownerReq(other, { params: { runId: String(run._id) } }), res, next);
    assert.equal(res.statusCode, 404);
  });
});
```

Append to `server/src/controllers/staffEmployment.controller.test.js`:

```js
describe('bank details', () => {
  // Same reasoning as the wage fields: a manager may set someone up, but
  // account numbers are what the payout sheet pays into, so only the owner
  // changes them. Per-field, because the route is owner-or-manager.
  test('the owner can set them and they round-trip', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(ownerReq({
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234',
    }), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffEmployment.findOne({ staffId }).lean();
    assert.equal(doc.bankAccountNumber, '123456789012');
    assert.equal(doc.bankIfsc, 'HDFC0001234');
  });

  test('a manager cannot change an account number', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012' } }, { upsert: false });
    const res = mockRes();
    await ctrl.upsertEmployment(managerReq({
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '999999999999',
    }), res, next);
    assert.equal(res.statusCode, 403);
    assert.equal((await StaffEmployment.findOne({ staffId }).lean()).bankAccountNumber, '123456789012');
  });

  test('a manager resending the STORED account number is not refused', async () => {
    await StaffEmployment.updateOne({ staffId }, { $set: { bankAccountNumber: '123456789012' } });
    const res = mockRes();
    await ctrl.upsertEmployment(managerReq({
      dutyStart: '09:00', dutyEnd: '18:00', bankAccountNumber: '123456789012', designation: 'Head cook',
    }), res, next);
    assert.equal(res.statusCode, 200);
  });

  test('an unusable IFSC or account number is refused with 400', async () => {
    for (const body of [
      { bankIfsc: 'NOTANIFSC' }, { bankAccountNumber: '12ab' }, { bankAccountNumber: '1234567890123456789012' },
    ]) {
      const res = mockRes();
      await ctrl.upsertEmployment(ownerReq({ dutyStart: '09:00', dutyEnd: '18:00', ...body }), res, next);
      assert.equal(res.statusCode, 400, `${JSON.stringify(body)} must be refused`);
    }
  });
});
```

> Reuse whatever `mockRes` / `ownerReq` / `managerReq` / `staffId` helpers that file already defines; if it names them differently, keep its names and adapt this block rather than introducing a second set.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/services/payoutSheet.service.test.js src/controllers/payroll.payoutSheet.test.js src/controllers/staffEmployment.controller.test.js`
Expected: FAIL — `Cannot find module './payoutSheet.service.js'`, and the bank-field tests store nothing.

- [ ] **Step 3: Add the bank fields to the model**

In `server/src/models/StaffEmployment.js`, after `wageAmount`:

```js
    /**
     * Where the payout sheet pays. OPTIONAL and owner-only to change, on the
     * same per-field guard the wage fields already use — an account number is
     * not a duty timing.
     *
     * Payouts end at a sheet: there is no bank connection and no automated
     * transfer, so nothing here is ever sent anywhere. The owner reads these
     * numbers off the CSV and pays however they already pay.
     */
    bankAccountNumber: { type: String, trim: true, default: '' },
    bankIfsc: { type: String, trim: true, uppercase: true, default: '' },
```

- [ ] **Step 4: Extend the owner-only guard**

In `server/src/controllers/staffEmployment.controller.js`:

```js
const WAGE_FIELDS = ['wageBasis', 'wageAmount'];
/** Bank details ride the same per-field owner gate as pay: the route is
 *  owner-or-manager because a manager legitimately edits duty timings, and an
 *  account number is not one. */
const BANK_FIELDS = ['bankAccountNumber', 'bankIfsc'];
const OWNER_ONLY_FIELDS = [...WAGE_FIELDS, ...BANK_FIELDS];
```

Replace the manager check's field list with `OWNER_ONLY_FIELDS`:

```js
    if (!isOwner) {
      const changesOwnerOnly = OWNER_ONLY_FIELDS.some(
        (k) => Object.hasOwn(b, k) && b[k] != null && b[k] !== existing?.[k]
      );
      if (changesOwnerOnly) {
        return res.status(403).json({ error: 'Only the owner can change wages or bank details' });
      }
    }
```

Add validation beside the wage validation:

```js
    // Refused rather than stored malformed: a wrong IFSC is a payment that
    // bounces days later, by which time the payslip says it was paid.
    const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
    if (b.bankIfsc != null && String(b.bankIfsc).trim() !== '' && !IFSC.test(String(b.bankIfsc).trim().toUpperCase())) {
      return res.status(400).json({ error: 'bankIfsc must look like HDFC0001234' });
    }
    if (b.bankAccountNumber != null && String(b.bankAccountNumber).trim() !== ''
        && !/^\d{9,18}$/.test(String(b.bankAccountNumber).trim())) {
      return res.status(400).json({ error: 'bankAccountNumber must be 9 to 18 digits' });
    }
```

and extend the "only when supplied" copy loop:

```js
    for (const key of OWNER_ONLY_FIELDS) {
      if (Object.hasOwn(b, key)) update[key] = b[key];
    }
```

- [ ] **Step 5: Write the payout sheet service**

```js
// server/src/services/payoutSheet.service.js
/**
 * The run turned into the sheet the owner pays from.
 *
 * PURE. This is the end of the line for a payout: **[DECIDED 2026-09-21]**
 * there is no bank connection and no automated transfer, so there are no
 * per-bank column layouts to choose between and nothing here is ever
 * transmitted. One generic shape, in the order `PAYOUT_COLUMNS` states.
 *
 * Bank details may be MISSING and the row is still emitted, with the cells
 * blank: somebody whose account number has not been filled in is still owed
 * their wages, and dropping them from the sheet is how a person quietly does
 * not get paid.
 */
export const PAYOUT_COLUMNS = ['name', 'accountNumber', 'ifsc', 'amount', 'reference'];

export function buildPayoutRows({ run, employments }) {
  const byStaff = new Map((employments || []).map((e) => [String(e.staffId), e]));
  const stamp = `${run.period.year}-${String(run.period.month).padStart(2, '0')}`;

  const rows = (run.lines || [])
    // A zero is not a payment. It happens legitimately — a month whose
    // recovery took the whole wage — and a bank file of zero-rupee transfers
    // is a support call waiting to happen.
    .filter((line) => (line.netPay || 0) > 0)
    .map((line) => {
      const emp = byStaff.get(String(line.staffId)) || {};
      // The reference has to survive two people sharing a first name, so the
      // staff id disambiguates when the name alone is not unique enough (see
      // the dedup pass below — it is what actually guarantees uniqueness,
      // since two people can share both a name AND a bank account number,
      // e.g. neither has bank details on file yet).
      const slug = String(line.name || '').trim() || `staff-${String(line.staffId).slice(-6)}`;
      return {
        staffId: line.staffId,
        name: line.name || '',
        accountNumber: emp.bankAccountNumber || '',
        ifsc: emp.bankIfsc || '',
        amount: line.netPay,
        reference: `PAYROLL-${stamp}-${slug}`,
      };
    });

  // De-duplicate on the STAFF ID, not the account number: a bank reference
  // that collides is two payments a reconciliation cannot tell apart, and an
  // account-number-based tiebreaker fails exactly when it is needed most —
  // two people who share a name typically also share "no bank details yet".
  // The staff id is always unique, so it is what actually disambiguates.
  return rows.map((row) => {
    const clashes = rows.filter((r) => r.reference === row.reference).length > 1;
    const { staffId, ...rest } = row;
    if (!clashes) return rest;
    // Untruncated: the constraint is uniqueness, not brevity, and a sliced
    // ObjectId is a truncation, not a guarantee.
    return { ...rest, reference: `${row.reference}-${String(staffId)}` };
  });
}
```

> The de-duplicating second `.map` is why the "two people with the same name" test exists: a bank reference that collides is two payments a reconciliation cannot tell apart. It disambiguates on the STAFF ID, not on the account number — an earlier version of this plan used the account's last four digits, which cannot separate two same-named people who share an account number or, more commonly, both lack one, and so failed this plan's own test. If the names differ, the first pass already produced distinct references and this pass changes nothing.

- [ ] **Step 6: Add the endpoint**

Append to `server/src/controllers/payroll.controller.js`:

```js
import { stringify } from 'csv-stringify/sync';
import StaffEmployment from '../models/StaffEmployment.js';
import { buildPayoutRows, PAYOUT_COLUMNS } from '../services/payoutSheet.service.js';
import { csvSafe } from './dataExport.controller.js';
```

```js
/**
 * The payout sheet. Approved or paid runs only — a draft is not something to
 * pay from.
 *
 * `csvSafe` is imported rather than re-implemented: a staff name is free text
 * and a spreadsheet executes a cell beginning `=`, `+`, `-` or `@`. One
 * definition of that guard, in `dataExport.controller.js`, is the point —
 * a second copy is how one of them stops being fixed.
 */
export async function payoutSheet(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const run = await scopedRun(req).lean();
    if (!run) return res.status(404).json({ error: 'No such pay run' });
    if (run.status === 'draft') {
      return res.status(400).json({ error: 'A payout sheet is only available once the run is approved' });
    }

    const employments = await StaffEmployment.find({ restaurantId })
      .select('staffId bankAccountNumber bankIfsc').lean();
    const rows = buildPayoutRows({ run, employments }).map((row) => {
      const safe = {};
      for (const key of PAYOUT_COLUMNS) safe[key] = csvSafe(row[key]);
      return safe;
    });

    const stamp = `${run.period.year}-${String(run.period.month).padStart(2, '0')}`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="payout-${stamp}.csv"`);
    return res.send(stringify(rows, { header: true, columns: PAYOUT_COLUMNS }));
  } catch (err) {
    return respondToError(err, res, next);
  }
}
```

- [ ] **Step 7: Mount the route**

```js
router.get('/:restaurantId/hr/payroll/:runId/payout-sheet', ...gate(...requireOwner), validateObjectId('runId'), payroll.payoutSheet);
```

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd server && node --test src/services/payoutSheet.service.test.js src/controllers/payroll.payoutSheet.test.js src/controllers/staffEmployment.controller.test.js src/controllers/staffListNoWages.test.js`
Expected: PASS — 7 + 4 + 4 new tests, and the permanent "no wages on the staff list" guard still green (bank details went into `StaffEmployment`, not `Staff`).

- [ ] **Step 9: Commit**

```bash
git add server/src/services/payoutSheet.service.js server/src/services/payoutSheet.service.test.js \
  server/src/models/StaffEmployment.js server/src/controllers/staffEmployment.controller.js \
  server/src/controllers/staffEmployment.controller.test.js server/src/controllers/payroll.controller.js \
  server/src/controllers/payroll.payoutSheet.test.js server/src/routes/hr.routes.js
git commit -m "feat(hr): generic payout sheet CSV and the owner-only bank fields it reads"
```

---

### Task 11: Pin the gates

**Files:**
- Create: `server/src/routes/payrollRouteGates.test.js`
- Modify: `server/src/routes/hrFlagGate.test.js` (add the payroll routes to its `ROUTES` list)

**Interfaces:**
- Consumes: `routeHandlerNames` from `config/routeCoverage.js`, the mounted `app`
- Produces: nothing — this task adds only tests

- [ ] **Step 1: Write the failing test**

```js
// server/src/routes/payrollRouteGates.test.js
//
// Every payroll endpoint is OWNER-ONLY, including the reads, and that is the
// only place the distinction can be made: the `hr` permission module declares
// exactly one segment, so `hr:view` grants every GET in the module and there is
// no tick a restaurant could clear that hides the wage column from a manager.
// A regression here is silent — the screen would still work, for the wrong
// people.
//
// requireOwner and requireOwnerOrManager are distinguishable by their chain:
// only the owner-or-manager composite includes enforceModulePermissions.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames, collectMountedPaths } from '../config/routeCoverage.js';
import { moduleForPath } from '../config/modules.js';

const R = '/api/v1/restaurants/:restaurantId';
const names = (path, method) => routeHandlerNames(app, path, method);

const PAYROLL_ROUTES = [
  [`${R}/hr/payroll/rules`, 'GET'],
  [`${R}/hr/payroll/rules`, 'PUT'],
  [`${R}/hr/payroll`, 'GET'],
  [`${R}/hr/payroll/:year/:month/compute`, 'POST'],
  [`${R}/hr/payroll/:runId`, 'GET'],
  [`${R}/hr/payroll/:runId`, 'DELETE'],
  [`${R}/hr/payroll/:runId/approve`, 'POST'],
  [`${R}/hr/payroll/:runId/pay`, 'POST'],
  [`${R}/hr/payroll/:runId/payslip/:staffId`, 'GET'],
  [`${R}/hr/payroll/:runId/payout-sheet`, 'GET'],
];

describe('payroll route gates', () => {
  test('every payroll route is mounted', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      assert.ok(names(path, method), `${method} ${path} is not mounted`);
    }
  });

  test('every payroll route is owner-only — the GETs included', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      assert.ok(chain.includes('authenticate'), `${method} ${path} is unauthenticated`);
      assert.equal(
        chain.includes('enforceModulePermissions'), false,
        `${method} ${path} is gated for owner-or-manager; every payroll line carries a wage`,
      );
    }
  });

  test('every payroll route carries the outlet check, the HR flag and the plan gates', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      assert.ok(chain.includes('requireOutletMatch'), `${method} ${path} is missing requireOutletMatch`);
      assert.ok(chain.includes('requireHrFlag'), `${method} ${path} is missing requireHrFlag`);
      assert.ok(chain.includes('requireActivePlan'), `${method} ${path} is missing requireActivePlan`);
    }
  });

  test('the outlet check runs BEFORE the flag gate, so status codes are not an oracle', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      assert.ok(
        chain.indexOf('requireOutletMatch') < chain.indexOf('requireHrFlag'),
        `${method} ${path}: a cross-tenant caller must be refused before the flag is consulted`,
      );
    }
  });

  // The chain length is asserted because the checks above cannot be:
  // `authorize('owner')` is an anonymous closure, so a downgrade to a bare
  // `[authenticate]` chain would still satisfy "authenticate is present" and
  // "enforceModulePermissions is absent" — it would look owner-only while being
  // open to every logged-in role. Dropping the authorize drops one entry, and
  // that is visible. Same guard adjustmentRouteGates.test.js uses.
  test('the owner-only chain is the length it should be', () => {
    // authenticate · authorize('owner') · requireOutletMatch · requireHrFlag ·
    // requireActivePlan · requirePlanFeature('hr') · handler
    const WITHOUT_ID = 7;
    // ...plus validateObjectId('runId') on the routes that take one.
    const WITH_ID = 8;
    const expectations = new Map([
      [`GET ${R}/hr/payroll/rules`, WITHOUT_ID],
      [`PUT ${R}/hr/payroll/rules`, WITHOUT_ID],
      [`GET ${R}/hr/payroll`, WITHOUT_ID],
      [`POST ${R}/hr/payroll/:year/:month/compute`, WITHOUT_ID],
      [`GET ${R}/hr/payroll/:runId`, WITH_ID],
      [`DELETE ${R}/hr/payroll/:runId`, WITH_ID],
      [`POST ${R}/hr/payroll/:runId/approve`, WITH_ID],
      [`POST ${R}/hr/payroll/:runId/pay`, WITH_ID],
      [`GET ${R}/hr/payroll/:runId/payslip/:staffId`, WITH_ID],
      [`GET ${R}/hr/payroll/:runId/payout-sheet`, WITH_ID],
    ]);
    for (const [path, method] of PAYROLL_ROUTES) {
      const chain = names(path, method);
      const expected = expectations.get(`${method} ${path}`);
      assert.equal(
        chain.length, expected,
        `${method} ${path} has ${chain.length} middlewares, expected ${expected}: ${chain.join(' · ')}`,
      );
    }
  });

  test('every payroll path resolves to the hr module', () => {
    for (const [path, method] of PAYROLL_ROUTES) {
      const scoped = path.slice('/api/v1/restaurants'.length).replace(/:[a-zA-Z]+/g, 'RID');
      assert.equal(moduleForPath(scoped, method)?.key, 'hr', `${method} ${path} must resolve to hr`);
    }
  });

  // The rules routes are mounted BEFORE /payroll/:runId. Reversed, `GET
  // /payroll/rules` matches the :runId route first and validateObjectId refuses
  // the word "rules" with a 400 — a working endpoint broken by mount order
  // alone, and invisible to every assertion above, because both routes exist
  // either way. Express matches in registration order, so the order in the
  // decoded path list IS the behaviour.
  test('/payroll/rules is mounted before /payroll/:runId', () => {
    const paths = collectMountedPaths(app, '/api/v1/restaurants');
    const at = (suffix) => paths.findIndex((p) => p.endsWith(suffix));
    assert.ok(at('/hr/payroll/rules') >= 0, 'the rules route is not mounted');
    assert.ok(
      at('/hr/payroll/rules') < at('/hr/payroll/:runId'),
      'the rules route must be registered first or ":runId" swallows it',
    );
  });
});
```

In `server/src/routes/hrFlagGate.test.js`, extend the `ROUTES` list in `describe('every HR route carries the flag gate')`:

```js
    [`${R}/hr/payroll/rules`, 'GET'],
    [`${R}/hr/payroll/rules`, 'PUT'],
    [`${R}/hr/payroll`, 'GET'],
    [`${R}/hr/payroll/:year/:month/compute`, 'POST'],
    [`${R}/hr/payroll/:runId`, 'GET'],
    [`${R}/hr/payroll/:runId`, 'DELETE'],
    [`${R}/hr/payroll/:runId/approve`, 'POST'],
    [`${R}/hr/payroll/:runId/pay`, 'POST'],
    [`${R}/hr/payroll/:runId/payslip/:staffId`, 'GET'],
    [`${R}/hr/payroll/:runId/payout-sheet`, 'GET'],
```

- [ ] **Step 2: Run the tests**

Run: `cd server && node --test src/routes/payrollRouteGates.test.js src/routes/hrFlagGate.test.js src/routes/hrRouteGates.test.js src/routes/adjustmentRouteGates.test.js src/config/routeCoverage.test.js src/config/hrModule.test.js src/config/roleMatrix.test.js`
Expected: PASS. If the chain-length assertions fail, read the printed chain — the fix is the route composition in `hr.routes.js`, never the expected number.

> `roleMatrix.test.js` is in the list because `src/scripts/gen-role-matrix.js` derives a committed matrix from the mounted routes. If it fails, run `cd server && npm run gen:role-matrix` and commit the regenerated file with this task.

- [ ] **Step 3: Commit**

```bash
git add server/src/routes/payrollRouteGates.test.js server/src/routes/hrFlagGate.test.js
git commit -m "test(hr): pin every payroll endpoint owner-only, flag-gated and hr-resolved"
```

---

### Task 12: Client API, route and nav entry

**Files:**
- Create: `client/src/api/payroll.js`
- Modify: `client/src/App.jsx`, `client/src/layouts/OwnerLayout.jsx`
- Test: `client/src/layouts/__tests__/hrNav.test.jsx` (extend — one existing assertion changes)

**Interfaces:**
- Consumes: the ten routes from Tasks 1, 5, 6, 7, 9, 10
- Produces: `getRules(rid)`, `saveRules(rid, rules)`, `listRuns(rid)`, `computeRun(rid, year, month)`, `getRun(rid, runId)`, `deleteRun(rid, runId)`, `approveRun(rid, runId)`, `payRun(rid, runId, paymentMode)`, `downloadPayslip(rid, runId, staffId)`, `downloadPayoutSheet(rid, runId)`

- [ ] **Step 1: Write the failing test**

In `client/src/layouts/__tests__/hrNav.test.jsx`, **change** the existing three-link assertion and append a new describe block:

```jsx
  // CHANGED: payroll joins the module. Owner-only, so the list depends on role.
  it('shows the owner every HR link once the flag is on', () => {
    expect(hrLinks(growth({ hrms: true }))).toEqual([
      '/hr/attendance', '/hr/people', '/hr/adjustments', '/hr/payroll',
    ]);
  });

  it('shows a manager everything except payroll', () => {
    expect(hrLinks(growth({ hrms: true }), 'manager')).toEqual([
      '/hr/attendance', '/hr/people', '/hr/adjustments',
    ]);
  });
```

```jsx
describe('Payroll nav link', () => {
  const growth = (flags) => ({ segment: 'restro', plan: { tier: 'growth', isActive: true }, ...(flags ? { flags } : {}) });
  const link = (restaurant, role = 'owner') =>
    buildSidebarGroups(restaurant, role)
      .flatMap((g) => g.links)
      .find((l) => l.to === '/hr/payroll');

  it('is absent when flags.hrms is unset', () => {
    expect(link(growth())).toBeUndefined();
  });

  it('appears for an owner once the outlet is flagged on', () => {
    expect(link(growth({ hrms: true }))).toBeTruthy();
  });

  // Every payroll line carries a wage and the server refuses a manager on all
  // ten endpoints, reads included. A visible link they cannot use is a support
  // call; worse, it implies the data is theirs to see.
  it('is NOT offered to a manager, matching the server', () => {
    expect(link(growth({ hrms: true }), 'manager')).toBeUndefined();
  });

  it('is not offered to any other role either', () => {
    for (const role of ['kitchen', 'cashier', 'captain', 'accountant', 'supervisor']) {
      expect(link(growth({ hrms: true }), role), `role "${role}" must not see it`).toBeUndefined();
    }
  });

  it('stays hidden on a tier without the hr plan feature', () => {
    const starter = { segment: 'restro', plan: { tier: 'starter', isActive: true }, flags: { hrms: true } };
    expect(link(starter)).toBeUndefined();
  });

  it('does not move the landing page when the flag flips on', () => {
    for (const role of ['owner', 'manager']) {
      expect(landingPathFor(growth({ hrms: true }), role)).toBe(landingPathFor(growth(), role));
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd client && npx vitest run src/layouts/__tests__/hrNav.test.jsx`
Expected: FAIL — `/hr/payroll` is in no group.

- [ ] **Step 3: Write the client API module**

```js
// client/src/api/payroll.js
import axiosInstance from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/hr/payroll`;

export const getRules = (rid) => axiosInstance.get(`${base(rid)}/rules`).then((r) => r.data);
export const saveRules = (rid, rules) => axiosInstance.put(`${base(rid)}/rules`, { rules }).then((r) => r.data);

export const listRuns = (rid) => axiosInstance.get(base(rid)).then((r) => r.data);
export const computeRun = (rid, year, month) =>
  axiosInstance.post(`${base(rid)}/${year}/${month}/compute`).then((r) => r.data);
export const getRun = (rid, runId) => axiosInstance.get(`${base(rid)}/${runId}`).then((r) => r.data);
export const deleteRun = (rid, runId) => axiosInstance.delete(`${base(rid)}/${runId}`).then((r) => r.data);
export const approveRun = (rid, runId) => axiosInstance.post(`${base(rid)}/${runId}/approve`).then((r) => r.data);
export const payRun = (rid, runId, paymentMode) =>
  axiosInstance.post(`${base(rid)}/${runId}/pay`, { paymentMode }).then((r) => r.data);

/**
 * Both downloads go through axios and an object URL rather than a bare
 * `<a href>`: the link would carry no Authorization header, and these endpoints
 * are owner-only. Same shape as `api/reports.js`'s CSV and PDF downloads.
 */
async function download(url, filename) {
  const response = await axiosInstance.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

export const downloadPayslip = (rid, runId, staffId, filename = 'payslip.pdf') =>
  download(`${base(rid)}/${runId}/payslip/${staffId}`, filename);

export const downloadPayoutSheet = (rid, runId, filename = 'payout.csv') =>
  download(`${base(rid)}/${runId}/payout-sheet`, filename);
```

- [ ] **Step 4: Add the route and the nav entry**

In `client/src/App.jsx`, beside the other HR lazy imports:

```jsx
const PayrollPage = lazy(() => import('./pages/owner/hr/PayrollPage.jsx'));
```

and beside the other HR routes:

```jsx
<Route path="hr/payroll" element={<PayrollPage />} />
```

In `client/src/layouts/OwnerLayout.jsx`, after the Adjustments entry:

```jsx
    // Owner-only, unlike its three neighbours: the server refuses a manager on
    // every payroll endpoint including the GETs, because each line carries a
    // wage and `hr:view` cannot hide a column.
    { to: '/hr/payroll', label: 'Payroll', feature: 'hr', flag: 'hrms', roles: ['owner'] },
```

Create a placeholder `client/src/pages/owner/hr/PayrollPage.jsx` rendering only a `PageHeader` so the lazy import resolves; Task 13 replaces it wholesale.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/layouts/__tests__/hrNav.test.jsx src/layouts/__tests__/opsNavFlag.test.jsx && npx vite build`
Expected: PASS, and the build succeeds.

- [ ] **Step 6: Commit**

```bash
git add client/src/api/payroll.js client/src/App.jsx client/src/layouts/OwnerLayout.jsx \
  client/src/pages/owner/hr/PayrollPage.jsx client/src/layouts/__tests__/hrNav.test.jsx
git commit -m "feat(hr): payroll client API, route and owner-only nav entry"
```

---

### Task 13: The Payroll screen

**Files:**
- Modify: `client/src/pages/owner/hr/PayrollPage.jsx` (replace the placeholder wholesale)
- Test: `client/src/pages/owner/hr/__tests__/PayrollPage.test.jsx`

**Interfaces:**
- Consumes: every call from `client/src/api/payroll.js`
- Produces: the page component (default export)

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/hr/__tests__/PayrollPage.test.jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/payroll.js', () => ({
  getRules: vi.fn(),
  saveRules: vi.fn(),
  listRuns: vi.fn(),
  computeRun: vi.fn(),
  getRun: vi.fn(),
  deleteRun: vi.fn(),
  approveRun: vi.fn(),
  payRun: vi.fn(),
  downloadPayslip: vi.fn(),
  downloadPayoutSheet: vi.fn(),
}));

const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as api from '../../../../api/payroll.js';
import PayrollPage from '../PayrollPage.jsx';

const renderPage = () => render(<MemoryRouter><PayrollPage /></MemoryRouter>);

const RULES = {
  lateGraceMinutes: 10, latesPerDayCut: 3, absenceDeduction: 'full_day', halfDayThresholdHours: 4,
  overtimeMultiplier: 1.5, paidLeavePerYear: 12, leaveResetOn: 'financial_year',
  monthlyDaysBasis: 'calendar', advanceRecoveryMode: 'full', advanceRecoveryMaxPercent: 50,
};

const line = (over = {}) => ({
  staffId: 'S1', name: 'Ramesh', designation: 'Cook', wageBasis: 'monthly', wageAmount: 30000,
  dayCounts: { present: 26, halfDay: 0, weekOff: 4, paidLeave: 0, unpaidLeave: 0, absent: 0, lateDays: 6 },
  hoursWorked: 0, shiftCount: 0,
  earnings: { base: 30000, overtime: 0, incentives: 500 },
  deductions: [{ ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 }, days: 2, amount: 2000 }],
  grossBeforeRecovery: 28500, advanceRecovered: 1000, overRecoveryReturned: 0, netPay: 27500,
  adjustmentIds: [], payable: true, blockers: [],
  ...over,
});

const run = (over = {}) => ({
  _id: 'R1', period: { year: 2026, month: 9 }, status: 'draft', rulesSnapshot: RULES,
  lines: [line()],
  totals: { gross: 30500, deductions: 2000, incentives: 500, advanceRecovered: 1000, netPay: 27500, headcount: 1 },
  blockers: [],
  approval: { status: 'pending', byName: '', at: null, ledgerApplied: false },
  paidAt: null, paymentMode: null, expenseId: null,
  ...over,
});

// resetAllMocks, not clearAllMocks: `clear` leaves an unconsumed
// mockResolvedValueOnce queued, which leaks into the next test and makes
// failures order-dependent.
beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
  api.getRules.mockResolvedValue({ rules: RULES });
  api.listRuns.mockResolvedValue({ runs: [{ ...run(), lines: undefined, label: 'September 2026' }] });
  api.getRun.mockResolvedValue({ run: run(), label: 'September 2026' });
});

describe('PayrollPage', () => {
  test('shows the month, the people and their net pay', async () => {
    renderPage();
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText(/September 2026/)).toBeInTheDocument();
    expect(screen.getByText(/27,500/)).toBeInTheDocument();
  });

  test('a row expands to the deduction lines, by rule and count', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: /Ramesh/ }));
    expect(await screen.findByText('6 lates → 2 days')).toBeInTheDocument();
    expect(screen.getByText(/2,000/)).toBeInTheDocument();
  });

  test('computing a month calls the server and re-reads the run', async () => {
    api.computeRun.mockResolvedValue({ run: run(), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /recompute|compute/i }));
    await waitFor(() => expect(api.computeRun).toHaveBeenCalledWith('rest1', 2026, 9));
  });

  test('blockers are listed and Approve is disabled while any remain', async () => {
    api.getRun.mockResolvedValue({
      run: run({
        blockers: [{ date: '2026-09-12T00:00:00.000Z', staffId: 'S1', reason: 'incomplete_attendance' }],
        lines: [line({ payable: false, blockers: [{ date: '2026-09-12T00:00:00.000Z', reason: 'incomplete_attendance' }] })],
      }),
      label: 'September 2026',
    });
    renderPage();
    expect(await screen.findByText(/2026-09-12/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve/i })).toBeDisabled();
  });

  // The spec is explicit: the draft's figure is a PREVIEW, and the confirmation
  // must name the figure it is about to commit.
  test('Approve confirms with the total before it commits anything', async () => {
    api.approveRun.mockResolvedValue({ run: run({ status: 'approved' }), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    expect(await screen.findByText(/27,500/)).toBeInTheDocument();
    expect(api.approveRun).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    await waitFor(() => expect(api.approveRun).toHaveBeenCalledWith('rest1', 'R1'));
  });

  test('the table says the figures are a preview until the run is approved', async () => {
    renderPage();
    expect(await screen.findByText(/preview/i)).toBeInTheDocument();
  });

  test('an approved run offers Pay, a payout sheet and payslips — not Approve', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: true } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^mark paid$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /payout sheet/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /payslip/i })).toBeInTheDocument();
  });

  test('Pay asks for a payment mode and names the total', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: '2026-10-01T00:00:00.000Z', ledgerApplied: true } }),
      label: 'September 2026',
    });
    api.payRun.mockResolvedValue({ run: run({ status: 'paid' }), label: 'September 2026' });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /^mark paid$/i }));
    expect(await screen.findByText(/27,500/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    await waitFor(() => expect(api.payRun).toHaveBeenCalledWith('rest1', 'R1', expect.any(String)));
  });

  test('a paid run is read-only', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'paid', paidAt: '2026-10-01T00:00:00.000Z', paymentMode: 'bank', expenseId: 'E1' }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark paid/i })).not.toBeInTheDocument();
    expect(screen.getByText(/paid/i)).toBeInTheDocument();
  });

  test('a payslip download names the person and the month', async () => {
    api.getRun.mockResolvedValue({
      run: run({ status: 'approved', approval: { status: 'approved', byName: 'Owner', at: 'x', ledgerApplied: true } }),
      label: 'September 2026',
    });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /payslip/i }));
    await waitFor(() => expect(api.downloadPayslip).toHaveBeenCalledWith(
      'rest1', 'R1', 'S1', expect.stringMatching(/ramesh.*2026-09\.pdf/i),
    ));
  });

  test('the rules panel saves the knobs', async () => {
    api.saveRules.mockResolvedValue({ rules: { ...RULES, latesPerDayCut: 4 } });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /rules/i }));
    const field = await screen.findByLabelText(/lates per day cut/i);
    await userEvent.clear(field);
    await userEvent.type(field, '4');
    await userEvent.click(screen.getByRole('button', { name: /save rules/i }));
    await waitFor(() => expect(api.saveRules).toHaveBeenCalledWith(
      'rest1', expect.objectContaining({ latesPerDayCut: 4 }),
    ));
  });

  test('a month with no run yet says so and offers to compute it', async () => {
    api.listRuns.mockResolvedValue({ runs: [] });
    api.getRun.mockRejectedValue(new Error('should not be called'));
    renderPage();
    expect(await screen.findByText(/no pay run/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /compute/i })).toBeInTheDocument();
  });

  test('surfaces a failed load instead of an empty page', async () => {
    api.listRuns.mockRejectedValue({ response: { data: { error: 'payroll blew up' } } });
    renderPage();
    expect(await screen.findByText(/payroll blew up/i)).toBeInTheDocument();
  });

  test("surfaces the server's refusal when approval is blocked", async () => {
    api.approveRun.mockRejectedValue({
      response: { data: { error: 'This month cannot be approved yet — attendance is incomplete (2026-09-12).' } },
    });
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    await userEvent.click(screen.getByRole('button', { name: /^confirm/i }));
    expect(await screen.findByText(/cannot be approved yet/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/hr/__tests__/PayrollPage.test.jsx`
Expected: FAIL — the placeholder renders none of this.

- [ ] **Step 3: Build the page**

Replace `client/src/pages/owner/hr/PayrollPage.jsx` wholesale. Requirements — everything above is exercised by a test unless marked otherwise:

- Read `restaurantId` from `authStore` the way `PeoplePage.jsx` does. On mount call `listRuns(rid)` and `getRules(rid)`; then `getRun(rid, runId)` for the selected month when a run exists for it.
- **Month picker** — default to the latest month that already HAS a run, falling back to the previous calendar month when there is none (payroll is run after a month ends). An owner opening Payroll wants the month they were working on, and an always-previous-month default lands them on an empty screen whenever the current month's run is the live one. Months that have runs are marked by status. Changing month re-reads. Never request a future month; the server refuses it.
- **Three states, matching the lifecycle:**
  - `draft` — **Recompute**, **Delete draft**, **Approve**. A visible note that the figures are a **preview** (`/preview/i`): the draft reads C1 balances unlocked and approval re-derives them, so an advance approved in between changes what is recovered.
  - `approved` — **Mark paid**, **Payout sheet**, **Payslip** per row, who approved it and when. No Approve, no Recompute, no Delete.
  - `paid` — read-only, showing `paidAt`, the payment mode, and a link to the expense. Payslips and the payout sheet stay available.
- **The table** — name and designation, wage basis, gross, deductions, advance recovered, net. `totals` in a footer row. A row is a `<button>` that expands to its deduction lines (label, days, amount), its day counts, and the over-recovery line when there is one.
- **Blockers panel**, rendered whenever `run.blockers` is non-empty: the reason in plain words and the dates. **Approve must be `disabled` while it is non-empty.**
- **Approve and Pay are both confirmations that name the total** they are about to commit — and Pay collects a payment mode from `cash · upi · card · bank · credit`. The confirm button's accessible name must start with "Confirm".
- **Rules panel** behind a `Rules` affordance: all ten knobs, each with a `<label>` whose text matches the knob ("Lates per day cut", "Paid leave per year", …), **Save rules** calling `saveRules`. Say, in the panel, that saving changes nothing about a run that already exists — each run carries the rules it was computed under.
- **Error state** rendering `err?.response?.data?.error` for any failed call, including a refused approval.
- **Empty state** matching `/no pay run/i` with a **Compute** button when the selected month has no run.
- Payslip filename passed to `downloadPayslip` as `payslip-<name-slug>-<YYYY>-<MM>.pdf`; payout sheet as `payout-<YYYY>-<MM>.csv`.
- Money formatted `en-IN`. Inline `<svg>` only, no emoji. Follow `AdjustmentsPage.jsx` and `PeoplePage.jsx` for Card / Badge / Button / Alert / EmptyState / SkeletonCard usage and Tailwind conventions.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/hr && npx vite build`
Expected: PASS — 15 new tests plus no regression in the other HR pages, and the build succeeds.

- [ ] **Step 5: Run the whole HR + payroll suite**

```bash
cd server && node --test \
  src/models/payRun.test.js src/models/staffAdjustment.test.js src/models/dailyAttendance.test.js \
  src/services/payrollPeriod.service.test.js src/services/payrollRules.service.test.js \
  src/services/payrollRun.service.test.js src/services/payrollLedger.service.test.js \
  src/services/payslip.service.test.js src/services/payoutSheet.service.test.js \
  src/services/adjustmentBalance.service.test.js src/services/ledgerLock.service.test.js \
  src/services/attendanceLock.service.test.js src/services/attendancePrefill.service.test.js \
  src/services/pnl.service.test.js \
  src/controllers/payrollRules.endpoint.test.js src/controllers/payrollSettingsGuard.test.js \
  src/controllers/payroll.compute.test.js src/controllers/payroll.approve.test.js \
  src/controllers/payroll.pay.test.js src/controllers/payroll.payslip.test.js \
  src/controllers/payroll.payoutSheet.test.js src/controllers/attendanceReopenCollision.test.js \
  src/controllers/attendance.getDay.test.js src/controllers/attendance.patchDay.test.js \
  src/controllers/staffAdjustment.record.test.js src/controllers/staffAdjustment.lifecycle.test.js \
  src/controllers/staffEmployment.controller.test.js src/controllers/staffListNoWages.test.js \
  src/routes/payrollRouteGates.test.js src/routes/hrRouteGates.test.js src/routes/hrFlagGate.test.js \
  src/routes/adjustmentRouteGates.test.js src/config/routeCoverage.test.js src/config/hrModule.test.js \
  src/config/roleMatrix.test.js
cd ../client && npx vitest run src/pages/owner/hr src/layouts/__tests__/hrNav.test.jsx
```

Expected: all PASS.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/hr/PayrollPage.jsx client/src/pages/owner/hr/__tests__/PayrollPage.test.jsx
git commit -m "feat(hr): payroll screen — draft, approved and paid, with blockers and rules"
```

---

## Deploy notes

- **No migration.** `PayRun` is a new collection and `settings.payroll` defaults on the schema. Rollout is the existing per-outlet flag: `cd server && node src/scripts/set-store-flag.js hrms on "<store>" --apply`.
- **`Salary / Wages` must exist as an expense category** in the environment, or `POST /pay` returns a 400 saying so. It is one of the global seeds: `cd server && npm run seed:expense-categories`.
- **Regenerate the role matrix** if `roleMatrix.test.js` fails after the routes land: `cd server && npm run gen:role-matrix`, and commit the result.
- Nothing here touches the print agent, the offline hub or the aggregator, so no agent re-release and no version bump.

## Done when

- An owner opens **Payroll**, picks last month, and sees every person with their gross, each deduction named by the rule that caused it, the advance recovered and a net figure.
- A month with an unlocked day, an incomplete row or somebody with no wage **cannot be approved**, and the screen says which dates and who.
- Approving writes exactly one `repayment` row per person who owed something — `paymentMode: 'payroll'`, stamped with the run, attributed to the owner who approved it — and approving twice writes nothing more.
- An over-recovery comes back as a payslip line and the person's balance nets to zero.
- A locked day inside an approved or paid month refuses to re-open, naming the run.
- Paying posts **one** `Expense` under `Salary / Wages`, and Labour % in the P&L moves without anybody typing a figure.
- A payslip PDF explains a person's month line by line; the payout sheet CSV lists name, account, IFSC, amount and reference for everyone with something to collect.
- A manager gets 403 on every payroll endpoint including the GETs, and never sees the nav link — both proven by tests, not assumed.
- Editing the rules in October does not change what September's approved run says.

## What this plan deliberately does not build

- **Bank file formats.** Payouts end at the generic sheet. **[DECIDED 2026-09-21]** — no bank connection, no automated transfer, so there is no HDFC/ICICI/SBI/Axis layout to pick and the spec's `[OPEN]` needs no answer. `buildPayoutRows` is the seam if that ever changes: a new format is an exporter over the same rows, not a refactor.
- **Payslip delivery.** Sending salary data over the Baileys WhatsApp transport needs an opt-out and a failure path, and the surface staff would read it on is project B.
- **Weekly or fortnightly runs** for daily and per-shift staff. One cadence first; `PayRun`'s unique key is per calendar month and would have to change.
- **Target-based incentives** ("0 lates = ₹200"). The same computation with the opposite sign, so they belong to this engine — but they need a target vocabulary the spec does not define, and no deduction rule depends on them.
- **Statutory anything** — PF, ESI, professional tax, TDS, Form 16. Permanently out; see the overview §1.
- **A `needsSetup` list on the run.** Somebody with a `Staff` record and no `StaffEmployment` is not a payroll line at all, and project A's Attendance screen already surfaces them where they can be fixed. Adding a second copy of that list here would be a second thing to keep true.

## Self-review notes

Checked against `2026-09-18-hrms-payroll-run-design.md` after writing:

- **C2 is not re-planned.** `payrollRules.service.js` and its suite exist on this branch; the spec's C2 half is built. This plan's Task 4 is the caller the engine was designed for, and Global Constraints forbid editing it.
- **Every spec endpoint has a task.** `GET|PUT /rules` (1), `GET /` + `POST /:y/:m/compute` + `GET /:runId` + `DELETE /:runId` (5), `POST /approve` (6), `POST /pay` (7), `GET /payslip/:staffId` (9). The payout sheet (10) is the spec's "bank sheet — the seam only", completed as a generic CSV per the scope decision, together with the `bankAccountNumber` / `bankIfsc` fields it names.
- **Both figures called `gross`** are kept apart by naming the line's one `grossBeforeRecovery`, asserted in Task 2's model test and used consistently in Tasks 4, 6, 9 and 10.
- **Three deviations from the spec, all deliberate and documented where they land:**
  1. `approval.ledgerApplied` on `PayRun` — the spec does not say whether the run's CAS precedes the ledger writes. It must (or two approvals both reach the ledger), which creates a window the flag makes recoverable. Task 2 carries the reasoning, Task 6 tests the resume.
  2. The over-recovery reversal is written as `kind: 'advance'`. The spec says "the reversing row", and C1's vocabulary has no `refund`; an `advance` of the over-recovered amount is what makes the derived balance come to zero. Task 6 documents it and asserts the balance.
  3. `RULE_LIMITS` in the rules controller — upper bounds the pure engine cannot reasonably assert. Task 1 tests them.
- **Type consistency:** `recoveryFor` takes `{ grossBeforeRecovery, advanceOutstanding, overRecovered, rules }` and returns `{ advanceRecovered, overRecoveryReturned, netPay }` in Tasks 4, 6 and nowhere differently. `applyLedgerForLine` returns those three plus `adjustmentIds`. `buildDraft` returns `{ rulesSnapshot, lines, totals, blockers }` and every consumer (Tasks 5, 6) reads exactly those keys. Blocker objects are `{ date, reason }` on a line and `{ date, staffId, reason }` on the run, matching `PayRun`'s two schemas.
- **Gap accepted knowingly:** `paidLeaveByStaff` counts a prior period's `leavePaid: null` leave as consumed entitlement rather than re-deriving each earlier month through the engine. It can only over-count somebody who had already exhausted the allowance — the same answer the engine reaches once `leaveUsed >= paidLeavePerYear` — and re-running every prior month per person to refine it would make one screen load the cost of a year of payroll. Documented in the function's docblock.
