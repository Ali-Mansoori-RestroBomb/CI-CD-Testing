# Assigned Tasks — Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A job can be created (one-off or recurring), assigned to a person or a role, notified to exactly that audience, done with a photo, reviewed, and flagged back — with an append-only history on every task.

**Architecture:** Two new collections mirroring the proven `OpsProcess → OpsRun` split: `OpsTaskTemplate` holds a recurring definition, `OpsTask` holds real work (one-off, or one instance materialised per due date). Materialisation reuses `appliesOn()` and the same race-safe `$setOnInsert` upsert `materialiseRun` uses. Notifications reuse `createNotification`, which needs three enum values, a nullable `userId`, and a person-targeted push sender. Photos reuse the existing `POST /:rid/ops/photo` endpoint unchanged.

**Tech Stack:** Node 20+ ESM, Express 4, Mongoose 8, `node:test` + `node:assert/strict` for server tests, Vitest + Testing Library for client tests, React 18 + Tailwind.

**Spec:** `docs/superpowers/specs/2026-08-18-ops-assigned-tasks-design.md`

## Global Constraints

- **Flag-gated on `flags.ops`.** Every route inherits `requireOpsFlag`, which 404s (not 403s) when the outlet lacks the flag. Sip & Kush first; 9 Teas only after stage 1 has held up there.
- **Icons are inline `<svg>` only.** Never emoji. The client has no icon library.
- **Client palette is `gray-*` / `primary-*` / `surface-*`.** Not `orange-*`.
- **Every person's name is snapshotted** at write time (`createdBy.name`, `submittedBy.name`, `reviewedBy.name`, `history[].actor.name`). A staff member who leaves must not erase who did the work.
- **Server tests use `node:test`** (`import test from 'node:test'; import assert from 'node:assert/strict';`). Run with `npm run test:node`. Client tests use Vitest. **There is no `test` script in `client/package.json`** — run them with `npx vitest run` from `client/`. (Piping that through `tail` masks the exit code, which is how a missing script looks like a pass.)
- **Always use the async `validate()`, never `validateSync`** — `validateSync` skips `pre('validate')` hooks, so a test written against it asserts nothing about them. That mistake has already shipped on this branch once.
- **Fixture discipline.** Twenty-one tests across the two earlier operations slices asserted nothing, because a fixture had two different quantities that coincidentally produced the same number. Make the task count, person count, status count and branch count **four different numbers**, and never let a recurrence make every day in a fixture a due day.
- **Every new guard is bite-tested:** break it, watch the test go red, restore it. A guard that has never been seen to fail is not known to work.
- **Work in `/Users/dashdub/Documents/SaaS/Chain-Product`** on branch `chain-product`.

---

### Task 1: The two models

**Files:**
- Create: `server/src/models/OpsTaskTemplate.js`
- Create: `server/src/models/OpsTask.js`
- Modify: `server/src/models/OpsProcess.js` — export `AssigneeSchema` and `STAFF_ROLES` so both new models reuse them
- Test: `server/src/models/opsTaskModels.test.js`

**Interfaces:**
- Consumes: `OPS_PROOFS` (already exported from `OpsProcess.js`), `RECURRENCE_KINDS` (from `services/opsRecurrence.service.js`)
- Produces:
  - `OpsProcess.js` gains `export const STAFF_ROLES` and `export const AssigneeSchema`
  - `OpsTask.js` default-exports the model and exports `TASK_STATUSES`, `TASK_ACTIONS`
  - `OpsTaskTemplate.js` default-exports the model

**Why two collections rather than one with a flag:** every read of `OpsTask` is then real work with no filtering — a report cannot count definitions as outstanding jobs, and a staff screen cannot show someone a template as if it were today's job.

**Why there is no `dueAt` Date:** `dueYmd` (a `YYYY-MM-DD` string) plus `dueTime` (`"HH:mm"`) is the truth. A single UTC `Date` would need the outlet's timezone at every write, and getting that wrong shifts a task to the wrong day for the shop that owns it. Stage 2 compares `submittedAt` against these in the outlet's timezone, where the timezone is available and the comparison is the point. Same string form `OpsRun.date` already uses.

- [ ] **Step 1: Export the shared assignee pieces from `OpsProcess.js`**

In `server/src/models/OpsProcess.js`, change the two declarations to be exported. Find:

```js
const STAFF_ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'];
```

and replace with:

```js
/** Same enum as Staff.role. Assignment rides on the existing people concept so
 *  HRMS extends it later instead of colliding with a second one.
 *  Exported because OpsTask and OpsTaskTemplate assign to the same people —
 *  a second copy of this list would drift the first time a role is added. */
export const STAFF_ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'];
```

Then find:

```js
const AssigneeSchema = new Schema({
```

and replace with:

```js
export const AssigneeSchema = new Schema({
```

- [ ] **Step 2: Write the failing model tests**

Create `server/src/models/opsTaskModels.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import OpsTaskTemplate from './OpsTaskTemplate.js';
import OpsTask, { TASK_STATUSES, TASK_ACTIONS } from './OpsTask.js';

const oid = () => new mongoose.Types.ObjectId();

// Async validate(), never validateSync — validateSync skips pre('validate')
// hooks entirely, so a test written against it asserts nothing about them.

test('a template needs a restaurant, a title and a recurrence', async () => {
  await assert.rejects(() => new OpsTaskTemplate({}).validate());
  await assert.rejects(() => new OpsTaskTemplate({ restaurantId: oid(), title: 'Deep clean' }).validate());
  const ok = new OpsTaskTemplate({
    restaurantId: oid(), title: 'Deep clean the fryer',
    recurrence: { kind: 'weekly', daysOfWeek: [0] },
  });
  await ok.validate();
  assert.equal(ok.isActive, true);
  assert.equal(ok.proof, 'none');
  assert.equal(ok.assignee.kind, 'role');
});

test('a template rejects an unknown recurrence kind', async () => {
  const build = (recurrence) => new OpsTaskTemplate({ restaurantId: oid(), title: 'X', recurrence }).validate();
  await assert.doesNotReject(() => build({ kind: 'weekly', daysOfWeek: [0] }));
  await assert.rejects(() => build({ kind: 'fortnightly', daysOfWeek: [0] }));
});

test('a task needs a restaurant, a title and a due day', async () => {
  await assert.rejects(() => new OpsTask({}).validate());
  const t = new OpsTask({ restaurantId: oid(), title: 'Fix the signage', dueYmd: '2026-08-21' });
  await t.validate();
  assert.equal(t.status, 'open');
  assert.equal(t.templateId, null, 'a one-off has no template');
  assert.deepEqual(t.photoUrls, []);
  assert.deepEqual(t.history, []);
});

test('a task rejects a status outside the machine', async () => {
  const build = (status) => new OpsTask({ restaurantId: oid(), title: 'X', dueYmd: '2026-08-21', status }).validate();
  await assert.doesNotReject(() => build('flagged'));
  await assert.rejects(() => build('done'), 'ticks are the checklist word; tasks are submitted');
});

test('history events carry an actor, an action and a time', async () => {
  const t = new OpsTask({
    restaurantId: oid(), title: 'X', dueYmd: '2026-08-21',
    history: [{ actor: { kind: 'system', name: 'Schedule' }, action: 'created' }],
  });
  await t.validate();
  assert.equal(t.history[0].actor.kind, 'system');
  assert.ok(t.history[0].at instanceof Date, 'at defaults to now');
});

test('history rejects an action outside the vocabulary', async () => {
  const build = (action) => new OpsTask({
    restaurantId: oid(), title: 'X', dueYmd: '2026-08-21',
    history: [{ actor: { kind: 'staff', name: 'A' }, action }],
  }).validate();
  await assert.doesNotReject(() => build('flagged'));
  await assert.rejects(() => build('deleted'));
});

test('the enums are the ones the controllers branch on', () => {
  // Four different lengths on purpose — a fixture where two counts coincide
  // is how twenty-one earlier tests passed while asserting nothing.
  assert.deepEqual(TASK_STATUSES, ['open', 'submitted', 'accepted', 'flagged']);
  assert.equal(TASK_ACTIONS.length, 7);
  for (const a of ['created', 'assigned', 'reassigned', 'submitted', 'flagged', 'accepted', 'reopened']) {
    assert.ok(TASK_ACTIONS.includes(a), `${a} missing from TASK_ACTIONS`);
  }
});
```

- [ ] **Step 3: Run the tests to verify they fail**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/models/opsTaskModels.test.js
```

Expected: FAIL — `Cannot find module './OpsTaskTemplate.js'`.

- [ ] **Step 4: Create `server/src/models/OpsTaskTemplate.js`**

```js
import mongoose from 'mongoose';
import { RECURRENCE_KINDS } from '../services/opsRecurrence.service.js';
import { OPS_PROOFS, AssigneeSchema } from './OpsProcess.js';

const { Schema } = mongoose;

/**
 * A recurring standard: "deep clean the fryer every Sunday, photo, and I want
 * to see it."
 *
 * This is a DEFINITION, never a job. `opsTask.service.js` materialises one
 * real `OpsTask` per due date from it, and that instance carries the full
 * lifecycle. The split is the same one `OpsProcess -> OpsRun` already uses,
 * and it is what keeps every read of `OpsTask` "real work" with no filtering:
 * a report cannot count a definition as an outstanding job.
 */
const RecurrenceSchema = new Schema({
  kind: { type: String, enum: RECURRENCE_KINDS, required: true },
  daysOfWeek: { type: [Number], default: undefined },
  daysOfMonth: { type: [Number], default: undefined },
  everyNDays: { type: Number, default: undefined },
  startDate: { type: String, default: undefined },
}, { _id: false });

const OpsTaskTemplateSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
  title: { type: String, required: true, trim: true },
  details: { type: String, default: '', trim: true },
  assignee: { type: AssigneeSchema, default: () => ({ kind: 'role' }) },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },
  recurrence: { type: RecurrenceSchema, required: true },

  /** "HH:mm" in the OUTLET's local time, not UTC. Advisory in stage 1 —
   *  stage 2's on-time comparison is what reads it, where the outlet's
   *  timezone is in hand and the comparison is the point. */
  dueTime: { type: String, default: '' },

  isActive: { type: Boolean, default: true },

  /** A chain-set standard. `groupId` is set only when source === 'chain'.
   *  The template still lives in the OUTLET — deleting the group leaves it. */
  source: { type: String, enum: ['outlet', 'chain'], default: 'outlet' },
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },

  createdBy: {
    kind: { type: String, enum: ['staff', 'group'], default: 'staff' },
    userId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
  },
}, { timestamps: true });

export default mongoose.models.OpsTaskTemplate || mongoose.model('OpsTaskTemplate', OpsTaskTemplateSchema);
```

- [ ] **Step 5: Create `server/src/models/OpsTask.js`**

```js
import mongoose from 'mongoose';
import { OPS_PROOFS, AssigneeSchema } from './OpsProcess.js';

const { Schema } = mongoose;

/**
 * The four states a job can be in.
 *
 * `submitted` IS the done state — the decision taken was "flag only what is
 * wrong", so a COO who never opens the list has not thereby left twelve
 * outlets in limbo. `accepted` is an explicit thumbs-up, available and never
 * required. `flagged` is a TRANSITION back to actionable, not a terminal
 * state.
 *
 * Deliberately NOT 'done': that is the checklist's word, and using it here
 * would make a run entry and a task look interchangeable when their
 * lifecycles are not.
 */
export const TASK_STATUSES = ['open', 'submitted', 'accepted', 'flagged'];

/** The per-task timeline's vocabulary. */
export const TASK_ACTIONS = [
  'created', 'assigned', 'reassigned', 'submitted', 'flagged', 'accepted', 'reopened',
];

const ActorSchema = new Schema({
  // 'system' is the actor for a materialised recurring instance, so its
  // history opens with "created by the schedule" rather than an empty list
  // or a misleading person.
  kind: { type: String, enum: ['staff', 'group', 'system'], required: true },
  userId: { type: Schema.Types.ObjectId, default: null },
  name: { type: String, default: '' },
}, { _id: false });

/**
 * Append-only. Written INSIDE the same update as the state change, never as a
 * follow-up write — a history that can be one step behind the status is worse
 * than none, because it is the thing being trusted in a dispute.
 *
 * An array on the doc rather than a collection: it is read only with its task,
 * it is bounded (a task with forty events is already pathological), and it
 * must be written atomically with the status.
 */
