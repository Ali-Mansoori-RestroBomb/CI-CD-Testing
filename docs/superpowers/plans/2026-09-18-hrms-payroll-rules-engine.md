# HRMS C2 — Payroll Rules Engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `payrollRules.service.js` — the pure module that turns one person's month of locked attendance into a gross figure and an itemised list of deductions.

**Architecture:** One file, no database, no clock, no `Date.now()`. Everything impure — loading `StaffEmployment`, loading `DailyAttendance`, counting paid leave already taken, summing C1 incentives — is the caller's job and arrives as plain arguments. The module is a pipeline of small exported functions (`classifyDays` → `summariseWork` → `computeBase` → `computeOvertime` → `computeDeductions`) assembled by `computePayLine`. Each is exported so it can be tested on its own; the pay run only ever calls `computePayLine`.

**Tech Stack:** Node 20+, ES modules (`"type": "module"`), `node:test` + `node:assert/strict`. No new dependencies. No mongoose — this module must never import a model.

**Spec:** `docs/superpowers/specs/2026-09-18-hrms-payroll-run-design.md`

## Global Constraints

- **Pure.** No `import` of anything under `src/models/`, no `Date.now()`, no `new Date()` without arguments. A test enforces this (Task 7).
- **ES modules**, `import`/`export`. The server is `"type": "module"`.
- **Test runner:** `node:test`. Run one file with `node --test <path>`. The repo splits suites by import (`npm run test:node` vs `test:vitest`); this file uses `node:test`, so it must contain the literal string `from 'node:test'`.
- **Money is rounded to paise** with the existing helper, never with ad-hoc `toFixed`.
- **Money never goes negative.** `gross` is clamped at 0. A month of deductions larger than the wage produces zero, not a debt — a debt belongs in the C1 ledger as an explicit row, decided by a person.
- **Wage bases** are exactly `monthly | daily | per_shift | hourly` (`WAGE_BASES` in `src/models/StaffEmployment.js` — do not import it, restate the strings).
- **Attendance statuses** are exactly `present | absent | half_day | week_off | leave` (`ATTENDANCE_STATUSES` in `src/models/DailyAttendance.js` — same rule).
- **Times are `'HH:mm'` strings.** `outTime < inTime` means the shift crossed midnight and gains 24 hours. Same for `dutyEnd` before `dutyStart`.
- **`leavePaid`** is `true | false | null`. `null` means the rules decide; a boolean is a manager override that is honoured, never recomputed.
- Every deduction is a row `{ ruleKey, label, basis, days, amount }`. Never a lump sum.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/services/payrollRules.service.js` | **Create.** The whole engine. Exports the pipeline functions plus `computePayLine` and `PAYROLL_RULE_DEFAULTS`. |
| `server/src/services/payrollRules.service.test.js` | **Create.** All tests. Pure, so no `MongoMemoryServer` and no `before`/`after` hooks — this suite runs in milliseconds. |
| `server/src/services/adjustmentBalance.service.js` | **Modify, one word.** `const toPaise` → `export const toPaise`. Money rounding must be identical across every module that decides money; a second private copy is how the two drift. |

---

## Shared test fixtures

Every task's tests build inputs with these two helpers. **Put them at the top of the test file in Task 1** and reuse them unchanged — later tasks assume they exist.

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

/** A day of the period. `d` is the day of month; the rest overrides. */
const day = (d, over = {}) => ({
  date: new Date(Date.UTC(2026, 8, d)), // September 2026
  status: 'present',
  leaveType: null,
  leavePaid: null,
  inTime: null,
  outTime: null,
  shiftCount: null,
  lateMinutes: null,
  incomplete: false,
  ...over,
});

const employment = (over = {}) => ({
  wageBasis: 'monthly',
  wageAmount: 30000,
  dutyStart: '09:00',
  dutyEnd: '18:00',
  joinedOn: null,
  exitedOn: null,
  ...over,
});

/** September 2026 has 30 days. */
const PERIOD = { year: 2026, month: 9, daysInMonth: 30 };
```

---

### Task 1: Rule defaults, time helpers, shared rounding

**Files:**
- Create: `server/src/services/payrollRules.service.js`
- Create: `server/src/services/payrollRules.service.test.js`
- Modify: `server/src/services/adjustmentBalance.service.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `PAYROLL_RULE_DEFAULTS`, `resolvePayrollRules(raw) → rules`, `minutesOfDay(hhmm) → number|null`, `spanHours(from, to) → number`, and `toPaise(n)` re-exported from the balance service.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/payrollRules.service.test.js` with the shared fixtures above, then:

```js
import {
  PAYROLL_RULE_DEFAULTS,
  resolvePayrollRules,
  minutesOfDay,
  spanHours,
} from './payrollRules.service.js';

describe('resolvePayrollRules', () => {
  test('an empty config is every default', () => {
    assert.deepEqual(resolvePayrollRules({}), PAYROLL_RULE_DEFAULTS);
    assert.deepEqual(resolvePayrollRules(undefined), PAYROLL_RULE_DEFAULTS);
  });

  test('a partial config keeps the defaults it does not mention', () => {
    const rules = resolvePayrollRules({ lateGraceMinutes: 0 });
    assert.equal(rules.lateGraceMinutes, 0, 'an explicit zero is a value, not a missing key');
    assert.equal(rules.latesPerDayCut, PAYROLL_RULE_DEFAULTS.latesPerDayCut);
  });

  // A rule read off a restaurant document is data, and data can be wrong. A
  // NaN multiplier silently poisons every figure downstream, the same way a
  // non-finite amount poisons a ledger total.
  test('a non-finite number is refused, not coerced', () => {
    assert.throws(() => resolvePayrollRules({ overtimeMultiplier: NaN }), /overtimeMultiplier/);
    assert.throws(() => resolvePayrollRules({ paidLeavePerYear: 'twelve' }), /paidLeavePerYear/);
  });

  test('an unknown enum value is refused', () => {
    assert.throws(() => resolvePayrollRules({ monthlyDaysBasis: 'lunar' }), /monthlyDaysBasis/);
    assert.throws(() => resolvePayrollRules({ absenceDeduction: 'maybe' }), /absenceDeduction/);
  });

  test('a negative count is refused', () => {
    assert.throws(() => resolvePayrollRules({ lateGraceMinutes: -1 }), /lateGraceMinutes/);
  });
});

describe('minutesOfDay', () => {
  test('parses HH:mm', () => {
    assert.equal(minutesOfDay('00:00'), 0);
    assert.equal(minutesOfDay('09:30'), 570);
    assert.equal(minutesOfDay('23:59'), 1439);
  });

  test('anything unusable is null, never zero', () => {
    for (const bad of [null, undefined, '', 'nine', '25:00', '09:61', '9:00']) {
      assert.equal(minutesOfDay(bad), null, `${bad} must not parse`);
    }
  });
});

describe('spanHours', () => {
  test('a same-day span', () => {
    assert.equal(spanHours('09:00', '18:00'), 9);
    assert.equal(spanHours('09:15', '17:45'), 8.5);
  });

  // A restaurant closing at 00:30 is the normal case here.
  test('a span crossing midnight gains 24 hours', () => {
    assert.equal(spanHours('18:00', '00:30'), 6.5);
    assert.equal(spanHours('22:00', '02:00'), 4);
  });

  test('an unusable end or start is 0, so it can never invent hours', () => {
    assert.equal(spanHours('09:00', null), 0);
    assert.equal(spanHours(null, '18:00'), 0);
  });

  test('identical times are a full 24 hours, not zero', () => {
    assert.equal(spanHours('09:00', '09:00'), 24);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — `Cannot find module '.../payrollRules.service.js'`.

- [ ] **Step 3: Write minimal implementation**

First, in `server/src/services/adjustmentBalance.service.js`, change the one line:

```js
export const toPaise = (n) => Math.round(n * 100) / 100;
```

Leave its existing comment in place. Then create `server/src/services/payrollRules.service.js`:

```js
/**
 * The deduction rules engine: one person, one period, one gross figure.
 *
 * PURE — no database, no clock, no `new Date()` without arguments. Same
 * discipline as `adjustmentBalance.service.js`, and for the same reason: this
 * decides money, and money that depends on ambient state cannot be reproduced
 * when somebody disputes it. Everything impure (loading employment, loading
 * the month's attendance, counting leave already taken, summing incentives)
 * belongs to the caller and arrives as plain data.
 *
 * Design: `docs/superpowers/specs/2026-09-18-hrms-payroll-run-design.md`.
 */
