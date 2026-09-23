# HRMS Project A — People Records & Attendance — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every restaurant an employee record and a daily attendance register that locks itself, so project C can calculate payroll from committed data.

**Architecture:** Two new Mongo collections (`StaffEmployment`, `DailyAttendance`) plus a new `hr` route module. `Staff` is not touched. Business logic lives in two pure services (prefill, lock) that are unit-tested without a database; controllers stay thin. Locking is driven by a cron on the IST business-day boundary, with drawer close as an early trigger where the store has that feature.

**Tech Stack:** Node 20+ ESM, Express 4, Mongoose 8, `node:test` + `mongodb-memory-server` for server tests, React 18 + Vite + Tailwind + Zustand, vitest + React Testing Library for client tests.

**Spec:** `docs/superpowers/specs/2026-08-18-hrms-attendance-design.md`
**Programme context:** `docs/superpowers/specs/2026-08-18-hrms-payroll-overview.md`

## Global Constraints

- **ES modules everywhere on the server.** `import` / `export`, never `require`. `server/package.json` sets `"type": "module"`.
- **`Staff` is not modified.** No HR field may be added to `server/src/models/Staff.js`. `staff.controller.js:list` projects with a blacklist (`.select('-passwordHash')`) and would leak any field added there to every manager.
- **The `hr` module must declare exactly one segment, `{ key: 'hr' }`.** `moduleForPath` keys off the first path segment after the restaurant id. Sub-path names declared as segments can never be looked up and enforce nothing — see the comment on the `ops` module in `server/src/config/modules.js`.
- **All HR routes live under `/:restaurantId/hr/...`.** `server/src/config/routeCoverage.test.js` fails if any restaurant-scoped route resolves to no module, so Task 3 must land before Task 11.
- **Times are `'HH:mm'` 24-hour strings.** Never `Date` objects for duty timings or in/out times.
- **Dates are IST business dates.** Use `businessDateIST` from `server/src/services/drawerClose.service.js`. Never `setHours` on a host-local `Date`.
- **Amounts are plain Numbers in rupees.**
- **No emoji in UI.** The client has no third-party icon library, but it DOES have a shared internal icon module at `client/src/components/icons/index.jsx`, consumed via `ICON_MAP` in `AppLayout.jsx`. Add new inline-SVG icons there rather than inventing a per-entry icon prop.
- **New feature is OFF by default** — `hr: false` in `ALL_FALSE`, true only on growth and above.

---

## File Structure

**Server — create**

| File | Responsibility |
|---|---|
| `server/src/models/StaffEmployment.js` | Employee record: wage, duty pattern, joining/exit |
| `server/src/models/DailyAttendance.js` | One day's register for one restaurant |
| `server/src/services/attendancePrefill.service.js` | Pure: employments + date → prefilled entries |
| `server/src/services/attendanceLock.service.js` | Pure: validate a day, compute `lateMinutes`, flag `incomplete` |
| `server/src/controllers/attendance.controller.js` | Register endpoints |
| `server/src/controllers/staffEmployment.controller.js` | People endpoints |
| `server/src/routes/hr.routes.js` | Mounts and gates the above |

**Server — modify**

| File | Change |
|---|---|
| `server/src/config/modules.js` | Add the `hr` module |
| `server/src/config/plans.js` | Add the `hr` feature key |
| `server/src/app.js` | Import and mount `hrRoutes` |
| `server/src/services/cron.service.js` | Add `startAttendanceLockCron` |
| `server/server.js` | Start it |
| `server/src/services/drawerClose.service.js` | Lock the day early on drawer close |

**Client — create**

| File | Responsibility |
|---|---|
| `client/src/api/hr.js` | HTTP calls |
| `client/src/pages/owner/hr/AttendancePage.jsx` | Today's register + month grid |
| `client/src/pages/owner/hr/PeoplePage.jsx` | Employee records |

**Client — modify**: `client/src/config/modules.js` (mirror), `client/src/App.jsx` (routes), `client/src/layouts/OwnerLayout.jsx` (nav).

---

### Task 1: `StaffEmployment` model

**Files:**
- Create: `server/src/models/StaffEmployment.js`
- Test: `server/src/models/staffEmployment.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: default export `StaffEmployment`; named exports `WAGE_BASES = ['monthly','daily','per_shift','hourly']` and `EMPLOYMENT_TYPES = ['full_time','part_time','casual']` (Task 10 imports both)

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/staffEmployment.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffEmployment;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffEmployment = (await import('./StaffEmployment.js')).default;
  await StaffEmployment.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await StaffEmployment.deleteMany({}); });

const base = () => ({
  restaurantId: new mongoose.Types.ObjectId(),
  staffId: new mongoose.Types.ObjectId(),
  wageBasis: 'monthly',
  wageAmount: 18000,
  dutyStart: '09:00',
  dutyEnd: '17:00',
});

describe('StaffEmployment', () => {
  test('one employment record per staff member', async () => {
    const doc = base();
    await StaffEmployment.create(doc);
    await assert.rejects(
      () => StaffEmployment.create({ ...base(), staffId: doc.staffId }),
      (err) => err.code === 11000
    );
  });

  test('rejects an unknown wage basis', async () => {
    await assert.rejects(() => StaffEmployment.create({ ...base(), wageBasis: 'weekly' }));
  });

  test('rejects a duty time that is not HH:mm', async () => {
    await assert.rejects(() => StaffEmployment.create({ ...base(), dutyStart: '9am' }));
  });

  test('weeklyOff defaults to empty and accepts two days', async () => {
    const a = await StaffEmployment.create(base());
    assert.deepEqual(a.weeklyOff, []);
    const b = await StaffEmployment.create({ ...base(), weeklyOff: [0, 3] });
    assert.deepEqual([...b.weeklyOff], [0, 3]);
  });

  test('rejects a weeklyOff outside 0-6', async () => {
    await assert.rejects(() => StaffEmployment.create({ ...base(), weeklyOff: [7] }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/staffEmployment.test.js`
Expected: FAIL — `Cannot find module './StaffEmployment.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/models/StaffEmployment.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Wage bases in real use across our stores. All four occur, often in one store:
 *  a chef on monthly, helpers on daily, extra hands per shift or by the hour. */
export const WAGE_BASES = ['monthly', 'daily', 'per_shift', 'hourly'];
export const EMPLOYMENT_TYPES = ['full_time', 'part_time', 'casual'];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = {
  type: String,
  validate: { validator: (v) => v == null || HHMM.test(v), message: 'must be HH:mm' },
};

/**
 * The employee half of a person. `Staff` stays a pure auth record and is not
 * touched — deliberately, because `staff.controller.js:list` projects with a
 * BLACKLIST (`-passwordHash`) and is callable by any manager. A wage field on
 * `Staff` would be handed to every manager silently, with no change to that
 * endpoint to catch in review. Keeping compensation in its own collection makes
 * that leak structurally impossible rather than a projection someone must
 * remember.
 *
 * This is not a second people concept: `staffId` is still the identity, and
 * this hangs off it (see the note on `OpsProcess.js`).
 */
const StaffEmploymentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    designation: { type: String, trim: true, default: '' },
    employmentType: { type: String, enum: EMPLOYMENT_TYPES, default: 'full_time' },
    joinedOn: { type: Date, default: null },
    exitedOn: { type: Date, default: null },
    exitReason: { type: String, trim: true, default: '' },
    wageBasis: { type: String, enum: WAGE_BASES, required: true },
    wageAmount: { type: Number, required: true, min: 0 },
    dutyStart: { ...hhmm, required: true },
    dutyEnd: { ...hhmm, required: true },
    /** 0 = Sunday … 6 = Saturday. An array because some staff get two offs;
     *  empty means no fixed off, which is normal for casual staff. */
    weeklyOff: {
      type: [Number],
      default: () => [],
      validate: {
        validator: (v) => v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
        message: 'weeklyOff days must be integers 0-6',
      },
    },
  },
  { timestamps: true }
);

StaffEmploymentSchema.index({ staffId: 1 }, { unique: true });

export default mongoose.model('StaffEmployment', StaffEmploymentSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/staffEmployment.test.js`
Expected: PASS — 5 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/StaffEmployment.js server/src/models/staffEmployment.test.js
git commit -m "feat(hr): StaffEmployment model, kept off Staff to protect wages"
```

---

### Task 2: `DailyAttendance` model

**Files:**
- Create: `server/src/models/DailyAttendance.js`
- Test: `server/src/models/dailyAttendance.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: default export `DailyAttendance`; named exports `ATTENDANCE_STATUSES = ['present','absent','half_day','week_off','leave']`, `LEAVE_TYPES = ['casual','sick','earned','other']`

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/dailyAttendance.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, DailyAttendance;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  DailyAttendance = (await import('./DailyAttendance.js')).default;
  await DailyAttendance.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await DailyAttendance.deleteMany({}); });

const day = (over = {}) => ({
  restaurantId: new mongoose.Types.ObjectId(),
  date: new Date('2026-08-18T00:00:00.000Z'),
  entries: [],
  ...over,
});