const HistorySchema = new Schema({
  at: { type: Date, default: Date.now },
  actor: { type: ActorSchema, required: true },
  action: { type: String, enum: TASK_ACTIONS, required: true },
  detail: { type: String, default: '' },
}, { _id: false });

const PersonSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, default: null },
  // SNAPSHOTTED. A staff member who leaves must not erase who did the work.
  name: { type: String, default: '' },
}, { _id: false });

const OpsTaskSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },

  /** null for a one-off. Set to the template that materialised this instance. */
  templateId: { type: Schema.Types.ObjectId, ref: 'OpsTaskTemplate', default: null },

  // All four SNAPSHOTTED from the template at materialisation. Editing the
  // template must not rewrite what last month says happened — the same rule
  // OpsRun entries follow for label and category.
  title: { type: String, required: true, trim: true },
  details: { type: String, default: '', trim: true },
  assignee: { type: AssigneeSchema, default: () => ({ kind: 'role' }) },
  proof: { type: String, enum: OPS_PROOFS, default: 'none' },

  /** "YYYY-MM-DD" in the outlet's local time. Same string form as OpsRun.date.
   *  See the model's plan notes for why this is not a UTC Date. */
  dueYmd: { type: String, required: true },
  dueTime: { type: String, default: '' },

  status: { type: String, enum: TASK_STATUSES, default: 'open', index: true },

  createdBy: {
    kind: { type: String, enum: ['staff', 'group', 'system'], default: 'staff' },
    userId: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
  },

  submittedBy: { type: PersonSchema, default: () => ({}) },
  submittedAt: { type: Date, default: null },
  note: { type: String, default: '' },
  photoUrls: { type: [String], default: [] },

  reviewedBy: { type: PersonSchema, default: () => ({}) },
  reviewedAt: { type: Date, default: null },
  flagReason: { type: String, default: '' },

  history: { type: [HistorySchema], default: [] },

  source: { type: String, enum: ['outlet', 'chain'], default: 'outlet' },
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
}, { timestamps: true });

/** The staff screen's query: my outlet, this day, ordered. */
OpsTaskSchema.index({ restaurantId: 1, dueYmd: 1, status: 1 });

/**
 * ONE instance per template per due day — this is what makes materialisation
 * race-safe. The screen-open path and the reminder path both upsert; without
 * this index a race produces two copies of Sunday's fryer clean.
 *
 * Partial on `templateId: { $type: 'objectId' }` so one-off tasks (templateId
 * null) are excluded — otherwise two one-offs due the same day would collide.
 * Same trick Notification's dedupe index already uses, and for the same
 * reason: partialFilterExpression has no $ne.
 */
OpsTaskSchema.index(
  { templateId: 1, dueYmd: 1 },
  { unique: true, partialFilterExpression: { templateId: { $type: 'objectId' } } },
);

export default mongoose.models.OpsTask || mongoose.model('OpsTask', OpsTaskSchema);
```

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/models/opsTaskModels.test.js
```

Expected: PASS, 7 tests.

- [ ] **Step 7: Bite-test the status enum**

Temporarily add `'done'` to `TASK_STATUSES` in `OpsTask.js`. Re-run. The test `a task rejects a status outside the machine` must FAIL. Remove `'done'` again and confirm it passes. This proves the assertion is load-bearing rather than passing by accident.

- [ ] **Step 8: Run the whole server node-test suite to check nothing regressed**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && npm run test:node
```

Expected: PASS. The `OpsProcess.js` edit only added `export` keywords, so `opsModels.test.js` must be unaffected — if it is not, the export changed something it should not have.

- [ ] **Step 9: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/models/OpsTaskTemplate.js server/src/models/OpsTask.js server/src/models/OpsProcess.js server/src/models/opsTaskModels.test.js
git commit -m "feat(ops): OpsTaskTemplate and OpsTask, with an append-only history"
```

---

### Task 2: Materialising recurring tasks

**Files:**
- Create: `server/src/services/opsTask.service.js`
- Test: `server/src/services/opsTask.service.test.js`

**Interfaces:**
- Consumes: `appliesOn(recurrence, ymd)` from `services/opsRecurrence.service.js`; `OpsTask`, `OpsTaskTemplate` from Task 1
- Produces:
  - `export function snapshotFromTemplate(tpl, ymd)` → the plain object a new `OpsTask` is inserted with
  - `export async function materialiseTasks(restaurantId, ymd)` → `Promise<OpsTask[]>`

**The upsert shape matters.** Follow `materialiseRun` exactly: fields that appear in the **filter** must NOT be repeated in `$setOnInsert`. MongoDB applies filter equalities to the inserted document itself, and repeating them is how you get a path conflict.

- [ ] **Step 1: Write the failing service tests**

Create `server/src/services/opsTask.service.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { snapshotFromTemplate } from './opsTask.service.js';

const oid = () => new mongoose.Types.ObjectId();

// 2026-08-16 is a Sunday. 2026-08-19 is a Wednesday.
const tpl = (over = {}) => ({
  _id: oid(),
  restaurantId: oid(),
  title: 'Deep clean the fryer',
  details: 'Filter, scrub, refill',
  assignee: { kind: 'staff', staffId: oid() },
  proof: 'photo',
  dueTime: '18:00',
  recurrence: { kind: 'weekly', daysOfWeek: [0] },
  source: 'outlet',
  groupId: null,
  ...over,
});

test('the snapshot copies the content fields, not a reference to the template', () => {
  const t = tpl();
  const snap = snapshotFromTemplate(t, '2026-08-16');
  assert.equal(snap.title, 'Deep clean the fryer');
  assert.equal(snap.details, 'Filter, scrub, refill');
  assert.equal(snap.proof, 'photo');
  assert.equal(snap.dueTime, '18:00');
  assert.equal(snap.assignee.kind, 'staff');
  // Editing the template afterwards must not reach through into the task.
  t.title = 'Something else';
  assert.equal(snap.title, 'Deep clean the fryer');
});

test('the snapshot does NOT carry the filter fields', () => {
  // restaurantId, templateId and dueYmd are the upsert FILTER. Repeating them
  // in $setOnInsert is a Mongo path conflict, not a harmless duplicate.
  const snap = snapshotFromTemplate(tpl(), '2026-08-16');
  assert.equal(snap.restaurantId, undefined);
  assert.equal(snap.templateId, undefined);
  assert.equal(snap.dueYmd, undefined);
});

test('a materialised instance opens its history with the schedule as actor', () => {
  const snap = snapshotFromTemplate(tpl(), '2026-08-16');
  assert.equal(snap.status, 'open');
  assert.equal(snap.createdBy.kind, 'system');
  assert.equal(snap.history.length, 1);
  assert.equal(snap.history[0].action, 'created');
  assert.equal(snap.history[0].actor.kind, 'system');
});

test('a chain-set standard carries its group through to the instance', () => {
  const gid = oid();
  const snap = snapshotFromTemplate(tpl({ source: 'chain', groupId: gid }), '2026-08-16');
  assert.equal(snap.source, 'chain');
  assert.equal(String(snap.groupId), String(gid));
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/services/opsTask.service.test.js
```

Expected: FAIL — `Cannot find module './opsTask.service.js'`.

- [ ] **Step 3: Create `server/src/services/opsTask.service.js`**

```js
import OpsTask from '../models/OpsTask.js';
import OpsTaskTemplate from '../models/OpsTaskTemplate.js';
import { appliesOn } from './opsRecurrence.service.js';

/**
 * The document body a materialised instance is inserted with.
 *
 * Deliberately EXCLUDES restaurantId, templateId and dueYmd: those three are
 * the upsert's filter, and MongoDB applies filter equalities to the inserted
 * document already. Repeating them inside `$setOnInsert` is a path conflict,
 * not a harmless duplicate — the same reason `materialiseRun` passes only
 * `entries`.
 *
 * Everything here is a SNAPSHOT. Editing the template later must not rewrite
 * what last month says happened.
 */
export function snapshotFromTemplate(tpl, ymd) {
  const assignee = tpl.assignee?.toObject ? tpl.assignee.toObject() : { ...(tpl.assignee || { kind: 'role' }) };
  return {
    title: tpl.title,
    details: tpl.details || '',
    assignee,
    proof: tpl.proof || 'none',
    dueTime: tpl.dueTime || '',
    status: 'open',
    createdBy: { kind: 'system', userId: null, name: 'Schedule' },
    source: tpl.source || 'outlet',
    groupId: tpl.groupId || null,
    history: [{
      at: new Date(),
      actor: { kind: 'system', userId: null, name: 'Schedule' },
      action: 'created',
      detail: ymd,
    }],
  };
}

/**
 * Every active template for this outlet whose recurrence lands on `ymd`,
 * materialised into a real task.
 *
 * Lazily called — by whoever opens the Tasks screen, or by the reminder path,
 * whichever comes first. The unique partial index on {templateId, dueYmd} plus
 * this upsert is what keeps that race to one task instead of two.
 *
 * @returns {Promise<Array>} the tasks for this date, in template creation order.
 */
export async function materialiseTasks(restaurantId, ymd) {
  const templates = await OpsTaskTemplate.find({ restaurantId, isActive: true }).sort({ _id: 1 });
  const out = [];
  for (const tpl of templates) {
    if (!appliesOn(tpl.recurrence, ymd)) continue;
    const task = await OpsTask.findOneAndUpdate(
      { restaurantId, templateId: tpl._id, dueYmd: ymd },
      { $setOnInsert: snapshotFromTemplate(tpl, ymd) },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    out.push(task);
  }
  return out;
}
```

- [ ] **Step 4: Run to verify it passes**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/services/opsTask.service.test.js
```

Expected: PASS, 4 tests.

- [ ] **Step 5: Bite-test the filter-field exclusion**

Temporarily add `restaurantId: tpl.restaurantId,` to the returned object in `snapshotFromTemplate`. Re-run — `the snapshot does NOT carry the filter fields` must FAIL. Remove it and confirm PASS. That test is the only thing standing between this code and a runtime Mongo path-conflict error that would only appear the first time a recurring task materialised in production.

- [ ] **Step 6: Write the integration test that proves the race is actually safe**

The pure tests above cannot prove the one thing that matters most: that two concurrent
callers produce **one** task, not two. That needs a real Mongo, and this repo already runs
five suites against `mongodb-memory-server` — follow `deviceAuth.middleware.test.js`'s setup.

Create `server/src/services/__tests__/opsTaskMaterialise.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('materialiseTasks', () => {
  let mongod, OpsTask, OpsTaskTemplate, materialiseTasks, restaurantId;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    OpsTask = (await import('../../models/OpsTask.js')).default;
    OpsTaskTemplate = (await import('../../models/OpsTaskTemplate.js')).default;
    ({ materialiseTasks } = await import('../opsTask.service.js'));
    // The unique partial index is the whole safety mechanism — without this
    // the race test passes for the wrong reason.
    await OpsTask.syncIndexes();
    restaurantId = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  test('materialises on a due day and not on any other', async () => {
    await OpsTaskTemplate.create({
      restaurantId, title: 'Deep clean the fryer',
      recurrence: { kind: 'weekly', daysOfWeek: [0] },   // Sundays only
    });

    const sunday = await materialiseTasks(restaurantId, '2026-08-16');
    const wednesday = await materialiseTasks(restaurantId, '2026-08-19');

    // 1 template, 1 task on Sunday, 0 on Wednesday — and a THIRD date checked
    // so a fixture where every day happens to be due cannot pass.
    assert.equal(sunday.length, 1);
    assert.equal(wednesday.length, 0);
    assert.equal(await OpsTask.countDocuments({ restaurantId }), 1);
  });

  test('two concurrent callers produce one task, not two', async () => {
    const rid = new mongoose.Types.ObjectId();
    await OpsTaskTemplate.create({
      restaurantId: rid, title: 'Open the till', recurrence: { kind: 'daily' },
    });

    // The real race: the screen-open path and the reminder path at once.
    const results = await Promise.allSettled([
      materialiseTasks(rid, '2026-08-16'),
      materialiseTasks(rid, '2026-08-16'),
      materialiseTasks(rid, '2026-08-16'),
    ]);
    // Three callers, one task. Different numbers on purpose.
    assert.equal(results.length, 3);
    assert.equal(await OpsTask.countDocuments({ restaurantId: rid }), 1);
  });

  test('editing the template does not rewrite an instance already materialised', async () => {
    const rid = new mongoose.Types.ObjectId();
    const tpl = await OpsTaskTemplate.create({
      restaurantId: rid, title: 'Original title', recurrence: { kind: 'daily' },
    });
    await materialiseTasks(rid, '2026-08-16');

    tpl.title = 'Renamed later';
    await tpl.save();
    await materialiseTasks(rid, '2026-08-16');   // second pass, same day

    const task = await OpsTask.findOne({ restaurantId: rid, dueYmd: '2026-08-16' }).lean();
    assert.equal(task.title, 'Original title', 'the snapshot must survive a rename');
  });

  test('an inactive template stops producing tasks', async () => {
    const rid = new mongoose.Types.ObjectId();
    await OpsTaskTemplate.create({
      restaurantId: rid, title: 'Retired standard', recurrence: { kind: 'daily' }, isActive: false,
    });
    const out = await materialiseTasks(rid, '2026-08-16');
    assert.equal(out.length, 0);
    assert.equal(await OpsTask.countDocuments({ restaurantId: rid }), 0);
  });
});
```

- [ ] **Step 7: Run the integration test**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/services/__tests__/opsTaskMaterialise.test.js
```

