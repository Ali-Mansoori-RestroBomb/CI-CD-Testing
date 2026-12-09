# Restaurant Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A restaurant defines its own operating processes — any tasks, any schedule — and the people on shift tick them off in a new Ops tab, with five of them ticking themselves because the system already saw the work happen.

**Architecture:** An `OpsProcess` holds its tasks inline. A pure `appliesOn(recurrence, ymd)` decides which tasks appear on a given date. An `OpsRun` is materialised lazily per `(restaurantId, processId, date)` — upserted so a page-open and an auto-event can race safely — with each entry snapshotting its task's label so history never rewrites itself. Five hooks at sites that already fire mark their entries automatically.

**Tech Stack:** Node 22 + Express 4 (ESM) + Mongoose; `node:test` + `node:assert/strict` server-side; React 18 + Vite + Tailwind; vitest + @testing-library/react client-side; multer memory storage + `putPublicObject` for photos.

**Spec:** `docs/superpowers/specs/2026-08-12-restaurant-operations-design.md`

## Global Constraints

- **ESM everywhere on the server** — `import`/`export`, never `require`.
- **This is a RESTAURANT feature, not a chain one.** Everything mounts under `/api/v1/restaurants/:restaurantId/ops/*`. Nothing in this slice touches `/group/*`.
- **Assignment rides on the existing `Staff` role enum** (`manager | supervisor | kitchen | cashier | captain | accountant | custom`). Do not introduce a new people model — HRMS is coming and would collide with it.
- **Recurrence and phase are separate axes.** Recurrence answers *which days*; phase (`opening | during | closing`) answers *when in the day*.
- **Each run entry snapshots its task's `label`** at materialisation. History must not change when a task is renamed or deleted.
- **A task with an `autoSource` is never hand-tickable.** If a human can tick it anyway, the signal is decoration.
- **The auto-hooks must never fail their caller.** An ops-marking error cannot roll back a stock submit. Same contract as `record` in `chainAudit.service.js`, which never throws.
- **Nothing blocks.** An incomplete checklist does not prevent day close, settling a bill, or anything else.
- **Flag-gated off everywhere:** `Restaurant.flags.ops`, default `false`.
- **Every query scoped by `restaurantId` in the filter** — another outlet's id must miss, not match-then-fail.
- **No `dark:` Tailwind classes.** `client/tailwind.config.js` sets no `darkMode` key, so `dark:` fires from the visitor's OS. Match the palette of the file being edited; verify every class exists in `client/tailwind.config.js`.
- **Real inline `<svg>` icons, never emoji.**
- **Bite-test every new guard:** after its test passes, revert the guard, confirm the test goes red, restore it.
- **Run server tests from `server/`:** `node --test src/<path>.test.js`. Do NOT pipe to `tail`/`head` — it makes a passing run look like a hang.
- **Run client tests from `client/`:** `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run <path>`. There is no `test` npm script.
- Working directory: `/Users/dashdub/Documents/SaaS/Chain-Product`, branch `chain-product`.

---

## Patterns already in the codebase — follow these, do not invent

- **Photo upload:** `server/src/routes/expenses.routes.js:12` (multer memory storage, 5MB cap) → `uploadReceipt` in `expenses.controller.js:493` (`putPublicObject({ key, body: req.file.buffer, contentType })` from `services/storage.service.js`). Copy this shape exactly.
- **Per-staff permissions:** `server/src/config/modules.js`. That layer **RESTRICTS, never grants** — a staff member with no ticks keeps their role's access. Mirrored at `client/src/config/modules.js` with a drift guard.
- **Restaurant route mounting:** `app.use('/api/v1/restaurants', opsRoutes)` beside the others in `server/src/app.js` (see lines 310, 319).
- **A never-throwing side-effect service:** `record` in `server/src/services/chainAudit.service.js`.
- **Builder UI:** `client/src/pages/owner/DecisionTreeBuilder.jsx` is the in-house builder pattern.

## File Structure

**Server — create:**
- `src/services/opsRecurrence.service.js` — `appliesOn`. Pure, no DB, no imports of models.
- `src/models/OpsProcess.js` — the template, tasks embedded.
- `src/models/OpsRun.js` — one day's instance.
- `src/services/opsRun.service.js` — lazy materialisation and the tick write path.
- `src/services/opsAutoSatisfy.service.js` — the never-throwing hook the five call sites use.
- `src/controllers/opsProcess.controller.js` — builder CRUD.
- `src/controllers/opsRun.controller.js` — today's run, ticking, photo upload.
- `src/routes/ops.routes.js`

**Server — modify:**
- `src/config/modules.js` + `client/src/config/modules.js` — the `ops` module.
- `src/models/Restaurant.js` — `flags.ops`.
- `src/app.js` — mount.
- Five hook sites: `dailyStock.controller.js`, `inventory.controller.js`, `expenses.controller.js`, the `ShiftReport` write path, `aggregator.controller.js`.

**Client — create:**
- `src/api/ops.js`
- `src/pages/owner/OpsPage.jsx` — today's run and ticking, mobile-first.
- `src/components/ops/OpsBuilder.jsx` — processes and tasks.
- `src/components/ops/RecurrenceEditor.jsx` — the progressive recurrence UI.

**Client — modify:**
- `src/App.jsx` — the route.
- the owner nav — the Ops tab.

---

### Task 1: The recurrence engine

Pure, no database. Every rule is a unit test with plain objects. This decides which tasks exist on a day, so a wrong answer here silently drops work off someone's list.

**Files:**
- Create: `server/src/services/opsRecurrence.service.js`
- Test: `server/src/services/opsRecurrence.service.test.js`

**Interfaces:**
- Produces: `appliesOn(recurrence, ymd) -> boolean`. `ymd` is `'YYYY-MM-DD'`. `recurrence` is `{ kind: 'daily'|'weekly'|'monthly'|'interval', daysOfWeek?: number[], daysOfMonth?: number[], everyNDays?: number, startDate?: 'YYYY-MM-DD' }`.
- Produces: `RECURRENCE_KINDS = ['daily', 'weekly', 'monthly', 'interval']`.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/opsRecurrence.service.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { appliesOn, RECURRENCE_KINDS } from './opsRecurrence.service.js';

// 2026-08-12 is a Wednesday (day 3). 2026-08-16 is a Sunday (day 0).

test('daily applies every day', () => {
  assert.equal(appliesOn({ kind: 'daily' }, '2026-08-12'), true);
  assert.equal(appliesOn({ kind: 'daily' }, '2026-08-16'), true);
});

test('weekly applies only on the chosen days', () => {
  const sundays = { kind: 'weekly', daysOfWeek: [0] };
  assert.equal(appliesOn(sundays, '2026-08-16'), true);   // Sunday
  assert.equal(appliesOn(sundays, '2026-08-12'), false);  // Wednesday
});

test('weekly with several days applies on each of them', () => {
  const r = { kind: 'weekly', daysOfWeek: [1, 3, 5] };
  assert.equal(appliesOn(r, '2026-08-12'), true);   // Wed
  assert.equal(appliesOn(r, '2026-08-13'), false);  // Thu
});

test('weekly with no days chosen applies on none — never on all', () => {
  // Failing open here would put a task on every day of the week, which is the
  // opposite of what an empty selection means.
  assert.equal(appliesOn({ kind: 'weekly', daysOfWeek: [] }, '2026-08-12'), false);
  assert.equal(appliesOn({ kind: 'weekly' }, '2026-08-12'), false);
});

test('monthly applies on the chosen dates', () => {
  const r = { kind: 'monthly', daysOfMonth: [1, 15] };
  assert.equal(appliesOn(r, '2026-08-01'), true);
  assert.equal(appliesOn(r, '2026-08-15'), true);
  assert.equal(appliesOn(r, '2026-08-12'), false);
});

test('a monthly task set for the 31st simply does not occur in a 30-day month', () => {
  // Deliberately NOT clamped to the last day. Clamping would silently move a
  // task the owner placed on a specific date; the builder warns instead.
  const r = { kind: 'monthly', daysOfMonth: [31] };
  assert.equal(appliesOn(r, '2026-08-31'), true);   // August has 31
  assert.equal(appliesOn(r, '2026-09-30'), false);  // September does not
});

test('interval counts from startDate', () => {
  const r = { kind: 'interval', everyNDays: 3, startDate: '2026-08-10' };
  assert.equal(appliesOn(r, '2026-08-10'), true);   // day 0
  assert.equal(appliesOn(r, '2026-08-13'), true);   // day 3
  assert.equal(appliesOn(r, '2026-08-12'), false);  // day 2
});

test('interval does not apply before its startDate', () => {
  const r = { kind: 'interval', everyNDays: 3, startDate: '2026-08-10' };
  assert.equal(appliesOn(r, '2026-08-07'), false);
});

test('a startDate on any kind holds the task back until then', () => {
  const r = { kind: 'daily', startDate: '2026-08-15' };
  assert.equal(appliesOn(r, '2026-08-12'), false);
  assert.equal(appliesOn(r, '2026-08-15'), true);
});