import { toPaise } from './adjustmentBalance.service.js';

export { toPaise };

export const PAYROLL_RULE_DEFAULTS = Object.freeze({
  lateGraceMinutes: 10,
  latesPerDayCut: 3,
  absenceDeduction: 'full_day',
  halfDayThresholdHours: 4,
  overtimeMultiplier: 1.5,
  paidLeavePerYear: 12,
  leaveResetOn: 'financial_year',
  monthlyDaysBasis: 'calendar',
  advanceRecoveryMode: 'full',
  advanceRecoveryMaxPercent: 50,
});

const ENUMS = {
  absenceDeduction: ['full_day', 'none'],
  leaveResetOn: ['financial_year', 'calendar_year', 'joining_anniversary'],
  monthlyDaysBasis: ['calendar', 'fixed_30'],
  advanceRecoveryMode: ['full', 'capped_percent'],
};

/**
 * Merge a restaurant's stored rules over the defaults, refusing anything
 * unusable rather than coercing it.
 *
 * Throwing is deliberate, and the same call this codebase already makes in
 * `computeBalances`: a silently coerced rule is a wrong payslip that nobody
 * can trace, whereas a throw lands on the owner's screen the moment the rule
 * is saved or a run is computed.
 */
export function resolvePayrollRules(raw) {
  const rules = { ...PAYROLL_RULE_DEFAULTS };
  for (const [key, fallback] of Object.entries(PAYROLL_RULE_DEFAULTS)) {
    const value = raw?.[key];
    if (value === undefined || value === null) continue;

    if (ENUMS[key]) {
      if (!ENUMS[key].includes(value)) {
        throw new Error(`${key} must be one of ${ENUMS[key].join(', ')}, got ${value}`);
      }
      rules[key] = value;
      continue;
    }

    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`${key} must be a number of at least 0, got ${value} (${typeof value})`);
    }
    rules[key] = value;
    void fallback;
  }
  return rules;
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes past midnight, or null for anything that is not an 'HH:mm' string. */
export function minutesOfDay(hhmm) {
  const match = typeof hhmm === 'string' ? hhmm.match(HHMM) : null;
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Hours between two 'HH:mm' times.
 *
 * An end at or before the start crossed midnight and gains 24 hours — a
 * kitchen closing at 00:30 is the ordinary case, not an edge one. An
 * unparseable time yields 0: an engine that invents hours from a missing
 * out-time is inventing wages.
 */
export function spanHours(from, to) {
  const start = minutesOfDay(from);
  const end = minutesOfDay(to);
  if (start === null || end === null) return 0;
  const minutes = end > start ? end - start : end - start + 24 * 60;
  return minutes / 60;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS, all tests, no warnings.

Then confirm nothing downstream of the one-word export change broke:
Run: `cd server && node --test src/services/adjustmentBalance.service.test.js src/controllers/staffAdjustment.lifecycle.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js server/src/services/adjustmentBalance.service.js
git commit -m "feat(hr): payroll rule defaults and time helpers"
```

---

### Task 2: `classifyDays` — what each day is worth

**Files:**
- Modify: `server/src/services/payrollRules.service.js`
- Modify: `server/src/services/payrollRules.service.test.js`

**Interfaces:**
- Consumes: `resolvePayrollRules`, `spanHours`.
- Produces:

```js
classifyDays({ employment, days, rules, paidLeaveAlreadyTaken }) → {
  classified: [{ date, status, paidFraction, countsLate, inEmployment, leaveDecision }],
  dayCounts: { present, halfDay, weekOff, paidLeave, unpaidLeave, absent, lateDays, outsideEmployment, paidDays, unpaidDays },
  blockers: [{ date, reason }],
}
```

`leaveDecision` is `'override_paid' | 'override_unpaid' | 'entitled' | 'exhausted' | null`.

- [ ] **Step 1: Write the failing test**

Append to the test file:

```js
import { classifyDays } from './payrollRules.service.js';

const classify = (days, over = {}) => classifyDays({
  employment: over.employment ?? employment(),
  days,
  rules: resolvePayrollRules(over.rules ?? {}),
  paidLeaveAlreadyTaken: over.paidLeaveAlreadyTaken ?? 0,
});

describe('classifyDays — statuses', () => {
  test('a present day is a whole paid day', () => {
    const { dayCounts } = classify([day(1), day(2)]);
    assert.equal(dayCounts.present, 2);
    assert.equal(dayCounts.paidDays, 2);
    assert.equal(dayCounts.unpaidDays, 0);
  });

  test('an absent day is unpaid, and counted', () => {
    const { dayCounts } = classify([day(1, { status: 'absent' })]);
    assert.equal(dayCounts.absent, 1);
    assert.equal(dayCounts.unpaidDays, 1);
    assert.equal(dayCounts.paidDays, 0);
  });

  test("absenceDeduction 'none' pays the absence instead", () => {
    const { dayCounts } = classify([day(1, { status: 'absent' })], {
      rules: { absenceDeduction: 'none' },
    });
    assert.equal(dayCounts.absent, 1, 'still counted -- the payslip says it happened');
    assert.equal(dayCounts.unpaidDays, 0, 'but it costs nothing');
  });

  test('a marked half day is half paid', () => {
    const { dayCounts } = classify([day(1, { status: 'half_day' })]);
    assert.equal(dayCounts.halfDay, 1);
    assert.equal(dayCounts.paidDays, 0.5);
    assert.equal(dayCounts.unpaidDays, 0.5);
  });

  // The asymmetry is what the wage bases MEAN, not a special case.
  test('a weekly off is paid on monthly and unpaid on the rest', () => {
    const off = [day(1, { status: 'week_off' })];
    assert.equal(classify(off).dayCounts.paidDays, 1);
    for (const basis of ['daily', 'per_shift', 'hourly']) {
      const { dayCounts } = classify(off, { employment: employment({ wageBasis: basis }) });
      assert.equal(dayCounts.paidDays, 0, `${basis} is paid for work, not for a day off`);
      assert.equal(dayCounts.unpaidDays, 0, 'and it is not a shortfall either');
    }
  });
});

describe('classifyDays — half day by hours', () => {
  test('a short day with both times recorded becomes a half day', () => {
    const { dayCounts } = classify([day(1, { inTime: '09:00', outTime: '12:00' })], {
      employment: employment({ wageBasis: 'hourly', wageAmount: 100 }),
    });
    assert.equal(dayCounts.halfDay, 1, '3 hours is under the 4 hour threshold');
    assert.equal(dayCounts.present, 0);
  });

  // Without this guard every monthly employee's every day falls under the
  // threshold and their salary halves. Project A collects an out-time only for
  // hourly and per-shift staff.
  test('a present day with no out-time is a FULL day, whatever the threshold', () => {
    const { dayCounts } = classify([day(1, { inTime: '09:00', outTime: null })]);
    assert.equal(dayCounts.present, 1);
    assert.equal(dayCounts.halfDay, 0);
    assert.equal(dayCounts.paidDays, 1);
  });

  test('a long day stays a full day', () => {
    const { dayCounts } = classify([day(1, { inTime: '09:00', outTime: '18:00' })]);
    assert.equal(dayCounts.present, 1);
    assert.equal(dayCounts.halfDay, 0);
  });
});

describe('classifyDays — leave', () => {
  test('leave within entitlement is paid', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave', leaveType: 'casual' })]);
    assert.equal(dayCounts.paidLeave, 1);
    assert.equal(dayCounts.unpaidLeave, 0);
    assert.equal(classified[0].leaveDecision, 'entitled');
  });

  test('leave beyond the yearly allowance is unpaid', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave' })], {
      paidLeaveAlreadyTaken: 12,
    });
    assert.equal(dayCounts.unpaidLeave, 1);
    assert.equal(dayCounts.unpaidDays, 1);
    assert.equal(classified[0].leaveDecision, 'exhausted');
  });

  test('the allowance is consumed in date order within the period', () => {
    const { classified } = classify(
      [day(3, { status: 'leave' }), day(1, { status: 'leave' }), day(2, { status: 'leave' })],
      { paidLeaveAlreadyTaken: 10 }
    );
    const byDay = new Map(classified.map((c) => [c.date.getUTCDate(), c.leaveDecision]));
    assert.equal(byDay.get(1), 'entitled', 'the 1st gets the 11th leave');
    assert.equal(byDay.get(2), 'entitled', 'the 2nd gets the 12th');
    assert.equal(byDay.get(3), 'exhausted', 'the 3rd is the 13th and is unpaid');
  });

  // Project A: `leavePaid: null` means "C's rules decide"; a set value is a
  // manager saying "this one's on me". It is honoured, never recomputed.
  test('a manager marking leave paid is honoured past the allowance', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave', leavePaid: true })], {
      paidLeaveAlreadyTaken: 99,
    });
    assert.equal(dayCounts.paidLeave, 1);
    assert.equal(classified[0].leaveDecision, 'override_paid');
  });

  test('a manager marking leave unpaid is honoured inside the allowance', () => {
    const { dayCounts, classified } = classify([day(1, { status: 'leave', leavePaid: false })]);
    assert.equal(dayCounts.unpaidLeave, 1);
    assert.equal(classified[0].leaveDecision, 'override_unpaid');
  });

  // Otherwise the allowance is bypassed by ticking every leave paid.
  test('a paid override still consumes the allowance', () => {
    const { classified } = classify(
      [day(1, { status: 'leave', leavePaid: true }), day(2, { status: 'leave' })],
      { paidLeaveAlreadyTaken: 11 }
    );
    const byDay = new Map(classified.map((c) => [c.date.getUTCDate(), c.leaveDecision]));
    assert.equal(byDay.get(1), 'override_paid');
    assert.equal(byDay.get(2), 'exhausted', 'the override took the 12th');
  });

  test('paid leave earns nothing on per_shift and hourly', () => {
    for (const basis of ['per_shift', 'hourly']) {
      const { dayCounts } = classify([day(1, { status: 'leave' })], {
        employment: employment({ wageBasis: basis }),
      });
      assert.equal(dayCounts.paidDays, 0, `${basis} pays for work done`);
    }
    assert.equal(classify([day(1, { status: 'leave' })], {
      employment: employment({ wageBasis: 'daily' }),
    }).dayCounts.paidDays, 1, 'daily does earn for a paid leave day');
  });
});

describe('classifyDays — lateness', () => {
  test('lateness past the grace period counts', () => {
    const { dayCounts } = classify([
      day(1, { lateMinutes: 5 }),
      day(2, { lateMinutes: 10 }),
      day(3, { lateMinutes: 11 }),
    ]);
    assert.equal(dayCounts.lateDays, 1, 'only strictly past the 10 minute grace');
  });

  test('a null lateMinutes is not lateness', () => {
    assert.equal(classify([day(1, { lateMinutes: null })]).dayCounts.lateDays, 0);
  });

  test('a day not worked cannot be late', () => {
    const { dayCounts } = classify([
      day(1, { status: 'absent', lateMinutes: 90 }),
      day(2, { status: 'week_off', lateMinutes: 90 }),
      day(3, { status: 'leave', lateMinutes: 90 }),
    ]);
    assert.equal(dayCounts.lateDays, 0);
  });
});

describe('classifyDays — the employment window', () => {
  // Not absence. Outside employment entirely.
  test('days before joining are excluded from every count', () => {
    const { dayCounts } = classify(
      [day(1, { status: 'absent' }), day(20)],
      { employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }) }
    );
    assert.equal(dayCounts.outsideEmployment, 1);
    assert.equal(dayCounts.absent, 0, 'the 1st is not an absence, it is before the job');
    assert.equal(dayCounts.present, 1);
  });

  test('the joining day itself is inside employment', () => {
    const { dayCounts } = classify([day(15)], {
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }),
    });
    assert.equal(dayCounts.outsideEmployment, 0);
    assert.equal(dayCounts.present, 1);
  });

  test('days after exit are excluded, and the exit day is included', () => {
    const { dayCounts } = classify([day(10), day(11)], {
      employment: employment({ exitedOn: new Date(Date.UTC(2026, 8, 10)) }),
    });
    assert.equal(dayCounts.present, 1);
    assert.equal(dayCounts.outsideEmployment, 1);
  });
});

describe('classifyDays — blockers', () => {
  test('an incomplete row is a blocker naming its date', () => {
    const { blockers } = classify([day(7, { incomplete: true })]);
    assert.equal(blockers.length, 1);
    assert.equal(blockers[0].reason, 'incomplete_attendance');
    assert.equal(blockers[0].date.getUTCDate(), 7);
  });

  test('a clean month has no blockers', () => {
    assert.deepEqual(classify([day(1), day(2)]).blockers, []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — `classifyDays is not a function` / `does not provide an export named 'classifyDays'`.

- [ ] **Step 3: Write minimal implementation**

Append to `payrollRules.service.js`:

```js
/** A weekly off is paid on a monthly salary and on nothing else -- the other
 *  three bases pay for work done, and a day off is not work. */
const EARNS_ON_NON_WORKED_DAYS = new Set(['monthly']);
/** Paid leave is wider: a daily-wage worker on approved leave DOES draw the
 *  day, which is what makes it paid leave rather than an absence. */
const EARNS_ON_PAID_LEAVE = new Set(['monthly', 'daily']);

const dayStart = (d) => (d instanceof Date ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : null);

/**
 * What each day of the period is worth, and why.
 *
 * Returns per-day reasoning as well as totals: a payslip has to be able to say
 * WHICH leave was the thirteenth, not merely that one was.
 */
export function classifyDays({ employment, days, rules, paidLeaveAlreadyTaken = 0 }) {
  const basis = employment?.wageBasis;
  const earnsOnNonWorked = EARNS_ON_NON_WORKED_DAYS.has(basis);
  const earnsOnPaidLeave = EARNS_ON_PAID_LEAVE.has(basis);
  const joined = dayStart(employment?.joinedOn);
  const exited = dayStart(employment?.exitedOn);

  // Date order, so the yearly leave allowance is consumed by the earliest
  // leave taken rather than by whichever row the database returned first.
  const ordered = [...(days || [])].sort((a, b) => dayStart(a.date) - dayStart(b.date));

  const dayCounts = {
    present: 0, halfDay: 0, weekOff: 0, paidLeave: 0, unpaidLeave: 0,
    absent: 0, lateDays: 0, outsideEmployment: 0, paidDays: 0, unpaidDays: 0,
  };
  const classified = [];
  const blockers = [];
  let leaveUsed = paidLeaveAlreadyTaken;

  for (const entry of ordered) {
    const at = dayStart(entry.date);
    const inEmployment = (joined === null || at >= joined) && (exited === null || at <= exited);

    if (!inEmployment) {
      dayCounts.outsideEmployment += 1;
      classified.push({
        date: entry.date, status: entry.status, paidFraction: 0,
        countsLate: false, inEmployment: false, leaveDecision: null,
      });
      continue;
    }

    if (entry.incomplete) blockers.push({ date: entry.date, reason: 'incomplete_attendance' });

    let status = entry.status;
    let paidFraction = 0;
    let leaveDecision = null;

    // A short day becomes a half day only when BOTH times exist. Project A
    // collects an out-time for hourly and per-shift staff only; without this
    // guard every monthly employee's every day falls under the threshold.
    if (status === 'present' && entry.inTime && entry.outTime
        && spanHours(entry.inTime, entry.outTime) < rules.halfDayThresholdHours) {
      status = 'half_day';
    }

    if (status === 'present') {
      dayCounts.present += 1;
      paidFraction = 1;
    } else if (status === 'half_day') {
      dayCounts.halfDay += 1;
      paidFraction = 0.5;
      dayCounts.unpaidDays += 0.5;
    } else if (status === 'week_off') {
      dayCounts.weekOff += 1;
      paidFraction = earnsOnNonWorked ? 1 : 0;
      // Never a shortfall: nobody was expected to work it.
    } else if (status === 'absent') {
      dayCounts.absent += 1;
      if (rules.absenceDeduction === 'none') paidFraction = earnsOnNonWorked ? 1 : 0;
      else dayCounts.unpaidDays += 1;
    } else if (status === 'leave') {
      // `null` means the rules decide. A boolean is a manager override, which
      // is honoured rather than recomputed -- but a PAID override still
      // consumes the allowance, or the allowance is bypassed by ticking it.
      let paid;
      if (entry.leavePaid === true) { paid = true; leaveDecision = 'override_paid'; }
      else if (entry.leavePaid === false) { paid = false; leaveDecision = 'override_unpaid'; }
      else {
        paid = leaveUsed < rules.paidLeavePerYear;
        leaveDecision = paid ? 'entitled' : 'exhausted';
      }
      if (paid) {
        leaveUsed += 1;
        dayCounts.paidLeave += 1;
        paidFraction = earnsOnPaidLeave ? 1 : 0;
      } else {
        dayCounts.unpaidLeave += 1;
        dayCounts.unpaidDays += 1;
      }
    }

    // Only a day somebody actually turned up for can be late.
    const countsLate = (status === 'present' || status === 'half_day')
      && Number.isFinite(entry.lateMinutes)
      && entry.lateMinutes > rules.lateGraceMinutes;
    if (countsLate) dayCounts.lateDays += 1;

    dayCounts.paidDays += paidFraction;
    classified.push({ date: entry.date, status, paidFraction, countsLate, inEmployment: true, leaveDecision });
  }

  dayCounts.paidDays = toPaise(dayCounts.paidDays);
  dayCounts.unpaidDays = toPaise(dayCounts.unpaidDays);
  return { classified, dayCounts, blockers };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js
git commit -m "feat(hr): classify a month of attendance into paid and unpaid days"
```

---

### Task 3: `summariseWork` — hours, shifts, and the blockers they raise

**Files:**
- Modify: `server/src/services/payrollRules.service.js`
- Modify: `server/src/services/payrollRules.service.test.js`

**Interfaces:**
- Consumes: `classifyDays` output, `spanHours`.
- Produces: `summariseWork({ employment, days, classified }) → { hoursWorked, overtimeHours, shiftCount, blockers }`

- [ ] **Step 1: Write the failing test**

```js
import { summariseWork } from './payrollRules.service.js';

const work = (days, over = {}) => {
  const emp = over.employment ?? employment({ wageBasis: 'hourly', wageAmount: 100 });
  const { classified } = classifyDays({
    employment: emp, days, rules: resolvePayrollRules({}), paidLeaveAlreadyTaken: 0,
  });
  return summariseWork({ employment: emp, days, classified });
};

describe('summariseWork — hours', () => {
  test('hours come from in and out times', () => {
    const w = work([day(1, { inTime: '09:00', outTime: '18:00' })]);
    assert.equal(w.hoursWorked, 9);
  });

  test('a shift crossing midnight is not negative', () => {
    const w = work([day(1, { inTime: '18:00', outTime: '02:00' })]);
    assert.equal(w.hoursWorked, 8);
  });

  test('hours accumulate across the period', () => {
    const w = work([
      day(1, { inTime: '09:00', outTime: '18:00' }),
      day(2, { inTime: '09:00', outTime: '13:30' }),
    ]);
    assert.equal(w.hoursWorked, 13.5);
  });

  test('a day outside employment contributes no hours', () => {
    const w = work([day(1, { inTime: '09:00', outTime: '18:00' })], {
      employment: employment({ wageBasis: 'hourly', wageAmount: 100, joinedOn: new Date(Date.UTC(2026, 8, 5)) }),
    });
    assert.equal(w.hoursWorked, 0);
  });
});

describe('summariseWork — overtime hours', () => {
  test('hours past the duty span are overtime', () => {
    // Duty 09:00-18:00 is 9 scheduled hours; 11 worked leaves 2 over.
    const w = work([day(1, { inTime: '09:00', outTime: '20:00' })]);
    assert.equal(w.hoursWorked, 11);
    assert.equal(w.overtimeHours, 2);
  });

  test('a short day produces no negative overtime', () => {
    const w = work([day(1, { inTime: '09:00', outTime: '14:00' })]);
    assert.equal(w.overtimeHours, 0);
  });

  test('overtime is measured per day, not against a monthly total', () => {
    const w = work([
      day(1, { inTime: '09:00', outTime: '20:00' }), // +2
      day(2, { inTime: '09:00', outTime: '14:00' }), // -4, must not cancel it
    ]);
    assert.equal(w.overtimeHours, 2);
  });
});

describe('summariseWork — shifts', () => {
  test('shift counts add up', () => {
    const w = work([day(1, { shiftCount: 1 }), day(2, { shiftCount: 2 })], {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
    });
    assert.equal(w.shiftCount, 3);
  });

  test('a present per-shift day with no shiftCount is one shift, not zero', () => {
    const w = work([day(1, { shiftCount: null })], {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 400 }),
    });
    assert.equal(w.shiftCount, 1, 'they turned up; the register just did not say how many');
  });
});

describe('summariseWork — blockers', () => {
  test('an hourly worker present with no out-time is a blocker', () => {
    const w = work([day(9, { inTime: '09:00', outTime: null })]);
    assert.equal(w.blockers.length, 1);
    assert.equal(w.blockers[0].reason, 'missing_hours');
    assert.equal(w.blockers[0].date.getUTCDate(), 9);
  });

  // Guessing the hours is inventing the number the system exists to stop
  // people inventing.
  test('a monthly worker with no out-time is NOT a blocker', () => {
    const w = work([day(1, { inTime: '09:00', outTime: null })], { employment: employment() });
    assert.deepEqual(w.blockers, []);
  });

  test('an absent hourly day raises nothing', () => {
    const w = work([day(1, { status: 'absent' })]);
    assert.deepEqual(w.blockers, []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — no export named `summariseWork`.

- [ ] **Step 3: Write minimal implementation**

```js
/** Only these two are paid from the clock, so only these two can be blocked by
 *  a missing out-time. */
const NEEDS_HOURS = new Set(['hourly']);

/**
 * Hours, overtime hours and shifts, over the days inside employment.
 *
 * Overtime is measured PER DAY against the duty span. A monthly total would
 * let a short Tuesday cancel a long Monday, which is not how anybody who
 * worked the long Monday understands it.
 */
export function summariseWork({ employment, days, classified }) {
  const scheduled = spanHours(employment?.dutyStart, employment?.dutyEnd);
  const inEmployment = new Map(
    (classified || []).map((c) => [dayStart(c.date), c])
  );

  let hoursWorked = 0;
  let overtimeHours = 0;
  let shiftCount = 0;
  const blockers = [];

  for (const entry of days || []) {
    const row = inEmployment.get(dayStart(entry.date));
    if (!row?.inEmployment) continue;
    const worked = row.status === 'present' || row.status === 'half_day';
    if (!worked) continue;

    if (entry.inTime && entry.outTime) {
      const hours = spanHours(entry.inTime, entry.outTime);
      hoursWorked += hours;
      if (scheduled > 0) overtimeHours += Math.max(0, hours - scheduled);
    } else if (NEEDS_HOURS.has(employment?.wageBasis)) {
      blockers.push({ date: entry.date, reason: 'missing_hours' });
    }

    // They turned up; a null shiftCount means the register did not say how
    // many, not that they worked none.
    shiftCount += Number.isFinite(entry.shiftCount) ? entry.shiftCount : 1;
  }

  return {
    hoursWorked: toPaise(hoursWorked),
    overtimeHours: toPaise(overtimeHours),
    shiftCount,
    blockers,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js
git commit -m "feat(hr): summarise hours, overtime hours and shifts for a period"
```

---

### Task 4: `computeBase` — the four wage bases

**Files:**
- Modify: `server/src/services/payrollRules.service.js`
- Modify: `server/src/services/payrollRules.service.test.js`

**Interfaces:**
- Consumes: `classifyDays` and `summariseWork` output.
- Produces: `computeBase({ employment, dayCounts, work, rules, period }) → { base, dayRate, employedDays }`

- [ ] **Step 1: Write the failing test**

```js
import { computeBase } from './payrollRules.service.js';

const base = (over = {}) => computeBase({
  employment: over.employment ?? employment(),
  dayCounts: { present: 0, halfDay: 0, weekOff: 0, paidLeave: 0, unpaidLeave: 0,
    absent: 0, lateDays: 0, outsideEmployment: 0, paidDays: 0, unpaidDays: 0, ...over.dayCounts },
  work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0, ...over.work },
  rules: resolvePayrollRules(over.rules ?? {}),
  period: PERIOD,
});

describe('computeBase — monthly', () => {
  // The full salary is the starting point; shortfalls become deduction LINES
  // in Task 6, so that a payslip can name each one.
  test('a full month is the whole wage', () => {
    assert.equal(base({ dayCounts: { present: 30, paidDays: 30 } }).base, 30000);
  });

  test('the day rate divides by the calendar length by default', () => {
    assert.equal(base().dayRate, 1000, '30000 over 30 days in September');
  });

  test("monthlyDaysBasis 'fixed_30' pins the divisor", () => {
    const b = computeBase({
      employment: employment(),
      dayCounts: { present: 31, paidDays: 31, unpaidDays: 0, outsideEmployment: 0 },
      work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0 },
      rules: resolvePayrollRules({ monthlyDaysBasis: 'fixed_30' }),
      period: { year: 2026, month: 10, daysInMonth: 31 },
    });
    assert.equal(b.dayRate, 1000, 'not 30000/31');
  });

  test('joining mid-month pro-rates the salary', () => {
    // Employed 16 of 30 days (15th to 30th inclusive).
    const b = base({
      employment: employment({ joinedOn: new Date(Date.UTC(2026, 8, 15)) }),
      dayCounts: { present: 16, paidDays: 16, outsideEmployment: 14 },
    });
    assert.equal(b.employedDays, 16);
    assert.equal(b.base, 16000);
  });
});

describe('computeBase — daily', () => {
  test('paid days times the day wage', () => {
    const b = base({
      employment: employment({ wageBasis: 'daily', wageAmount: 700 }),
      dayCounts: { present: 24, paidLeave: 1, paidDays: 25 },
    });
    assert.equal(b.base, 17500);
  });

  test('a half day earns half', () => {
    const b = base({
      employment: employment({ wageBasis: 'daily', wageAmount: 700 }),
      dayCounts: { halfDay: 1, paidDays: 0.5 },
    });
    assert.equal(b.base, 350);
  });
});

describe('computeBase — per_shift', () => {
  test('shifts times the shift wage', () => {
    const b = base({
      employment: employment({ wageBasis: 'per_shift', wageAmount: 450 }),
      work: { shiftCount: 22 },
    });
    assert.equal(b.base, 9900);
  });
});

describe('computeBase — hourly', () => {
  // Overtime is paid separately at a multiplier in Task 5; paying the overtime
  // hours here as well would pay them twice.
  test('scheduled hours only, with overtime hours excluded', () => {
    const b = base({
      employment: employment({ wageBasis: 'hourly', wageAmount: 120 }),
      work: { hoursWorked: 100, overtimeHours: 10 },
    });
    assert.equal(b.base, 10800, '90 ordinary hours at 120');
  });
});

describe('computeBase — no wage', () => {
  test('a missing wage produces zero and never guesses', () => {
    for (const emp of [employment({ wageAmount: undefined }), employment({ wageBasis: undefined })]) {
      assert.equal(base({ employment: emp, dayCounts: { present: 30, paidDays: 30 } }).base, 0);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — no export named `computeBase`.

- [ ] **Step 3: Write minimal implementation**

```js
/**
 * What the person earned before deductions, by wage basis.
 *
 * `monthly` starts from the WHOLE salary and lets Task 6 name each shortfall
 * as its own payslip line. The other three earn from what was actually worked,
 * so an absence deducts nothing there — it simply never earned.
 */
export function computeBase({ employment, dayCounts, work, rules, period }) {
  const basis = employment?.wageBasis;
  const wage = employment?.wageAmount;
  const employedDays = Math.max(0, period.daysInMonth - (dayCounts.outsideEmployment || 0));

  if (!basis || !Number.isFinite(wage)) return { base: 0, dayRate: 0, employedDays };

  const divisor = rules.monthlyDaysBasis === 'fixed_30' ? 30 : period.daysInMonth;
  const dayRate = basis === 'monthly' ? toPaise(wage / divisor)
    : basis === 'daily' ? wage
    : 0;

  let base = 0;
  if (basis === 'monthly') {
    // Pro-rated by employment, not by attendance: a day before joining is not
    // an absence, it is outside the job.
    base = employedDays >= period.daysInMonth ? wage : toPaise(dayRate * employedDays);
  } else if (basis === 'daily') {
    base = toPaise(wage * (dayCounts.paidDays || 0));
  } else if (basis === 'per_shift') {
    base = toPaise(wage * (work.shiftCount || 0));
  } else if (basis === 'hourly') {
    // Overtime hours are paid at the multiplier in `computeOvertime`; counting
    // them here as well would pay them twice.
    const ordinary = Math.max(0, (work.hoursWorked || 0) - (work.overtimeHours || 0));
    base = toPaise(wage * ordinary);
  }

  return { base: toPaise(base), dayRate, employedDays };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js
git commit -m "feat(hr): base earning for all four wage bases"
```

---

### Task 5: `computeOvertime` — hourly only

**Files:**
- Modify: `server/src/services/payrollRules.service.js`
- Modify: `server/src/services/payrollRules.service.test.js`

**Interfaces:**
- Consumes: `summariseWork` output.
- Produces: `computeOvertime({ employment, work, rules }) → number`

- [ ] **Step 1: Write the failing test**

```js
import { computeOvertime } from './payrollRules.service.js';

const ot = (over = {}) => computeOvertime({
  employment: over.employment ?? employment({ wageBasis: 'hourly', wageAmount: 100 }),
  work: { hoursWorked: 0, overtimeHours: 0, shiftCount: 0, ...over.work },
  rules: resolvePayrollRules(over.rules ?? {}),
});

describe('computeOvertime', () => {
  test('hourly overtime pays at the multiplier', () => {
    assert.equal(ot({ work: { overtimeHours: 10 } }), 1500, '10h at 100 x 1.5');
  });

  test('a multiplier of 1 pays the flat rate', () => {
    assert.equal(ot({ work: { overtimeHours: 10 }, rules: { overtimeMultiplier: 1 } }), 1000);
  });

  test('a multiplier of 0 turns overtime off', () => {
    assert.equal(ot({ work: { overtimeHours: 10 }, rules: { overtimeMultiplier: 0 } }), 0);
  });

  // Per-shift already earns by shiftCount, so a multiplier on top would pay
  // the extra shift twice. Monthly and daily earn none at all.
  test('no other wage basis earns overtime', () => {
    for (const basis of ['monthly', 'daily', 'per_shift']) {
      const amount = ot({
        employment: employment({ wageBasis: basis, wageAmount: 100 }),
        work: { overtimeHours: 10 },
      });
      assert.equal(amount, 0, `${basis} must not earn overtime here`);
    }
  });

  test('a missing wage earns no overtime rather than NaN', () => {
    assert.equal(ot({
      employment: employment({ wageBasis: 'hourly', wageAmount: undefined }),
      work: { overtimeHours: 10 },
    }), 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — no export named `computeOvertime`.

- [ ] **Step 3: Write minimal implementation**

```js
/**
 * Overtime earning. Hourly only — see the spec.
 *
 * A per-shift worker who works an extra shift is already paid for it, because
 * `computeBase` multiplies by `shiftCount`; a multiplier here would pay that
 * shift twice. Monthly and daily earn none.
 */
export function computeOvertime({ employment, work, rules }) {
  if (employment?.wageBasis !== 'hourly') return 0;
  if (!Number.isFinite(employment?.wageAmount)) return 0;
  return toPaise((work?.overtimeHours || 0) * employment.wageAmount * rules.overtimeMultiplier);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js
git commit -m "feat(hr): hourly overtime earning"
```

---

### Task 6: `computeDeductions` — the itemised lines

**Files:**
- Modify: `server/src/services/payrollRules.service.js`
- Modify: `server/src/services/payrollRules.service.test.js`

**Interfaces:**
- Consumes: `classifyDays` and `computeBase` output.
- Produces: `computeDeductions({ employment, dayCounts, dayRate, rules }) → [{ ruleKey, label, basis, days, amount }]`

Rule keys, exactly: `absent_days`, `unpaid_leave`, `half_day`, `late_to_absence`.

- [ ] **Step 1: Write the failing test**

```js
import { computeDeductions } from './payrollRules.service.js';

const deduct = (dayCounts, over = {}) => computeDeductions({
  employment: over.employment ?? employment(),
  dayCounts: { present: 0, halfDay: 0, weekOff: 0, paidLeave: 0, unpaidLeave: 0,
    absent: 0, lateDays: 0, outsideEmployment: 0, paidDays: 0, unpaidDays: 0, ...dayCounts },
  dayRate: over.dayRate ?? 1000,
  rules: resolvePayrollRules(over.rules ?? {}),
});

const keys = (lines) => lines.map((l) => l.ruleKey);
const find = (lines, key) => lines.find((l) => l.ruleKey === key);

describe('computeDeductions — monthly', () => {
  test('absences are their own line', () => {
    const lines = deduct({ absent: 3 });
    assert.equal(find(lines, 'absent_days').days, 3);
    assert.equal(find(lines, 'absent_days').amount, 3000);
  });

  test("no absence line when absenceDeduction is 'none'", () => {
    assert.equal(find(deduct({ absent: 3 }, { rules: { absenceDeduction: 'none' } }), 'absent_days'), undefined);
  });

  test('unpaid leave is a separate line from absence', () => {
    const lines = deduct({ absent: 1, unpaidLeave: 2 });
    assert.deepEqual(keys(lines).sort(), ['absent_days', 'unpaid_leave']);
    assert.equal(find(lines, 'unpaid_leave').amount, 2000);
  });

  test('half days deduct half a day each', () => {
    const lines = deduct({ halfDay: 3 });
    assert.equal(find(lines, 'half_day').days, 1.5);
    assert.equal(find(lines, 'half_day').amount, 1500);
  });

  test('a clean month has no lines at all', () => {
    assert.deepEqual(deduct({ present: 30, paidDays: 30 }), []);
  });
});

describe('computeDeductions — late to absence', () => {
  test('three lates become one day cut', () => {
    const line = find(deduct({ lateDays: 3 }), 'late_to_absence');
    assert.equal(line.days, 1);
    assert.equal(line.amount, 1000);
    assert.deepEqual(line.basis, { lates: 3, per: 3 });
  });

  test('seven lates become two days, and the remainder is discarded', () => {
    const line = find(deduct({ lateDays: 7 }), 'late_to_absence');
    assert.equal(line.days, 2, 'floor(7/3) -- the odd one does not carry to next month');
  });

  test('fewer lates than the threshold cost nothing', () => {
    assert.equal(find(deduct({ lateDays: 2 }), 'late_to_absence'), undefined);
  });

  test('latesPerDayCut of 0 disables the rule entirely', () => {
    assert.equal(find(deduct({ lateDays: 30 }, { rules: { latesPerDayCut: 0 } }), 'late_to_absence'), undefined);
  });

  test('the label names the arithmetic', () => {
    assert.equal(find(deduct({ lateDays: 6 }), 'late_to_absence').label, '6 lates → 2 days');
  });
});

describe('computeDeductions — the other wage bases', () => {
  // They never earned for those days, so deducting would charge them twice.
  test('daily, per_shift and hourly get no absence or leave lines', () => {
    for (const basis of ['daily', 'per_shift', 'hourly']) {
      const lines = deduct({ absent: 5, unpaidLeave: 2, halfDay: 3 }, {
        employment: employment({ wageBasis: basis, wageAmount: 700 }),
        dayRate: 700,
      });
      assert.deepEqual(lines, [], basis);
    }
  });

  // But lateness takes back pay that WAS earned, so it is a line everywhere.
  test('lateness still cuts a daily wage', () => {
    const lines = deduct({ lateDays: 3 }, {
      employment: employment({ wageBasis: 'daily', wageAmount: 700 }), dayRate: 700,
    });
    assert.equal(find(lines, 'late_to_absence').amount, 700);
  });

  test('a per-shift worker is cut at the shift rate', () => {
    const lines = deduct({ lateDays: 3 }, {
      employment: employment({ wageBasis: 'per_shift', wageAmount: 450 }), dayRate: 0,
    });
    assert.equal(find(lines, 'late_to_absence').amount, 450);
  });

  test('an hourly worker is cut at a scheduled day of hours', () => {
    // Duty 09:00-18:00 is 9 hours, at 120 = 1080 for the day.
    const lines = deduct({ lateDays: 3 }, {
      employment: employment({ wageBasis: 'hourly', wageAmount: 120 }), dayRate: 0,
    });
    assert.equal(find(lines, 'late_to_absence').amount, 1080);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — no export named `computeDeductions`.

- [ ] **Step 3: Write minimal implementation**

```js
/**
 * What one day off costs, whatever the basis.
 *
 * Needed because the late-to-absence rule cuts *a day* from everybody, and a
 * per-shift or hourly worker has no day rate of their own. Their day is a
 * shift, or a scheduled day of hours.
 */
function cutRateForOneDay({ employment, dayRate }) {
  const wage = employment?.wageAmount;
  if (!Number.isFinite(wage)) return 0;
  if (employment.wageBasis === 'per_shift') return wage;
  if (employment.wageBasis === 'hourly') return toPaise(wage * spanHours(employment.dutyStart, employment.dutyEnd));
  return dayRate || 0;
}

/**
 * Deductions, one labelled line each — never a lump sum.
 *
 * A payslip reading "deductions ₹1,200" starts arguments; one reading "6 lates
 * → 2 days, ₹1,200" ends them. That is the whole reason this engine exists.
 *
 * Absence, unpaid leave and half days are lines for `monthly` ONLY, because
 * only a monthly salary starts from the full amount. The other bases never
 * earned for those days, so deducting would charge them a second time.
 */
export function computeDeductions({ employment, dayCounts, dayRate, rules }) {
  const lines = [];
  const isMonthly = employment?.wageBasis === 'monthly';

  if (isMonthly && rules.absenceDeduction === 'full_day' && dayCounts.absent > 0) {
    lines.push({
      ruleKey: 'absent_days',
      label: `${dayCounts.absent} ${dayCounts.absent === 1 ? 'absence' : 'absences'}`,
      basis: { days: dayCounts.absent },
      days: dayCounts.absent,
      amount: toPaise(dayCounts.absent * dayRate),
    });
  }

  if (isMonthly && dayCounts.unpaidLeave > 0) {
    lines.push({
      ruleKey: 'unpaid_leave',
      label: `${dayCounts.unpaidLeave} unpaid leave`,
      basis: { days: dayCounts.unpaidLeave, allowance: rules.paidLeavePerYear },
      days: dayCounts.unpaidLeave,
      amount: toPaise(dayCounts.unpaidLeave * dayRate),
    });
  }

  if (isMonthly && dayCounts.halfDay > 0) {
    const days = toPaise(dayCounts.halfDay * 0.5);
    lines.push({
      ruleKey: 'half_day',
      label: `${dayCounts.halfDay} half ${dayCounts.halfDay === 1 ? 'day' : 'days'}`,
      basis: { days: dayCounts.halfDay },
      days,
      amount: toPaise(days * dayRate),
    });
  }

  // Lateness takes back pay that WAS earned, so it applies to every basis.
  // The remainder is discarded at the period boundary: a carried remainder is
  // invisible state that makes a payslip unexplainable from its own period.
  if (rules.latesPerDayCut > 0 && dayCounts.lateDays >= rules.latesPerDayCut) {
    const days = Math.floor(dayCounts.lateDays / rules.latesPerDayCut);
    lines.push({
      ruleKey: 'late_to_absence',
      label: `${dayCounts.lateDays} lates → ${days} ${days === 1 ? 'day' : 'days'}`,
      basis: { lates: dayCounts.lateDays, per: rules.latesPerDayCut },
      days,
      amount: toPaise(days * cutRateForOneDay({ employment, dayRate })),
    });
  }

  return lines;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js
git commit -m "feat(hr): itemised deduction lines"
```

---

### Task 7: `computePayLine` — assembly, payability, and the purity guard

**Files:**
- Modify: `server/src/services/payrollRules.service.js`
- Modify: `server/src/services/payrollRules.service.test.js`

**Interfaces:**
- Consumes: every function above.
- Produces: the module's only public entry point.

```js
computePayLine({ employment, days, rules, period, paidLeaveAlreadyTaken, incentiveTotal }) → {
  payable: boolean,
  blockers: [{ date, reason }],
  dayCounts, work,
  earnings: { base, overtime, incentives },
  deductions: [...],
  gross: number,
}
```

- [ ] **Step 1: Write the failing test**

```js
import { readFileSync } from 'node:fs';
import { computePayLine } from './payrollRules.service.js';

const line = (over = {}) => computePayLine({
  employment: over.employment ?? employment(),
  days: over.days ?? [],
  rules: over.rules ?? {},
  period: over.period ?? PERIOD,
  paidLeaveAlreadyTaken: over.paidLeaveAlreadyTaken ?? 0,
  incentiveTotal: over.incentiveTotal ?? 0,
});

const monthOf = (make) => Array.from({ length: 30 }, (_, i) => make(i + 1));

describe('computePayLine — a worked example', () => {
  // ₹30,000 monthly, September. 24 present, 4 weekly offs, 1 absence,
  // 1 unpaid leave (allowance already spent), 6 of the present days late.
  const days = [
    ...Array.from({ length: 24 }, (_, i) => day(i + 1, { lateMinutes: i < 6 ? 30 : 0 })),
    day(25, { status: 'week_off' }), day(26, { status: 'week_off' }),
    day(27, { status: 'week_off' }), day(28, { status: 'week_off' }),
    day(29, { status: 'absent' }),
    day(30, { status: 'leave' }),
  ];

  test('every figure, and they add up', () => {
    const out = line({ days, paidLeaveAlreadyTaken: 12 });
    assert.equal(out.payable, true);
    assert.equal(out.earnings.base, 30000);
    assert.equal(out.dayCounts.lateDays, 6);

    const amounts = Object.fromEntries(out.deductions.map((d) => [d.ruleKey, d.amount]));
    assert.deepEqual(amounts, {
      absent_days: 1000,
      unpaid_leave: 1000,
      late_to_absence: 2000, // 6 lates / 3 = 2 days
    });
    assert.equal(out.gross, 26000, '30000 - 1000 - 1000 - 2000');
  });

  test('an incentive is added after deductions', () => {
    assert.equal(line({ days, paidLeaveAlreadyTaken: 12, incentiveTotal: 1500 }).gross, 27500);
  });
});

describe('computePayLine — payability', () => {
  test('no wage is not payable, and says why', () => {
    const out = line({
      employment: employment({ wageBasis: undefined, wageAmount: undefined }),
      days: monthOf((d) => day(d)),
    });
    assert.equal(out.payable, false);
    assert.equal(out.blockers[0].reason, 'no_wage');
    assert.equal(out.gross, 0, 'never a zero-rupee payslip for a month of work');
  });

  test('an incomplete attendance row blocks, but the figures still compute', () => {
    const out = line({ days: [day(1), day(2, { incomplete: true })] });
    assert.equal(out.payable, false);
    assert.equal(out.blockers[0].reason, 'incomplete_attendance');
    assert.ok(out.earnings.base > 0, 'a draft still shows a preview');
  });

  test('blockers from the work summary reach the caller too', () => {
    const out = line({
      employment: employment({ wageBasis: 'hourly', wageAmount: 100 }),
      days: [day(1, { inTime: '09:00', outTime: null })],
    });
    assert.equal(out.payable, false);
    assert.ok(out.blockers.some((b) => b.reason === 'missing_hours'));
  });

  test('a clean month is payable', () => {
    assert.equal(line({ days: monthOf((d) => day(d)) }).payable, true);
  });
});

describe('computePayLine — gross', () => {
  // A debt belongs in the C1 ledger as a row a person decided on, never as a
  // negative payslip.
  test('gross never goes below zero', () => {
    // fixed_30 in a 31-day month is where deductions genuinely overshoot:
    // 31 absences at wage/30 each is more than the whole wage.
    const out = computePayLine({
      employment: employment({ wageAmount: 3000 }),
      days: Array.from({ length: 31 }, (_, i) => ({
        ...day(1, { status: 'absent' }),
        date: new Date(Date.UTC(2026, 9, i + 1)),
      })),
      rules: { monthlyDaysBasis: 'fixed_30' },
      period: { year: 2026, month: 10, daysInMonth: 31 },
      paidLeaveAlreadyTaken: 0,
      incentiveTotal: 0,
    });
    assert.equal(out.deductions[0].amount, 3100, 'the deduction really does exceed the wage');
    assert.equal(out.gross, 0, 'and the result is zero, not a debt');
  });

  test('gross is rounded to paise', () => {
    const out = line({
      employment: employment({ wageBasis: 'hourly', wageAmount: 33.333 }),
      days: [day(1, { inTime: '09:00', outTime: '12:00' })],
    });
    assert.equal(out.gross, toPaise(out.gross));
  });

  // Not zero -- the FULL salary, because nothing was deducted from it. Which
  // is exactly why it must not be payable: a month whose attendance never got
  // locked would otherwise pay everybody in full, silently.
  test('a month with no attendance at all is blocked, not quietly paid', () => {
    const out = line({ days: [] });
    assert.equal(out.gross, 30000, 'the preview is the undeducted salary');
    assert.equal(out.payable, false);
    assert.deepEqual(out.blockers, [{ date: null, reason: 'no_attendance' }]);
  });
});

// The module's whole contract. A single `new Date()` here makes a payslip
// unreproducible, and a model import drags mongoose into a pure unit.
describe('purity', () => {
  const source = readFileSync(new URL('./payrollRules.service.js', import.meta.url), 'utf8');

  test('imports nothing from models', () => {
    assert.equal(/from\s+['"].*\/models\//.test(source), false);
  });

  test('never reads the clock', () => {
    assert.equal(/Date\.now\(\)/.test(source), false);
    assert.equal(/new Date\(\s*\)/.test(source), false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: FAIL — no export named `computePayLine`. The two purity tests should PASS already; that is fine, they are a guard rather than a driver.

- [ ] **Step 3: Write minimal implementation**

```js
/**
 * One person, one period, one gross figure — the module's only public entry
 * point. Everything above is exported for its own tests; the pay run calls
 * this.
 *
 * `payable: false` is not an error. A draft run computes and displays anyway,
 * because the owner needs to see the month to know what to fix; it is
 * APPROVAL that refuses. The exception is a missing wage, where there is no
 * figure to preview — a zero-rupee payslip for somebody who worked all month
 * is the precise failure project A's design warns about.
 */
export function computePayLine({
  employment,
  days,
  rules: rawRules,
  period,
  paidLeaveAlreadyTaken = 0,
  incentiveTotal = 0,
}) {
  const rules = resolvePayrollRules(rawRules);
  const { classified, dayCounts, blockers: dayBlockers } = classifyDays({
    employment, days, rules, paidLeaveAlreadyTaken,
  });
  const work = summariseWork({ employment, days, classified });
  const blockers = [...dayBlockers, ...work.blockers];

  // No attendance at all is not "a month with no deductions" -- it is a month
  // nobody locked. Left unblocked, every monthly employee draws a full salary
  // off an empty register.
  if (!(days || []).length) blockers.push({ date: null, reason: 'no_attendance' });

  const hasWage = Boolean(employment?.wageBasis) && Number.isFinite(employment?.wageAmount);
  if (!hasWage) blockers.unshift({ date: null, reason: 'no_wage' });

  const { base, dayRate } = computeBase({ employment, dayCounts, work, rules, period });
  const overtime = computeOvertime({ employment, work, rules });
  const deductions = hasWage ? computeDeductions({ employment, dayCounts, dayRate, rules }) : [];
  const incentives = Number.isFinite(incentiveTotal) ? incentiveTotal : 0;

  const deducted = deductions.reduce((sum, d) => sum + d.amount, 0);
  // Clamped at zero: a month whose deductions exceed the wage produces no pay,
  // not a debt. A debt is a decision a person makes, and it belongs in the C1
  // ledger as a row somebody signed for.
  const gross = hasWage ? toPaise(Math.max(0, base + overtime - deducted + incentives)) : 0;

  return {
    payable: blockers.length === 0,
    blockers,
    dayCounts,
    work,
    earnings: { base, overtime, incentives },
    deductions,
    gross,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/payrollRules.service.test.js`
Expected: PASS, every test.

Then the regression set for everything this touched:
Run: `cd server && node --test src/services/adjustmentBalance.service.test.js src/services/ledgerLock.service.test.js src/controllers/staffAdjustment.lifecycle.test.js src/controllers/staffAdjustment.record.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/payrollRules.service.js server/src/services/payrollRules.service.test.js
git commit -m "feat(hr): assemble the pay line from the rules engine"
```

---

## What this plan deliberately does not build

Everything downstream of the engine, all of it specified but none of it in scope here:

- `PayRun` the model and its `draft → approved → paid` lifecycle.
- Consuming the C1 ledger under `withLedgerLock` — advance recovery, over-recovery return, incentive stamping. The engine takes `incentiveTotal` as a number precisely so it needs none of this.
- The caller that loads `StaffEmployment`, the month's `DailyAttendance`, and counts paid leave already taken in the entitlement year under `leaveResetOn`. **That counter is the one piece of impurity the engine pushes onto its caller, and it is not trivial** — it spans months and resets on a financial year, a calendar year or a joining anniversary. It gets its own task in the pay-run plan.
- Routes, controller, payslip PDF, bank sheet, screen.

## Self-review notes

- `advanceRecoveryMode` and `advanceRecoveryMaxPercent` are validated by `resolvePayrollRules` but unused by the engine. Deliberate: they are part of the rules document the run will read, and validating them in one place beats validating them in two.
- `leaveResetOn` is likewise validated and unused here — it governs the caller's `paidLeaveAlreadyTaken` count.
- `toPaise` is re-exported from this module so the pay run has one import for money rounding rather than two.