Expected: PASS, 4 tests. First run downloads a Mongo binary and may take a minute.

- [ ] **Step 8: Bite-test the unique index — this is the load-bearing one**

Comment out the `OpsTaskSchema.index({ templateId: 1, dueYmd: 1 }, {...})` block in
`OpsTask.js` and re-run step 7. `two concurrent callers produce one task, not two` must
FAIL with a count of 2 or 3. Restore the index. Without this check the race test passes on a
fast machine by luck and proves nothing.

- [ ] **Step 9: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/services/opsTask.service.js server/src/services/opsTask.service.test.js server/src/services/__tests__/opsTaskMaterialise.test.js
git commit -m "feat(ops): materialise recurring tasks, race-safe, snapshotted"
```

---

### Task 3: Notifications that can reach one person

**Files:**
- Modify: `server/src/models/Notification.js` — three `type`s, one `refType`, a nullable `userId`
- Modify: `server/src/services/push.service.js` — add `sendPushToStaffUser`
- Modify: `server/src/services/notification.service.js` — accept a `userId`, route push by it, add the three ops types to `PUSH_ROLES`, filter `listNotifications`
- Test: `server/src/services/__tests__/opsNotification.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks
- Produces:
  - `push.service.js` exports `sendPushToStaffUser(restaurantId, userId, { title, body, url, tag })`
  - `createNotification(io, opts)` accepts `opts.userId` (default `null`)
  - `listNotifications({ restaurantId, status, limit, userId })` — when `userId` is given, returns docs where `userId` is null **or** matches

**The four traps this task exists to defuse** — all in code that already ships:

1. `Notification.type` is a **hard enum** of ten values. `Notification.create` with an unlisted type throws a ValidationError, and `createNotification` rethrows everything except duplicate-key — so a missed enum entry does not degrade, it **500s the assign request**.
2. `refType` is a hard enum too, with no `ops_task`. Same failure.
3. The dedupe index `{restaurantId, type, refId}` is **unique**, partial on unresolved docs. One open notification per task per type — correct here, but each transition must `resolveByRef` the previous or the second bell never rings.
4. `Notification` has **no user field**, so the bell is restaurant-wide. Ship as-is and one person's job pings twelve people, who then learn to ignore the bell — degrading the *existing* order and low-stock alerts that share it.

**Why `userId` is nullable and not required:** every existing notification keeps `null`, stays restaurant-wide, and needs no migration. A role-assigned task also writes `null` and correctly reaches the whole role.

- [ ] **Step 1: Write the failing tests**

Create `server/src/services/__tests__/opsNotification.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Notification, { NOTIFICATION_TYPES } from '../../models/Notification.js';

const oid = () => new mongoose.Types.ObjectId();

// These are the enum traps. A missing value here does not degrade — it throws
// a ValidationError out of Notification.create, which createNotification
// rethrows, which 500s the request that assigned the task.

test('the three ops task notification types validate', async () => {
  for (const type of ['ops_task_assigned', 'ops_task_submitted', 'ops_task_flagged']) {
    const doc = new Notification({ restaurantId: oid(), type, title: 'X' });
    await assert.doesNotReject(() => doc.validate(), `${type} is not in NOTIF_TYPES`);
  }
});

test('an unknown type is still rejected — the enum has not been loosened', async () => {
  const doc = new Notification({ restaurantId: oid(), type: 'ops_task_invented', title: 'X' });
  await assert.rejects(() => doc.validate());
});

test('ops_task is a valid refType', async () => {
  const doc = new Notification({
    restaurantId: oid(), type: 'ops_task_assigned', title: 'X',
    refType: 'ops_task', refId: oid(),
  });
  await assert.doesNotReject(() => doc.validate());
});

test('userId is nullable, so every existing notification stays restaurant-wide', async () => {
  const wide = new Notification({ restaurantId: oid(), type: 'low_stock', title: 'X' });
  await wide.validate();
  assert.equal(wide.userId, null, 'default must be null, not undefined or required');

  const mine = new Notification({ restaurantId: oid(), type: 'ops_task_assigned', title: 'X', userId: oid() });
  await assert.doesNotReject(() => mine.validate());
});

test('the ops types are exported in NOTIFICATION_TYPES for callers that enumerate them', () => {
  // 10 pre-existing + 3 new. Asserting the count as well as membership: a
  // fixture that only checks membership passes even if someone duplicates an
  // entry, and duplicated enum values have shipped in this repo before.
  assert.equal(NOTIFICATION_TYPES.length, 13);
  assert.equal(new Set(NOTIFICATION_TYPES).size, 13, 'no duplicates');
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/services/__tests__/opsNotification.test.js
```

Expected: FAIL — the ops types are not in the enum.

- [ ] **Step 3: Modify `server/src/models/Notification.js`**

Find:

```js
const NOTIF_TYPES = ['pwa_order', 'order_punched', 'bill_asked', 'waiter_call', 'low_stock', 'expiring_stock', 'cash_register_open', 'cash_register_close', 'marketing_lead', 'voucher_expiring'];
```

Replace with:

```js
const NOTIF_TYPES = [
  'pwa_order', 'order_punched', 'bill_asked', 'waiter_call', 'low_stock', 'expiring_stock',
  'cash_register_open', 'cash_register_close', 'marketing_lead', 'voucher_expiring',
  // Assigned tasks. This is a HARD enum: Notification.create with an unlisted
  // type throws, and createNotification rethrows everything except a duplicate
  // key — so a missing entry here 500s the request that assigned the task
  // rather than quietly skipping the bell.
  'ops_task_assigned', 'ops_task_submitted', 'ops_task_flagged',
];
```

Find:

```js
  refType: { type: String, enum: ['order', 'session', 'ingredient', 'table', null], default: null },
```

Replace with:

```js
  refType: { type: String, enum: ['order', 'session', 'ingredient', 'table', 'ops_task', null], default: null },
```

Immediately after the `restaurantId` line, add:

```js
  /**
   * The one person this notification is for, or null for the whole outlet.
   *
   * NULLABLE on purpose. Every notification that shipped before assigned tasks
   * keeps null and stays restaurant-wide, so there is no migration and no
   * behaviour change for orders, low stock or the register. A role-assigned
   * task also writes null and correctly reaches the whole role.
   *
   * Without this the bell is restaurant-wide: one person's job pings twelve
   * people, who then learn to ignore the bell — which degrades the EXISTING
   * alerts that share it, not just the new ones.
   */
  userId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
```

- [ ] **Step 4: Add `sendPushToStaffUser` to `server/src/services/push.service.js`**

Insert directly after `sendPushToStaffByRole`:

```js
/**
 * Web push to ONE person's dashboard subscriptions.
 *
 * The sibling of sendPushToStaffByRole. OwnerPushSubscription already carries
 * `userId` alongside `role`, so this needs no new model and no new client —
 * only a different filter. Same 404/410 dead-endpoint cleanup, because a
 * stale subscription that is never pruned is retried on every future send.
 */
export async function sendPushToStaffUser(restaurantId, userId, { title, body, url = '', tag = 'staff-alert' }) {
  if (!isPushConfigured() || !userId) return;
  const rid = restaurantId?.toString?.() || restaurantId;
  const subs = await OwnerPushSubscriptionModel.find({ restaurantId: rid, userId }).lean();
  if (subs.length === 0) return;
  const payload = JSON.stringify({ title, body, url, tag: `${tag}-${rid}` });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await OwnerPushSubscriptionModel.deleteOne({ _id: doc._id }).catch(() => {});
      } else {
        console.error('[push] Staff user send failed', rid, err.message);
      }
    }
  }
}
```

- [ ] **Step 5: Modify `server/src/services/notification.service.js`**

Change the import line:

```js
import { sendPushToStaffByRole, sendPushToStaffUser } from './push.service.js';
```

Add the three ops entries to `PUSH_ROLES`, after `cash_register_close`:

```js
  // The audience when a task is assigned to a ROLE rather than a person. When
  // it is assigned to a person, doc.userId is set and fireStaffPush routes to
  // them instead — these roles are the fallback, not the default.
  ops_task_assigned:  ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'],
  // Submissions and flags are review traffic: they go to the people who review.
  ops_task_submitted: ['owner', 'manager'],
  ops_task_flagged:   ['owner', 'manager'],
```

Replace `fireStaffPush` with:

```js
function fireStaffPush(doc) {
  const deepLink = doc.deepLink || '/dashboard';
  const url = deepLink.startsWith('http') ? deepLink : `${DASHBOARD_BASE_URL}${deepLink}`;
  const payload = { title: doc.title, body: doc.body || '', url, tag: doc.type };

  // A doc addressed to one person goes to that person and NOT to their role.
  // Sending both would defeat the whole point of the userId field: the twelve
  // other people would still be pinged for one person's job.
  if (doc.userId) {
    sendPushToStaffUser(String(doc.restaurantId), doc.userId, payload)
      .catch((err) => console.error('[push] createNotification user push failed', doc.type, err.message));
    return;
  }

  const roles = PUSH_ROLES[doc.type];
  if (!roles) return; // unknown type — no push
  sendPushToStaffByRole(String(doc.restaurantId), roles, payload)
    .catch((err) => console.error('[push] createNotification push failed', doc.type, err.message));
}
```

In `createNotification`, add `userId` to the created document. Find:

```js
    const doc = await Notification.create({
      restaurantId, type,
```

and replace with:

```js
    const doc = await Notification.create({
      restaurantId, type,
      userId: opts.userId || null,
```

Replace `listNotifications` with:

```js
export async function listNotifications({ restaurantId, status, limit = 50, userId = null }) {
  const q = { restaurantId };
  if (status) {
    // Explicit status filter — honour exactly what the caller requested
    q.status = status;
  } else {
    // Default: exclude resolved; return unread + read only
    q.status = { $ne: 'resolved' };
  }
  // Restaurant-wide docs (userId null) plus this person's own. Callers that
  // pass no userId keep the old behaviour and see everything — which is what
  // any existing caller expects.
  if (userId) q.$or = [{ userId: null }, { userId }];
  return Notification.find(q).sort({ createdAt: -1 }).limit(Math.min(limit, 200)).lean();
}
```

- [ ] **Step 6: Run to verify the tests pass**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/services/__tests__/opsNotification.test.js
```

Expected: PASS, 5 tests.

- [ ] **Step 7: Run the existing push test to prove nothing regressed**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && npx vitest run src/services/__tests__/notificationPush.test.js
```

Expected: PASS. `fireStaffPush` was rewritten and that file has 8 assertions against it — if any fails, the role path was broken while adding the user path.

- [ ] **Step 8: Bite-test the enum**

Remove `'ops_task_assigned'` from `NOTIF_TYPES`. Re-run step 6 — `the three ops task notification types validate` must FAIL, and the count assertion in the last test must FAIL too. Restore it. This is the exact failure that would otherwise reach a shop as a 500 on assign.