test('junk input applies on nothing rather than throwing', () => {
  assert.equal(appliesOn(null, '2026-08-12'), false);
  assert.equal(appliesOn({ kind: 'nonsense' }, '2026-08-12'), false);
  assert.equal(appliesOn({ kind: 'daily' }, 'not-a-date'), false);
  assert.equal(appliesOn({ kind: 'interval', everyNDays: 0, startDate: '2026-08-10' }, '2026-08-10'), false);
});

test('the exported kind list matches what the function actually handles', () => {
  assert.deepEqual(RECURRENCE_KINDS, ['daily', 'weekly', 'monthly', 'interval']);
  for (const kind of RECURRENCE_KINDS) {
    assert.doesNotThrow(() => appliesOn({ kind }, '2026-08-12'));
  }
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/services/opsRecurrence.service.test.js`
Expected: FAIL — cannot find `./opsRecurrence.service.js`.

- [ ] **Step 3: Write the engine**

Create `server/src/services/opsRecurrence.service.js`:

```js
/**
 * Does a task with this recurrence appear on this date?
 *
 * Pure: no database, no models, no clock. The date is always a 'YYYY-MM-DD'
 * business date in IST, matching how the rest of the product handles days.
 *
 * Recurrence answers WHICH DAYS. The task's `phase` answers when in the day.
 * Keeping them separate is what makes "deep clean every Sunday at closing" two
 * ordinary fields rather than a special case.
 */

export const RECURRENCE_KINDS = ['daily', 'weekly', 'monthly', 'interval'];

/** Parsed as UTC midnight so day arithmetic is whole days regardless of the
 *  process timezone. IST has no DST, so there is no hour to lose. */
function parseYmd(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return null;
  const t = Date.parse(`${ymd}T00:00:00Z`);
  return Number.isNaN(t) ? null : new Date(t);
}

export function appliesOn(recurrence, ymd) {
  const d = parseYmd(ymd);
  if (!d || !recurrence || !RECURRENCE_KINDS.includes(recurrence.kind)) return false;

  // A startDate holds the task back on every kind, not just interval.
  if (recurrence.startDate) {
    const start = parseYmd(recurrence.startDate);
    if (!start || d < start) return false;
  }

  if (recurrence.kind === 'daily') return true;

  if (recurrence.kind === 'weekly') {
    const days = Array.isArray(recurrence.daysOfWeek) ? recurrence.daysOfWeek : [];
    // Empty means NONE. Failing open would put the task on all seven days,
    // which is the opposite of what an empty selection means.
    return days.includes(d.getUTCDay());
  }

  if (recurrence.kind === 'monthly') {
    const days = Array.isArray(recurrence.daysOfMonth) ? recurrence.daysOfMonth : [];
    // Not clamped to the last day of the month: a task placed on the 31st
    // simply does not occur in September. Clamping would silently move a date
    // the owner chose. The builder warns instead.
    return days.includes(d.getUTCDate());
  }

  // interval
  const n = Number(recurrence.everyNDays);
  if (!Number.isInteger(n) || n < 1) return false;
  const start = parseYmd(recurrence.startDate);
  if (!start) return false;
  const diff = Math.round((d - start) / 86400000);
  return diff >= 0 && diff % n === 0;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/services/opsRecurrence.service.test.js`
Expected: PASS, 11 tests.

- [ ] **Step 5: Bite-test the empty-weekly rule**

Change the weekly branch to `return days.length === 0 ? true : days.includes(d.getUTCDay())`. Re-run — "weekly with no days chosen applies on none" MUST fail. Restore and confirm green. This is the rule that would otherwise put a task on every day of the week.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/opsRecurrence.service.js server/src/services/opsRecurrence.service.test.js
git commit -m "feat(ops): recurrence engine deciding which tasks appear on a date"
```

---

### Task 2: The models

**Files:**
- Create: `server/src/models/OpsProcess.js`
- Create: `server/src/models/OpsRun.js`
- Modify: `server/src/models/Restaurant.js` — add `flags.ops`
- Test: `server/src/models/opsModels.test.js`

**Interfaces:**
- Consumes: `RECURRENCE_KINDS` from `../services/opsRecurrence.service.js`.
- Produces: default exports `OpsProcess` and `OpsRun`.
- `OpsProcess`: `{ restaurantId, name, isActive, tasks: [{ label, phase, order, assignee: { kind, role, staffId }, proof, recurrence, autoSource }] }`
- `OpsRun`: `{ restaurantId, processId, date, entries: [{ taskId, label, phase, assignee, proof, status, doneBy, doneByName, doneAt, note, photoUrl, auto }] }`, unique on `(restaurantId, processId, date)`.
- Produces: `AUTO_SOURCES = ['stock_submitted', 'waste_logged', 'expense_recorded', 'day_closed', 'aggregator_live']` exported from `OpsProcess.js`.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/opsModels.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import OpsProcess, { AUTO_SOURCES } from './OpsProcess.js';
import OpsRun from './OpsRun.js';

const oid = () => new mongoose.Types.ObjectId();

// Use the ASYNC validate(), never validateSync — validateSync skips
// pre('validate') hooks entirely, so a test written against it asserts nothing
// about them. That mistake has already shipped on this branch once.

test('a process needs a restaurant and a name', async () => {
  await assert.rejects(() => new OpsProcess({}).validate());
});

test('a task takes a phase, a proof kind and a recurrence', async () => {
  const p = new OpsProcess({
    restaurantId: oid(), name: 'Daily operations',
    tasks: [{ label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' } }],
  });
  await p.validate();
  assert.equal(p.tasks[0].phase, 'opening');
  assert.equal(p.tasks[0].proof, 'photo');
  assert.equal(p.tasks[0].assignee.kind, 'role');
});

test('an unknown phase or proof kind is rejected', async () => {
  const bad = (task) => new OpsProcess({ restaurantId: oid(), name: 'X', tasks: [task] }).validate();
  await assert.rejects(() => bad({ label: 'A', phase: 'midnight', recurrence: { kind: 'daily' } }));
  await assert.rejects(() => bad({ label: 'A', phase: 'opening', proof: 'fingerprint', recurrence: { kind: 'daily' } }));
});

test('assignment takes a role or a staff member', async () => {
  const staffId = oid();
  const p = new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [
      { label: 'Uniform', phase: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'supervisor' } },
      { label: 'Tally', phase: 'closing', recurrence: { kind: 'daily' }, assignee: { kind: 'staff', staffId } },
    ],
  });
  await p.validate();
  assert.equal(p.tasks[0].assignee.role, 'supervisor');
  assert.equal(String(p.tasks[1].assignee.staffId), String(staffId));
});

test('a role outside the Staff enum is rejected', async () => {
  // Assignment rides on the existing Staff roles precisely so HRMS extends one
  // concept rather than colliding with a second.
  await assert.rejects(() => new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [{ label: 'A', phase: 'opening', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'chief-vibes-officer' } }],
  }).validate());
});

test('an unknown autoSource is rejected', async () => {
  await assert.rejects(() => new OpsProcess({
    restaurantId: oid(), name: 'X',
    tasks: [{ label: 'A', phase: 'opening', recurrence: { kind: 'daily' }, autoSource: 'vibes' }],
  }).validate());
  assert.deepEqual(AUTO_SOURCES,
    ['stock_submitted', 'waste_logged', 'expense_recorded', 'day_closed', 'aggregator_live']);
});

test('a run is unique per restaurant, process and date', () => {
  const idx = OpsRun.schema.indexes().find(([k]) =>
    k.restaurantId === 1 && k.processId === 1 && k.date === 1);
  assert.ok(idx, 'no index on (restaurantId, processId, date)');
  assert.equal(idx[1].unique, true);
});

test('a run entry carries a snapshotted label and defaults to pending', async () => {
  const r = new OpsRun({
    restaurantId: oid(), processId: oid(), date: '2026-08-12',
    entries: [{ taskId: oid(), label: 'Opening photo', phase: 'opening', proof: 'photo' }],
  });
  await r.validate();
  assert.equal(r.entries[0].status, 'pending');
  assert.equal(r.entries[0].auto, false);
  assert.equal(r.entries[0].label, 'Opening photo');
});

test('a run date must be a YYYY-MM-DD business date', async () => {
  await assert.rejects(() => new OpsRun({
    restaurantId: oid(), processId: oid(), date: '12/08/2026', entries: [],
  }).validate());
});