describe('DailyAttendance', () => {
  test('one register per restaurant per date', async () => {
    const d = day();
    await DailyAttendance.create(d);
    await assert.rejects(
      () => DailyAttendance.create({ restaurantId: d.restaurantId, date: d.date, entries: [] }),
      (err) => err.code === 11000
    );
  });

  test('starts as a draft', async () => {
    const d = await DailyAttendance.create(day());
    assert.equal(d.status, 'draft');
    assert.equal(d.lockedAt, null);
  });

  test('entry defaults leavePaid to null so the rules decide', async () => {
    const d = await DailyAttendance.create(day({
      entries: [{ staffId: new mongoose.Types.ObjectId(), status: 'leave', leaveType: 'casual' }],
    }));
    assert.equal(d.entries[0].leavePaid, null);
    assert.equal(d.entries[0].incomplete, false);
  });

  test('rejects an unknown status', async () => {
    await assert.rejects(() => DailyAttendance.create(day({
      entries: [{ staffId: new mongoose.Types.ObjectId(), status: 'holiday' }],
    })));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/dailyAttendance.test.js`
Expected: FAIL — `Cannot find module './DailyAttendance.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/models/DailyAttendance.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ATTENDANCE_STATUSES = ['present', 'absent', 'half_day', 'week_off', 'leave'];
export const LEAVE_TYPES = ['casual', 'sick', 'earned', 'other'];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = {
  type: String,
  default: null,
  validate: { validator: (v) => v == null || HHMM.test(v), message: 'must be HH:mm' },
};

const EntrySchema = new Schema(
  {
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
    leaveType: { type: String, enum: [...LEAVE_TYPES, null], default: null },
    /** null means "C's rules decide". A set value is a manager override —
     *  "this one's on me" — which the payroll run must honour rather than
     *  recompute. Entitlement policy lives in C, never here, so one place
     *  decides whether a day gets paid. */
    leavePaid: { type: Boolean, default: null },
    inTime: { ...hhmm },
    outTime: { ...hhmm },
    shiftCount: { type: Number, default: null, min: 0 },
    /** Computed at lock and then FROZEN. If a duty timing changes in March,
     *  February's lateness must stay what it was. */
    lateMinutes: { type: Number, default: null },
    /** Set at lock when this row failed validation. A day locks even when
     *  incomplete — refusing would leave the register permanently open, which
     *  is worse — so the bad rows are marked instead. */
    incomplete: { type: Boolean, default: false },
    note: { type: String, trim: true, default: '' },
  },
  { _id: true }
);

const DailyAttendanceSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    /** UTC-midnight marker for the IST business date. */
    date: { type: Date, required: true },
    status: { type: String, enum: ['draft', 'locked'], default: 'draft' },
    /** null when the boundary cron locked it rather than a person. */
    lockedBy: { type: Schema.Types.ObjectId, default: null },
    lockedAt: { type: Date, default: null },
    entries: [EntrySchema],
    /** Backdating is a genuine fraud surface and attribution is the only
     *  defence. Mirrors `Expense.editHistory`. */
    editHistory: {
      type: [{
        _id: false,
        at: { type: Date, required: true },
        by: { type: Schema.Types.ObjectId, default: null },
        byName: { type: String, default: '' },
        action: { type: String, default: '' },
      }],
      default: () => [],
    },
  },
  { timestamps: true }
);

DailyAttendanceSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export default mongoose.model('DailyAttendance', DailyAttendanceSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/dailyAttendance.test.js`
Expected: PASS — 4 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/DailyAttendance.js server/src/models/dailyAttendance.test.js
git commit -m "feat(hr): DailyAttendance model, one register per restaurant per date"
```

---

### Task 3: `hr` module and plan feature key

**This must land before Task 11.** `routeCoverage.test.js` fails the moment an HR route mounts with no module to resolve to.

**Files:**
- Modify: `server/src/config/modules.js`
- Modify: `server/src/config/plans.js`
- Test: `server/src/config/hrModule.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: module key `'hr'` resolvable via `moduleForPath`; plan feature key `'hr'`

- [ ] **Step 1: Write the failing test**

```js
// server/src/config/hrModule.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MODULES, moduleForPath } from './modules.js';
import { PLAN_FEATURES } from './plans.js';

describe('hr module', () => {
  test('every /hr/* route resolves to the hr module', () => {
    assert.equal(moduleForPath('/RID/hr/attendance/2026-08-18', 'GET'), 'hr');
    assert.equal(moduleForPath('/RID/hr/attendance/2026-08-18', 'PATCH'), 'hr');
    assert.equal(moduleForPath('/RID/hr/people', 'GET'), 'hr');
    assert.equal(moduleForPath('/RID/hr/people/STAFFID', 'PUT'), 'hr');
  });

  test('declares exactly one segment, named for the module', () => {
    const hr = MODULES.find((m) => m.key === 'hr');
    assert.ok(hr, 'hr module missing');
    assert.deepEqual(hr.segments.map((s) => s.key), ['hr']);
  });

  test('is off on starter and on from growth up', () => {
    assert.equal(PLAN_FEATURES.starter.hr, false);
    assert.equal(PLAN_FEATURES.growth.hr, true);
    assert.equal(PLAN_FEATURES.pro.hr, true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/config/hrModule.test.js`
Expected: FAIL — `hr module missing`

- [ ] **Step 3: Add the module**

In `server/src/config/modules.js`, add this entry to the `MODULES` array immediately after the `team` module:

```js
  {
    key: 'hr',
    label: 'HR & attendance',
    hint: 'Employee records, duty timings, daily attendance register',
    // ONE segment, named for the module — same as `ops` and `inventory`.
    // `moduleForPath` keys off parts[1], the first path segment after the
    // restaurant id, which for every /hr/* route is literally 'hr'. Declaring
    // 'attendance' or 'people' here would repeat the bug documented on `ops`:
    // they could never be looked up, so the tick-box would enforce nothing.
    segments: [
      { key: 'hr', label: 'HR & attendance' },
    ],
    actions: [
      { key: 'mark', label: 'Mark attendance', match: [
        ['PATCH', /^\/[^/]+\/hr\/attendance\/[^/]+$/],
      ] },
    ],
  },
```

- [ ] **Step 4: Add the plan feature key**

In `server/src/config/plans.js`:

1. In `ALL_FALSE` (starts line 7), add after the `inventory: false,` line:
```js
  hr: false,
```
2. In `PLAN_FEATURES.growth`, `PLAN_FEATURES.pro` and `PLAN_FEATURES.enterprise`, add after each block's `inventory:` line:
```js
    hr: true,
```
3. In these growth/pro-equivalent custom templates — `CLOUD_GROWTH_OVERRIDES`, `CLOUD_PRO_OVERRIDES`, `CAFE_GROWTH_OVERRIDES`, `QSR_GROWTH_OVERRIDES`, `QSR_PRO_OVERRIDES` — add:
```js
  hr: true,
```
Leave `CLOUD_STARTER_OVERRIDES`, `CAFE_STARTER_OVERRIDES` and `QSR_STARTER_OVERRIDES` alone; starters do not get HR.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && node --test src/config/hrModule.test.js src/config/modules.test.js src/config/plans.pnl.test.js`
Expected: PASS — no regressions in the existing module and plan tests

- [ ] **Step 6: Commit**

```bash
git add server/src/config/modules.js server/src/config/plans.js server/src/config/hrModule.test.js
git commit -m "feat(hr): hr module with one segment, plan-gated Growth+"
```

---

### Task 4: Prefill service (pure)

**Files:**
- Create: `server/src/services/attendancePrefill.service.js`
- Test: `server/src/services/attendancePrefill.service.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: `buildPrefillEntries(employments, date) -> Array<entry>` where `employments` is an array of plain `StaffEmployment` objects and `date` is a UTC-midnight `Date`. Also `isEmployedOn(employment, date) -> boolean`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/attendancePrefill.service.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrefillEntries, isEmployedOn } from './attendancePrefill.service.js';

const TUE = new Date('2026-08-18T00:00:00.000Z'); // a Tuesday, day 2
const emp = (over = {}) => ({
  staffId: 'S1', wageBasis: 'monthly', wageAmount: 1, dutyStart: '09:00', dutyEnd: '17:00',
  weeklyOff: [], joinedOn: null, exitedOn: null, ...over,
});

describe('buildPrefillEntries', () => {
  test('marks present and prefills in-time from duty start', () => {
    const [e] = buildPrefillEntries([emp()], TUE);
    assert.equal(e.status, 'present');
    assert.equal(e.inTime, '09:00');
    assert.equal(e.outTime, null);
  });

  test('marks week_off when the date falls on a weekly off, with no in-time', () => {
    const [e] = buildPrefillEntries([emp({ weeklyOff: [2] })], TUE);
    assert.equal(e.status, 'week_off');
    assert.equal(e.inTime, null);
  });

  test('honours a second weekly off day', () => {
    const [e] = buildPrefillEntries([emp({ weeklyOff: [0, 2] })], TUE);
    assert.equal(e.status, 'week_off');
  });
});

describe('isEmployedOn', () => {
  test('excludes someone who has not joined yet', () => {
    assert.equal(isEmployedOn(emp({ joinedOn: new Date('2026-08-19T00:00:00Z') }), TUE), false);
  });

  test('includes someone who joined on the day itself', () => {
    assert.equal(isEmployedOn(emp({ joinedOn: TUE }), TUE), true);
  });

  test('excludes someone who left before the day', () => {
    assert.equal(isEmployedOn(emp({ exitedOn: new Date('2026-08-17T00:00:00Z') }), TUE), false);
  });

  test('includes someone who left on the day itself — they worked it', () => {
    assert.equal(isEmployedOn(emp({ exitedOn: TUE }), TUE), true);
  });

  test('includes someone with no dates recorded', () => {
    assert.equal(isEmployedOn(emp(), TUE), true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/attendancePrefill.service.test.js`
Expected: FAIL — `Cannot find module './attendancePrefill.service.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/attendancePrefill.service.js

/**
 * The register arrives filled in, not blank. A manager corrects the two or
 * three people who were different today rather than typing twenty names —
 * which is the whole reason it gets done at all.
 *
 * Pure by design: no database, no clock. Everything it needs is an argument,
 * so the weekly-off and employment-boundary rules are unit-testable.
 */

/** Day-of-week in UTC. `date` is always the UTC-midnight marker for an IST
 *  business date, so UTC getters read the intended calendar day. */
const dayOfWeek = (date) => new Date(date).getUTCDay();

const atMidnightUTC = (d) => {
  const x = new Date(d);
  return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
};

/**
 * Was this person on the payroll on this date?
 *
 * Both boundaries are INCLUSIVE. Someone who joined today worked today, and
 * someone whose last day was today also worked it — excluding either would
 * silently drop a day the person is owed for.
 */
export function isEmployedOn(employment, date) {
  const day = atMidnightUTC(date);
  if (employment.joinedOn && atMidnightUTC(employment.joinedOn) > day) return false;
  if (employment.exitedOn && atMidnightUTC(employment.exitedOn) < day) return false;
  return true;
}

/**
 * One entry per employed person, defaulted to the normal case.
 *
 * @param {Array<object>} employments plain StaffEmployment objects
 * @param {Date} date UTC-midnight marker for the IST business date
 * @returns {Array<object>} entries ready to embed in a DailyAttendance
 */
export function buildPrefillEntries(employments, date) {
  const dow = dayOfWeek(date);
  return employments
    .filter((e) => isEmployedOn(e, date))
    .map((e) => {
      const off = Array.isArray(e.weeklyOff) && e.weeklyOff.includes(dow);
      return {
        staffId: e.staffId,
        status: off ? 'week_off' : 'present',
        leaveType: null,
        leavePaid: null,
        inTime: off ? null : e.dutyStart,
        outTime: null,
        shiftCount: null,
        lateMinutes: null,
        incomplete: false,
        note: '',
      };
    });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/attendancePrefill.service.test.js`
Expected: PASS — 8 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/services/attendancePrefill.service.js server/src/services/attendancePrefill.service.test.js
git commit -m "feat(hr): prefill service — register arrives filled in, not blank"
```

---

### Task 5: Lock service (pure)

**Files:**
- Create: `server/src/services/attendanceLock.service.js`
- Test: `server/src/services/attendanceLock.service.test.js`

**Interfaces:**
- Consumes: `WAGE_BASES` semantics from Task 1
- Produces: `minutesBetween(from, to) -> number`, `finaliseEntries(entries, wageBasisByStaffId, dutyStartByStaffId) -> Array<entry>` returning new entry objects with `lateMinutes` and `incomplete` set.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/attendanceLock.service.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { minutesBetween, finaliseEntries } from './attendanceLock.service.js';

const basis = { S1: 'monthly', S2: 'hourly', S3: 'per_shift' };
const duty = { S1: '09:00', S2: '09:00', S3: '09:00' };
const run = (entries) => finaliseEntries(entries, basis, duty);

describe('minutesBetween', () => {
  test('counts forward minutes', () => assert.equal(minutesBetween('09:00', '10:45'), 105));
  test('is zero for equal times', () => assert.equal(minutesBetween('09:00', '09:00'), 0));
  test('is negative when earlier', () => assert.equal(minutesBetween('09:00', '08:30'), -30));
});

describe('finaliseEntries', () => {
  test('computes lateMinutes against duty start', () => {
    const [e] = run([{ staffId: 'S1', status: 'present', inTime: '09:45' }]);
    assert.equal(e.lateMinutes, 45);
    assert.equal(e.incomplete, false);
  });

  test('early arrival is not negative lateness', () => {
    const [e] = run([{ staffId: 'S1', status: 'present', inTime: '08:30' }]);
    assert.equal(e.lateMinutes, 0);
  });

  test('a present row with no in-time is incomplete', () => {
    const [e] = run([{ staffId: 'S1', status: 'present', inTime: null }]);
    assert.equal(e.incomplete, true);
    assert.equal(e.lateMinutes, null);
  });

  test('an hourly row with no out-time is incomplete', () => {
    const [e] = run([{ staffId: 'S2', status: 'present', inTime: '09:00', outTime: null }]);
    assert.equal(e.incomplete, true);
  });

  test('an hourly row with an out-time is complete', () => {
    const [e] = run([{ staffId: 'S2', status: 'present', inTime: '09:00', outTime: '17:00' }]);
    assert.equal(e.incomplete, false);
  });

  test('a per-shift row needs a shift count', () => {
    const [a] = run([{ staffId: 'S3', status: 'present', inTime: '09:00', shiftCount: null }]);
    assert.equal(a.incomplete, true);
    const [b] = run([{ staffId: 'S3', status: 'present', inTime: '09:00', shiftCount: 2 }]);
    assert.equal(b.incomplete, false);
  });

  test('absent and week_off rows need nothing and stay complete', () => {
    const rows = run([
      { staffId: 'S2', status: 'absent' },
      { staffId: 'S2', status: 'week_off' },
    ]);
    assert.deepEqual(rows.map((r) => r.incomplete), [false, false]);
    assert.deepEqual(rows.map((r) => r.lateMinutes), [null, null]);
  });

  test('half_day is treated like present for in-time', () => {
    const [e] = run([{ staffId: 'S1', status: 'half_day', inTime: null }]);
    assert.equal(e.incomplete, true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/attendanceLock.service.test.js`
Expected: FAIL — `Cannot find module './attendanceLock.service.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/attendanceLock.service.js

/**
 * Turning a day's rows into history.
 *
 * Two rules drive everything here.
 *
 * `lateMinutes` is computed ONCE, at lock, and then frozen on the row. If a
 * person's duty timing changes in March, February's lateness must still read
 * what it read in February — a lateness recomputed on every request would
 * silently rewrite the basis of a salary already paid.
 *
 * A day locks even when rows are wrong. Refusing to lock an incomplete day
 * would leave the register open for ever, which is worse than locking it with
 * the bad rows marked: `incomplete` is what the screen and project C both key
 * off to say "this needs a human".
 */

/** Rows where somebody actually turned up, so an in-time is expected. */
const WORKED = new Set(['present', 'half_day']);

/** @returns {number} signed minutes from `from` to `to`, both 'HH:mm'. */
export function minutesBetween(from, to) {
  const [fh, fm] = String(from).split(':').map(Number);
  const [th, tm] = String(to).split(':').map(Number);
  return th * 60 + tm - (fh * 60 + fm);
}

/**
 * @param {Array<object>} entries the day's rows
 * @param {Record<string,string>} wageBasisByStaffId staffId -> wageBasis
 * @param {Record<string,string>} dutyStartByStaffId staffId -> 'HH:mm'
 * @returns {Array<object>} new rows with `lateMinutes` and `incomplete` set
 */
export function finaliseEntries(entries, wageBasisByStaffId, dutyStartByStaffId) {
  return entries.map((entry) => {
    const key = String(entry.staffId);
    const basis = wageBasisByStaffId[key];
    const dutyStart = dutyStartByStaffId[key];
    const worked = WORKED.has(entry.status);

    let incomplete = false;
    let lateMinutes = null;

    if (worked) {
      if (!entry.inTime) incomplete = true;
      else if (dutyStart) lateMinutes = Math.max(0, minutesBetween(dutyStart, entry.inTime));

      if (basis === 'hourly' && !entry.outTime) incomplete = true;
      if (basis === 'per_shift' && (entry.shiftCount == null)) incomplete = true;
    }

    return { ...entry, lateMinutes, incomplete };
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/attendanceLock.service.test.js`
Expected: PASS — 11 tests (3 in `minutesBetween`, 8 in `finaliseEntries`)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/attendanceLock.service.js server/src/services/attendanceLock.service.test.js
git commit -m "feat(hr): lock service — freeze lateness, flag rather than refuse"
```

---

### Task 6: Attendance controller — read a day

**Files:**
- Create: `server/src/controllers/attendance.controller.js`
- Test: `server/src/controllers/attendance.getDay.test.js`

**Interfaces:**
- Consumes: `DailyAttendance` (Task 2), `StaffEmployment` (Task 1), `buildPrefillEntries` (Task 4)
- Produces: `export async function getDay(req, res, next)`. Response shape: `{ date, status, entries, needsSetup }` where `needsSetup` is `[{ staffId, name }]`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/attendance.getDay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, ctrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./attendance.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}),
    DailyAttendance.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
});

const addPerson = async (name, empOver = {}) => {
  const s = await Staff.create({
    restaurantId: rid, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
    passwordHash: 'x', role: 'kitchen',
  });
  if (empOver !== null) {
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', ...empOver,
    });
  }
  return s;
};

const req = (date) => ({ params: { restaurantId: rid, date }, user: { id: rid, role: 'owner', restaurantId: rid } });

describe('getDay', () => {
  test('creates the register prefilled on first read', async () => {
    await addPerson('Ramesh');
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].status, 'present');
    assert.equal(res.body.entries[0].inTime, '09:00');
    assert.equal(await DailyAttendance.countDocuments({}), 1);
  });

  test('is idempotent — a second read does not create a second register', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    assert.equal(await DailyAttendance.countDocuments({}), 1);
  });

  test('lists people with no employment record in needsSetup, not as rows', async () => {
    await addPerson('Ramesh');
    await addPerson('Unset', null);
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.entries.length, 1);
    assert.deepEqual(res.body.needsSetup.map((p) => p.name), ['Unset']);
  });

  test('a draft picks up someone added since it was created', async () => {
    await addPerson('Ramesh');
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    await addPerson('Sunita');
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.entries.length, 2);
  });

  test('keeps the row of someone deactivated after being marked', async () => {
    const person = await addPerson('Ramesh');
    await ctrl.getDay(req('2026-08-18'), mockRes(), next);
    await Staff.updateOne({ _id: person._id }, { $set: { isActive: false } });
    const res = mockRes();
    await ctrl.getDay(req('2026-08-18'), res, next);
    assert.equal(res.body.entries.length, 1, 'a marked day must not lose the row');
  });

  test('rejects a future date', async () => {
    const res = mockRes();
    await ctrl.getDay(req('2099-01-01'), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('rejects a malformed date', async () => {
    const res = mockRes();
    await ctrl.getDay(req('18-08-2026'), res, next);
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/attendance.getDay.test.js`
Expected: FAIL — `Cannot find module './attendance.controller.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/controllers/attendance.controller.js
import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance, { ATTENDANCE_STATUSES, LEAVE_TYPES } from '../models/DailyAttendance.js';
import { buildPrefillEntries } from '../services/attendancePrefill.service.js';
import { businessDateIST } from '../services/drawerClose.service.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' -> UTC-midnight marker, or null when unparseable. */
export function parseDateParam(raw) {
  if (!YMD.test(String(raw || ''))) return null;
  const [y, m, d] = String(raw).split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1, d));
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Guard against a caller reaching another restaurant's data. */
function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * Load the day, creating it prefilled if it does not exist.
 *
 * A DRAFT is reconciled against the current team on every read — people who
 * gained an employment record since appear, people deactivated since drop off.
 * A LOCKED day is never reconciled: its rows are history and payroll may
 * already have read them.
 */
async function loadOrCreate(restaurantId, date) {
  const employments = await StaffEmployment.find({ restaurantId }).lean();
  const activeStaff = await Staff.find({ restaurantId, isActive: true }).select('name').lean();
  const activeIds = new Set(activeStaff.map((s) => String(s._id)));
  const live = employments.filter((e) => activeIds.has(String(e.staffId)));

  let doc = await DailyAttendance.findOne({ restaurantId, date });

  if (!doc) {
    const entries = buildPrefillEntries(live, date);
    try {
      doc = await DailyAttendance.create({ restaurantId, date, entries });
    } catch (err) {
      // Two requests raced to open the same day; the unique index settles it.
      if (err.code !== 11000) throw err;
      doc = await DailyAttendance.findOne({ restaurantId, date });
    }
  } else if (doc.status === 'draft') {
    // ADDITIVE ONLY. Someone deactivated at 15:00 who was marked present at
    // 09:00 genuinely worked that morning and is owed for it — dropping their
    // row would erase a real day's attendance and silently underpay them.
    // Rows only ever appear; they never disappear from a day already open.
    const have = new Set(doc.entries.map((e) => String(e.staffId)));
    const added = buildPrefillEntries(live, date).filter((e) => !have.has(String(e.staffId)));
    if (added.length) {
      doc.entries.push(...added);
      await doc.save();
    }
  }

  const withRecord = new Set(employments.map((e) => String(e.staffId)));
  const needsSetup = activeStaff
    .filter((s) => !withRecord.has(String(s._id)))
    .map((s) => ({ staffId: s._id, name: s.name || '' }));

  return { doc, needsSetup };
}

export async function getDay(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseDateParam(req.params.date);
    if (!date) return res.status(400).json({ error: 'Date must be YYYY-MM-DD' });

    // Attendance records what happened. What is planned belongs to the roster
    // project, so a date that has not arrived yet is rejected outright.
    const today = businessDateIST(new Date());
    if (date.getTime() > new Date(today).getTime()) {
      return res.status(400).json({ error: 'Cannot open attendance for a future date' });
    }

    const { doc, needsSetup } = await loadOrCreate(restaurantId, date);
    return res.json({
      date: req.params.date,
      status: doc.status,
      lockedAt: doc.lockedAt,
      entries: doc.entries,
      needsSetup,
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

> **Note on `businessDateIST`.** It returns a **`'YYYY-MM-DD'` string**, not a `Date` — see `server/src/services/drawerClose.service.js:45`. `new Date('YYYY-MM-DD')` parses as UTC midnight, which is exactly the marker this code compares against, so the comparison above is correct as written. Do not "fix" it into `new Date(businessDateIST(...).getTime())`. Pass an offset if the restaurant defines a business-day start.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/attendance.getDay.test.js`
Expected: PASS — 7 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/attendance.controller.js server/src/controllers/attendance.getDay.test.js
git commit -m "feat(hr): read a day's register, prefilled and reconciled while draft"
```

---

### Task 7: Attendance controller — edit a day

**Files:**
- Modify: `server/src/controllers/attendance.controller.js`
- Test: `server/src/controllers/attendance.patchDay.test.js`

**Interfaces:**
- Consumes: `getDay`, `parseDateParam` (Task 6)
- Produces: `export async function patchDay(req, res, next)`. Body: `{ entries: [{ staffId, status?, leaveType?, leavePaid?, inTime?, outTime?, shiftCount?, note? }] }`. Sparse — only named fields change.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/attendance.patchDay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./attendance.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}),
    DailyAttendance.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

const ctx = (body) => ({
  params: { restaurantId: rid, date: '2026-08-18' },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'O' },
  body,
});

describe('patchDay', () => {
  beforeEach(async () => { await ctrl.getDay(ctx({}), mockRes(), next); });

  test('updates only the fields named', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'absent' }] }), res, next);
    const row = res.body.entries.find((e) => String(e.staffId) === staffId);
    assert.equal(row.status, 'absent');
    assert.equal(row.inTime, '09:00', 'in-time must survive an untouched field');
  });

  test('records a late arrival', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, inTime: '10:45' }] }), res, next);
    assert.equal(res.body.entries[0].inTime, '10:45');
  });

  test('rejects a bad time', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, inTime: '25:99' }] }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('ignores a staffId that is not on the register', async () => {
    const res = mockRes();
    const stranger = new mongoose.Types.ObjectId().toString();
    await ctrl.patchDay(ctx({ entries: [{ staffId: stranger, status: 'absent' }] }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.entries.length, 1);
  });

  test('returns 409 on a locked day rather than silently doing nothing', async () => {
    await DailyAttendance.updateOne({ restaurantId: rid }, { $set: { status: 'locked', lockedAt: new Date() } });
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'absent' }] }), res, next);
    assert.equal(res.statusCode, 409);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/attendance.patchDay.test.js`
Expected: FAIL — `ctrl.patchDay is not a function`

- [ ] **Step 3: Write minimal implementation**

Append to `server/src/controllers/attendance.controller.js`:

```js
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EDITABLE = ['status', 'leaveType', 'leavePaid', 'inTime', 'outTime', 'shiftCount', 'note'];

/**
 * Sparse edit of a draft day.
 *
 * Only the fields named in the payload change — a manager marking someone
 * absent must not blank the in-time the prefill put there.
 */
export async function patchDay(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseDateParam(req.params.date);
    if (!date) return res.status(400).json({ error: 'Date must be YYYY-MM-DD' });

    const doc = await DailyAttendance.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register for this date' });

    // A silent no-op would let the caller believe an edit landed.
    if (doc.status === 'locked') {
      return res.status(409).json({ error: 'This day is locked. Ask the owner to re-open it.' });
    }

    const incoming = Array.isArray(req.body?.entries) ? req.body.entries : [];
    for (const patch of incoming) {
      for (const key of ['inTime', 'outTime']) {
        if (patch[key] != null && !HHMM.test(patch[key])) {
          return res.status(400).json({ error: `${key} must be HH:mm` });
        }
      }
      if (patch.shiftCount != null && (!Number.isFinite(patch.shiftCount) || patch.shiftCount < 0)) {
        return res.status(400).json({ error: 'shiftCount must be a number 0 or more' });
      }
      if (patch.status != null && !ATTENDANCE_STATUSES.includes(patch.status)) {
        return res.status(400).json({ error: `status must be one of ${ATTENDANCE_STATUSES.join(', ')}` });
      }
      if (patch.leaveType != null && !LEAVE_TYPES.includes(patch.leaveType)) {
        return res.status(400).json({ error: `leaveType must be one of ${LEAVE_TYPES.join(', ')}` });
      }
      const row = doc.entries.find((e) => String(e.staffId) === String(patch.staffId));
      if (!row) continue; // not on this register — ignore rather than invent a row
      for (const key of EDITABLE) {
        if (Object.hasOwn(patch, key)) row[key] = patch[key];
      }
    }

    if (doc.lockedAt) {
      doc.editHistory.push({
        at: new Date(), by: req.user?.id ?? null,
        byName: req.user?.name || '', action: 'edit-after-reopen',
      });
    }

    await doc.save();
    return res.json({ date: req.params.date, status: doc.status, entries: doc.entries });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/attendance.patchDay.test.js`
Expected: PASS — 5 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/attendance.controller.js server/src/controllers/attendance.patchDay.test.js
git commit -m "feat(hr): sparse edits to a draft day, 409 once locked"
```

---

### Task 8: Lock and re-open a day

**Files:**
- Modify: `server/src/controllers/attendance.controller.js`
- Create: `server/src/services/attendanceDayLock.service.js`
- Test: `server/src/services/attendanceDayLock.service.test.js`

**Interfaces:**
- Consumes: `finaliseEntries` (Task 5), `DailyAttendance` (Task 2), `StaffEmployment` (Task 1)
- Produces: `lockDay(restaurantId, date, { lockedBy, lockedByName }) -> Promise<doc|null>` (null when already locked or absent); `export async function reopenDay(req, res, next)`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/attendanceDayLock.service.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffEmployment, DailyAttendance, lockDay, rid, s1, s2;
const DATE = new Date(Date.UTC(2026, 7, 18));

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ lockDay } = await import('./attendanceDayLock.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({})]);
  rid = new mongoose.Types.ObjectId();
  s1 = new mongoose.Types.ObjectId();
  s2 = new mongoose.Types.ObjectId();
  await StaffEmployment.create({
    restaurantId: rid, staffId: s1, wageBasis: 'monthly', wageAmount: 15000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
  await StaffEmployment.create({
    restaurantId: rid, staffId: s2, wageBasis: 'hourly', wageAmount: 90,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

describe('lockDay', () => {
  test('freezes lateness and marks the day locked', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{ staffId: s1, status: 'present', inTime: '09:30' }],
    });
    const doc = await lockDay(rid, DATE, { lockedBy: null });
    assert.equal(doc.status, 'locked');
    assert.equal(doc.entries[0].lateMinutes, 30);
    assert.ok(doc.lockedAt);
  });

  test('locks anyway when a row is incomplete, and marks that row', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{ staffId: s2, status: 'present', inTime: '09:00', outTime: null }],
    });
    const doc = await lockDay(rid, DATE, { lockedBy: null });
    assert.equal(doc.status, 'locked');
    assert.equal(doc.entries[0].incomplete, true);
  });

  test('is a no-op on an already-locked day', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE, status: 'locked', lockedAt: new Date(),
      entries: [{ staffId: s1, status: 'present', inTime: '09:30' }],
    });
    assert.equal(await lockDay(rid, DATE, { lockedBy: null }), null);
  });

  test('returns null when there is no register for that day', async () => {
    assert.equal(await lockDay(rid, DATE, { lockedBy: null }), null);
  });

  test('does not recompute lateness after a duty timing changes', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{ staffId: s1, status: 'present', inTime: '09:30' }],
    });
    await lockDay(rid, DATE, { lockedBy: null });
    await StaffEmployment.updateOne({ staffId: s1 }, { $set: { dutyStart: '10:00' } });
    const again = await lockDay(rid, DATE, { lockedBy: null });
    assert.equal(again, null);
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE });
    assert.equal(doc.entries[0].lateMinutes, 30, 'frozen lateness must not move');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/attendanceDayLock.service.test.js`
Expected: FAIL — `Cannot find module './attendanceDayLock.service.js'`

- [ ] **Step 3: Write the lock service**

```js
// server/src/services/attendanceDayLock.service.js
import StaffEmployment from '../models/StaffEmployment.js';
import DailyAttendance from '../models/DailyAttendance.js';
import { finaliseEntries } from './attendanceLock.service.js';

/**
 * Commit one day. Idempotent: a day already locked is left exactly as it is,
 * which is what makes the frozen `lateMinutes` actually frozen.
 *
 * @returns {Promise<object|null>} the locked doc, or null if there was nothing to do
 */
export async function lockDay(restaurantId, date, { lockedBy = null, lockedByName = '' } = {}) {
  const doc = await DailyAttendance.findOne({ restaurantId, date, status: 'draft' });
  if (!doc) return null;

  const employments = await StaffEmployment.find({ restaurantId }).lean();
  const wageBasisByStaffId = {};
  const dutyStartByStaffId = {};
  for (const e of employments) {
    wageBasisByStaffId[String(e.staffId)] = e.wageBasis;
    dutyStartByStaffId[String(e.staffId)] = e.dutyStart;
  }

  const finalised = finaliseEntries(doc.entries.map((e) => e.toObject()), wageBasisByStaffId, dutyStartByStaffId);
  doc.entries.forEach((row, i) => {
    row.lateMinutes = finalised[i].lateMinutes;
    row.incomplete = finalised[i].incomplete;
  });

  doc.status = 'locked';
  doc.lockedAt = new Date();
  doc.lockedBy = lockedBy;
  doc.editHistory.push({ at: new Date(), by: lockedBy, byName: lockedByName, action: 'lock' });
  await doc.save();
  return doc;
}
```

- [ ] **Step 4: Add the re-open endpoint**

Append to `server/src/controllers/attendance.controller.js`:

```js
/**
 * Owner-only. The person who marks attendance must not be able to rewrite it
 * afterwards — that is the whole point of locking.
 *
 * NOTE for project C: re-opening a day inside a period that has already been
 * paid must be blocked or must force a recompute. This is where that lands.
 */
export async function reopenDay(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseDateParam(req.params.date);
    if (!date) return res.status(400).json({ error: 'Date must be YYYY-MM-DD' });

    const doc = await DailyAttendance.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register for this date' });
    if (doc.status !== 'locked') return res.status(400).json({ error: 'This day is not locked' });

    doc.status = 'draft';
    doc.editHistory.push({
      at: new Date(), by: req.user?.id ?? null,
      byName: req.user?.name || '', action: 'reopen',
    });
    await doc.save();
    return res.json({ date: req.params.date, status: doc.status, entries: doc.entries });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && node --test src/services/attendanceDayLock.service.test.js`
Expected: PASS — 5 tests

- [ ] **Step 6: Commit**

```bash
git add server/src/services/attendanceDayLock.service.js server/src/services/attendanceDayLock.service.test.js server/src/controllers/attendance.controller.js
git commit -m "feat(hr): lock a day idempotently, owner-only re-open with a trail"
```

---

### Task 9: Month grid

**Files:**
- Modify: `server/src/controllers/attendance.controller.js`
- Test: `server/src/controllers/attendance.monthGrid.test.js`

**Interfaces:**
- Consumes: `DailyAttendance` (Task 2)
- Produces: `export async function monthGrid(req, res, next)`. Query `?from=YYYY-MM-DD&to=YYYY-MM-DD`. Response: `{ from, to, days: [{ date, status, entries }] }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/attendance.monthGrid.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, DailyAttendance, Restaurant, ctrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./attendance.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([DailyAttendance.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  for (const d of [16, 17, 18]) {
    await DailyAttendance.create({
      restaurantId: rid, date: new Date(Date.UTC(2026, 7, d)),
      entries: [{ staffId: new mongoose.Types.ObjectId(), status: 'present', inTime: '09:00' }],
    });
  }
});

const ctx = (q) => ({ params: { restaurantId: rid }, query: q, user: { id: rid, role: 'owner', restaurantId: rid } });

describe('monthGrid', () => {
  test('returns days in the range, oldest first', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({ from: '2026-08-16', to: '2026-08-18' }), res, next);
    assert.equal(res.body.days.length, 3);
    assert.deepEqual(res.body.days.map((d) => d.date), ['2026-08-16', '2026-08-17', '2026-08-18']);
  });

  test('excludes days outside the range', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({ from: '2026-08-17', to: '2026-08-17' }), res, next);
    assert.equal(res.body.days.length, 1);
  });

  test('rejects a range with no dates', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({}), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('rejects a range longer than 92 days', async () => {
    const res = mockRes();
    await ctrl.monthGrid(ctx({ from: '2026-01-01', to: '2026-12-31' }), res, next);
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/attendance.monthGrid.test.js`
Expected: FAIL — `ctrl.monthGrid is not a function`

- [ ] **Step 3: Write minimal implementation**

Append to `server/src/controllers/attendance.controller.js`:

```js
const MAX_RANGE_DAYS = 92;
const toYmd = (d) => new Date(d).toISOString().slice(0, 10);

/**
 * The month view: people down the side, dates across the top, drawn client-side
 * from this. Project C reads the same range to calculate a payroll period.
 */
export async function monthGrid(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const from = parseDateParam(req.query?.from);
    const to = parseDateParam(req.query?.to);
    if (!from || !to) return res.status(400).json({ error: 'from and to must be YYYY-MM-DD' });
    if (to < from) return res.status(400).json({ error: 'to must not be before from' });

    const span = Math.round((to - from) / 86400000) + 1;
    if (span > MAX_RANGE_DAYS) {
      return res.status(400).json({ error: `Range must be ${MAX_RANGE_DAYS} days or fewer` });
    }

    const docs = await DailyAttendance.find({ restaurantId, date: { $gte: from, $lte: to } })
      .sort({ date: 1 })
      .lean();

    return res.json({
      from: req.query.from,
      to: req.query.to,
      days: docs.map((d) => ({ date: toYmd(d.date), status: d.status, entries: d.entries })),
    });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/attendance.monthGrid.test.js`
Expected: PASS — 4 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/attendance.controller.js server/src/controllers/attendance.monthGrid.test.js
git commit -m "feat(hr): month grid endpoint, capped at 92 days"
```

---

### Task 10: People endpoints, with wages hidden from non-owners

**Files:**
- Create: `server/src/controllers/staffEmployment.controller.js`
- Test: `server/src/controllers/staffEmployment.controller.test.js`

**Interfaces:**
- Consumes: `StaffEmployment` (Task 1), `Staff`
- Produces: `listPeople(req, res, next)`, `upsertEmployment(req, res, next)`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/staffEmployment.controller.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staffEmployment.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffEmployment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 18000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

const asRole = (role, body) => ({
  params: { restaurantId: rid, staffId },
  user: { id: rid, role, restaurantId: rid },
  body,
});

describe('listPeople', () => {
  test('an owner sees wages', async () => {
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    assert.equal(res.body[0].employment.wageAmount, 18000);
    assert.equal(res.body[0].employment.wageBasis, 'monthly');
  });

  test('a manager does not see wages but does see the duty pattern', async () => {
    const res = mockRes();
    await ctrl.listPeople(asRole('manager'), res, next);
    assert.equal(res.body[0].employment.wageAmount, undefined);
    assert.equal(res.body[0].employment.wageBasis, undefined);
    assert.equal(res.body[0].employment.dutyStart, '09:00');
  });

  test('someone with no employment record is listed with employment null', async () => {
    await Staff.create({
      restaurantId: rid, name: 'Unset', phone: '9000000000', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.listPeople(asRole('owner'), res, next);
    const unset = res.body.find((p) => p.name === 'Unset');
    assert.equal(unset.employment, null);
  });
});

describe('upsertEmployment', () => {
  test('creates a record for someone who had none', async () => {
    const s = await Staff.create({
      restaurantId: rid, name: 'New', phone: '9111111111', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.upsertEmployment({
      params: { restaurantId: rid, staffId: s._id.toString() },
      user: { id: rid, role: 'owner', restaurantId: rid },
      body: { wageBasis: 'daily', wageAmount: 600, dutyStart: '10:00', dutyEnd: '22:00', weeklyOff: [1] },
    }, res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await StaffEmployment.countDocuments({ staffId: s._id }), 1);
  });

  test('updates an existing record without duplicating it', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'monthly', wageAmount: 20000, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(await StaffEmployment.countDocuments({ staffId }), 1);
    const doc = await StaffEmployment.findOne({ staffId });
    assert.equal(doc.wageAmount, 20000);
  });

  test('rejects a bad wage basis', async () => {
    const res = mockRes();
    await ctrl.upsertEmployment(asRole('owner', {
      wageBasis: 'yearly', wageAmount: 1, dutyStart: '09:00', dutyEnd: '17:00',
    }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses a staffId belonging to another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x${Date.now()}@x.com`, phone: '8', passwordHash: 'x' },
    });
    const stranger = await Staff.create({
      restaurantId: other._id, name: 'Stranger', phone: '9222222222', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.upsertEmployment({
      params: { restaurantId: rid, staffId: stranger._id.toString() },
      user: { id: rid, role: 'owner', restaurantId: rid },
      body: { wageBasis: 'daily', wageAmount: 500, dutyStart: '09:00', dutyEnd: '17:00' },
    }, res, next);
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/staffEmployment.controller.test.js`
Expected: FAIL — `Cannot find module './staffEmployment.controller.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/controllers/staffEmployment.controller.js
import Staff from '../models/Staff.js';
import StaffEmployment, { WAGE_BASES, EMPLOYMENT_TYPES } from '../models/StaffEmployment.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Wage figures are OWNER-ONLY, and this projection is why.
 *
 * The permission model cannot express it: ticking `hr:view` grants every GET in
 * the module, so there is no tick that shows a manager the team list while
 * hiding the wage column. It has to be a role gate here.
 */
const WAGE_FIELDS = ['wageBasis', 'wageAmount'];

function visibleEmployment(emp, role) {
  if (!emp) return null;
  const out = { ...emp };
  delete out._id;
  delete out.__v;
  if (role !== 'owner') for (const f of WAGE_FIELDS) delete out[f];
  return out;
}

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function listPeople(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [staff, employments] = await Promise.all([
      Staff.find({ restaurantId, isActive: true }).select('name role phone email').sort({ name: 1 }).lean(),
      StaffEmployment.find({ restaurantId }).lean(),
    ]);
    const byStaffId = new Map(employments.map((e) => [String(e.staffId), e]));
    return res.json(staff.map((s) => ({
      staffId: s._id,
      name: s.name || '',
      role: s.role,
      employment: visibleEmployment(byStaffId.get(String(s._id)), req.user?.role),
    })));
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function upsertEmployment(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;

    // Scoped lookup — a staffId from another restaurant must not resolve.
    const person = await Staff.findOne({ _id: staffId, restaurantId }).select('_id').lean();
    if (!person) return res.status(404).json({ error: 'No such team member' });

    const b = req.body || {};
    if (!WAGE_BASES.includes(b.wageBasis)) {
      return res.status(400).json({ error: `wageBasis must be one of ${WAGE_BASES.join(', ')}` });
    }
    if (!Number.isFinite(b.wageAmount) || b.wageAmount < 0) {
      return res.status(400).json({ error: 'wageAmount must be a number 0 or more' });
    }
    for (const key of ['dutyStart', 'dutyEnd']) {
      if (!HHMM.test(String(b[key] || ''))) return res.status(400).json({ error: `${key} must be HH:mm` });
    }
    if (b.employmentType && !EMPLOYMENT_TYPES.includes(b.employmentType)) {
      return res.status(400).json({ error: 'employmentType is not valid' });
    }

    const update = {
      restaurantId,
      staffId,
      designation: b.designation ?? '',
      employmentType: b.employmentType || 'full_time',
      joinedOn: b.joinedOn ? new Date(b.joinedOn) : null,
      exitedOn: b.exitedOn ? new Date(b.exitedOn) : null,
      exitReason: b.exitReason ?? '',
      wageBasis: b.wageBasis,
      wageAmount: b.wageAmount,
      dutyStart: b.dutyStart,
      dutyEnd: b.dutyEnd,
      weeklyOff: Array.isArray(b.weeklyOff) ? b.weeklyOff : [],
    };

    const doc = await StaffEmployment.findOneAndUpdate(
      { staffId },
      { $set: update },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();

    return res.json({ staffId, employment: visibleEmployment(doc, req.user?.role) });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    return next(err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/staffEmployment.controller.test.js`
Expected: PASS — 7 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/staffEmployment.controller.js server/src/controllers/staffEmployment.controller.test.js
git commit -m "feat(hr): people endpoints, wages projected out for non-owners"
```

---

### Task 11: Routes, mounting, and the salary-leak guard

**Files:**
- Create: `server/src/routes/hr.routes.js`
- Modify: `server/src/app.js`
- Test: `server/src/controllers/staffListNoWages.test.js`

**Interfaces:**
- Consumes: every controller above; `hr` module and plan key (Task 3)
- Produces: mounted routes under `/api/v1/restaurants/:restaurantId/hr/*`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/staffListNoWages.test.js
//
// A PERMANENT guard, not a one-off. `staff.controller.js:list` projects with a
// BLACKLIST (`-passwordHash`), so any field ever added to `Staff` is returned to
// every manager automatically. This test fails the moment somebody moves wage
// data onto Staff "for convenience".
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, Restaurant, staffCtrl, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  staffCtrl = await import('./staff.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffEmployment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 18000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

describe('staff.list never leaks compensation', () => {
  test('no wage field appears anywhere in the payload a manager receives', async () => {
    const res = mockRes();
    await staffCtrl.list({
      params: { restaurantId: rid },
      user: { id: rid, role: 'manager', restaurantId: rid },
    }, res, next);

    const json = JSON.stringify(res.body);
    for (const banned of ['wageAmount', 'wageBasis', '18000']) {
      assert.equal(json.includes(banned), false, `staff.list leaked "${banned}"`);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it passes already**

Run: `cd server && node --test src/controllers/staffListNoWages.test.js`
Expected: PASS. This one is a regression guard, so it is green from the start — its value is failing later if someone moves wages onto `Staff`.

- [ ] **Step 3: Write the routes**

```js
// server/src/routes/hr.routes.js
import express from 'express';
import { requireOwner, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import * as attendance from '../controllers/attendance.controller.js';
import * as people from '../controllers/staffEmployment.controller.js';

const router = express.Router();
const requireHr = requirePlanFeature('hr');

// Every path here begins `/:restaurantId/hr/` so `moduleForPath` resolves them
// to the `hr` module — see the single-segment note in config/modules.js.

router.get('/:restaurantId/hr/attendance', requireOwnerOrManager, requireActivePlan, requireHr, attendance.monthGrid);
router.get('/:restaurantId/hr/attendance/:date', requireOwnerOrManager, requireActivePlan, requireHr, attendance.getDay);
router.patch('/:restaurantId/hr/attendance/:date', requireOwnerOrManager, requireActivePlan, requireHr, attendance.patchDay);
router.post('/:restaurantId/hr/attendance/:date/reopen', requireOwner, requireActivePlan, requireHr, attendance.reopenDay);

router.get('/:restaurantId/hr/people', requireOwnerOrManager, requireActivePlan, requireHr, people.listPeople);
// Owner-only: this payload carries wage fields.
router.put('/:restaurantId/hr/people/:staffId', requireOwner, requireActivePlan, requireHr, people.upsertEmployment);

export default router;
```

> **Verify before writing:** confirm the exact export names and file path for `requireActivePlan` / `requirePlanFeature` by reading the imports at the top of `server/src/routes/shift.routes.js`, and the auth exports in `server/src/middleware/auth.middleware.js`. Match them exactly rather than assuming.

- [ ] **Step 4: Mount in `app.js`**

Add the import beside the other route imports (near line 51, next to `opsRoutes`):

```js
import hrRoutes from './routes/hr.routes.js';
```

Add the mount beside the other restaurant-scoped mounts (after the `opsRoutes` line, near 321):

```js
app.use('/api/v1/restaurants', hrRoutes);
```

- [ ] **Step 5: Run the route coverage test**

Run: `cd server && node --test src/config/routeCoverage.test.js src/config/hrModule.test.js`
Expected: PASS. If `routeCoverage` reports ungoverned paths, the `hr` module from Task 3 is missing or its segment key is not `hr`.

- [ ] **Step 6: Add a route-gate test**

Task 8's review raised that `reopenDay` performs no role check of its own — enforcement is
deferred entirely to this task's route gate. That matches how every controller in this
codebase works (the route layer gates, not the handler), so the controller stays as it is.
But "deferred" must not mean "unverified": this test pins the gates so a later edit cannot
quietly drop `requireOwner` from a route that reopens locked attendance or writes wages.

Create `server/src/routes/hrRouteGates.test.js`:

```js
// Route gates are the ONLY role enforcement for HR — the controllers deliberately
// carry no role checks, matching every other controller in this codebase. That makes
// these gates load-bearing, so they get pinned here.
//
// `requireOwner` and `requireOwnerOrManager` are distinguishable by their middleware
// chain: only the owner-or-manager composite includes `enforceModulePermissions`.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames } from '../config/routeCoverage.js';

const R = '/api/v1/restaurants/:restaurantId';
const names = (path, method) => routeHandlerNames(app, path, method);

describe('HR route gates', () => {
  test('re-opening a locked day is owner-only', () => {
    const chain = names(`${R}/hr/attendance/:date/reopen`, 'POST');
    assert.ok(chain, 'reopen route is not mounted');
    assert.ok(chain.includes('authenticate'), 'reopen is unauthenticated');
    assert.equal(
      chain.includes('enforceModulePermissions'), false,
      'reopen is gated for owner-or-manager; it must be owner-only'
    );
  });

  test('writing employment details is owner-only, because it carries wages', () => {
    const chain = names(`${R}/hr/people/:staffId`, 'PUT');
    assert.ok(chain, 'people upsert route is not mounted');
    assert.ok(chain.includes('authenticate'), 'people upsert is unauthenticated');
    assert.equal(
      chain.includes('enforceModulePermissions'), false,
      'people upsert must be owner-only — it accepts wageBasis and wageAmount'
    );
  });

  test('marking attendance is open to owner or manager', () => {
    const chain = names(`${R}/hr/attendance/:date`, 'PATCH');
    assert.ok(chain, 'patch route is not mounted');
    assert.ok(chain.includes('enforceModulePermissions'), 'patch should be owner-or-manager');
  });

  test('every HR route is plan-gated', () => {
    const routes = [
      [`${R}/hr/attendance`, 'GET'],
      [`${R}/hr/attendance/:date`, 'GET'],
      [`${R}/hr/attendance/:date`, 'PATCH'],
      [`${R}/hr/attendance/:date/reopen`, 'POST'],
      [`${R}/hr/people`, 'GET'],
      [`${R}/hr/people/:staffId`, 'PUT'],
    ];
    for (const [path, method] of routes) {
      const chain = names(path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(
        chain.includes('requireActivePlan'),
        `${method} ${path} is missing requireActivePlan`
      );
    }
  });
});
```

Run: `cd server && node --test src/routes/hrRouteGates.test.js`
Expected: PASS — 4 tests.

If a gate assertion fails, fix the ROUTE, not the test.

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/hr.routes.js server/src/app.js server/src/controllers/staffListNoWages.test.js server/src/routes/hrRouteGates.test.js
git commit -m "feat(hr): mount HR routes, pin their gates, guard staff.list against wage leaks"
```

---

### Task 12: Lock at the business-day boundary

**Files:**
- Modify: `server/src/services/cron.service.js`
- Modify: `server/server.js`
- Test: `server/src/services/attendanceLockCron.test.js`

**Interfaces:**
- Consumes: `lockDay` (Task 8)
- Produces: `lockYesterdayForAllRestaurants(now) -> Promise<{ locked: number }>` and `startAttendanceLockCron()`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/attendanceLockCron.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, StaffEmployment, DailyAttendance, lockYesterdayForAllRestaurants;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ lockYesterdayForAllRestaurants } = await import('./attendanceDayLock.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({})]);
});

const makeRestaurant = async (tier) => Restaurant.create({
  name: `R${Math.random()}`,
  owner: { name: 'O', email: `o${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
  plan: { tier, isActive: true },
});

describe('lockYesterdayForAllRestaurants', () => {
  test('locks yesterday and leaves today alone', async () => {
    const r = await makeRestaurant('growth');
    const now = new Date('2026-08-19T02:00:00.000Z'); // 07:30 IST on the 19th
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 19)), entries: [] });

    const { locked } = await lockYesterdayForAllRestaurants(now);
    assert.equal(locked, 1);

    const y = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)) });
    const t = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 19)) });
    assert.equal(y.status, 'locked');
    assert.equal(t.status, 'draft');
  });

  test('locks for a base-tier store too — locking must not depend on shiftReports', async () => {
    const r = await makeRestaurant('starter');
    const now = new Date('2026-08-19T02:00:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });
    const { locked } = await lockYesterdayForAllRestaurants(now);
    assert.equal(locked, 1);
  });

  test('is safe to run twice', async () => {
    const r = await makeRestaurant('growth');
    const now = new Date('2026-08-19T02:00:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });
    await lockYesterdayForAllRestaurants(now);
    const second = await lockYesterdayForAllRestaurants(now);
    assert.equal(second.locked, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/attendanceLockCron.test.js`
Expected: FAIL — `lockYesterdayForAllRestaurants is not a function`

- [ ] **Step 3: Add the sweep**

In `server/src/services/attendanceDayLock.service.js`, add these two lines to the
**existing import block at the top of the file** — ES module imports are hoisted, so
appending them at the bottom would work but is lint-hostile and misleading:

```js
import Restaurant from '../models/Restaurant.js';
import { businessDateIST } from './drawerClose.service.js';
```

Then append the function to the end of the file:

```js
/**
 * Lock every restaurant's previous business day.
 *
 * Deliberately NOT gated on any plan feature. Drawer close — the other lock
 * trigger — sits behind `requirePlanFeature('shiftReports')`, which is false on
 * the base tier; if this swept only stores with the register, base-tier
 * attendance would stay editable for ever. This is the primary mechanism and
 * drawer close is merely an accelerator.
 */
export async function lockYesterdayForAllRestaurants(now = new Date()) {
  const today = new Date(businessDateIST(now));
  const yesterday = new Date(today.getTime() - 86400000);

  const restaurants = await Restaurant.find({}).select('_id').lean();
  let locked = 0;
  for (const r of restaurants) {
    try {
      const doc = await lockDay(r._id, yesterday, { lockedBy: null, lockedByName: 'system' });
      if (doc) locked += 1;
    } catch (err) {
      // One restaurant's bad data must not stop the sweep for everyone else.
      console.error(`[attendance-lock] ${r._id}:`, err.message);
    }
  }
  return { locked };
}
```

- [ ] **Step 4: Wire the cron**

In `server/src/services/cron.service.js`, add:

```js
import { lockYesterdayForAllRestaurants } from './attendanceDayLock.service.js';

/** 00:20 IST — safely past the business-day boundary and any late drawer close. */
export function startAttendanceLockCron() {
  cron.schedule('20 0 * * *', async () => {
    try {
      const { locked } = await lockYesterdayForAllRestaurants(new Date());
      if (locked) console.log(`[attendance-lock] locked ${locked} day(s)`);
    } catch (err) {
      console.error('[attendance-lock] sweep failed:', err.message);
    }
  }, { timezone: 'Asia/Kolkata' });
}
```

> Match the exact `cron.schedule` options used by neighbouring crons in that file — check `startDigestCron` for the timezone option's shape before writing.

In `server/server.js`, add `startAttendanceLockCron` to the existing import from `./src/services/cron.service.js` (line 21) and call it alongside the others (near line 97):

```js
    startAttendanceLockCron();
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && node --test src/services/attendanceLockCron.test.js`
Expected: PASS — 3 tests

- [ ] **Step 6: Commit**

```bash
git add server/src/services/attendanceDayLock.service.js server/src/services/cron.service.js server/server.js server/src/services/attendanceLockCron.test.js
git commit -m "feat(hr): lock yesterday at the IST boundary, every tier"
```

---

### Task 13: Lock early on drawer close

**Files:**
- Modify: `server/src/services/drawerClose.service.js`
- Test: `server/src/services/attendanceDrawerLock.test.js`

**Interfaces:**
- Consumes: `lockDay` (Task 8)
- Produces: a call to `lockDay` inside the shared drawer-close path

- [ ] **Step 1: Read the existing close path**

Run: `cd server && sed -n '150,210p' src/services/drawerClose.service.js`
Find the function both the manual close and `autoCloseOverdueDrawers` share, and note where `opsBusinessDate` is computed — the hook goes immediately after, so it locks the same business date the ops signal uses.

- [ ] **Step 2: Write the failing test**

```js
// server/src/services/attendanceDrawerLock.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, DailyAttendance, lockDayForDrawerClose;
let rid;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ lockDayForDrawerClose } = await import('./attendanceDayLock.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await DailyAttendance.deleteMany({});
  rid = new mongoose.Types.ObjectId();
});

describe('lockDayForDrawerClose', () => {
  test('locks the register for the drawer business date', async () => {
    const date = new Date(Date.UTC(2026, 7, 18));
    await DailyAttendance.create({ restaurantId: rid, date, entries: [] });
    await lockDayForDrawerClose(rid, date, { lockedBy: null, lockedByName: 'Cashier' });
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date });
    assert.equal(doc.status, 'locked');
  });

  test('never throws when there is no register — drawer close must not fail', async () => {
    await assert.doesNotReject(() =>
      lockDayForDrawerClose(rid, new Date(Date.UTC(2026, 7, 18)), {}));
  });

  test('swallows errors so a drawer close always completes', async () => {
    await assert.doesNotReject(() => lockDayForDrawerClose(null, null, {}));
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && node --test src/services/attendanceDrawerLock.test.js`
Expected: FAIL — `lockDayForDrawerClose is not a function`

- [ ] **Step 4: Add the safe wrapper**

Append to `server/src/services/attendanceDayLock.service.js`:

```js
/**
 * Lock the day as an accelerator when the drawer closes.
 *
 * Swallows everything. Closing a cash drawer is the operator's end-of-night
 * ritual and must never fail because attendance had a problem — the boundary
 * cron will catch the day regardless.
 */
export async function lockDayForDrawerClose(restaurantId, date, { lockedBy = null, lockedByName = '' } = {}) {
  try {
    if (!restaurantId || !date) return null;
    return await lockDay(restaurantId, date, { lockedBy, lockedByName });
  } catch (err) {
    console.error('[attendance-lock] drawer-close hook:', err.message);
    return null;
  }
}
```

- [ ] **Step 5: Call it from the drawer close path**

In `server/src/services/drawerClose.service.js`, import it and call it right after `opsBusinessDate` is computed (near line 199), passing the same business date:

```js
import { lockDayForDrawerClose } from './attendanceDayLock.service.js';

// … inside the shared close function, after opsBusinessDate is derived:
await lockDayForDrawerClose(restaurantId, opsDateInstant ? new Date(opsBusinessDate) : null, {
  lockedBy: closedBy ?? null,
  lockedByName: closedByName || '',
});
```

Match the local variable names actually in scope there — read the surrounding lines rather than assuming `closedBy` / `closedByName` exist under those names.

- [ ] **Step 6: Run tests to verify they pass**

Run: `cd server && node --test src/services/attendanceDrawerLock.test.js src/controllers/closeShiftDrawer.test.js`
Expected: PASS — the new tests, and no regression in the existing drawer close test

- [ ] **Step 7: Commit**

```bash
git add server/src/services/attendanceDayLock.service.js server/src/services/drawerClose.service.js server/src/services/attendanceDrawerLock.test.js
git commit -m "feat(hr): drawer close locks attendance early, failures swallowed"
```

---

### Task 14: Client — API, module mirror, nav and routes

**Files:**
- Create: `client/src/api/hr.js`
- Modify: `client/src/config/modules.js`, `client/src/App.jsx`, `client/src/layouts/OwnerLayout.jsx`
- Test: `client/src/layouts/__tests__/hrNav.test.jsx`

**Interfaces:**
- Consumes: routes from Task 11
- Produces: `getDay(rid, date)`, `patchDay(rid, date, entries)`, `reopenDay(rid, date)`, `getRange(rid, from, to)`, `listPeople(rid)`, `saveEmployment(rid, staffId, body)`

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/layouts/__tests__/hrNav.test.jsx
import { describe, test, expect } from 'vitest';
import { MODULES } from '../../config/modules.js';

describe('client hr module mirror', () => {
  test('declares hr with a single segment, matching the server', () => {
    const hr = MODULES.find((m) => m.key === 'hr');
    expect(hr).toBeTruthy();
    expect(hr.segments.map((s) => s.key)).toEqual(['hr']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/layouts/__tests__/hrNav.test.jsx`
Expected: FAIL — `expect(hr).toBeTruthy()` receives `undefined`

- [ ] **Step 3: Mirror the module and add the API**

In `client/src/config/modules.js`, add an entry matching the server's exactly — same `key`, `label`, `hint`, and the single `{ key: 'hr', label: 'HR & attendance' }` segment. Read the file first and follow whatever shape the neighbouring entries use; the client mirror is not always field-for-field identical to the server's.

```js
// client/src/api/hr.js
import axiosInstance from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/hr`;

export const getDay = (rid, date) => axiosInstance.get(`${base(rid)}/attendance/${date}`).then((r) => r.data);
export const patchDay = (rid, date, entries) => axiosInstance.patch(`${base(rid)}/attendance/${date}`, { entries }).then((r) => r.data);
export const reopenDay = (rid, date) => axiosInstance.post(`${base(rid)}/attendance/${date}/reopen`).then((r) => r.data);
export const getRange = (rid, from, to) => axiosInstance.get(`${base(rid)}/attendance`, { params: { from, to } }).then((r) => r.data);
export const listPeople = (rid) => axiosInstance.get(`${base(rid)}/people`).then((r) => r.data);
export const saveEmployment = (rid, staffId, body) => axiosInstance.put(`${base(rid)}/people/${staffId}`, body).then((r) => r.data);
```

> The axios instance is `axiosInstance` exported from `client/src/api/axiosInstance.js`. Every other module in that directory imports it that way.

- [ ] **Step 4: Add routes and nav**

In `client/src/App.jsx`, beside the other lazy imports (near line 45):

```jsx
const AttendancePage = lazy(() => import('./pages/owner/hr/AttendancePage.jsx'));
const PeoplePage = lazy(() => import('./pages/owner/hr/PeoplePage.jsx'));
```

And inside the owner `<Routes>` block beside `<Route path="ops" …>` (near line 254):

```jsx
<Route path="hr/attendance" element={<AttendancePage />} />
<Route path="hr/people" element={<PeoplePage />} />
```

In `client/src/layouts/OwnerLayout.jsx`, add nav entries for `/hr/attendance` ("Attendance") and `/hr/people` ("People"), gated on the `hr` plan feature exactly the way the existing entries gate on theirs. Read `opsNavFlag.test.jsx` for the established gating pattern. Use inline `<svg>` for the icon — the client has no icon library and emoji are not used anywhere in this UI.

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/layouts/__tests__/hrNav.test.jsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add client/src/api/hr.js client/src/config/modules.js client/src/App.jsx client/src/layouts/OwnerLayout.jsx client/src/layouts/__tests__/hrNav.test.jsx
git commit -m "feat(hr): client module mirror, API and navigation"
```

---

### Task 15: Client — Attendance page

**Files:**
- Create: `client/src/pages/owner/hr/AttendancePage.jsx`
- Test: `client/src/pages/owner/hr/__tests__/AttendancePage.test.jsx`

**Interfaces:**
- Consumes: `getDay`, `patchDay`, `reopenDay`, `getRange` (Task 14)
- Produces: the page component (default export)

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/hr/__tests__/AttendancePage.test.jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/hr.js', () => ({
  getDay: vi.fn(),
  patchDay: vi.fn(),
  reopenDay: vi.fn(),
  getRange: vi.fn(),
  listPeople: vi.fn(),
  saveEmployment: vi.fn(),
}));

// Without this the page reads an empty localStorage, `user` is null, and both
// restaurantId and role come out undefined — which fails the save assertion and
// hides the owner-only Re-open button for reasons that have nothing to do with
// the behaviour under test. `OpsPage.test.jsx` mocks the store the same way.
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest1', role: 'owner' } }),
}));

import * as hrApi from '../../../../api/hr.js';
import AttendancePage from '../AttendancePage.jsx';

const day = (over = {}) => ({
  date: '2026-08-18',
  status: 'draft',
  entries: [
    { staffId: 'S1', status: 'present', inTime: '09:00', outTime: null, shiftCount: null, incomplete: false },
    { staffId: 'S2', status: 'week_off', inTime: null, outTime: null, shiftCount: null, incomplete: false },
  ],
  needsSetup: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  hrApi.listPeople.mockResolvedValue([
    { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { dutyStart: '09:00' } },
    { staffId: 'S2', name: 'Sunita', role: 'cashier', employment: { dutyStart: '09:00' } },
  ]);
});

describe('AttendancePage', () => {
  test('shows each person with their prefilled status', async () => {
    hrApi.getDay.mockResolvedValue(day());
    render(<AttendancePage />);
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(await screen.findByText('Sunita')).toBeInTheDocument();
  });

  test('warns about team members with no employment record', async () => {
    hrApi.getDay.mockResolvedValue(day({ needsSetup: [{ staffId: 'S9', name: 'Unset' }] }));
    render(<AttendancePage />);
    expect(await screen.findByText(/no employment details/i)).toBeInTheDocument();
  });

  test('marking someone absent saves that person only', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockResolvedValue(day());
    render(<AttendancePage />);
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh absent/i }));
    await waitFor(() => expect(hrApi.patchDay).toHaveBeenCalledWith(
      expect.anything(), '2026-08-18', [{ staffId: 'S1', status: 'absent' }]
    ));
  });

  test('a locked day is read-only and offers re-open', async () => {
    hrApi.getDay.mockResolvedValue(day({ status: 'locked' }));
    render(<AttendancePage />);
    expect(await screen.findByRole('button', { name: /re-open/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark ramesh absent/i })).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/hr/__tests__/AttendancePage.test.jsx`
Expected: FAIL — cannot resolve `../AttendancePage.jsx`

- [ ] **Step 3: Build the page**

Create `client/src/pages/owner/hr/AttendancePage.jsx`. Requirements, all exercised by the tests above:

- On mount, read the restaurant id from `authStore` (follow `OpsPage.jsx` for how other owner pages obtain it) and call `getDay(rid, todayYmd)` plus `listPeople(rid)`; join entries to names by `staffId`.
- Render one row per entry: name, status control (Present / Absent / Half day / Week off / Leave), and an in-time input. Each status control must have an accessible name of the form `Mark <Name> <status>` so the test can find it.
- Show out-time only for people whose `employment.wageBasis` is `hourly`, and a shift-count input only for `per_shift`.
- Save one person at a time — `patchDay(rid, date, [{ staffId, ...changed }])`. Never send the whole register on a single edit.
- When `needsSetup` is non-empty, render a banner: `N team members have no employment details — they won't appear in attendance or payroll.` with a link to `/hr/people`.
- When `status === 'locked'`, render everything read-only and show a **Re-open** button calling `reopenDay`. Show it only to owners — read the role from `authStore` as other pages do.
- Mark rows with `incomplete: true` visibly, so an owner can see which days need a human.
- A date picker for past dates; block future dates in the UI as the API does.
- A month view toggle calling `getRange(rid, from, to)` — people down the side, dates across the top, horizontally scrollable inside its own container.
- Inline `<svg>` for any icon. No emoji.
- Follow the Tailwind conventions of `OpsPage.jsx`; do not introduce a new styling approach.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/hr/__tests__/AttendancePage.test.jsx`
Expected: PASS — 4 tests

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/hr/AttendancePage.jsx client/src/pages/owner/hr/__tests__/AttendancePage.test.jsx
git commit -m "feat(hr): attendance page — prefilled, edit exceptions, read-only once locked"
```

---

### Task 16: Client — People page

**Files:**
- Create: `client/src/pages/owner/hr/PeoplePage.jsx`
- Test: `client/src/pages/owner/hr/__tests__/PeoplePage.test.jsx`

**Interfaces:**
- Consumes: `listPeople`, `saveEmployment` (Task 14)
- Produces: the page component (default export)

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/hr/__tests__/PeoplePage.test.jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../../api/hr.js', () => ({
  listPeople: vi.fn(),
  saveEmployment: vi.fn(),
  getDay: vi.fn(), patchDay: vi.fn(), reopenDay: vi.fn(), getRange: vi.fn(),
}));

import * as hrApi from '../../../../api/hr.js';
import PeoplePage from '../PeoplePage.jsx';

beforeEach(() => vi.clearAllMocks());

describe('PeoplePage', () => {
  test('flags people with no employment record as needing setup', async () => {
    hrApi.listPeople.mockResolvedValue([
      { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { wageBasis: 'monthly', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [2] } },
      { staffId: 'S2', name: 'Unset', role: 'cashier', employment: null },
    ]);
    render(<PeoplePage />);
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(await screen.findByText(/set up/i)).toBeInTheDocument();
  });

  test('hides the wage column entirely when the server withheld wages', async () => {
    hrApi.listPeople.mockResolvedValue([
      { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [] } },
    ]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    expect(screen.queryByText(/wage/i)).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/hr/__tests__/PeoplePage.test.jsx`
Expected: FAIL — cannot resolve `../PeoplePage.jsx`

- [ ] **Step 3: Build the page**

Create `client/src/pages/owner/hr/PeoplePage.jsx`:

- Call `listPeople(rid)` on mount; render a row per person: name, role, designation, wage (only when the payload actually carries `wageBasis` — a manager's payload omits it, so **derive the column's presence from the data, never from the client's own role check**), duty timing, weekly off.
- Anyone with `employment === null` shows a **Set up** action.
- An edit drawer with: designation, employment type, joining date, wage basis (Monthly / Daily / Per shift / Hourly), wage amount, duty start, duty end, weekly off (multi-select 0–6), exit date and reason. Save via `saveEmployment`.
- A `403` from `saveEmployment` means the caller is not the owner — surface "Only the owner can change wages", not a generic failure.
- Inline `<svg>` only. Follow `OpsPage.jsx` for layout conventions.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/hr/__tests__/PeoplePage.test.jsx`
Expected: PASS — 2 tests

- [ ] **Step 5: Run the whole HR suite**

```bash
cd server && node --test src/models/staffEmployment.test.js src/models/dailyAttendance.test.js \
  src/services/attendancePrefill.service.test.js src/services/attendanceLock.service.test.js \
  src/services/attendanceDayLock.service.test.js src/services/attendanceLockCron.test.js \
  src/services/attendanceDrawerLock.test.js src/controllers/attendance.getDay.test.js \
  src/controllers/attendance.patchDay.test.js src/controllers/attendance.monthGrid.test.js \
  src/controllers/staffEmployment.controller.test.js src/controllers/staffListNoWages.test.js \
  src/config/hrModule.test.js src/config/routeCoverage.test.js
cd ../client && npx vitest run src/pages/owner/hr src/layouts/__tests__/hrNav.test.jsx
```

Expected: all PASS.

> Note: the full `npm test` suite in this repo does not currently complete — it hangs in `getPublicMenu (customer PWA)`, unrelated to this work. Run the targeted list above rather than the whole suite, and never pipe it through `tail`, which hides output until exit and looks like a hang.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/hr/PeoplePage.jsx client/src/pages/owner/hr/__tests__/PeoplePage.test.jsx
git commit -m "feat(hr): people page, wage column driven by payload not client role"
```

---

## Done when

- A manager opens Attendance, sees the team prefilled, corrects exceptions, and saves.
- People with no employment record are visible as a warning, never silently missing.
- Yesterday locks itself on every tier, and early on drawer close where the store has the register.
- Only an owner can re-open a locked day, and every edit afterwards is attributed.
- `lateMinutes` does not move when a duty timing later changes.
- No wage figure reaches a manager, from `/hr/people` or from `staff.list`.