- [ ] **Step 9: Prove the per-user filter and the dedupe against a real Mongo**

The schema tests above prove `userId` exists. They do not prove the **bell** is filtered, or
that a second transition on one task actually rings — and the dedupe index is unique, so
getting that wrong means the second notification is silently swallowed. Both need a real
Mongo.

Create `server/src/services/__tests__/opsNotificationDb.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('notification visibility and dedupe', () => {
  let mongod, Notification, listNotifications, createNotification, resolveByRef, rid;
  const io = { to: () => ({ emit: () => {} }) };

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Notification = (await import('../../models/Notification.js')).default;
    ({ listNotifications, createNotification, resolveByRef } = await import('../notification.service.js'));
    // The dedupe index is what the second half of this file is about.
    await Notification.syncIndexes();
    rid = new mongoose.Types.ObjectId();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  test('a person sees the shop-wide bells plus their own, and nobody else\'s', async () => {
    const ramesh = new mongoose.Types.ObjectId();
    const priya = new mongoose.Types.ObjectId();
    await Notification.create([
      { restaurantId: rid, type: 'low_stock', title: 'Shop-wide' },
      { restaurantId: rid, type: 'ops_task_assigned', title: 'For Ramesh', userId: ramesh },
      { restaurantId: rid, type: 'ops_task_flagged', title: 'For Priya', userId: priya },
    ]);

    // 3 docs, 2 people, 1 shop-wide — three different numbers.
    const mine = await listNotifications({ restaurantId: rid, userId: ramesh });
    assert.equal(mine.length, 2);
    assert.ok(mine.every((n) => n.title !== 'For Priya'));

    // A caller that passes no userId keeps the old behaviour and sees all 3 —
    // this is what stops the change breaking existing callers.
    const all = await listNotifications({ restaurantId: rid });
    assert.equal(all.length, 3);
  });

  test('a second transition on one task rings, because the first was resolved', async () => {
    const taskRid = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();

    await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_assigned', title: 'Assigned',
      refType: 'ops_task', refId: taskId,
    });
    await resolveByRef(io, { restaurantId: taskRid, type: 'ops_task_assigned', refId: taskId });
    await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_submitted', title: 'Submitted',
      refType: 'ops_task', refId: taskId,
    });

    const open = await listNotifications({ restaurantId: taskRid });
    assert.equal(open.length, 1, 'only the submitted bell is still open');
    assert.equal(open[0].title, 'Submitted');
  });

  test('without resolving first, the dedupe index swallows the repeat', async () => {
    // The failure mode this design has to avoid, asserted directly so the
    // resolveByRef calls in the controller are known to be load-bearing
    // rather than decorative.
    const taskRid = new mongoose.Types.ObjectId();
    const taskId = new mongoose.Types.ObjectId();
    const first = await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_assigned', title: 'First',
      refType: 'ops_task', refId: taskId,
    });
    const second = await createNotification(io, {
      restaurantId: taskRid, type: 'ops_task_assigned', title: 'Second',
      refType: 'ops_task', refId: taskId,
    });
    assert.equal(String(second._id), String(first._id), 'the repeat returns the existing doc');
    assert.equal(second.title, 'First', 'and the new title never lands');
  });
});
```

- [ ] **Step 10: Run it**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/services/__tests__/opsNotificationDb.test.js
```

Expected: PASS, 3 tests.

- [ ] **Step 11: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/models/Notification.js server/src/services/push.service.js server/src/services/notification.service.js server/src/services/__tests__/opsNotification.test.js server/src/services/__tests__/opsNotificationDb.test.js
git commit -m "feat(ops): notifications that reach one person, not the whole shop"
```

---

### Task 4: Template CRUD — the recurring standard

**Files:**
- Create: `server/src/services/opsActor.service.js` — one shared name resolver
- Create: `server/src/controllers/opsTaskTemplate.controller.js`
- Modify: `server/src/routes/ops.routes.js` — four routes
- Test: `server/src/controllers/opsTaskTemplate.controller.test.js`

**Interfaces:**
- Consumes: `OpsTaskTemplate` (Task 1); `buildGate` from `routes/ops.routes.js`
- Produces:
  - `opsActor.service.js` exports `resolveActorName(req)` → `Promise<string>` and `staffActor(req)` → `Promise<{kind, userId, name}>`
  - `listTemplates`, `createTemplate`, `updateTemplate`, `deleteTemplate` — all `(req, res, next)`

**Why the actor helper is its own module:** `opsRun.controller.js` already has a private
`resolveActorName`, and Tasks 5 and 7 need the same resolution. A third and fourth copy is
how the owner-lives-on-Restaurant special case gets fixed in one place and missed in the
others.

**Routes added (all through `buildGate`, so owner/manager only):**

```
GET    /:restaurantId/ops/task-templates
POST   /:restaurantId/ops/task-templates
PATCH  /:restaurantId/ops/task-templates/:tplId
DELETE /:restaurantId/ops/task-templates/:tplId
```

`buildGate` composes `requireOwnerOrManager` → `validateObjectId` → `requireOutletMatch` → `requireOpsFlag`, in that order. Use it rather than assembling a chain by hand — the last slice's review found three separate holes that came from hand-composing.

- [ ] **Step 1: Write the failing controller tests**

Create `server/src/controllers/opsTaskTemplate.controller.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { validateTemplateBody } from './opsTaskTemplate.controller.js';

const oid = () => new mongoose.Types.ObjectId();

const good = {
  title: 'Deep clean the fryer',
  recurrence: { kind: 'weekly', daysOfWeek: [0] },
  proof: 'photo',
  assignee: { kind: 'staff', staffId: String(oid()) },
};

test('a valid template body has no problem', () => {
  assert.equal(validateTemplateBody(good), null);
});

test('a template needs a title', () => {
  assert.match(validateTemplateBody({ ...good, title: '   ' }), /title/i);
});

test('a template needs a recurrence — this is what makes it recurring at all', () => {
  assert.match(validateTemplateBody({ ...good, recurrence: undefined }), /repeat|recurrence/i);
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'fortnightly' } }), /repeat|recurrence/i);
});

test('a weekly recurrence with no days chosen is refused, not silently every day', () => {
  // appliesOn() returns false for every day in that case, so the template
  // would exist and never once produce a task. Refusing up front is the
  // difference between "you have not finished this" and a standard that
  // silently never runs.
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'weekly', daysOfWeek: [] } }), /day/i);
});

test('assigning to a person requires a staff id, assigning to a role requires a role', () => {
  assert.match(validateTemplateBody({ ...good, assignee: { kind: 'staff' } }), /who/i);
  assert.match(validateTemplateBody({ ...good, assignee: { kind: 'role' } }), /who/i);
  assert.equal(validateTemplateBody({ ...good, assignee: { kind: 'role', role: 'kitchen' } }), null);
});

test('an unknown proof kind is refused', () => {
  assert.match(validateTemplateBody({ ...good, proof: 'fingerprint' }), /proof/i);
});

test('a due time must look like a time', () => {
  assert.equal(validateTemplateBody({ ...good, dueTime: '18:00' }), null);
  assert.equal(validateTemplateBody({ ...good, dueTime: '' }), null, 'blank means no time, which is allowed');
  assert.match(validateTemplateBody({ ...good, dueTime: 'evening' }), /time/i);
  assert.match(validateTemplateBody({ ...good, dueTime: '25:00' }), /time/i);
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/controllers/opsTaskTemplate.controller.test.js
```

Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/src/services/opsActor.service.js`**

```js
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';

/**
 * The display name to snapshot for whoever is acting.
 *
 * The owner special case is the reason this is shared rather than copied: an
 * owner's JWT id is the RESTAURANT id, not a Staff id, so a plain
 * Staff.findById returns nothing and the record silently falls back to an
 * email. opsRun.controller.js already has this logic privately; Tasks 5 and 7
 * need it too, and a third copy is how one of them gets fixed and the others
 * do not.
 */
export async function resolveActorName(req) {
  const id = req.user?.id;
  if (!id) return req.user?.email || '';
  if (req.user?.role === 'owner') {
    const restaurant = await Restaurant.findById(id).select('owner.name').lean();
    return restaurant?.owner?.name || req.user?.email || '';
  }
  const staff = await Staff.findById(id).select('name').lean();
  return staff?.name || req.user?.email || '';
}

/** The actor object history events and createdBy both take. */
export async function staffActor(req) {
  return { kind: 'staff', userId: req.user?.id || null, name: await resolveActorName(req) };
}
```

- [ ] **Step 4: Create `server/src/controllers/opsTaskTemplate.controller.js`**

```js
import OpsTaskTemplate from '../models/OpsTaskTemplate.js';
import { OPS_PROOFS, STAFF_ROLES } from '../models/OpsProcess.js';
import { RECURRENCE_KINDS } from '../services/opsRecurrence.service.js';
import { staffActor } from '../services/opsActor.service.js';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Everything wrong with a submitted template, as one sentence for the owner,
 * or null when it is fine.
 *
 * Exported and pure so it is testable without Express — the same shape
 * `categoryProblem` uses in opsProcess.controller.js.
 */
export function validateTemplateBody(body = {}) {
  const title = String(body.title || '').trim();
  if (!title) return 'Give this standard a title.';

  const r = body.recurrence;
  if (!r || !RECURRENCE_KINDS.includes(r.kind)) return 'Choose how often this repeats.';
  // A weekly rule with no days, or a monthly rule with no dates, makes
  // appliesOn() false for EVERY day — the standard would exist and never once
  // produce a task. Refusing up front is the difference between "you have not
  // finished this" and a standard that silently never runs.
  if (r.kind === 'weekly' && !(r.daysOfWeek || []).length) return 'Pick at least one day of the week.';
  if (r.kind === 'monthly' && !(r.daysOfMonth || []).length) return 'Pick at least one day of the month.';
  if (r.kind === 'interval' && !(Number(r.everyNDays) > 0)) return 'Say how many days apart this repeats.';

  const a = body.assignee || {};
  if (a.kind === 'staff' && !a.staffId) return 'Choose who this is for.';
  if (a.kind === 'role' && !STAFF_ROLES.includes(a.role)) return 'Choose who this is for.';
  if (a.kind !== 'staff' && a.kind !== 'role') return 'Choose who this is for.';

  if (body.proof !== undefined && !OPS_PROOFS.includes(body.proof)) return 'Choose a valid proof kind.';

  const dueTime = String(body.dueTime || '').trim();
  if (dueTime && !TIME_RE.test(dueTime)) return 'Enter the time as HH:MM, or leave it blank.';

  return null;
}

/** The fields a caller may write. Never spread req.body into the model. */
function fieldsFrom(body) {
  return {
    title: String(body.title || '').trim(),
    details: String(body.details || '').trim(),
    assignee: body.assignee,
    proof: body.proof || 'none',
    recurrence: body.recurrence,
    dueTime: String(body.dueTime || '').trim(),
  };
}

export async function listTemplates(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const rows = await OpsTaskTemplate.find({ restaurantId }).sort({ _id: 1 }).lean();
    res.json({ templates: rows });
  } catch (err) { next(err); }
}

export async function createTemplate(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const problem = validateTemplateBody(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const doc = await OpsTaskTemplate.create({
      restaurantId,
      ...fieldsFrom(req.body),
      createdBy: await staffActor(req),
    });
    res.status(201).json({ template: doc.toObject() });
  } catch (err) { next(err); }
}

export async function updateTemplate(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const problem = validateTemplateBody(req.body);
    if (problem) return res.status(400).json({ error: problem });
    // restaurantId in the FILTER: another outlet's template must miss, not
    // match-then-fail.
    const doc = await OpsTaskTemplate.findOneAndUpdate(
      { _id: req.params.tplId, restaurantId },
      { $set: { ...fieldsFrom(req.body), isActive: req.body.isActive !== false } },
      { new: true },
    );
    if (!doc) return res.status(404).json({ error: 'Standard not found.' });
    // Already-materialised tasks are NOT rewritten. They snapshotted their
    // content on purpose — editing the standard changes what happens next
    // week, never what last week says happened.
    res.json({ template: doc.toObject() });
  } catch (err) { next(err); }
}