test('the ops flag exists on Restaurant and is off by default', async () => {
  const { default: Restaurant } = await import('./Restaurant.js');
  assert.equal(Restaurant.schema.path('flags.ops').defaultValue, false);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/models/opsModels.test.js`
Expected: FAIL — cannot find `./OpsProcess.js`.

- [ ] **Step 3: Write `OpsProcess`**

Create `server/src/models/OpsProcess.js`:

```js
import mongoose from 'mongoose';
import { RECURRENCE_KINDS } from '../services/opsRecurrence.service.js';

const { Schema } = mongoose;

/** The five signals the system genuinely knows about. Deliberately excludes
 *  "social posted" and "inbox checked" — those are weak proxies, and a task
 *  that ticks itself wrongly is worse than one that never ticks. */
export const AUTO_SOURCES = [
  'stock_submitted', 'waste_logged', 'expense_recorded', 'day_closed', 'aggregator_live',
];

export const OPS_PHASES = ['opening', 'during', 'closing'];
export const OPS_PROOFS = ['none', 'note', 'photo'];

/** Same enum as Staff.role. Assignment rides on the existing people concept so
 *  HRMS extends it later instead of colliding with a second one. */
const STAFF_ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'];

const RecurrenceSchema = new Schema({
  kind: { type: String, enum: RECURRENCE_KINDS, required: true },
  daysOfWeek: { type: [Number], default: undefined },
  daysOfMonth: { type: [Number], default: undefined },
  everyNDays: { type: Number, default: undefined },
  startDate: { type: String, default: undefined },
}, { _id: false });

const AssigneeSchema = new Schema({
  kind: { type: String, enum: ['role', 'staff'], default: 'role' },
  role: { type: String, enum: STAFF_ROLES, default: undefined },
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: undefined },
}, { _id: false });

const TaskSchema = new Schema({
  label: { type: String, required: true, trim: true },
  phase: { type: String, enum: OPS_PHASES, required: true },
  order: { type: Number, default: 0 },
  assignee: { type: AssigneeSchema, default: () => ({ kind: 'role' }) },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },
  recurrence: { type: RecurrenceSchema, required: true },
  autoSource: { type: String, enum: AUTO_SOURCES, default: undefined },
});

const OpsProcessSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  name: { type: String, required: true, trim: true },
  isActive: { type: Boolean, default: true },
  tasks: { type: [TaskSchema], default: [] },
}, { timestamps: true });

export default mongoose.model('OpsProcess', OpsProcessSchema);
```

- [ ] **Step 4: Write `OpsRun`**

Create `server/src/models/OpsRun.js`:

```js
import mongoose from 'mongoose';
import { OPS_PHASES, OPS_PROOFS } from './OpsProcess.js';

const { Schema } = mongoose;

const EntrySchema = new Schema({
  taskId: { type: Schema.Types.ObjectId, required: true },

  // SNAPSHOTTED at materialisation. Without this, renaming or deleting a task
  // silently rewrites what last month's records say happened — an operations
  // log that changes retroactively is worse than none, because it is trusted.
  label: { type: String, required: true },
  phase: { type: String, enum: OPS_PHASES, required: true },
  assignee: { type: Object, default: undefined },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },

  status: { type: String, enum: ['pending', 'done'], default: 'pending' },
  doneBy: { type: Schema.Types.ObjectId, default: null },
  doneByName: { type: String, default: '' },
  doneAt: { type: Date, default: null },
  note: { type: String, default: '' },
  photoUrl: { type: String, default: '' },

  /** True when a system signal marked it, so the UI can say the system did it
   *  rather than a person. */
  auto: { type: Boolean, default: false },
}, { _id: false });

const OpsRunSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  processId: { type: Schema.Types.ObjectId, ref: 'OpsProcess', required: true },

  /** Business date in IST, 'YYYY-MM-DD', matching the rest of the product. */
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  entries: { type: [EntrySchema], default: [] },
}, { timestamps: true });

// The lazy-materialisation key. A page-open and an auto-event can both be the
// first touch of a day; the unique index is what keeps that race to one run.
OpsRunSchema.index({ restaurantId: 1, processId: 1, date: 1 }, { unique: true });

export default mongoose.model('OpsRun', OpsRunSchema);
```

- [ ] **Step 5: Add the flag**

In `server/src/models/Restaurant.js`, inside the `flags` block (around line 709), add:

```js
      /** Operations processes: the Ops tab, its builder and daily runs. Per-store opt-in. */
      ops: { type: Boolean, default: false },
```

- [ ] **Step 6: Run the test to verify it passes**

Run from `server/`: `node --test src/models/opsModels.test.js`
Expected: PASS, 10 tests.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/OpsProcess.js server/src/models/OpsRun.js server/src/models/Restaurant.js server/src/models/opsModels.test.js
git commit -m "feat(ops): OpsProcess and OpsRun models, behind a per-store flag"
```

---

### Task 3: Lazy run materialisation

**Files:**
- Create: `server/src/services/opsRun.service.js`
- Test: `server/src/services/opsRun.service.test.js`

**Interfaces:**
- Consumes: `appliesOn` (Task 1); `OpsProcess`, `OpsRun` (Task 2).
- Produces: `buildEntries(process, ymd) -> entry[]` — pure, no DB. Filters by recurrence and snapshots labels.
- Produces: `async materialiseRun(restaurantId, processId, ymd) -> OpsRun|null` — upserts and returns the run, or `null` if the process is missing, inactive, or belongs to another restaurant.
- Produces: `async materialiseAll(restaurantId, ymd) -> OpsRun[]` — every active process for that outlet.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/opsRun.service.test.js`, using `mongodb-memory-server` (follow `server/src/controllers/groupTarget.controller.test.js` for the setup shape):

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { buildEntries, materialiseRun, materialiseAll } from './opsRun.service.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

const daily = (label, extra = {}) => ({ label, phase: 'opening', recurrence: { kind: 'daily' }, ...extra });

async function seed(tasks, restaurantId = RID) {
  return OpsProcess.create({ restaurantId, name: 'Daily operations', tasks });
}

test('buildEntries includes only the tasks due that day', () => {
  const p = {
    tasks: [
      { _id: 'a', label: 'Every day', phase: 'opening', proof: 'none', recurrence: { kind: 'daily' } },
      { _id: 'b', label: 'Sundays', phase: 'closing', proof: 'none', recurrence: { kind: 'weekly', daysOfWeek: [0] } },
    ],
  };
  const wed = buildEntries(p, '2026-08-12');
  assert.deepEqual(wed.map((e) => e.label), ['Every day']);
  const sun = buildEntries(p, '2026-08-16');
  assert.deepEqual(sun.map((e) => e.label).sort(), ['Every day', 'Sundays']);
});

test('buildEntries snapshots the label rather than referencing the task', () => {
  const p = { tasks: [{ _id: 'a', label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' } }] };
  const [entry] = buildEntries(p, '2026-08-12');
  assert.equal(entry.label, 'Opening photo');
  assert.equal(entry.proof, 'photo');
  assert.equal(entry.status, 'pending');
});

test('a run is created once for a date and reused after', async () => {
  const p = await seed([daily('Opening photo')]);
  const first = await materialiseRun(RID, p._id, '2026-08-12');
  const second = await materialiseRun(RID, p._id, '2026-08-12');
  assert.equal(String(first._id), String(second._id));
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test('two concurrent first-touches still produce exactly one run', async () => {
  // A page-open and an auto-event can both be the first touch of a day. The
  // unique index is what keeps that race to one run.
  const p = await seed([daily('Opening photo')]);
  const results = await Promise.all([
    materialiseRun(RID, p._id, '2026-08-12'),
    materialiseRun(RID, p._id, '2026-08-12'),
  ]);
  assert.equal(await OpsRun.countDocuments({}), 1);
  assert.equal(String(results[0]._id), String(results[1]._id));
});

test('materialising a later day does not disturb an earlier one', async () => {
  const p = await seed([daily('Opening photo')]);
  const day1 = await materialiseRun(RID, p._id, '2026-08-12');
  await OpsRun.updateOne({ _id: day1._id }, { $set: { 'entries.0.status': 'done' } });
  await materialiseRun(RID, p._id, '2026-08-13');
  const reread = await OpsRun.findById(day1._id);
  assert.equal(reread.entries[0].status, 'done');
  assert.equal(await OpsRun.countDocuments({}), 2);
});

test("renaming a task leaves yesterday's record reading the old label", async () => {
  const p = await seed([daily('Opening photo')]);
  await materialiseRun(RID, p._id, '2026-08-12');
  p.tasks[0].label = 'Opening picture';
  await p.save();
  const yesterday = await OpsRun.findOne({ date: '2026-08-12' });
  assert.equal(yesterday.entries[0].label, 'Opening photo');
});

test('a process belonging to another outlet is refused', async () => {
  const p = await seed([daily('Opening photo')], OTHER_RID);
  assert.equal(await materialiseRun(RID, p._id, '2026-08-12'), null);
  assert.equal(await OpsRun.countDocuments({}), 0);
});

test('an inactive process materialises nothing', async () => {
  const p = await seed([daily('Opening photo')]);
  p.isActive = false;
  await p.save();
  assert.equal(await materialiseRun(RID, p._id, '2026-08-12'), null);
});

test('materialiseAll covers every active process for the outlet only', async () => {
  await seed([daily('A')]);
  await seed([daily('B')]);
  await seed([daily('C')], OTHER_RID);
  const runs = await materialiseAll(RID, '2026-08-12');
  assert.equal(runs.length, 2);
  assert.equal(await OpsRun.countDocuments({ restaurantId: OTHER_RID }), 0);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/services/opsRun.service.test.js`
Expected: FAIL — cannot find `./opsRun.service.js`.

- [ ] **Step 3: Write the service**

Create `server/src/services/opsRun.service.js`:

```js
import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { appliesOn } from './opsRecurrence.service.js';

/**
 * The entries a process produces on one date.
 *
 * Pure — no database — so every filtering and snapshotting rule is testable
 * with plain objects.
 *
 * Each entry SNAPSHOTS its task's label, phase and proof. Referencing the task
 * instead would mean renaming or deleting it rewrote history, and an operations
 * log that changes retroactively is worse than none.
 */
export function buildEntries(process, ymd) {
  return (process.tasks || [])
    .filter((t) => appliesOn(t.recurrence, ymd))
    .map((t) => ({
      taskId: t._id,
      label: t.label,
      phase: t.phase,
      assignee: t.assignee ? { ...(t.assignee.toObject?.() ?? t.assignee) } : undefined,
      proof: t.proof || 'none',
      status: 'pending',
      auto: false,
    }));
}

/**
 * The run for one process on one date, creating it on first touch.
 *
 * `$setOnInsert` with `upsert` rather than find-then-create: a page-open and an
 * auto-event can both be the first touch of a day, and the unique index on
 * (restaurantId, processId, date) plus this upsert is what keeps that race to
 * one run instead of two.
 *
 * @returns {Promise<OpsRun|null>} null when the process is missing, inactive,
 *   or belongs to another outlet.
 */
export async function materialiseRun(restaurantId, processId, ymd) {
  // restaurantId in the FILTER: another outlet's process must miss, not
  // match-then-fail.
  const process = await OpsProcess.findOne({ _id: processId, restaurantId, isActive: true });
  if (!process) return null;

  return OpsRun.findOneAndUpdate(
    { restaurantId, processId: process._id, date: ymd },
    { $setOnInsert: { entries: buildEntries(process, ymd) } },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );
}

/** Every active process for this outlet, materialised for the date. */
export async function materialiseAll(restaurantId, ymd) {
  const processes = await OpsProcess.find({ restaurantId, isActive: true }).select('_id').lean();
  const runs = [];
  for (const p of processes) {
    const run = await materialiseRun(restaurantId, p._id, ymd);
    if (run) runs.push(run);
  }
  return runs;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/services/opsRun.service.test.js`
Expected: PASS, 9 tests.

- [ ] **Step 5: Bite-test the two rules that protect the record**

1. Change `$setOnInsert` to `$set`. Re-run — "materialising a later day does not disturb an earlier one" MUST fail, because re-materialising would wipe a completed tick. Restore.
2. Drop `restaurantId` from the `findOne` filter in `materialiseRun`. Re-run — "a process belonging to another outlet is refused" MUST fail. Restore.

Confirm 9/9 green after restoring both.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/opsRun.service.js server/src/services/opsRun.service.test.js
git commit -m "feat(ops): materialise a day's run lazily, snapshotting task labels"
```

---

### Task 4: The builder API

**Files:**
- Create: `server/src/controllers/opsProcess.controller.js`
- Create: `server/src/routes/ops.routes.js`
- Modify: `server/src/app.js` — mount
- Modify: `server/src/config/modules.js` and `client/src/config/modules.js` — the `ops` module
- Test: `server/src/controllers/opsProcess.controller.test.js`

**Interfaces:**
- Produces: `listProcesses`, `createProcess`, `updateProcess`, `deleteProcess` — `GET/POST /restaurants/:restaurantId/ops/processes`, `PATCH/DELETE /restaurants/:restaurantId/ops/processes/:pid`.
- Produces: `requireOpsFlag(req, res, next)` in `ops.routes.js` — 404s when `Restaurant.flags.ops` is false.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/opsProcess.controller.test.js`:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import { listProcesses, createProcess, updateProcess, deleteProcess } from './opsProcess.controller.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); });

const req = (over = {}) => ({
  user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', restaurantId: String(RID) },
  params: { restaurantId: String(RID) }, body: {}, query: {}, headers: {}, ...over,
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

const TASK = { label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' } };

test('creates a process with its tasks', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'Daily operations', tasks: [TASK] } }), res, boom);
  assert.equal(res.statusCode, 201);
  const saved = await OpsProcess.findOne({ restaurantId: RID });
  assert.equal(saved.name, 'Daily operations');
  assert.equal(saved.tasks[0].label, 'Opening photo');
});

test('a process without a name is refused', async () => {
  const res = mockRes();
  await createProcess(req({ body: { tasks: [TASK] } }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await OpsProcess.countDocuments({}), 0);
});

test('a restaurantId in the body cannot redirect the write', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'X', restaurantId: String(OTHER_RID), tasks: [TASK] } }), res, boom);
  assert.equal(await OpsProcess.countDocuments({ restaurantId: OTHER_RID }), 0);
  assert.equal(await OpsProcess.countDocuments({ restaurantId: RID }), 1);
});

test('lists only this outlet processes', async () => {
  await OpsProcess.create({ restaurantId: RID, name: 'Mine', tasks: [TASK] });
  await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const res = mockRes();
  await listProcesses(req(), res, boom);
  assert.equal(res.body.processes.length, 1);
  assert.equal(res.body.processes[0].name, 'Mine');
});

test('updates a process and replaces its tasks', async () => {
  const p = await OpsProcess.create({ restaurantId: RID, name: 'X', tasks: [TASK] });
  const res = mockRes();
  await updateProcess(req({
    params: { restaurantId: String(RID), pid: String(p._id) },
    body: { name: 'Renamed', tasks: [{ ...TASK, label: 'Closing clean', phase: 'closing' }] },
  }), res, boom);
  const saved = await OpsProcess.findById(p._id);
  assert.equal(saved.name, 'Renamed');
  assert.equal(saved.tasks.length, 1);
  assert.equal(saved.tasks[0].label, 'Closing clean');
});

test("another outlet's process cannot be updated or deleted", async () => {
  const p = await OpsProcess.create({ restaurantId: OTHER_RID, name: 'Theirs', tasks: [TASK] });
  const up = mockRes();
  await updateProcess(req({ params: { restaurantId: String(RID), pid: String(p._id) }, body: { name: 'Hijacked' } }), up, boom);
  assert.equal(up.statusCode, 404);
  const del = mockRes();
  await deleteProcess(req({ params: { restaurantId: String(RID), pid: String(p._id) } }), del, boom);
  assert.equal(del.statusCode, 404);
  assert.equal((await OpsProcess.findById(p._id)).name, 'Theirs');
});