export async function deleteTemplate(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const doc = await OpsTaskTemplate.findOneAndDelete({ _id: req.params.tplId, restaurantId });
    if (!doc) return res.status(404).json({ error: 'Standard not found.' });
    // Tasks already materialised from it survive, with their snapshot intact.
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

- [ ] **Step 5: Add the routes to `server/src/routes/ops.routes.js`**

Add the import beside the existing controller imports:

```js
import * as taskTpl from '../controllers/opsTaskTemplate.controller.js';
```

Add these four lines directly after the existing `/ops/processes` routes:

```js
router.get('/:restaurantId/ops/task-templates', ...buildGate('restaurantId'), taskTpl.listTemplates);
router.post('/:restaurantId/ops/task-templates', ...buildGate('restaurantId'), taskTpl.createTemplate);
router.patch('/:restaurantId/ops/task-templates/:tplId', ...buildGate('restaurantId', 'tplId'), taskTpl.updateTemplate);
router.delete('/:restaurantId/ops/task-templates/:tplId', ...buildGate('restaurantId', 'tplId'), taskTpl.deleteTemplate);
```

- [ ] **Step 6: Run to verify the tests pass**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/controllers/opsTaskTemplate.controller.test.js
```

Expected: PASS, 7 tests.

- [ ] **Step 7: Run the route tests**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/routes/ops.routes.test.js
```

Expected: PASS. If that file enumerates mounted routes, add the four new ones to its expectation.

- [ ] **Step 8: Bite-test the empty-weekly guard**

Temporarily delete the `r.kind === 'weekly'` line from `validateTemplateBody`. Re-run step 6 — `a weekly recurrence with no days chosen is refused` must FAIL. Restore.

- [ ] **Step 9: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/services/opsActor.service.js server/src/controllers/opsTaskTemplate.controller.js server/src/controllers/opsTaskTemplate.controller.test.js server/src/routes/ops.routes.js
git commit -m "feat(ops): create, edit and retire a recurring standard"
```

---

### Task 5: The task lifecycle — list, create, submit, review

**Files:**
- Create: `server/src/controllers/opsTask.controller.js`
- Modify: `server/src/routes/ops.routes.js` — four routes
- Test: `server/src/controllers/opsTask.controller.test.js`

**Interfaces:**
- Consumes: `OpsTask`, `TASK_STATUSES` (Task 1); `materialiseTasks` (Task 2); `createNotification`, `resolveByRef` (Task 3)
- Produces: `listTasks`, `createTask`, `submitTask`, `reviewTask`, and the pure helpers `transitionProblem(task, action, actor)` and `historyEvent(actor, action, detail)`

**Routes:**

```
GET  /:restaurantId/ops/tasks?date=YYYY-MM-DD   buildAccessGate   (materialises, then lists)
POST /:restaurantId/ops/tasks                   buildGate         (one-off)
POST /:restaurantId/ops/tasks/:taskId/submit    buildAccessGate
POST /:restaurantId/ops/tasks/:taskId/review    buildGate         ({ action: 'accept'|'flag', reason })
```

**Who sees what:** owner and manager see every task for the date. Everyone else sees only tasks assigned to them by name, or to a role they hold. That filter is in the controller, not the query builder, so it is directly testable.

**History and status are one write.** `task.history.push(...)` and the status assignment happen before a single `task.save()`. Never a second save — a history that can be one step behind the status is worse than none.

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/opsTask.controller.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { transitionProblem, historyEvent, visibleTo } from './opsTask.controller.js';

const oid = () => new mongoose.Types.ObjectId();
const staffActor = (id) => ({ kind: 'staff', userId: id, name: 'Ramesh' });

const task = (over = {}) => ({
  _id: oid(), status: 'open', proof: 'none',
  assignee: { kind: 'role', role: 'kitchen' },
  ...over,
});

test('an open task can be submitted', () => {
  assert.equal(transitionProblem(task(), 'submit', { photoUrls: [], note: '' }), null);
});

test('a flagged task can be submitted again — flag is a transition, not an end', () => {
  assert.equal(transitionProblem(task({ status: 'flagged' }), 'submit', {}), null);
});

test('an accepted task cannot be submitted again', () => {
  assert.match(transitionProblem(task({ status: 'accepted' }), 'submit', {}), /accepted|already/i);
});

test('an open task cannot be accepted or flagged — there is nothing to review', () => {
  assert.match(transitionProblem(task(), 'accept', {}), /not been done|nothing/i);
  assert.match(transitionProblem(task(), 'flag', { reason: 'Missed a spot' }), /not been done|nothing/i);
});

test('a submitted task can be accepted, and can be flagged with a reason', () => {
  assert.equal(transitionProblem(task({ status: 'submitted' }), 'accept', {}), null);
  assert.equal(transitionProblem(task({ status: 'submitted' }), 'flag', { reason: 'Missed a spot' }), null);
});

test('flagging without a reason is refused — an unexplained flag is not actionable', () => {
  assert.match(transitionProblem(task({ status: 'submitted' }), 'flag', { reason: '  ' }), /reason/i);
});

test('a photo-proof task cannot be submitted without a photo', () => {
  const t = task({ proof: 'photo' });
  assert.match(transitionProblem(t, 'submit', { photoUrls: [] }), /photo/i);
  assert.equal(transitionProblem(t, 'submit', { photoUrls: ['https://x/y.jpg'] }), null);
});

test('a note-proof task cannot be submitted without a note', () => {
  const t = task({ proof: 'note' });
  assert.match(transitionProblem(t, 'submit', { note: '   ' }), /note/i);
  assert.equal(transitionProblem(t, 'submit', { note: 'Done, gas line checked' }), null);
});

test('a history event carries the actor, the action and a time', () => {
  const id = oid();
  const e = historyEvent(staffActor(id), 'submitted', 'with 2 photos');
  assert.equal(e.action, 'submitted');
  assert.equal(e.actor.name, 'Ramesh');
  assert.equal(String(e.actor.userId), String(id));
  assert.ok(e.at instanceof Date);
});

test('owners and managers see every task; everyone else sees only their own', () => {
  const ramesh = oid();
  const priya = oid();
  const rows = [
    task({ assignee: { kind: 'staff', staffId: ramesh } }),
    task({ assignee: { kind: 'staff', staffId: priya } }),
    task({ assignee: { kind: 'role', role: 'kitchen' } }),
  ];
  // Three tasks, two people, one role — deliberately three different numbers,
  // so a length assertion cannot pass by coincidence.
  assert.equal(visibleTo(rows, { id: oid(), role: 'manager' }).length, 3);
  assert.equal(visibleTo(rows, { id: ramesh, role: 'kitchen' }).length, 2, 'own task + their role');
  assert.equal(visibleTo(rows, { id: priya, role: 'cashier' }).length, 1, 'own task only');
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/controllers/opsTask.controller.test.js
```

Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/src/controllers/opsTask.controller.js`**

```js
import OpsTask from '../models/OpsTask.js';
import { materialiseTasks } from '../services/opsTask.service.js';
import { staffActor } from '../services/opsActor.service.js';
import { createNotification, resolveByRef } from '../services/notification.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';

/** One append-only timeline entry. Pure, so the shape is testable. */
export function historyEvent(actor, action, detail = '') {
  return { at: new Date(), actor, action, detail };
}

/**
 * Why `action` cannot be applied to `task`, as one sentence, or null.
 *
 * Pure and exported so every illegal transition is asserted individually
 * without standing up Express or Mongo.
 */
export function transitionProblem(task, action, body = {}) {
  if (action === 'submit') {
    if (task.status === 'accepted') return 'This task has already been accepted.';
    if (task.status === 'submitted') return 'This task has already been submitted.';
    const note = String(body.note || '').trim();
    const photos = Array.isArray(body.photoUrls) ? body.photoUrls.filter(Boolean) : [];
    if (task.proof === 'note' && !note) return 'This task needs a note.';
    if (task.proof === 'photo' && !photos.length) return 'This task needs a photo.';
    return null;
  }
  if (action === 'accept' || action === 'flag') {
    // Reviewing an open task is reviewing nothing. Allowing it would let a
    // COO "accept" work that was never done, which is the one thing the
    // record must never be able to say.
    if (task.status !== 'submitted') return 'This task has not been done yet, so there is nothing to review.';
    if (action === 'flag' && !String(body.reason || '').trim()) return 'Say what is wrong, so it can be fixed.';
    return null;
  }
  return 'Unknown action.';
}

/**
 * Owners and managers see everything. Everyone else sees what is theirs — by
 * name, or by a role they hold.
 *
 * A role-assigned task is visible to every holder of the role on purpose:
 * that is what "the kitchen does this" means, and hiding it from all of them
 * because it names no individual is how work goes undone.
 */
export function visibleTo(tasks, user) {
  if (user?.role === 'owner' || user?.role === 'manager') return tasks;
  const me = String(user?.id || '');
  return tasks.filter((t) => {
    const a = t.assignee || {};
    if (a.kind === 'staff') return String(a.staffId || '') === me;
    return a.role === user?.role;
  });
}

/** The audience for a task's notifications: one person, or a role. */
function audienceFor(task) {
  const a = task.assignee || {};
  return a.kind === 'staff' && a.staffId ? { userId: a.staffId } : { userId: null };
}

export async function listTasks(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const date = String(req.query.date || '').trim();
    if (date && !isValidYmd(date)) return res.status(400).json({ error: 'Bad date.' });
    const ymd = date || new Date().toISOString().slice(0, 10);

    // Lazy materialisation, same contract as Today: whoever opens the screen
    // first creates the day's instances, and the unique index keeps a race to
    // one.
    await materialiseTasks(restaurantId, ymd);

    const rows = await OpsTask.find({ restaurantId, dueYmd: ymd }).sort({ _id: 1 }).lean();
    res.json({ date: ymd, tasks: visibleTo(rows, req.user) });
  } catch (err) { next(err); }
}

export async function createTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const title = String(req.body?.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Give this task a title.' });
    const dueYmd = String(req.body?.dueYmd || '').trim();
    if (!isValidYmd(dueYmd)) return res.status(400).json({ error: 'Choose a day this is due.' });

    const actor = await staffActor(req);
    const doc = await OpsTask.create({
      restaurantId,
      title,
      details: String(req.body?.details || '').trim(),
      assignee: req.body?.assignee || { kind: 'role' },
      proof: req.body?.proof || 'none',
      dueYmd,
      dueTime: String(req.body?.dueTime || '').trim(),
      createdBy: actor,
      history: [historyEvent(actor, 'created'), historyEvent(actor, 'assigned')],
    });

    await createNotification(req.app.get('io'), {
      restaurantId,
      ...audienceFor(doc),
      type: 'ops_task_assigned',
      title: 'New task for you',
      body: doc.title,
      refType: 'ops_task',
      refId: doc._id,
      deepLink: '/ops?tab=tasks',
    });

    res.status(201).json({ task: doc.toObject() });
  } catch (err) { next(err); }
}

export async function submitTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const task = await OpsTask.findOne({ _id: req.params.taskId, restaurantId });
    if (!task) return res.status(404).json({ error: 'Task not found.' });
    if (!visibleTo([task.toObject()], req.user).length) return res.status(403).json({ error: 'This task is not yours.' });

    const problem = transitionProblem(task, 'submit', req.body);
    if (problem) return res.status(400).json({ error: problem });

    const actor = await staffActor(req);
    const photos = Array.isArray(req.body?.photoUrls) ? req.body.photoUrls.filter(Boolean) : [];

    // Status and history in ONE save. A follow-up write leaves a window in
    // which the timeline disagrees with the status, and the timeline is the
    // thing being trusted in a dispute.
    task.status = 'submitted';
    task.submittedBy = { userId: actor.userId, name: actor.name };
    task.submittedAt = new Date();
    task.note = String(req.body?.note || '').trim();
    task.photoUrls = photos;
    task.history.push(historyEvent(actor, 'submitted', photos.length ? `${photos.length} photo(s)` : ''));
    await task.save();

    const io = req.app.get('io');
    // Clear the assignment bell before raising the review bell: the dedupe
    // index is unique per {restaurantId, type, refId} on UNRESOLVED docs, so
    // an unresolved old notification silences the new one.
    await resolveByRef(io, { restaurantId, type: 'ops_task_assigned', refId: task._id });
    await createNotification(io, {
      restaurantId,
      userId: null, // review traffic goes to the reviewers, by role
      type: 'ops_task_submitted',
      title: 'Task done, ready to review',
      body: `${task.title} — ${actor.name}`,
      refType: 'ops_task',
      refId: task._id,
      deepLink: '/ops?tab=tasks',
    });

    res.json({ task: task.toObject() });
  } catch (err) { next(err); }
}