test('an invalid task is refused whole — no half-saved process', async () => {
  const res = mockRes();
  await createProcess(req({ body: { name: 'X', tasks: [{ label: 'A', phase: 'midnight', recurrence: { kind: 'daily' } }] } }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await OpsProcess.countDocuments({}), 0);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/opsProcess.controller.test.js`
Expected: FAIL — cannot find `./opsProcess.controller.js`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/opsProcess.controller.js`:

```js
import OpsProcess from '../models/OpsProcess.js';

/** The outlet from the PATH, never the body. */
function outletId(req) {
  return String(req.params.restaurantId);
}

export async function listProcesses(req, res, next) {
  try {
    const processes = await OpsProcess.find({ restaurantId: outletId(req) }).sort({ name: 1 }).lean();
    res.json({ processes });
  } catch (err) { next(err); }
}

export async function createProcess(req, res, next) {
  try {
    const { name, tasks, isActive } = req.body || {};
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'A name is required.' });
    // restaurantId comes from the path. Reading it from the body would let a
    // caller write a process into another outlet.
    const doc = new OpsProcess({
      restaurantId: outletId(req),
      name: String(name).trim(),
      isActive: isActive !== false,
      tasks: Array.isArray(tasks) ? tasks : [],
    });
    try { await doc.validate(); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    await doc.save();
    res.status(201).json({ process: doc.toObject() });
  } catch (err) { next(err); }
}

export async function updateProcess(req, res, next) {
  try {
    const doc = await OpsProcess.findOne({ _id: req.params.pid, restaurantId: outletId(req) });
    if (!doc) return res.status(404).json({ error: 'Process not found.' });

    const { name, tasks, isActive } = req.body || {};
    if (name !== undefined) doc.name = String(name).trim();
    if (isActive !== undefined) doc.isActive = !!isActive;
    // Tasks are replaced wholesale — the builder always sends the full list,
    // and a partial merge would make "I deleted a row" indistinguishable from
    // "I did not send that row".
    if (Array.isArray(tasks)) doc.tasks = tasks;

    try { await doc.validate(); }
    catch (e) { return res.status(400).json({ error: e.message }); }
    await doc.save();
    res.json({ process: doc.toObject() });
  } catch (err) { next(err); }
}

export async function deleteProcess(req, res, next) {
  try {
    const doc = await OpsProcess.findOneAndDelete({ _id: req.params.pid, restaurantId: outletId(req) });
    if (!doc) return res.status(404).json({ error: 'Process not found.' });
    res.json({ ok: true, id: String(doc._id) });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Write the routes with the flag gate**

Create `server/src/routes/ops.routes.js`:

```js
import express from 'express';
import Restaurant from '../models/Restaurant.js';
import { authenticate } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as process from '../controllers/opsProcess.controller.js';

const router = express.Router();

router.use(validateObjectId('restaurantId', 'pid'));

/**
 * Per-store opt-in. 404 rather than 403: a store without the flag should look
 * like the feature does not exist, not like it exists and is refused.
 */
export async function requireOpsFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.ops').lean();
    if (!r?.flags?.ops) return res.status(404).json({ error: 'Not found' });
    next();
  } catch (err) { next(err); }
}

const gate = [authenticate, requireOpsFlag];

router.get('/:restaurantId/ops/processes', ...gate, process.listProcesses);
router.post('/:restaurantId/ops/processes', ...gate, process.createProcess);
router.patch('/:restaurantId/ops/processes/:pid', ...gate, process.updateProcess);
router.delete('/:restaurantId/ops/processes/:pid', ...gate, process.deleteProcess);

export default router;
```

**Note:** `validateObjectId` is mounted with `router.use` here to match the existing chain router, but be aware a pathless `router.use` sees an empty `req.params` — this is a known no-op logged for a separate fix. Do not rely on it; the controllers all scope by `restaurantId` in the filter regardless.

In `server/src/app.js`, beside the other restaurant routers (around line 310):

```js
import opsRoutes from './routes/ops.routes.js';
// …
app.use('/api/v1/restaurants', opsRoutes);
```

- [ ] **Step 5: Add the `ops` module to both mirrors**

In `server/src/config/modules.js`, add a new entry to `MODULES`:

```js
  {
    key: 'ops',
    label: 'Operations',
    hint: 'Daily processes, checklists and their history',
    segments: [
      { key: 'processes', label: 'Build processes' },
      { key: 'today', label: "Today's tasks" },
    ],
    actions: [
      { key: 'tick', label: 'Complete tasks', match: [
        ['POST', /^\/[^/]+\/ops\/runs\/[^/]+\/entries\/[^/]+$/],
      ] },
    ],
  },
```

Make the identical edit in `client/src/config/modules.js` — it has a drift guard, and a chain mirror has silently lost a module on this branch before.

- [ ] **Step 6: Run the tests**

Run from `server/`: `node --test src/controllers/opsProcess.controller.test.js src/config/modules.test.js`
Expected: PASS.

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/config/__tests__/modules.test.js`
Expected: PASS — the mirror matches.

- [ ] **Step 7: Bite-test the tenancy guard**

Remove `restaurantId` from the filter in `updateProcess`. Re-run — "another outlet's process cannot be updated or deleted" MUST fail. Restore and confirm green.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/opsProcess.controller.js server/src/routes/ops.routes.js server/src/app.js server/src/config/modules.js client/src/config/modules.js server/src/controllers/opsProcess.controller.test.js
git commit -m "feat(ops): build and manage operating processes, behind the ops flag"
```

---

### Task 5: Today's run, ticking and photo proof

**Files:**
- Modify: `server/src/routes/ops.routes.js`
- Create: `server/src/controllers/opsRun.controller.js`
- Test: `server/src/controllers/opsRun.controller.test.js`

**Interfaces:**
- Consumes: `materialiseAll`, `materialiseRun` (Task 3).
- Produces: `getToday` — `GET /restaurants/:restaurantId/ops/today?date=YYYY-MM-DD` → `{ date, runs: [{ id, processId, processName, entries }] }`.
- Produces: `tickEntry` — `POST /restaurants/:restaurantId/ops/runs/:runId/entries/:taskId`, body `{ note?, photoUrl? }` → `{ ok, entry }`.
- Produces: `uploadOpsPhoto` — `POST /restaurants/:restaurantId/ops/photo` (multipart, field `file`) → `{ url }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/opsRun.controller.test.js`:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { getToday, tickEntry } from './opsRun.controller.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();
const STAFF = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

const req = (over = {}) => ({
  user: { id: String(STAFF), name: 'Ramesh', role: 'supervisor', restaurantId: String(RID) },
  params: { restaurantId: String(RID) }, body: {}, query: { date: '2026-08-12' }, headers: {}, ...over,
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

const seed = (tasks, restaurantId = RID) =>
  OpsProcess.create({ restaurantId, name: 'Daily operations', tasks });

const T = (over = {}) => ({ label: 'Opening photo', phase: 'opening', proof: 'none', recurrence: { kind: 'daily' }, ...over });

test("today materialises the day's runs on first open", async () => {
  await seed([T()]);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs.length, 1);
  assert.equal(res.body.runs[0].entries[0].label, 'Opening photo');
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test('today shows another outlet nothing', async () => {
  await seed([T()], OTHER_RID);
  const res = mockRes();
  await getToday(req(), res, boom);
  assert.equal(res.body.runs.length, 0);
});

test('ticking records who did it and when', async () => {
  const p = await seed([T()]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].status, 'done');
  assert.equal(String(after.entries[0].doneBy), String(STAFF));
  assert.equal(after.entries[0].doneByName, 'Ramesh');
  assert.ok(after.entries[0].doneAt);
  assert.equal(after.entries[0].auto, false);
});

test('a photo-proof task cannot be completed without one', async () => {
  const p = await seed([T({ proof: 'photo' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'pending');
});

test('a photo-proof task completes when a photo is supplied', async () => {
  const p = await seed([T({ proof: 'photo' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
    body: { photoUrl: 'https://cdn.example/opening.jpg' },
  }), mockRes(), boom);
  const after = await OpsRun.findById(run._id);
  assert.equal(after.entries[0].status, 'done');
  assert.equal(after.entries[0].photoUrl, 'https://cdn.example/opening.jpg');
});

test('a note-proof task cannot be completed with an empty note', async () => {
  const p = await seed([T({ proof: 'note' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
    body: { note: '   ' },
  }), res, boom);
  assert.equal(res.statusCode, 400);
});

test('an auto-satisfied task cannot be ticked by a person', async () => {
  // If a human can tick it anyway, the signal is decoration and the record
  // stops meaning anything.
  const p = await seed([T({ autoSource: 'stock_submitted' })]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /system/i);
  assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'pending');
});

test("a run belonging to another outlet cannot be ticked", async () => {
  const p = await seed([T()], OTHER_RID);
  const run = await OpsRun.create({
    restaurantId: OTHER_RID, processId: p._id, date: '2026-08-12',
    entries: [{ taskId: p.tasks[0]._id, label: 'Opening photo', phase: 'opening', proof: 'none' }],
  });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(run.entries[0].taskId) },
  }), res, boom);
  assert.equal(res.statusCode, 404);
  assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'pending');
});

test('an unknown taskId on a real run is a 404', async () => {
  const p = await seed([T()]);
  await getToday(req(), mockRes(), boom);
  const run = await OpsRun.findOne({ processId: p._id });
  const res = mockRes();
  await tickEntry(req({
    params: { restaurantId: String(RID), runId: String(run._id), taskId: String(new mongoose.Types.ObjectId()) },
  }), res, boom);
  assert.equal(res.statusCode, 404);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/opsRun.controller.test.js`
Expected: FAIL — cannot find `./opsRun.controller.js`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/opsRun.controller.js`:

```js
import crypto from 'crypto';
import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { materialiseAll } from '../services/opsRun.service.js';
import { putPublicObject } from '../services/storage.service.js';

const ALLOWED_PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Today in IST, the business date the rest of the product uses. */
function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export async function getToday(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : todayIST();

    const runs = await materialiseAll(restaurantId, date);
    const names = new Map(
      (await OpsProcess.find({ restaurantId }).select('name').lean())
        .map((p) => [String(p._id), p.name]),
    );

    res.json({
      date,
      runs: runs.map((r) => ({
        id: String(r._id),
        processId: String(r.processId),
        processName: names.get(String(r.processId)) || 'Process',
        entries: r.entries.map((e) => ({
          taskId: String(e.taskId), label: e.label, phase: e.phase, proof: e.proof,
          assignee: e.assignee || null, status: e.status, auto: e.auto,
          doneByName: e.doneByName || '', doneAt: e.doneAt || null,
          note: e.note || '', photoUrl: e.photoUrl || '',
        })),
      })),
    });
  } catch (err) { next(err); }
}

export async function tickEntry(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    // restaurantId in the FILTER: another outlet's run must miss, not
    // match-then-fail.
    const run = await OpsRun.findOne({ _id: req.params.runId, restaurantId });
    if (!run) return res.status(404).json({ error: 'Run not found.' });

    const entry = run.entries.find((e) => String(e.taskId) === String(req.params.taskId));
    if (!entry) return res.status(404).json({ error: 'Task not found on this run.' });

    // An auto-satisfied task is never hand-tickable. If a human can tick it
    // anyway, the signal is decoration and the record stops meaning anything.
    const process = await OpsProcess.findOne({ _id: run.processId, restaurantId }).select('tasks').lean();
    const task = (process?.tasks || []).find((t) => String(t._id) === String(entry.taskId));
    if (task?.autoSource) {
      return res.status(400).json({ error: 'This task is completed by the system, not by hand.' });
    }

    const note = String(req.body?.note || '').trim();
    const photoUrl = String(req.body?.photoUrl || '').trim();
    if (entry.proof === 'note' && !note) return res.status(400).json({ error: 'This task needs a note.' });
    if (entry.proof === 'photo' && !photoUrl) return res.status(400).json({ error: 'This task needs a photo.' });

    entry.status = 'done';
    entry.doneBy = req.user?.id || null;
    entry.doneByName = req.user?.name || req.user?.email || '';
    entry.doneAt = new Date();
    entry.note = note;
    entry.photoUrl = photoUrl;
    entry.auto = false;
    await run.save();

    res.json({ ok: true, entry: { taskId: String(entry.taskId), status: entry.status, doneByName: entry.doneByName, doneAt: entry.doneAt } });
  } catch (err) { next(err); }
}