export async function reviewTask(req, res, next) {
  try {
    const restaurantId = String(req.params.restaurantId);
    const action = String(req.body?.action || '').trim();
    if (action !== 'accept' && action !== 'flag') return res.status(400).json({ error: 'Unknown action.' });

    const task = await OpsTask.findOne({ _id: req.params.taskId, restaurantId });
    if (!task) return res.status(404).json({ error: 'Task not found.' });

    const problem = transitionProblem(task, action, req.body);
    if (problem) return res.status(400).json({ error: problem });

    const actor = await staffActor(req);
    const reason = String(req.body?.reason || '').trim();

    task.status = action === 'accept' ? 'accepted' : 'flagged';
    task.reviewedBy = { userId: actor.userId, name: actor.name };
    task.reviewedAt = new Date();
    task.flagReason = action === 'flag' ? reason : '';
    task.history.push(historyEvent(actor, action === 'accept' ? 'accepted' : 'flagged', reason));
    await task.save();

    const io = req.app.get('io');
    await resolveByRef(io, { restaurantId, type: 'ops_task_submitted', refId: task._id });
    if (action === 'flag') {
      await createNotification(io, {
        restaurantId,
        ...audienceFor(task),
        type: 'ops_task_flagged',
        title: 'A task needs redoing',
        body: `${task.title} — ${reason}`,
        refType: 'ops_task',
        refId: task._id,
        deepLink: '/ops?tab=tasks',
      });
    }

    res.json({ task: task.toObject() });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Add the routes to `server/src/routes/ops.routes.js`**

Add the import:

```js
import * as task from '../controllers/opsTask.controller.js';
```

Add after the task-template routes:

```js
router.get('/:restaurantId/ops/tasks', ...buildAccessGate('restaurantId'), task.listTasks);
router.post('/:restaurantId/ops/tasks', ...buildGate('restaurantId'), task.createTask);
router.post('/:restaurantId/ops/tasks/:taskId/submit', ...buildAccessGate('restaurantId', 'taskId'), task.submitTask);
router.post('/:restaurantId/ops/tasks/:taskId/review', ...buildGate('restaurantId', 'taskId'), task.reviewTask);
```

- [ ] **Step 5: Run to verify the tests pass**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/controllers/opsTask.controller.test.js
```

Expected: PASS, 10 tests.

- [ ] **Step 6: Bite-test the review-an-open-task guard**

Temporarily change `if (task.status !== 'submitted')` to `if (false)`. Re-run — `an open task cannot be accepted or flagged` must FAIL. Restore. This is the guard that stops the record ever saying a COO accepted work nobody did.

- [ ] **Step 7: Run the whole server node-test suite**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && npm run test:node
```

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/controllers/opsTask.controller.js server/src/controllers/opsTask.controller.test.js server/src/routes/ops.routes.js
git commit -m "feat(ops): the task lifecycle — assign, submit with proof, review, flag"
```

---

### Task 6: Permissions — the assign action, and the COO's missing key

**Files:**
- Modify: `server/src/config/modules.js` — add the `assign` action to the `ops` module
- Modify: `server/src/config/groupRoles.js` — add `ops` to the COO preset's `branchPermissions`
- Test: `server/src/config/opsAssignPermission.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: no new exports — this task changes two config literals and proves both directions

**The bug being fixed:** the COO preset is `branchRole: 'custom'` with
`branchPermissions: ['orders','inventory','team','reports','aggregator']`. A custom role is a **strict allow-list**, so a COO gets 403 on every `/ops/*` route inside a branch today and cannot assign anything. One line fixes it.

**Rollout consequence to state in the commit message:** presets are **seeds copied at member creation, not links**. Changing the preset does not move existing members — any COO already created needs the tick added by hand. 9 Teas' group has four branches and zero members, so nothing is stranded yet.

- [ ] **Step 1: Write the failing tests**

Create `server/src/config/opsAssignPermission.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessPath } from './modules.js';
import { GROUP_ROLE_PRESETS } from './groupRoles.js';

const RID = '64ab00000000000000000001';

test('the assign action gates creating a task, not doing one', () => {
  const doer = ['ops', 'ops:tick'];
  const boss = ['ops', 'ops:tick', 'ops:assign'];

  // Creating is the boss's; submitting is the doer's.
  assert.equal(canAccessPath(boss, `/${RID}/ops/tasks`, 'POST'), true);
  assert.equal(canAccessPath(doer, `/${RID}/ops/tasks`, 'POST'), false);

  // Reading the list is neither — it is plain module access.
  assert.equal(canAccessPath(doer, `/${RID}/ops/tasks`, 'GET'), true);
});

test('submitting a task is not caught by the assign action', () => {
  // The regex must end at /tasks. If it matched the submit route too, a
  // cashier could never hand in their own work.
  const doer = ['ops', 'ops:tick'];
  assert.equal(canAccessPath(doer, `/${RID}/ops/tasks/64ab00000000000000000002/submit`, 'POST'), true);
});

test('a COO can reach ops inside a branch', () => {
  // Without this the COO preset is a strict allow-list that omits ops, so
  // every /ops/* route 403s and a COO cannot assign anything at all.
  assert.ok(
    GROUP_ROLE_PRESETS.coo.branchPermissions.includes('ops'),
    'ops missing from the COO preset — a COO cannot assign inside a branch',
  );
});

test('the other presets did not silently gain ops', () => {
  // Four presets checked, one expected to have it — deliberately different
  // numbers so a miscount cannot pass.
  const withOps = ['ceo', 'cfo', 'cmo', 'coo', 'rnd']
    .filter((k) => (GROUP_ROLE_PRESETS[k].branchPermissions || []).includes('ops'));
  assert.deepEqual(withOps, ['coo']);
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/config/opsAssignPermission.test.js
```

Expected: FAIL — no `assign` action, and `ops` is not in the COO preset.

- [ ] **Step 3: Add the `assign` action in `server/src/config/modules.js`**

In the `ops` module's `actions` array, after the existing `tick` entry, add:

```js
      { key: 'assign', label: 'Create and review tasks', match: [
        // Creating a task or a recurring standard, and reviewing what comes
        // back. Deliberately ends at /tasks — the submit route below it must
        // stay open to whoever the task is FOR, or a cashier could never hand
        // in their own work.
        ['POST', /^\/[^/]+\/ops\/tasks$/],
        ['POST', /^\/[^/]+\/ops\/tasks\/[^/]+\/review$/],
        ['POST', /^\/[^/]+\/ops\/task-templates$/],
        ['PATCH', /^\/[^/]+\/ops\/task-templates\/[^/]+$/],
        ['DELETE', /^\/[^/]+\/ops\/task-templates\/[^/]+$/],
      ] },
```

- [ ] **Step 4: Add `ops` to the COO preset in `server/src/config/groupRoles.js`**

Find:

```js
    branchPermissions: ['orders', 'inventory', 'team', 'reports', 'aggregator'],
```

Replace with:

```js
    // `ops` is what lets a COO assign work inside a branch and review what
    // comes back. Without it this allow-list 403s every /ops/* route, so the
    // whole assigned-tasks feature is unreachable for the one role it was
    // built for. Presets are SEEDS copied at member creation, not links —
    // adding it here does not move a COO who already exists.
    branchPermissions: ['orders', 'inventory', 'team', 'reports', 'aggregator', 'ops'],
```

- [ ] **Step 5: Run to verify the tests pass**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/config/opsAssignPermission.test.js
```

Expected: PASS, 4 tests.

- [ ] **Step 6: Run the existing permission suites**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/config/groupRoles.test.js src/config/groupModules.test.js src/config/groupModulesGovernance.test.js src/middleware/modulePermissionsCase.test.js
```

Expected: PASS. `groupRoles.test.js` asserts what a COO can reach — if it now fails, it encodes the old allow-list and its expectation needs the same one-line addition.

- [ ] **Step 7: Bite-test the submit carve-out**

Change the first `assign` regex from `/^\/[^/]+\/ops\/tasks$/` to `/^\/[^/]+\/ops\/tasks/` (dropping the `$`). Re-run step 5 — `submitting a task is not caught by the assign action` must FAIL. Restore the `$`. This proves the anchor is doing real work, and that anchor is the difference between staff being able to hand in their work and not.

- [ ] **Step 8: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/config/modules.js server/src/config/groupRoles.js server/src/config/opsAssignPermission.test.js
git commit -m "fix(chain): a COO could not reach ops inside a branch at all

The preset is branchRole 'custom', which is a strict allow-list, and it
omitted ops — so every /ops/* route 403'd for the one role assigned tasks
were built for. Presets are seeds copied at member creation, not links, so
this does not move a COO who already exists; 9 Teas' group has zero members
so nothing is stranded."
```

---

### Task 7: The chain surface — assign into a branch, see it across branches

**Files:**
- Create: `server/src/controllers/groupOperations.controller.js`
- Modify: `server/src/services/groupFanout.js` — load `flags` (see the trap below)
- Modify: `server/src/config/groupModules.js` — declare the `operations` module
- Modify: `client/src/config/groupModules.js` — the client mirror
- Modify: `server/src/routes/group.routes.js` — two routes
- Test: `server/src/controllers/groupOperations.controller.test.js`
- Test: `server/src/services/groupFanoutFlags.test.js`

**The trap that would have made this silently wrong:** `forEachBranch` hands the callback a
Restaurant loaded with `.select('name city settings gstin')` — **`flags` is not in that
list.** So `restaurant.flags?.ops` is `undefined` for every branch, and every branch reports
`notEnabled: true`. The chain screen would show a chain that is using ops as a chain that has
never turned it on, and nothing would look broken. Fix it in the fan-out, once, because
stage 2's compliance view needs exactly the same field and would hit exactly the same wall.

**Interfaces:**
- Consumes: `OpsTask` (Task 1); `forEachBranch(group, fn, opts)` from `services/groupFanout.js`
- Produces: `listGroupTasks`, `createGroupTask` — both `(req, res, next)`

**Routes:**

```
GET  /group/operations/tasks?date=YYYY-MM-DD
POST /group/operations/tasks     ({ restaurantId, title, details, assignee, proof, dueYmd, dueTime })
```

**Declare the module in the same commit as the routes.** The governance guard computes the hollow set from the **live router** and compares it against `comingSoon` in both directions — declaring a module whose route does not exist fails the build, and vice versa.

**`forEachBranch` returns one row per branch**, shaped `{ restaurantId, name, city, access, gstin, value }` or `{ ..., error }`. It never rejects — a branch that throws comes back as an `error` row, which is exactly what keeps one broken outlet from taking the whole list down. `opts.writesOnly` skips `view`-access branches, which is right for the create path and wrong for the list path.

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/groupOperations.controller.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { summariseBranchRows, branchProblem } from './groupOperations.controller.js';

test('a branch that threw is reported, not dropped, and does not poison the rest', () => {
  const rows = [
    { restaurantId: 'a', name: 'Bhayandar', value: { tasks: [{}, {}, {}] } },
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset' },
    { restaurantId: 'c', name: 'Kandivali', value: { tasks: [{}] } },
  ];
  const out = summariseBranchRows(rows);
  // 3 branches, 4 tasks, 1 failure — three different numbers on purpose.
  assert.equal(out.branches.length, 3);
  assert.equal(out.totalTasks, 4);
  assert.equal(out.branches.find((b) => b.name === 'Mira Road').error, 'connection reset');
  assert.equal(out.branches.find((b) => b.name === 'Mira Road').tasks.length, 0);
});

test('a branch without ops enabled reads as not_enabled, not as zero compliance', () => {
  const rows = [{ restaurantId: 'a', name: 'Bhayandar', value: { notEnabled: true } }];
  const out = summariseBranchRows(rows);
  assert.equal(out.branches[0].notEnabled, true);
  assert.equal(out.totalTasks, 0);
});

test('creating a chain task needs a branch and a due day', () => {
  assert.match(branchProblem({ title: 'Fix signage', dueYmd: '2026-08-21' }), /branch/i);
  assert.match(branchProblem({ restaurantId: 'a', title: '  ', dueYmd: '2026-08-21' }), /title/i);
  assert.match(branchProblem({ restaurantId: 'a', title: 'Fix signage', dueYmd: 'friday' }), /day|date/i);
  assert.equal(branchProblem({ restaurantId: 'a', title: 'Fix signage', dueYmd: '2026-08-21' }), null);
});
```

- [ ] **Step 2: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/controllers/groupOperations.controller.test.js
```

Expected: FAIL — module not found.

- [ ] **Step 3: Create `server/src/controllers/groupOperations.controller.js`**

```js
import OpsTask from '../models/OpsTask.js';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { forEachBranch } from '../services/groupFanout.js';
import { materialiseTasks } from '../services/opsTask.service.js';
import { historyEvent } from './opsTask.controller.js';
import { createNotification } from '../services/notification.service.js';
import { isValidYmd } from '../services/opsRecurrence.service.js';

/**
 * The acting member's group.
 *
 * `requireGroupContext` only CHECKS `req.user.groupId` — it sets neither
 * `req.group` nor `req.groupMember`, so both must be loaded here. This is the
 * same four-line helper group.controller.js uses; kept local rather than
 * exported from there, because importing it would drag that controller's
 * whole dependency tree into this one.
 */
async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}

/** The chain executive acting, as an actor for history and createdBy. */
async function groupActor(req) {
  const m = await GroupMember.findById(req.user?.id).select('name title').lean();
  return {
    kind: 'group',
    userId: req.user?.id || null,
    // Falls back to the title ("COO") and then the email — a blank name in a
    // history entry is the one thing the timeline must never say.
    name: m?.name || m?.title || req.user?.email || 'Head office',
  };
}

/**
 * Flatten forEachBranch's rows into one payload.
 *
 * A branch that threw keeps its row with an `error` and an empty task list —
 * dropping it would make a broken outlet look like a compliant one, which is
 * the worst possible failure for a screen whose whole job is spotting the
 * outlet that is not keeping up.
 */
export function summariseBranchRows(rows) {
  const branches = rows.map((r) => ({
    restaurantId: r.restaurantId,
    name: r.name,
    city: r.city ?? null,
    error: r.error || null,
    notEnabled: Boolean(r.value?.notEnabled),
    tasks: r.value?.tasks || [],
  }));
  return { branches, totalTasks: branches.reduce((n, b) => n + b.tasks.length, 0) };
}

/** What is wrong with a chain create request, or null. */
export function branchProblem(body = {}) {
  if (!body.restaurantId) return 'Choose which branch this is for.';
  if (!String(body.title || '').trim()) return 'Give this task a title.';
  if (!isValidYmd(String(body.dueYmd || '').trim())) return 'Choose a day this is due.';
  return null;
}

export async function listGroupTasks(req, res, next) {
  try {
    const date = String(req.query.date || '').trim();
    if (date && !isValidYmd(date)) return res.status(400).json({ error: 'Bad date.' });
    const ymd = date || new Date().toISOString().slice(0, 10);

    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const rows = await forEachBranch(group, async (restaurant) => {
      // A branch that has not turned ops on is `not_enabled`, never zero. The
      // chain-level equivalent of the never_fired mistake: without this, every
      // branch that has not adopted the feature ranks as catastrophically
      // behind rather than simply not using it.
      if (!restaurant.flags?.ops) return { notEnabled: true };
      await materialiseTasks(restaurant._id, ymd);
      const tasks = await OpsTask.find({ restaurantId: restaurant._id, dueYmd: ymd }).sort({ _id: 1 }).lean();
      return { tasks };
    });

    res.json({ date: ymd, ...summariseBranchRows(rows) });
  } catch (err) { next(err); }
}

export async function createGroupTask(req, res, next) {
  try {
    const problem = branchProblem(req.body);
    if (problem) return res.status(400).json({ error: problem });

    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const restaurantId = String(req.body.restaurantId);
    // The branch must belong to THIS group, and not be view-only. Checking the
    // id against the group's own branch list, rather than trusting the body,
    // is what stops a member of one chain writing a task into another chain's
    // outlet — req.body.restaurantId is attacker-controlled.
    const link = (group.branches || []).find((b) => String(b.restaurantId) === restaurantId);
    if (!link) return res.status(404).json({ error: 'That branch is not part of this chain.' });
    if (link.access === 'view') return res.status(403).json({ error: 'You have read-only access to that branch.' });

    const restaurant = await Restaurant.findById(restaurantId).select('flags.ops').lean();
    if (!restaurant?.flags?.ops) return res.status(400).json({ error: 'That branch does not have Operations turned on yet.' });

    const actor = await groupActor(req);
    const doc = await OpsTask.create({
      restaurantId,
      title: String(req.body.title).trim(),
      details: String(req.body.details || '').trim(),
      assignee: req.body.assignee || { kind: 'role' },
      proof: req.body.proof || 'none',
      dueYmd: String(req.body.dueYmd).trim(),
      dueTime: String(req.body.dueTime || '').trim(),
      createdBy: actor,
      // The task lives in the OUTLET. groupId records who set it, so the chain
      // can find its own again — deleting the group leaves the outlet intact.
      source: 'chain',
      groupId: group._id,
      history: [historyEvent(actor, 'created'), historyEvent(actor, 'assigned')],
    });

    const a = doc.assignee || {};
    await createNotification(req.app.get('io'), {
      restaurantId,
      userId: a.kind === 'staff' && a.staffId ? a.staffId : null,
      type: 'ops_task_assigned',
      title: 'New task from head office',
      body: doc.title,
      refType: 'ops_task',
      refId: doc._id,
      deepLink: '/ops?tab=tasks',
    });

    res.status(201).json({ task: doc.toObject() });
  } catch (err) { next(err); }
}
```

- [ ] **Step 3b: Load `flags` in `server/src/services/groupFanout.js`**

Find:

```js
  const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city settings gstin').lean();
```

Replace with:

```js
  // `flags` is in this list because every chain feature that has to know
  // whether a branch has opted into something reads it here. Without it,
  // `restaurant.flags?.ops` is undefined for EVERY branch, and a chain that
  // is using Operations reports as a chain that never turned it on — a wrong
  // answer that looks like a working screen.
  const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city settings gstin flags').lean();
```

Then create `server/src/services/groupFanoutFlags.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// A guard, not a behaviour test: forEachBranch needs a live Mongo to exercise,
// but the field list is a string in one place and the failure it causes is
// silent — every branch reads as "not enabled" and the screen looks fine.
test('forEachBranch loads the fields chain features read off a branch', () => {
  const src = readFileSync(new URL('./groupFanout.js', import.meta.url), 'utf8');
  const select = src.match(/\.select\('([^']+)'\)/)?.[1] || '';
  for (const field of ['name', 'city', 'settings', 'gstin', 'flags']) {
    assert.ok(select.split(/\s+/).includes(field), `forEachBranch no longer loads "${field}"`);
  }
});
```

- [ ] **Step 4: Declare the `operations` module in `server/src/config/groupModules.js`**

Add to `GROUP_MODULES`, after the `finance` entry:

```js
  {
    key: 'operations',
    label: 'Operations',
    hint: 'Assign work into branches and see what came back',
    segments: [{ key: 'tasks', label: 'Tasks' }],
    actions: [],
  },
```

- [ ] **Step 5: Mirror it in `client/src/config/groupModules.js`**

Add the identical entry to the client's list. Read the file first and match its exact shape — if it stores only `{ key, label, segments }`, do not invent an `actions` field it does not have.

- [ ] **Step 6: Add the routes to `server/src/routes/group.routes.js`**

Beside the other `chainGate` routes:

```js
router.get('/group/operations/tasks', ...chainGate, listGroupTasks);
router.post('/group/operations/tasks', ...chainGate, createGroupTask);
```

with the import:

```js
import { listGroupTasks, createGroupTask } from '../controllers/groupOperations.controller.js';
```

- [ ] **Step 7: Run to verify the tests pass**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/controllers/groupOperations.controller.test.js
```

Expected: PASS, 3 tests.

- [ ] **Step 8: Run the governance guard — this is the one that fails the build**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && node --test src/config/groupModulesGovernance.test.js src/config/groupModules.test.js src/config/groupModulesComingSoon.test.js
```

Expected: PASS. If it fails saying `operations` is hollow, the routes in step 6 are not mounted where the guard looks — fix the route, never the guard.

- [ ] **Step 9: Bite-test the flags fix and the cross-chain write guard**

First the flags fix: revert `groupFanout.js`'s select to `'name city settings gstin'`. Re-run
`node --test src/services/groupFanoutFlags.test.js` — it must FAIL. Restore.

Then the write guard. Temporarily change `if (!link)` to `if (false)` in `createGroupTask`.
There is no unit test for it (it needs a live group), so verify by reading: with the guard
removed, `restaurantId` comes straight from the request body and any chain member could write
a task into **any outlet on the platform**, including one belonging to a different chain.
Restore it, and say in the commit that this path is covered by `chainGate` plus this check.

- [ ] **Step 10: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/controllers/groupOperations.controller.js server/src/controllers/groupOperations.controller.test.js server/src/services/groupFanout.js server/src/services/groupFanoutFlags.test.js server/src/config/groupModules.js client/src/config/groupModules.js server/src/routes/group.routes.js
git commit -m "feat(chain): assign a task into a branch, and see them all at once

forEachBranch did not load flags, so every branch would have reported
'not using Operations' — a wrong answer that looks like a working screen.
Fixed in the fan-out, since the compliance view needs the same field."
```

---

### Task 8: The outlet screen — a Tasks tab

**Files:**
- Modify: `client/src/api/ops.js` — six calls
- Create: `client/src/components/ops/TaskList.jsx`
- Create: `client/src/components/ops/TaskComposer.jsx`
- Create: `client/src/components/ops/TaskHistory.jsx`
- Modify: `client/src/pages/owner/OpsPage.jsx` — a third tab
- Test: `client/src/components/ops/__tests__/TaskList.test.jsx`
- Test: `client/src/components/ops/__tests__/TaskHistory.test.jsx`

**Interfaces:**
- Consumes: the four outlet routes from Task 5, the four template routes from Task 4
- Produces: `listTasks(rid, date)`, `createTask(rid, body)`, `submitTask(rid, taskId, body)`, `reviewTask(rid, taskId, body)`, `listTaskTemplates(rid)`, `saveTaskTemplate(rid, body, tplId)` in `client/src/api/ops.js`

**Palette is `gray-*` / `primary-*` / `surface-*`.** Icons are inline `<svg>`, never emoji.

**Photo upload:** reuse the existing `uploadOpsPhoto` helper in `client/src/api/ops.js`. Do **not** set `Content-Type` by hand on the `FormData` post — the browser must set it so the multipart boundary is included. That exact bug shipped in the last slice, copied verbatim from a brief.

- [ ] **Step 1: Read the existing files you are extending**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
sed -n '1,80p' client/src/api/ops.js
sed -n '1,60p' client/src/pages/owner/OpsPage.jsx
sed -n '1,40p' client/src/components/ops/StaffPreview.jsx
```

Match their import style, their error handling and their Tailwind classes exactly. `StaffPreview.jsx` is the closest existing analogue to `TaskList` — it already renders a grouped, tickable list in this palette.

- [ ] **Step 2: Write the failing component tests**

Create `client/src/components/ops/__tests__/TaskList.test.jsx`:

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TaskList from '../TaskList';

const task = (over = {}) => ({
  _id: 'a1', title: 'Deep clean the fryer', details: '', status: 'open',
  proof: 'none', dueYmd: '2026-08-16', dueTime: '', assignee: { kind: 'role', role: 'kitchen' },
  photoUrls: [], history: [], ...over,
});

describe('TaskList', () => {
  it('shows a Submit control on an open task and not on an accepted one', () => {
    render(<TaskList tasks={[task(), task({ _id: 'a2', title: 'Fix signage', status: 'accepted' })]} canReview={false} onSubmit={vi.fn()} onReview={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: /submit/i })).toHaveLength(1);
  });

  it('shows the flag reason on a flagged task, because that is what tells them what to redo', () => {
    render(<TaskList tasks={[task({ status: 'flagged', flagReason: 'Missed the back panel' })]} canReview={false} onSubmit={vi.fn()} onReview={vi.fn()} />);
    expect(screen.getByText(/missed the back panel/i)).toBeInTheDocument();
  });

  it('offers review controls only to someone who can review', () => {
    const { rerender } = render(<TaskList tasks={[task({ status: 'submitted' })]} canReview={false} onSubmit={vi.fn()} onReview={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /flag/i })).not.toBeInTheDocument();
    rerender(<TaskList tasks={[task({ status: 'submitted' })]} canReview onSubmit={vi.fn()} onReview={vi.fn()} />);
    expect(screen.getByRole('button', { name: /flag/i })).toBeInTheDocument();
  });

  it('requires a photo before submit when the task asks for one', async () => {
    const onSubmit = vi.fn();
    render(<TaskList tasks={[task({ proof: 'photo' })]} canReview={false} onSubmit={onSubmit} onReview={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /submit/i }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/photo/i)).toBeInTheDocument();
  });

  it('says so plainly when there is nothing due', () => {
    render(<TaskList tasks={[]} canReview onSubmit={vi.fn()} onReview={vi.fn()} />);
    expect(screen.getByText(/nothing due/i)).toBeInTheDocument();
  });
});
```

Create `client/src/components/ops/__tests__/TaskHistory.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import TaskHistory from '../TaskHistory';

const at = (iso) => new Date(iso).toISOString();

describe('TaskHistory', () => {
  it('renders every event in order, oldest first', () => {
    render(<TaskHistory history={[
      { at: at('2026-08-16T09:00:00Z'), actor: { kind: 'system', name: 'Schedule' }, action: 'created' },
      { at: at('2026-08-16T18:30:00Z'), actor: { kind: 'staff', name: 'Ramesh' }, action: 'submitted', detail: '2 photo(s)' },
      { at: at('2026-08-17T10:00:00Z'), actor: { kind: 'group', name: 'Asha' }, action: 'flagged', detail: 'Missed the back panel' },
    ]} />);
    const items = screen.getAllByRole('listitem');
    // Three events, two people, one system actor — three different numbers.
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(/schedule/i);
    expect(items[2]).toHaveTextContent(/missed the back panel/i);
  });

  it('says the schedule created it, not a blank name', () => {
    render(<TaskHistory history={[{ at: at('2026-08-16T09:00:00Z'), actor: { kind: 'system', name: 'Schedule' }, action: 'created' }]} />);
    expect(screen.getByText(/schedule/i)).toBeInTheDocument();
  });

  it('renders nothing rather than an empty box when there is no history', () => {
    const { container } = render(<TaskHistory history={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
```

- [ ] **Step 3: Run to verify they fail**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client && npx vitest run src/components/ops/__tests__/TaskList.test.jsx src/components/ops/__tests__/TaskHistory.test.jsx
```

Expected: FAIL — components do not exist.

- [ ] **Step 4: Add the API calls to `client/src/api/ops.js`**

Append, matching the file's existing style:

```js
export const listTasks = (rid, date) =>
  axiosInstance.get(`/restaurants/${rid}/ops/tasks`, { params: date ? { date } : {} }).then((r) => r.data);

export const createTask = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/tasks`, body).then((r) => r.data);

export const submitTask = (rid, taskId, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/tasks/${taskId}/submit`, body).then((r) => r.data);

export const reviewTask = (rid, taskId, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/tasks/${taskId}/review`, body).then((r) => r.data);

export const listTaskTemplates = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/ops/task-templates`).then((r) => r.data);

export const saveTaskTemplate = (rid, body, tplId) =>
  (tplId
    ? axiosInstance.patch(`/restaurants/${rid}/ops/task-templates/${tplId}`, body)
    : axiosInstance.post(`/restaurants/${rid}/ops/task-templates`, body)
  ).then((r) => r.data);
```

- [ ] **Step 5: Build `TaskHistory.jsx`**

```jsx
const LABELS = {
  created: 'created', assigned: 'assigned', reassigned: 'reassigned',
  submitted: 'submitted', flagged: 'flagged', accepted: 'accepted', reopened: 'reopened',
};

/** The per-task timeline. Oldest first — a history reads as a story. */
export default function TaskHistory({ history = [] }) {
  if (!history.length) return null;
  return (
    <ol className="mt-3 space-y-2 border-l border-gray-200 pl-4">
      {history.map((e, i) => (
        <li key={i} className="text-xs text-gray-600">
          <span className="font-medium text-gray-800">{e.actor?.name || 'Someone'}</span>
          {' '}{LABELS[e.action] || e.action}
          {e.detail ? <span className="text-gray-500"> — {e.detail}</span> : null}
          <span className="ml-2 text-gray-400">
            {new Date(e.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
          </span>
        </li>
      ))}
    </ol>
  );
}
```

- [ ] **Step 6: Build `TaskList.jsx`**

Requirements the tests pin down, plus the house rules:
- One card per task in `surface-*` / `gray-*`, status as a small pill
- `Submit` shown only when `status` is `open` or `flagged`
- `Accept` and `Flag` shown only when `canReview` **and** `status === 'submitted'`
- A flagged task shows its `flagReason` prominently — that is what tells the person what to redo
- A `proof: 'photo'` task blocks submit until a photo is attached, with an inline message containing the word "photo"
- Empty state reads "Nothing due today."
- `<TaskHistory history={task.history} />` under each card, behind a "History" disclosure
- Inline `<svg>` for the status and camera icons — **never emoji**

- [ ] **Step 7: Build `TaskComposer.jsx`**

A form for a one-off: title, details, who (role picker or staff picker), due day, optional time, proof kind. Calls `onCreate(body)`. Same field styling as `OpsBuilder.jsx` — read it and match, including its inline hints under each field, which were added deliberately in the last slice.

- [ ] **Step 8: Add the Tasks tab to `OpsPage.jsx`**

A third tab beside Today and Build. `canReview` is `['owner','manager'].includes(user.role)`. Read the file's existing tab implementation and follow it rather than introducing a second tab mechanism.

- [ ] **Step 9: Run the component tests**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client && npx vitest run src/components/ops/__tests__/
```

Expected: PASS, including the 5 pre-existing ops component suites.

- [ ] **Step 10: Run the whole client suite**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client && npx vitest run
```

Expected: PASS. `OpsPage.test.jsx` exists and will exercise the new tab's presence — if it fails on tab count, update its expectation deliberately, not reflexively.

- [ ] **Step 11: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add client/src/api/ops.js client/src/components/ops/ client/src/pages/owner/OpsPage.jsx
git commit -m "feat(ops): a Tasks tab — submit with proof, review, and the history"
```

---

### Task 9: The chain screen

**Files:**
- Create: `client/src/pages/group/GroupOperationsPage.jsx`
- Create: `client/src/api/groupOperations.js`
- Modify: the group router and nav — find them with the command in step 1
- Test: `client/src/pages/group/__tests__/GroupOperationsPage.test.jsx`

**Interfaces:**
- Consumes: `GET`/`POST /group/operations/tasks` from Task 7
- Produces: nothing later tasks depend on — this is the last task in stage 1

**Dark-mode trap:** this repo has no `darkMode` key in the client Tailwind config, so a bare `dark:` class fires off the OS theme into a light shell. Do **not** use `dark:` variants on this page. `GroupsPage.jsx` still has 33 of them and is the bug, not the pattern.

- [ ] **Step 1: Find the group router and nav**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
grep -rn "group/finance\|GroupFinance" client/src --include="*.jsx" | grep -i "route\|nav\|layout" | head
```

Follow whatever that shows for registering a page and a nav item, gated on the `operations` module the same way the others are gated on theirs.

- [ ] **Step 2: Write the failing page test**

Create `client/src/pages/group/__tests__/GroupOperationsPage.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import GroupOperationsPage from '../GroupOperationsPage';
import * as api from '../../../api/groupOperations';

vi.mock('../../../api/groupOperations');

const payload = {
  date: '2026-08-16',
  totalTasks: 4,
  branches: [
    { restaurantId: 'a', name: 'Bhayandar', error: null, notEnabled: false, tasks: [{ _id: '1', title: 'Fryer', status: 'submitted' }, { _id: '2', title: 'Signage', status: 'open' }, { _id: '3', title: 'Fridge', status: 'accepted' }] },
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset', notEnabled: false, tasks: [] },
    { restaurantId: 'c', name: 'Kandivali', error: null, notEnabled: true, tasks: [] },
    { restaurantId: 'd', name: 'Borivali', error: null, notEnabled: false, tasks: [{ _id: '4', title: 'Deep clean', status: 'flagged' }] },
  ],
};

beforeEach(() => { api.listGroupTasks.mockResolvedValue(payload); });

describe('GroupOperationsPage', () => {
  it('lists every branch, including the one that failed and the one not using ops', async () => {
    render(<GroupOperationsPage />);
    // 4 branches, 4 tasks, 2 healthy branches, 1 failure — deliberately not
    // all the same number.
    expect(await screen.findByText('Bhayandar')).toBeInTheDocument();
    expect(screen.getByText('Mira Road')).toBeInTheDocument();
    expect(screen.getByText('Kandivali')).toBeInTheDocument();
    expect(screen.getByText('Borivali')).toBeInTheDocument();
  });

  it('says a branch could not be read, rather than showing it as having no work', async () => {
    render(<GroupOperationsPage />);
    expect(await screen.findByText(/could not be read|connection reset/i)).toBeInTheDocument();
  });

  it('says a branch is not using Operations, rather than showing it as behind', async () => {
    render(<GroupOperationsPage />);
    expect(await screen.findByText(/not using operations|not turned on/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run to verify it fails**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client && npx vitest run src/pages/group/__tests__/GroupOperationsPage.test.jsx
```

Expected: FAIL — page does not exist.

- [ ] **Step 4: Create `client/src/api/groupOperations.js`**

```js
import axiosInstance from './axios';

export const listGroupTasks = (date) =>
  axiosInstance.get('/group/operations/tasks', { params: date ? { date } : {} }).then((r) => r.data);

export const createGroupTask = (body) =>
  axiosInstance.post('/group/operations/tasks', body).then((r) => r.data);
```

Check the import path for the axios instance against a sibling in `client/src/api/` — do not assume `./axios`.

- [ ] **Step 5: Build `GroupOperationsPage.jsx`**

- A date picker, defaulting to today
- One section per branch, each showing its task count by status
- A branch with `error` says **"Could not be read"** with the message — never rendered as an empty, healthy branch
- A branch with `notEnabled` says **"Not using Operations yet"** — never rendered as zero or as behind
- A "New task" composer: branch picker → title → who → due day → proof
- Palette `gray-*` / `primary-*` / `surface-*`, inline `<svg>` icons, **no `dark:` variants**

- [ ] **Step 6: Run the page test**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client && npx vitest run src/pages/group/__tests__/GroupOperationsPage.test.jsx
```

Expected: PASS, 3 tests.

- [ ] **Step 7: Run the dark-class guard and the whole client suite**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client && npx vitest run src/pages/superadmin/__tests__/noDarkClasses.test.jsx && npm test
```

Expected: PASS. If the dark-class guard covers `pages/group/`, a stray `dark:` on the new page fails it — remove the class, never widen the guard.

- [ ] **Step 8: Full server suite, then commit**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/server && npm test
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add client/src/pages/group/ client/src/api/groupOperations.js
git commit -m "feat(chain): the Operations screen — assign into a branch, see them all"
```

---

## Done when

- A manager creates a one-off, assigns it to a named person, and only that person's bell rings.
- A recurring standard set for Sundays produces exactly one task each Sunday and none on a Wednesday, even when two things ask for it at once.
- A photo-proof task cannot be submitted without a photo, and the photo goes through the endpoint that already exists.
- A COO flags a submission with a reason, the person is told, and the task is actionable again.
- Every task carries a history that says who did what and when, written in the same breath as the status.
- A branch that throws, and a branch not using ops, both appear honestly on the chain screen instead of looking compliant.
- `npm test` passes in `server/`, and `npx vitest run` passes in `client/`.
- `flags.ops` still gates everything, and nothing is on for any outlet but Sip & Kush.