/** Same shape as expenses' uploadReceipt — multer memory storage upstream. */
export async function uploadOpsPhoto(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const ext = ALLOWED_PHOTO_TYPES[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: 'Unsupported file type' });
    const key = `ops-photos/${restaurantId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    let url;
    try {
      url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
    } catch (e) {
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Photo storage is not configured' });
      throw e;
    }
    res.status(201).json({ url });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the routes**

In `server/src/routes/ops.routes.js`, add at the top:

```js
import multer from 'multer';
import * as run from '../controllers/opsRun.controller.js';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
```

and the routes, after the process routes:

```js
router.get('/:restaurantId/ops/today', ...gate, run.getToday);
router.post('/:restaurantId/ops/runs/:runId/entries/:taskId', ...gate, run.tickEntry);
router.post(
  '/:restaurantId/ops/photo',
  ...gate,
  (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError) return res.status(400).json({ error: err.message });
    if (err) return next(err);
    next();
  }),
  run.uploadOpsPhoto,
);
```

Add `runId` and `taskId` to the `validateObjectId` call at the top of the file.

- [ ] **Step 5: Run the tests**

Run from `server/`: `node --test src/controllers/opsRun.controller.test.js src/config/modules.test.js`
Expected: PASS, 9 new tests plus the module config.

- [ ] **Step 6: Bite-test the two rules that protect the record**

1. Delete the `task?.autoSource` block. Re-run — "an auto-satisfied task cannot be ticked by a person" MUST fail. Restore.
2. Delete the `entry.proof === 'photo'` check. Re-run — "a photo-proof task cannot be completed without one" MUST fail. Restore.

Confirm green after restoring both.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/opsRun.controller.js server/src/routes/ops.routes.js server/src/controllers/opsRun.controller.test.js
git commit -m "feat(ops): today's tasks, ticking with proof, and photo upload"
```

---

### Task 6: The five auto-hooks

**Files:**
- Create: `server/src/services/opsAutoSatisfy.service.js`
- Modify: `server/src/controllers/dailyStock.controller.js`, `inventory.controller.js`, `expenses.controller.js`, `aggregator.controller.js`, and the `ShiftReport` write path
- Test: `server/src/services/opsAutoSatisfy.service.test.js`

**Interfaces:**
- Consumes: `materialiseRun` (Task 3); `AUTO_SOURCES` (Task 2).
- Produces: `async markAutoSatisfied(restaurantId, source, { date } = {}) -> void`. **Never throws.**

- [ ] **Step 1: Write the failing test**

Create `server/src/services/opsAutoSatisfy.service.test.js`:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { markAutoSatisfied } from './opsAutoSatisfy.service.js';

let mongod;
const RID = new mongoose.Types.ObjectId();
const OTHER_RID = new mongoose.Types.ObjectId();
const DATE = '2026-08-12';

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

const seed = (autoSource, restaurantId = RID) => OpsProcess.create({
  restaurantId, name: 'Daily operations',
  tasks: [
    { label: 'Stock checked', phase: 'during', recurrence: { kind: 'daily' }, autoSource },
    { label: 'Uniform check', phase: 'opening', recurrence: { kind: 'daily' } },
  ],
});

test('a signal marks its task done and says the system did it', async () => {
  const p = await seed('stock_submitted');
  await markAutoSatisfied(RID, 'stock_submitted', { date: DATE });
  const run = await OpsRun.findOne({ processId: p._id, date: DATE });
  const auto = run.entries.find((e) => e.label === 'Stock checked');
  assert.equal(auto.status, 'done');
  assert.equal(auto.auto, true);
  assert.ok(auto.doneAt);
});

test('it leaves the human tasks alone', async () => {
  const p = await seed('stock_submitted');
  await markAutoSatisfied(RID, 'stock_submitted', { date: DATE });
  const run = await OpsRun.findOne({ processId: p._id, date: DATE });
  assert.equal(run.entries.find((e) => e.label === 'Uniform check').status, 'pending');
});

test('it materialises the run when it fires before anyone opens the tab', async () => {
  // The auto-event can be the first touch of the day.
  await seed('day_closed');
  assert.equal(await OpsRun.countDocuments({}), 0);
  await markAutoSatisfied(RID, 'day_closed', { date: DATE });
  assert.equal(await OpsRun.countDocuments({}), 1);
});

test('marking twice is idempotent and does not move the timestamp', async () => {
  const p = await seed('expense_recorded');
  await markAutoSatisfied(RID, 'expense_recorded', { date: DATE });
  const first = (await OpsRun.findOne({ processId: p._id })).entries.find((e) => e.auto).doneAt;
  await markAutoSatisfied(RID, 'expense_recorded', { date: DATE });
  const second = (await OpsRun.findOne({ processId: p._id })).entries.find((e) => e.auto).doneAt;
  assert.equal(String(first), String(second));
});

test('it touches only the outlet it was given', async () => {
  const mine = await seed('waste_logged');
  const theirs = await seed('waste_logged', OTHER_RID);
  await markAutoSatisfied(RID, 'waste_logged', { date: DATE });
  assert.equal((await OpsRun.findOne({ processId: mine._id })).entries.find((e) => e.auto).status, 'done');
  assert.equal(await OpsRun.countDocuments({ processId: theirs._id }), 0);
});

test('an unknown source does nothing at all', async () => {
  await seed('stock_submitted');
  await markAutoSatisfied(RID, 'vibes_checked', { date: DATE });
  assert.equal(await OpsRun.countDocuments({}), 0);
});

test('it NEVER throws, whatever goes wrong', async () => {
  // An ops-marking failure must not roll back the stock submit it hangs off.
  await assert.doesNotReject(() => markAutoSatisfied(null, 'stock_submitted', { date: DATE }));
  await assert.doesNotReject(() => markAutoSatisfied(RID, null, { date: DATE }));
  await assert.doesNotReject(() => markAutoSatisfied('not-an-objectid', 'stock_submitted', { date: DATE }));
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/services/opsAutoSatisfy.service.test.js`
Expected: FAIL — cannot find `./opsAutoSatisfy.service.js`.

- [ ] **Step 3: Write the service**

Create `server/src/services/opsAutoSatisfy.service.js`:

```js
import OpsProcess, { AUTO_SOURCES } from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';
import { materialiseRun } from './opsRun.service.js';

/** Today in IST, the business date the rest of the product uses. */
function todayIST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/**
 * Mark every task fed by `source` as done for this outlet's day.
 *
 * **Never throws.** This hangs off stock submits, expenses and day close — an
 * ops-marking failure must not roll back the work it is observing. Same
 * contract as `record` in chainAudit.service.js.
 *
 * Idempotent: a task already done is left exactly as it is, timestamp
 * included, so a second signal on the same day does not rewrite when it
 * happened.
 */
export async function markAutoSatisfied(restaurantId, source, { date } = {}) {
  try {
    if (!restaurantId || !AUTO_SOURCES.includes(source)) return;
    const ymd = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : todayIST();

    const processes = await OpsProcess.find({
      restaurantId,
      isActive: true,
      'tasks.autoSource': source,
    }).select('_id tasks').lean();

    for (const p of processes) {
      const run = await materialiseRun(restaurantId, p._id, ymd);
      if (!run) continue;
      const taskIds = new Set(
        p.tasks.filter((t) => t.autoSource === source).map((t) => String(t._id)),
      );
      // One conditional update per entry, filtered on still-pending so an
      // already-marked task keeps its original timestamp.
      for (const entry of run.entries) {
        if (!taskIds.has(String(entry.taskId)) || entry.status !== 'pending') continue;
        await OpsRun.updateOne(
          { _id: run._id, 'entries.taskId': entry.taskId, 'entries.status': 'pending' },
          { $set: {
            'entries.$.status': 'done',
            'entries.$.auto': true,
            'entries.$.doneAt': new Date(),
            'entries.$.doneByName': 'System',
          } },
        );
      }
    }
  } catch {
    // Swallowed on purpose — see the docblock.
  }
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/services/opsAutoSatisfy.service.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 5: Wire the five call sites**

Each is a **fire-and-forget call after the work has succeeded**, never awaited in a way that can fail the request. Add to each:

```js
import { markAutoSatisfied } from '../services/opsAutoSatisfy.service.js';
```

then, immediately after the successful write in each handler:

| File | Where | Call |
|---|---|---|
| `dailyStock.controller.js` | after a daily-stock **submit** succeeds | `markAutoSatisfied(restaurantId, 'stock_submitted')` |
| `inventory.controller.js` | after a **waste** entry is recorded | `markAutoSatisfied(restaurantId, 'waste_logged')` |
| `expenses.controller.js` | after an expense is created | `markAutoSatisfied(restaurantId, 'expense_recorded')` |
| the `ShiftReport` write path | after a shift/day close is saved | `markAutoSatisfied(restaurantId, 'day_closed')` |
| `aggregator.controller.js` | after a **resume** (un-pause) succeeds | `markAutoSatisfied(restaurantId, 'aggregator_live')` |

Find each site by reading the file — do not guess a line number. If a file has several write paths, pick the one that represents the work actually being done (a *submit*, not a draft patch).

- [ ] **Step 6: Bite-test the never-throws contract**

Temporarily make the first line of `markAutoSatisfied` `throw new Error('boom')` **inside** the try. Re-run `node --test src/services/opsAutoSatisfy.service.test.js` — "it NEVER throws" must still PASS. Then move the throw **above** the `try` and confirm that same test FAILS. Restore.

That two-way check is the point: it proves the swallow is real and that the test would notice if someone removed it.

- [ ] **Step 7: Confirm the hosts still pass**

Run from `server/`: `node --test src/controllers/expenses.controller.test.js src/controllers/dailyStockSystemExpected.test.js`
Expected: PASS — the hooks must not disturb their hosts.

- [ ] **Step 8: Commit**

```bash
git add server/src/services/opsAutoSatisfy.service.js server/src/services/opsAutoSatisfy.service.test.js server/src/controllers/dailyStock.controller.js server/src/controllers/inventory.controller.js server/src/controllers/expenses.controller.js server/src/controllers/aggregator.controller.js
git commit -m "feat(ops): five system signals tick their own tasks"
```

---

### Task 7: The Ops tab — today and ticking

**Files:**
- Create: `client/src/api/ops.js`
- Create: `client/src/pages/owner/OpsPage.jsx`
- Modify: `client/src/App.jsx` — the route
- Modify: the owner navigation — the Ops tab
- Test: `client/src/pages/owner/__tests__/OpsPage.test.jsx`

**Interfaces:**
- Produces, from `client/src/api/ops.js`:
  - `getOpsToday(restaurantId, date)` → `{ date, runs }`
  - `tickOpsEntry(restaurantId, runId, taskId, body)` → `{ ok, entry }`
  - `uploadOpsPhoto(restaurantId, file)` → `{ url }`
  - `listOpsProcesses(restaurantId)`, `createOpsProcess`, `updateOpsProcess`, `deleteOpsProcess`

- [ ] **Step 1: Write the API module**

Create `client/src/api/ops.js`, following the axios pattern in `client/src/api/group.js`:

```js
import axiosInstance from './axiosInstance.js';

export const getOpsToday = (rid, date) =>
  axiosInstance.get(`/restaurants/${rid}/ops/today`, { params: date ? { date } : {} }).then((r) => r.data);
export const tickOpsEntry = (rid, runId, taskId, body = {}) =>
  axiosInstance.post(`/restaurants/${rid}/ops/runs/${runId}/entries/${taskId}`, body).then((r) => r.data);
export const uploadOpsPhoto = (rid, file) => {
  const fd = new FormData();
  fd.append('file', file);
  return axiosInstance.post(`/restaurants/${rid}/ops/photo`, fd).then((r) => r.data);
};

export const listOpsProcesses = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/ops/processes`).then((r) => r.data);
export const createOpsProcess = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/processes`, body).then((r) => r.data);
export const updateOpsProcess = (rid, pid, body) =>
  axiosInstance.patch(`/restaurants/${rid}/ops/processes/${pid}`, body).then((r) => r.data);
export const deleteOpsProcess = (rid, pid) =>
  axiosInstance.delete(`/restaurants/${rid}/ops/processes/${pid}`).then((r) => r.data);
```

The axios module is `client/src/api/axiosInstance.js` with a default export — confirmed, not guessed. It already carries the `Authorization` header from the auth store, so nothing extra is needed here.

- [ ] **Step 2: Write the failing test**

Create `client/src/pages/owner/__tests__/OpsPage.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(),
  tickOpsEntry: vi.fn(),
  uploadOpsPhoto: vi.fn(),
}));

import { getOpsToday, tickOpsEntry } from '../../../api/ops.js';
import OpsPage from '../OpsPage.jsx';

const entry = (over = {}) => ({
  taskId: 't1', label: 'Opening photo', phase: 'opening', proof: 'none',
  status: 'pending', auto: false, doneByName: '', doneAt: null, note: '', photoUrl: '',
  assignee: { kind: 'role', role: 'supervisor' }, ...over,
});

const payload = (entries) => ({
  date: '2026-08-12',
  runs: [{ id: 'r1', processId: 'p1', processName: 'Daily operations', entries }],
});

beforeEach(() => {
  vi.clearAllMocks();
  tickOpsEntry.mockResolvedValue({ ok: true });
});

describe('Ops today', () => {
  it('groups tasks by phase', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ taskId: 't1', label: 'Opening photo', phase: 'opening' }),
      entry({ taskId: 't2', label: 'Closing clean', phase: 'closing' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/opening/i)).toBeInTheDocument();
    expect(screen.getByText(/closing/i)).toBeInTheDocument();
    expect(screen.getByText('Opening photo')).toBeInTheDocument();
  });

  it('ticks a plain task', async () => {
    getOpsToday.mockResolvedValue(payload([entry()]));
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /mark opening photo done/i }));
    await waitFor(() => expect(tickOpsEntry).toHaveBeenCalledWith(
      expect.anything(), 'r1', 't1', expect.any(Object)));
  });

  it('shows a system-completed task as done by the system, with no button', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'done', auto: true, doneByName: 'System', label: 'Stock checked' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/system/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark stock checked done/i })).toBeNull();
  });

  it('names who completed a task and when', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'done', doneByName: 'Ramesh', doneAt: '2026-08-12T04:30:00.000Z' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/Ramesh/)).toBeInTheDocument();
  });

  it('tells you when there is nothing to do rather than showing a blank page', async () => {
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    render(<OpsPage />);
    expect(await screen.findByText(/no operations/i)).toBeInTheDocument();
  });

  it('surfaces a refusal from the server instead of failing silently', async () => {
    getOpsToday.mockResolvedValue(payload([entry({ proof: 'photo' })]));
    tickOpsEntry.mockRejectedValue({ response: { data: { error: 'This task needs a photo.' } } });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /mark opening photo done/i }));
    expect(await screen.findByText(/needs a photo/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/owner/__tests__/OpsPage.test.jsx`
Expected: FAIL — cannot resolve `../OpsPage.jsx`.

- [ ] **Step 4: Build the page**

Create `client/src/pages/owner/OpsPage.jsx`. Requirements, in the file's own palette (read a sibling page in `client/src/pages/owner/` and match it — do not import another page's palette):

- Loads `getOpsToday` for today on mount; a date picker for history.
- **Groups by phase** — Opening, During the day, Closing — each a section with a heading and a done/total count.
- Each task row: label, who it is for (role or person), status. A pending task gets a button with the accessible name `Mark <label> done`.
- **An `auto: true` entry renders as done-by-the-system and gets NO button.** It is not hand-tickable, and offering a control that 400s would read as broken software.
- A `proof: 'note'` task reveals a note field before completing; `proof: 'photo'` reveals a file input that calls `uploadOpsPhoto` first, then ticks with the returned URL.
- A completed task shows `doneByName` and the time.
- Server errors from ticking are surfaced in the row, not swallowed.
- Empty state: "No operations set up yet." — never a blank page.
- **Mobile-first**: this is used on a phone mid-shift. Single column by default; tap targets comfortably large.
- Get `restaurantId` exactly as sibling owner pages do (`ComplaintsPage.jsx:39-40`):

```jsx
import { useAuthStore } from '../../store/authStore.js';
// …
const user = useAuthStore((s) => s.user);
const restaurantId = user?.restaurantId;
```

- [ ] **Step 5: Add the route and the nav tab**

Add the `/ops` route in `client/src/App.jsx` beside the other owner routes, and an **Ops** tab in the owner navigation with a real inline `<svg>` icon (a clipboard with a tick). Gate its visibility on the `ops` module the same way sibling tabs gate on theirs — read how an existing tab does it and follow.

- [ ] **Step 6: Run the tests**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/owner/__tests__/OpsPage.test.jsx`
Expected: PASS, 6 tests.

- [ ] **Step 7: Bite-test the auto-task rule**

Render the button unconditionally (drop the `auto` check). Re-run — "shows a system-completed task as done by the system, with no button" MUST fail. Restore and confirm green.

- [ ] **Step 8: Check for `dark:` classes**

Run from the repo root: `grep -n "dark:" client/src/pages/owner/OpsPage.jsx`
Expected: no output.

- [ ] **Step 9: Commit**

```bash
git add client/src/api/ops.js client/src/pages/owner/OpsPage.jsx client/src/App.jsx client/src/pages/owner/__tests__/OpsPage.test.jsx
git commit -m "feat(ops): the Ops tab — today's tasks, ticked on a phone"
```

---

### Task 8: The builder

**Files:**
- Create: `client/src/components/ops/RecurrenceEditor.jsx`
- Create: `client/src/components/ops/OpsBuilder.jsx`
- Modify: `client/src/pages/owner/OpsPage.jsx` — a Build tab beside Today
- Test: `client/src/components/ops/__tests__/RecurrenceEditor.test.jsx`
- Test: `client/src/components/ops/__tests__/OpsBuilder.test.jsx`

**Interfaces:**
- Consumes: `listOpsProcesses`, `createOpsProcess`, `updateOpsProcess`, `deleteOpsProcess` (Task 7).
- Produces: `<RecurrenceEditor value={recurrence} onChange={fn} />` where `value` is `{ kind, daysOfWeek, daysOfMonth, everyNDays, startDate }`.
- Produces: `<OpsBuilder restaurantId={id} />`.

- [ ] **Step 1: Write the failing recurrence test**

Create `client/src/components/ops/__tests__/RecurrenceEditor.test.jsx`:

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecurrenceEditor from '../RecurrenceEditor.jsx';

describe('RecurrenceEditor', () => {
  it('offers the four kinds as plain choices, not a cron box', async () => {
    render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={() => {}} />);
    const select = screen.getByLabelText(/repeats/i);
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(['daily', 'weekly', 'monthly', 'interval']);
  });

  it('asks for days only when weekly', async () => {
    const { rerender } = render(<RecurrenceEditor value={{ kind: 'daily' }} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Mon' })).toBeNull();
    rerender(<RecurrenceEditor value={{ kind: 'weekly', daysOfWeek: [] }} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Mon' })).toBeInTheDocument();
  });

  it('reports a chosen weekday upward', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<RecurrenceEditor value={{ kind: 'weekly', daysOfWeek: [] }} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Sun' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ kind: 'weekly', daysOfWeek: [0] }));
  });

  it('warns that a monthly date past 28 will skip short months', async () => {
    // The engine does not clamp — a task on the 31st simply does not occur in
    // September — so the builder has to say so rather than let it surprise
    // someone in February.
    render(<RecurrenceEditor value={{ kind: 'monthly', daysOfMonth: [31] }} onChange={() => {}} />);
    expect(screen.getByText(/months that are shorter/i)).toBeInTheDocument();
  });

  it('asks for an interval and a start date when every-N-days', async () => {
    render(<RecurrenceEditor value={{ kind: 'interval', everyNDays: 3, startDate: '2026-08-10' }} onChange={() => {}} />);
    expect(screen.getByLabelText(/every how many days/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/starting/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/ops/__tests__/RecurrenceEditor.test.jsx`
Expected: FAIL — cannot resolve `../RecurrenceEditor.jsx`.

- [ ] **Step 3: Build the recurrence editor**

Create `client/src/components/ops/RecurrenceEditor.jsx`. A controlled component over `{ kind, daysOfWeek, daysOfMonth, everyNDays, startDate }`:

- A **Repeats** select with exactly `daily`, `weekly`, `monthly`, `interval` — labelled "Every day", "Every week", "Every month", "Every N days".
- **weekly** → seven toggle buttons, `Mon`…`Sun`, `aria-pressed`, emitting `daysOfWeek` sorted.
- **monthly** → a date-of-month picker; when any chosen date is above 28, show: *"Dates after the 28th are skipped in months that are shorter."*
- **interval** → a number field labelled "Every how many days" and a date field labelled "Starting".
- Every change calls `onChange` with the **whole** recurrence object, so the parent never has to merge partial updates.

The engine is free-form; this is deliberately not a cron box.

- [ ] **Step 4: Write the failing builder test**

Create `client/src/components/ops/__tests__/OpsBuilder.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  listOpsProcesses: vi.fn(),
  createOpsProcess: vi.fn(),
  updateOpsProcess: vi.fn(),
  deleteOpsProcess: vi.fn(),
}));

import { listOpsProcesses, createOpsProcess, updateOpsProcess } from '../../../api/ops.js';
import OpsBuilder from '../OpsBuilder.jsx';

const PROCESS = {
  _id: 'p1', name: 'Daily operations', isActive: true,
  tasks: [{ _id: 't1', label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, assignee: { kind: 'role', role: 'supervisor' } }],
};

beforeEach(() => {
  vi.clearAllMocks();
  listOpsProcesses.mockResolvedValue({ processes: [PROCESS] });
  createOpsProcess.mockResolvedValue({ process: PROCESS });
  updateOpsProcess.mockResolvedValue({ process: PROCESS });
});

describe('OpsBuilder', () => {
  it('lists the existing processes and their tasks', async () => {
    render(<OpsBuilder restaurantId="r1" />);
    expect(await screen.findByText('Daily operations')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Opening photo')).toBeInTheDocument();
  });

  it('creates a process', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await user.click(await screen.findByRole('button', { name: /new process/i }));
    await user.type(screen.getByLabelText(/process name/i), 'Weekly deep clean');
    await user.click(screen.getByRole('button', { name: /^create$/i }));
    await waitFor(() => expect(createOpsProcess).toHaveBeenCalledWith('r1',
      expect.objectContaining({ name: 'Weekly deep clean' })));
  });

  it('sends the whole task list on save, so a deleted row is really deleted', async () => {
    const user = userEvent.setup();
    render(<OpsBuilder restaurantId="r1" />);
    await user.click(await screen.findByRole('button', { name: /remove opening photo/i }));
    await user.click(screen.getByRole('button', { name: /save daily operations/i }));
    await waitFor(() => expect(updateOpsProcess).toHaveBeenCalledWith('r1', 'p1',
      expect.objectContaining({ tasks: [] })));
  });

  it('lets a task be assigned to a role or a named person', async () => {
    render(<OpsBuilder restaurantId="r1" />);
    await screen.findByDisplayValue('Opening photo');
    const assignee = screen.getByLabelText(/assign opening photo to/i);
    const values = Array.from(assignee.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(expect.arrayContaining(['role:supervisor', 'role:kitchen']));
  });

  it('marks a task fed by a system signal as not hand-ticked', async () => {
    listOpsProcesses.mockResolvedValue({ processes: [{
      ...PROCESS,
      tasks: [{ ...PROCESS.tasks[0], label: 'Stock checked', autoSource: 'stock_submitted' }],
    }] });
    render(<OpsBuilder restaurantId="r1" />);
    expect(await screen.findByText(/ticked by the system/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 5: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/ops/__tests__/OpsBuilder.test.jsx`
Expected: FAIL — cannot resolve `../OpsBuilder.jsx`.

- [ ] **Step 6: Build the builder**

Create `client/src/components/ops/OpsBuilder.jsx`. `client/src/pages/owner/DecisionTreeBuilder.jsx` is the in-house builder pattern — read it and follow its shape rather than inventing one.

Requirements:

- Lists processes; **New process** creates one with a name.
- Per process, an editable task list. Each task row carries: label, phase (opening / during / closing), assignee, proof (none / note / photo), `<RecurrenceEditor>`, and an optional system signal.
- **Assignee** is one select offering `role:<role>` for each `Staff` role and `staff:<id>` for named people, accessible name `Assign <label> to`. Defaults to a role.
- A task with an `autoSource` shows *"Ticked by the system"* and disables its proof control — proof is meaningless when a person never touches it.
- **Save sends the whole task list**, because the server replaces tasks wholesale: a partial send would make a deleted row indistinguishable from an unsent one.
- Remove buttons have the accessible name `Remove <label>`; save is `Save <process name>`.
- Same palette as `OpsPage.jsx`; no `dark:`; real inline `<svg>` icons.

Add a **Build** tab beside **Today** in `OpsPage.jsx`, rendering `<OpsBuilder>`.

- [ ] **Step 7: Run every ops client test**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/ops src/pages/owner/__tests__/OpsPage.test.jsx`
Expected: PASS.

- [ ] **Step 8: Bite-test the whole-list save**

Change the save call to send only tasks that have an `_id`. Re-run — "sends the whole task list, so a deleted row is really deleted" MUST fail. Restore and confirm green.

- [ ] **Step 9: Check for `dark:` classes**

Run from the repo root: `grep -rn "dark:" client/src/components/ops/ client/src/pages/owner/OpsPage.jsx`
Expected: no output.

- [ ] **Step 10: Commit**

```bash
git add client/src/components/ops client/src/pages/owner/OpsPage.jsx client/src/components/ops/__tests__
git commit -m "feat(ops): the process builder, with free-form recurrence"
```

---

## Final verification

- [ ] Server, from `server/`:

```bash
node --test src/services/opsRecurrence.service.test.js src/models/opsModels.test.js \
  src/services/opsRun.service.test.js src/services/opsAutoSatisfy.service.test.js \
  src/controllers/opsProcess.controller.test.js src/controllers/opsRun.controller.test.js \
  src/config/modules.test.js
```

- [ ] Client, from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/owner src/components/ops src/config`
- [ ] App links: `node -e "import('./src/app.js').then(()=>console.log('LINK_OK'))"` from `server/`, expecting `LINK_OK`.
- [ ] Turn the flag on for Sip & Kush only, and confirm every other outlet still 404s on `/ops/today`.
- [ ] `roleMatrix.test.js` fails at base on this branch and is **not** caused by this work.
