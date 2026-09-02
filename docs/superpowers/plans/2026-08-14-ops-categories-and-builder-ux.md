# Ops Categories and Builder UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an outlet define its own checklist sections, and make the builder teach itself.

**Architecture:** `OpsProcess` gains an embedded ordered `categories[]` with slug keys generated once. `tasks[].phase` and `OpsRun.entries[].phase` become `category`, dropping both enums. Run entries additionally snapshot `categoryLabel` so history survives a rename. Today keeps merging across processes, grouping by normalised category label. The builder gains templates, plain language with inline hints, progressive disclosure and a live staff-view preview.

**Tech Stack:** Node 22 + Express 4 (ESM), Mongoose, `node:test`; React 18 + Vite + Tailwind, vitest.

## Global Constraints

- Server is ES modules — `import`/`export`, never `require`.
- Server tests: `node:test` + `node:assert/strict` + `mongodb-memory-server`, run from `server/` as `node --test <path>`. Do **not** run the server's full `npm test` — it hangs for pre-existing reasons.
- Client tests: from `client/`, `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run <path>`. There is no `test` npm script in `client/`.
- **Client baseline is not zero.** ~16 pre-existing failures exist outside ops (`menuTodaysSpecialToggle`, `staffAccessPanel`, `ordersCounterSettle`, `ordersCounterSettleLoyalty`, `ordersRowActions`, `roleMatrix`, `finderInsights/format`). Capture the failing set before you start and compare against it. Anything else red is yours.
- **No `dark:` Tailwind classes.** The app has no `darkMode` key, so `dark:` fires off the OS inside a light-only shell.
- **Icons are inline `<svg>` only, never emoji.** This client has no icon library.
- Match the palette already in `OpsPage.jsx` / `OpsBuilder.jsx` (`gray-*`, `orange-*` accents). Do not borrow from `client/src/pages/group/`.
- **Category keys are generated once and never re-derived from the label.** A rename changes `label` only.
- **Seventeen tests on this branch have turned out to assert nothing**, three of them in this builder. Every new guard is bite-tested: break the thing it names, watch that test go red, restore, report both outcomes.

---

### Task 1: Categories on the process

**Files:**
- Modify: `server/src/models/OpsProcess.js`
- Create: `server/src/services/opsCategory.service.js`
- Test: `server/src/services/opsCategory.service.test.js`

**Interfaces:**
- Produces: `DEFAULT_CATEGORIES` — `[{ key:'opening', label:'Opening', order:0 }, { key:'during', label:'During the day', order:1 }, { key:'closing', label:'Closing', order:2 }]`
- Produces: `categoryKeyFor(label, taken) -> string` — slug, de-duplicated against `taken`
- Produces: `MAX_CATEGORIES = 12`
- `OpsProcess.categories` — `[{ key, label, order }]`, `_id: false`
- `OpsProcess.tasks[].category` — String, required, replaces `phase`

- [ ] **Step 1: Write the failing test**

Create `server/src/services/opsCategory.service.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATEGORIES,
  categoryKeyFor,
  MAX_CATEGORIES,
} from './opsCategory.service.js';

test('the three defaults keep the keys the old phase enum used', () => {
  // Not cosmetic: the migration maps a task's existing `phase` value straight
  // onto its new `category`, so these keys must be exactly the old enum.
  assert.deepEqual(DEFAULT_CATEGORIES.map((c) => c.key), ['opening', 'during', 'closing']);
  assert.deepEqual(DEFAULT_CATEGORIES.map((c) => c.order), [0, 1, 2]);
});

test('a key is slugged from the label', () => {
  assert.equal(categoryKeyFor('Supplier day', []), 'supplier-day');
  assert.equal(categoryKeyFor('  Machine  ', []), 'machine');
  assert.equal(categoryKeyFor('Prep & Dispatch', []), 'prep-dispatch');
});

test('a clashing key gets a suffix rather than colliding', () => {
  assert.equal(categoryKeyFor('Opening', ['opening']), 'opening-2');
  assert.equal(categoryKeyFor('Opening', ['opening', 'opening-2']), 'opening-3');
});

test('a label with no usable characters still produces a key', () => {
  // Emoji-only or punctuation-only labels must not yield '' — an empty key
  // would make every task in that category unreachable.
  const k = categoryKeyFor('!!!', []);
  assert.ok(k.length > 0, 'empty key generated');
  assert.equal(categoryKeyFor('!!!', [k]) === k, false, 'clash not avoided');
});

test('the cap is a number the builder can show', () => {
  assert.equal(typeof MAX_CATEGORIES, 'number');
  assert.ok(MAX_CATEGORIES >= 3);
});
```

- [ ] **Step 2: Run it, expect FAIL**

From `server/`: `node --test src/services/opsCategory.service.test.js`
Expected: FAIL — cannot find `./opsCategory.service.js`.

- [ ] **Step 3: Write the service**

Create `server/src/services/opsCategory.service.js`:

```js
/**
 * Categories are the sections a checklist is grouped into. They replace the
 * old fixed `opening | during | closing` enum, which was the only thing
 * stopping an outlet describing its own day.
 *
 * A key is generated ONCE and never re-derived from the label, so renaming
 * "Closing" to "End of day" leaves every task in it pointing at the same
 * place. The three defaults deliberately keep the old enum's values as their
 * keys so the migration is a straight remap rather than a lookup.
 */

export const MAX_CATEGORIES = 12;

export const DEFAULT_CATEGORIES = [
  { key: 'opening', label: 'Opening', order: 0 },
  { key: 'during', label: 'During the day', order: 1 },
  { key: 'closing', label: 'Closing', order: 2 },
];

/** A URL-ish slug of the label, unique against `taken`. */
export function categoryKeyFor(label, taken = []) {
  const base =
    String(label ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      // A label of only punctuation or emoji slugs to '' — an empty key would
      // make every task in that category unreachable, so fall back.
      || 'section';
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}
```

- [ ] **Step 4: Run it, expect PASS**

From `server/`: `node --test src/services/opsCategory.service.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 5: Put categories on the model**

In `server/src/models/OpsProcess.js`:

- Add above `TaskSchema`:

```js
const CategorySchema = new Schema({
  key: { type: String, required: true, trim: true },
  label: { type: String, required: true, trim: true },
  order: { type: Number, default: 0 },
}, { _id: false });
```

- In `TaskSchema`, replace `phase: { type: String, enum: OPS_PHASES, required: true }` with:

```js
  /** The `key` of a category on THIS process. Validated in
   *  opsProcess.controller.js — a task pointing at a category that does not
   *  exist would vanish from the staff screen. */
  category: { type: String, required: true, trim: true },
```

- In `OpsProcessSchema`, add after `name`:

```js
  categories: { type: [CategorySchema], default: () => DEFAULT_CATEGORIES.map((c) => ({ ...c })) },
```

- Import `DEFAULT_CATEGORIES` from `../services/opsCategory.service.js`.
- **Keep `OPS_PHASES` exported** for the migration to read; mark it deprecated:

```js
/** @deprecated Superseded by per-process categories. Retained only so
 *  migrate-ops-categories.js can recognise a pre-migration task. */
export const OPS_PHASES = ['opening', 'during', 'closing'];
```

- [ ] **Step 6: Prove the default seeds**

Add to `server/src/services/opsCategory.service.test.js` — this one needs a DB, so put it in a new file `server/src/models/opsCategories.model.test.js` using the `mongodb-memory-server` setup copied from `server/src/models/opsModels.test.js`:

```js
test('a new process seeds the three defaults', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID,
    name: 'Daily operations',
    tasks: [{ label: 'Uniform check', category: 'opening', recurrence: { kind: 'daily' } }],
  });
  assert.deepEqual(p.categories.map((c) => c.key), ['opening', 'during', 'closing']);
});

test('explicit categories are not overwritten by the default', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID,
    name: 'Weekly deep clean',
    categories: [{ key: 'scrub', label: 'Scrub', order: 0 }],
    tasks: [{ label: 'Degrease hood', category: 'scrub', recurrence: { kind: 'daily' } }],
  });
  assert.deepEqual(p.categories.map((c) => c.key), ['scrub']);
});

test('a task with no category is refused', async () => {
  await assert.rejects(() => OpsProcess.create({
    restaurantId: RID, name: 'X',
    tasks: [{ label: 'Orphan', recurrence: { kind: 'daily' } }],
  }));
});
```

- [ ] **Step 7: Run both, expect PASS**

From `server/`: `node --test src/services/opsCategory.service.test.js src/models/opsCategories.model.test.js`

- [ ] **Step 8: Commit**

```bash
git add server/src/services/opsCategory.service.js server/src/services/opsCategory.service.test.js server/src/models/OpsProcess.js server/src/models/opsCategories.model.test.js
git commit -m "feat(ops): processes carry their own ordered categories"
```

---

### Task 2: Runs snapshot the category, and the migration

**Files:**
- Modify: `server/src/models/OpsRun.js`, `server/src/services/opsRun.service.js`
- Create: `server/src/scripts/migrate-ops-categories.js`
- Test: `server/src/scripts/migrateOpsCategories.test.js`, and extend `server/src/services/opsRun.service.test.js`

**Interfaces:**
- Consumes: `OpsProcess.categories`, `tasks[].category` (Task 1)
- Produces: `OpsRun.entries[].category` and `entries[].categoryLabel`

- [ ] **Step 1: Write the failing snapshot test**

Append to `server/src/services/opsRun.service.test.js`:

```js
test('an entry snapshots the category LABEL, so a rename cannot rewrite history', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID, name: 'Daily',
    categories: [{ key: 'closing', label: 'Closing', order: 0 }],
    tasks: [{ label: 'Lock up', category: 'closing', recurrence: { kind: 'daily' } }],
  });
  await materialiseRun(RID, p._id, '2026-08-14');

  p.categories[0].label = 'End of day';
  await p.save();

  const run = await OpsRun.findOne({ processId: p._id, date: '2026-08-14' });
  assert.equal(run.entries[0].categoryLabel, 'Closing', 'history was rewritten by a rename');
  assert.equal(run.entries[0].category, 'closing', 'the key must still resolve');
});

test('a category deleted after the fact leaves the record readable', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID, name: 'Daily',
    categories: [{ key: 'supplier-day', label: 'Supplier day', order: 0 }],
    tasks: [{ label: 'Check delivery', category: 'supplier-day', recurrence: { kind: 'daily' } }],
  });
  await materialiseRun(RID, p._id, '2026-08-14');
  p.categories = [{ key: 'opening', label: 'Opening', order: 0 }];
  p.tasks[0].category = 'opening';
  await p.save();

  const run = await OpsRun.findOne({ processId: p._id, date: '2026-08-14' });
  assert.equal(run.entries[0].categoryLabel, 'Supplier day');
});
```

- [ ] **Step 2: Run it, expect FAIL**

From `server/`: `node --test src/services/opsRun.service.test.js`
Expected: FAIL — `categoryLabel` is undefined.

- [ ] **Step 3: Carry the category through materialisation**

In `server/src/models/OpsRun.js`:
- Drop `OPS_PHASES` from the import.
- Replace `phase: { type: String, enum: OPS_PHASES, required: true }` with:

```js
  /** Both SNAPSHOTTED. `category` is the key so the client can group; the
   *  LABEL is copied because renaming or deleting a category must not rewrite
   *  what last month's records say happened — same rule as `label` above. */
  category: { type: String, required: true },
  categoryLabel: { type: String, required: true },
```

In `server/src/services/opsRun.service.js`, in `buildEntries`, replace `phase: t.phase` with:

```js
      category: t.category,
      // Falls back to the key so a task pointing at a category that no longer
      // exists still renders under something readable rather than crashing
      // materialisation for the whole process.
      categoryLabel:
        (process.categories || []).find((c) => c.key === t.category)?.label || t.category,
```

- [ ] **Step 4: Run it, expect PASS**

From `server/`: `node --test src/services/opsRun.service.test.js`

- [ ] **Step 5: Write the migration test**

Create `server/src/scripts/migrateOpsCategories.test.js` (DB-backed, same harness as `opsRun.service.test.js`). It must insert **pre-migration shaped** documents with the raw driver, because the new schema would reject them:

```js
test('it seeds defaults and maps every task phase onto a category', async () => {
  const pid = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsprocesses').insertOne({
    _id: pid, restaurantId: RID, name: 'Daily operations', isActive: true,
    tasks: [
      { _id: new mongoose.Types.ObjectId(), label: 'Opening photo', phase: 'opening', proof: 'photo', recurrence: { kind: 'daily' }, order: 0 },
      { _id: new mongoose.Types.ObjectId(), label: 'Lock up', phase: 'closing', proof: 'none', recurrence: { kind: 'daily' }, order: 1 },
    ],
  });

  await migrate();

  const p = await mongoose.connection.db.collection('opsprocesses').findOne({ _id: pid });
  assert.deepEqual(p.categories.map((c) => c.key), ['opening', 'during', 'closing']);
  assert.equal(p.tasks[0].category, 'opening');
  assert.equal(p.tasks[1].category, 'closing');
  assert.ok(!('phase' in p.tasks[0]), 'old phase left behind');
});

test('it backfills categoryLabel on existing runs', async () => {
  const rid2 = new mongoose.Types.ObjectId();
  await mongoose.connection.db.collection('opsruns').insertOne({
    restaurantId: RID, processId: rid2, date: '2026-08-13',
    entries: [{ taskId: new mongoose.Types.ObjectId(), label: 'Lock up', phase: 'closing', proof: 'none', status: 'done', auto: false }],
  });
  await migrate();
  const run = await mongoose.connection.db.collection('opsruns').findOne({ date: '2026-08-13' });
  assert.equal(run.entries[0].category, 'closing');
  assert.equal(run.entries[0].categoryLabel, 'Closing');
});

test('running it twice changes nothing the second time', async () => {
  // A migration that is not idempotent cannot be re-run after a partial
  // failure, which is exactly when you need to re-run it.
  await seedLegacyProcess();
  const first = await migrate();
  const second = await migrate();
  assert.ok(first.processes >= 1);
  assert.equal(second.processes, 0, 'second run touched a process again');
  assert.equal(second.runs, 0, 'second run touched a run again');
});

test('a process created after the migration is left alone', async () => {
  await migrate();
  const p = await OpsProcess.create({
    restaurantId: RID, name: 'New', tasks: [{ label: 'X', category: 'opening', recurrence: { kind: 'daily' } }],
  });
  const res = await migrate();
  assert.equal(res.processes, 0);
  const after = await OpsProcess.findById(p._id).lean();
  assert.deepEqual(after.categories.map((c) => c.key), ['opening', 'during', 'closing']);
});
```

- [ ] **Step 6: Write the migration**

Create `server/src/scripts/migrate-ops-categories.js`. Export `migrate()` so the test can call it, and run it when invoked directly. Use the raw driver throughout — Mongoose would strip the legacy `phase` before you could read it.

```js
/**
 * Pre-migration a task carried `phase: 'opening'|'during'|'closing'`. Now it
 * carries `category`, a key into its process's own `categories[]`.
 *
 * The three defaults deliberately reuse the old enum's values as their keys,
 * so this is a rename plus a seed — no value mapping table, nothing to get
 * wrong. Idempotent: a document that already has `categories` is skipped.
 *
 *   node src/scripts/migrate-ops-categories.js            # against MONGODB_URI
 *   USE_DEV_DB=1 node src/scripts/migrate-ops-categories.js
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { DEFAULT_CATEGORIES } from '../services/opsCategory.service.js';

const LABEL_FOR = Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.key, c.label]));

export async function migrate() {
  const db = mongoose.connection.db;
  let processes = 0;
  let runs = 0;

  for await (const p of db.collection('opsprocesses').find({ categories: { $exists: false } })) {
    const tasks = (p.tasks || []).map(({ phase, ...rest }) => ({
      ...rest,
      category: LABEL_FOR[phase] ? phase : 'during',
    }));
    await db.collection('opsprocesses').updateOne(
      { _id: p._id },
      { $set: { categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })), tasks } },
    );
    processes += 1;
  }

  for await (const r of db.collection('opsruns').find({ 'entries.categoryLabel': { $exists: false } })) {
    const entries = (r.entries || []).map(({ phase, ...rest }) => {
      const key = LABEL_FOR[phase] ? phase : rest.category || 'during';
      return { ...rest, category: key, categoryLabel: rest.categoryLabel || LABEL_FOR[key] || key };
    });
    await db.collection('opsruns').updateOne({ _id: r._id }, { $set: { entries } });
    runs += 1;
  }

  return { processes, runs };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.USE_DEV_DB === '1' ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  await mongoose.connect(uri);
  console.log(`db: ${mongoose.connection.name}`);
  const res = await migrate();
  console.log(`migrated ${res.processes} process(es), ${res.runs} run(s)`);
  await mongoose.disconnect();
}
```

- [ ] **Step 7: Run the migration tests**

From `server/`: `node --test src/scripts/migrateOpsCategories.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 8: Bite-test idempotency**

Change the process filter from `{ categories: { $exists: false } }` to `{}`. The
"running it twice changes nothing" test MUST fail. Restore and confirm green. Report both.

- [ ] **Step 9: Run the whole ops server suite**

```bash
node --test src/services/opsRecurrence.service.test.js src/models/opsModels.test.js \
  src/models/opsCategories.model.test.js src/services/opsRun.service.test.js \
  src/services/opsAutoSatisfy.service.test.js src/controllers/opsProcess.controller.test.js \
  src/controllers/opsRun.controller.test.js src/scripts/migrateOpsCategories.test.js
```

Every `phase` reference in those tests must become `category`. Expected: all PASS.

- [ ] **Step 10: Commit**

```bash
git add server/src/models/OpsRun.js server/src/services/opsRun.service.js server/src/scripts/migrate-ops-categories.js server/src/scripts/migrateOpsCategories.test.js server/src/services/opsRun.service.test.js
git commit -m "feat(ops): runs snapshot the category label, with a migration off the phase enum"
```

---

### Task 3: The controller keeps categories and tasks consistent

**Files:**
- Modify: `server/src/controllers/opsProcess.controller.js`, `server/src/controllers/opsRun.controller.js`
- Test: extend `server/src/controllers/opsProcess.controller.test.js`

**Interfaces:**
- `createProcess` / `updateProcess` accept `categories` alongside `tasks`, replaced wholesale.
- `getToday` projects `category` and `categoryLabel` on each entry.

- [ ] **Step 1: Write the failing tests**

Append to `server/src/controllers/opsProcess.controller.test.js`:

```js
test('a task pointing at a category that does not exist is refused', async () => {
  // THE landmine of this task. Categories are replaced wholesale, so a builder
  // that drops a key while keeping the task that uses it would silently make
  // that task vanish from the staff screen. Refusing at the door makes the bad
  // state unrepresentable rather than merely unlikely.
  const res = await call(updateProcess, {
    params: { restaurantId: RID, pid: PID },
    user: { restaurantId: RID, role: 'owner' },
    body: {
      categories: [{ key: 'opening', label: 'Opening', order: 0 }],
      tasks: [{ label: 'Lock up', category: 'closing', recurrence: { kind: 'daily' } }],
    },
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /closing/);
});

test('deleting a category that still holds tasks is refused, with the count', async () => {
  const res = await call(updateProcess, {
    params: { restaurantId: RID, pid: PID },
    user: { restaurantId: RID, role: 'owner' },
    body: { categories: [{ key: 'opening', label: 'Opening', order: 0 }] },
  });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /2 tasks/);
});

test('an empty category can be deleted', async () => { /* … 200 … */ });

test('duplicate category keys are refused', async () => {
  const res = await call(updateProcess, { /* two categories both key 'opening' */ });
  assert.equal(res.statusCode, 400);
});

test('more than MAX_CATEGORIES is refused', async () => { /* 13 categories → 400 */ });

test('renaming a category leaves every task in it pointing at it', async () => {
  // Keys are generated once and never re-derived from the label.
  const res = await call(updateProcess, {
    params: { restaurantId: RID, pid: PID },
    user: { restaurantId: RID, role: 'owner' },
    body: { categories: [{ key: 'opening', label: 'Doors open', order: 0 }, /* … */] },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.process.tasks.every((t) => t.category), true);
});
```

- [ ] **Step 2: Run, expect FAIL**

From `server/`: `node --test src/controllers/opsProcess.controller.test.js`

- [ ] **Step 3: Validate in the controller**

Add to `server/src/controllers/opsProcess.controller.js`, and call it from both
`createProcess` and `updateProcess` **after** assigning categories and tasks, before
`doc.validate()`:

```js
/**
 * Every task must point at a category this process actually has.
 *
 * Categories and tasks are both replaced wholesale, so the builder can send a
 * category list that no longer contains a key some task still uses. Left
 * alone, that task would disappear from the staff screen with no error
 * anywhere — the silent-data-loss failure this feature has hit twice already.
 * Refusing here makes it unrepresentable.
 */
function categoryProblem(doc) {
  const cats = doc.categories || [];
  if (cats.length === 0) return 'A process needs at least one section.';
  if (cats.length > MAX_CATEGORIES) return `A process can have at most ${MAX_CATEGORIES} sections.`;

  const keys = cats.map((c) => c.key);
  if (new Set(keys).size !== keys.length) return 'Two sections cannot share a key.';

  const known = new Set(keys);
  const orphaned = new Map();
  for (const t of doc.tasks || []) {
    if (!known.has(t.category)) orphaned.set(t.category, (orphaned.get(t.category) || 0) + 1);
  }
  if (orphaned.size) {
    const [key, count] = [...orphaned.entries()][0];
    return `${count} task${count === 1 ? '' : 's'} ${count === 1 ? 'is' : 'are'} in the "${key}" section. Move them before deleting it.`;
  }
  return null;
}
```

Wire it: `const problem = categoryProblem(doc); if (problem) return res.status(400).json({ error: problem });`

- [ ] **Step 4: Project the category on Today**

In `server/src/controllers/opsRun.controller.js`, in `getToday`'s entry projection,
replace `phase: e.phase` with `category: e.category, categoryLabel: e.categoryLabel || e.category,`.

- [ ] **Step 5: Run, expect PASS**

From `server/`: `node --test src/controllers/opsProcess.controller.test.js src/controllers/opsRun.controller.test.js`

- [ ] **Step 6: Bite-test the orphan guard**

Delete the `orphaned` block from `categoryProblem`. "a task pointing at a category that
does not exist is refused" MUST fail. Restore, confirm green, report both.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/opsProcess.controller.js server/src/controllers/opsRun.controller.js server/src/controllers/opsProcess.controller.test.js
git commit -m "fix(ops): a task can never point at a section its process does not have"
```

---

### Task 4: Today groups by category label across processes

**Files:**
- Modify: `client/src/pages/owner/OpsPage.jsx`
- Test: extend `client/src/pages/owner/__tests__/OpsPage.test.jsx`

**Interfaces:** consumes `entries[].category` and `entries[].categoryLabel` from Task 3.

- [ ] **Step 1: Write the failing tests**

```jsx
it('merges two processes that use the same section name', async () => {
  getOpsToday.mockResolvedValue({ date: '2026-08-14', runs: [
    { id: 'r1', processId: 'p1', processName: 'Daily', entries: [entry({ taskId: 't1', label: 'Machine flush', category: 'opening', categoryLabel: 'Opening' })] },
    { id: 'r2', processId: 'p2', processName: 'Weekly', entries: [entry({ taskId: 't2', label: 'Degrease hood', category: 'opening-2', categoryLabel: 'Opening' })] },
  ] });
  render(<OpsPage />);
  const headings = await screen.findAllByRole('heading', { level: 2 });
  expect(headings.filter((h) => /^Opening$/.test(h.textContent))).toHaveLength(1);
  expect(screen.getByText('Machine flush')).toBeInTheDocument();
  expect(screen.getByText('Degrease hood')).toBeInTheDocument();
});

it('merges labels differing only in case or trailing space', async () => { /* 'Opening' + 'opening ' → one section */ });

it('keeps a section no other process has', async () => { /* 'Supplier day' gets its own heading */ });

it('orders sections by first use, then position within that process', async () => {
  // Two processes, second introduces a section the first does not have —
  // it must appear after the first process's sections, not interleaved.
});
```

- [ ] **Step 2: Run, expect FAIL**

From `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/owner/__tests__/OpsPage.test.jsx`

- [ ] **Step 3: Replace the phase grouping**

In `OpsPage.jsx`, replace `PHASE_ORDER` / `PHASE_LABEL` and the `phases` memo with:

```jsx
/** Trim and case-fold, so "Opening" and "opening " are one section rather than
 *  two. Same rule chainOfferResolver.normalizeName uses for dish names. */
const normalizeCategory = (s) => String(s ?? '').trim().toLowerCase();

const sections = useMemo(() => {
  // Insertion order IS the display order: runs arrive in process creation
  // order and entries in category order within each, so the first process to
  // use a name fixes where that section sits. A Map preserves that for free.
  const byLabel = new Map();
  for (const e of taggedEntries) {
    const norm = normalizeCategory(e.categoryLabel || e.category);
    if (!byLabel.has(norm)) byLabel.set(norm, { label: e.categoryLabel || e.category, entries: [] });
    byLabel.get(norm).entries.push(e);
  }
  return [...byLabel.values()];
}, [taggedEntries]);
```

Render `sections` instead of `phases`, keying on the normalised label and using
`section.label` as the heading. Keep the `data-testid` pattern.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Bite-test the merge**

Change `normalizeCategory` to `(s) => String(s)` (no trim/fold). The case/space test MUST
fail. Then make it group by `e.category` (the key) instead of the label — the "merges two
processes" test MUST fail. Restore after each, confirm green, report all outcomes.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/OpsPage.jsx client/src/pages/owner/__tests__/OpsPage.test.jsx
git commit -m "feat(ops): Today groups by section name across processes"
```

---

### Task 5: Managing categories in the builder

**Files:**
- Create: `client/src/components/ops/CategoryEditor.jsx`
- Modify: `client/src/components/ops/OpsBuilder.jsx`
- Test: `client/src/components/ops/__tests__/CategoryEditor.test.jsx`

**Interfaces:**
- Produces: `<CategoryEditor value={categories} onChange={fn} taskCounts={{key: n}} />`

- [ ] **Step 1: Write the failing test**

Cover: renders each category with its label; *Add section* appends one with a generated
key; renaming emits the whole list with the key **unchanged**; reordering emits new
`order` values; deleting an empty one emits without it; **deleting one with tasks is
refused in the UI with the count**, matching the server's refusal; the Add control
disappears at `MAX_CATEGORIES`.

Mirror `categoryKeyFor` on the client in `client/src/config/opsCategories.js` and add a
drift guard against the server copy, following the pattern in
`client/src/config/__tests__/groupModules.test.js`.

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Build it**

`CategoryEditor.jsx` — a compact list above the task list. Each row: drag handle
(inline `<svg>`), label input, up/down buttons (keyboard-reachable, unlike drag alone),
delete button with accessible name `Delete <label> section`. Below: *Add section*.

Deleting a category with tasks shows the same message the server sends — the UI explains,
the server enforces; neither is trusted alone.

- [ ] **Step 4: Wire into `OpsBuilder`**

Categories ride in the same save payload as tasks (both replaced wholesale). The task
row's **Section** select is populated from **this process's** categories.

**Round-trip `key` on every category, exactly as `_id` is round-tripped on tasks.** A
dropped key is the same silent-data-loss bug one level up — and Task 3's server guard now
refuses it, so the failure is a visible 400 rather than a vanished task.

- [ ] **Step 5: Run every ops client test**

- [ ] **Step 6: Bite-test the key round-trip**

Strip `key` from the outgoing categories. Saving MUST fail visibly (the server's 400
surfaces in the UI). Restore, confirm green, report both.

- [ ] **Step 7: Commit**

```bash
git commit -m "feat(ops): outlets name their own checklist sections"
```

---

### Task 6: Plain language, inline hints, progressive disclosure

**Files:**
- Modify: `client/src/components/ops/OpsBuilder.jsx`
- Test: extend `client/src/components/ops/__tests__/OpsBuilder.test.jsx`

- [ ] **Step 1: Write the failing tests**

```jsx
it('a plain daily task starts collapsed', async () => {
  // label + section only; proof/signal/recurrence behind More options.
  expect(screen.queryByLabelText(/what staff must attach/i)).toBeNull();
});

it('a task that already needs a photo starts expanded', async () => {
  // Otherwise the requirement is invisible behind a collapsed control, which
  // is worse than the crowding the collapse fixes.
  expect(await screen.findByLabelText(/what staff must attach/i)).toBeInTheDocument();
});

it('a task fed by a system signal starts expanded', async () => { /* … */ });

it('explains each field without being asked', async () => {
  expect(screen.getByText(/where this sits in the day/i)).toBeInTheDocument();
  expect(screen.getByText(/RestroBomb already sees this happen/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Relabel and add hints**

| Field | Label | Hint |
|---|---|---|
| label | Task | What staff will see on their phone |
| category | **Section** | Where this sits in the day |
| assignee | Assigned to | Anyone with this role can tick it — the record shows who did |
| proof | **What staff must attach** | Nothing, a short note, or a photo |
| autoSource | **Tick itself when…** | RestroBomb already sees this happen, so nobody re-declares it |
| recurrence | Repeats | Which days this appears. Every day unless you narrow it |

Hints: `text-[11px] text-gray-500 mt-1`, always rendered. Associate each with its control
via `aria-describedby` so a screen reader gets them too.

- [ ] **Step 4: Progressive disclosure**

Collapsed shows Task + Section. *More options* (a `<button aria-expanded>`) reveals the
rest. Initial state expanded when the task has `proof !== 'none'`, an `autoSource`, a
non-`daily` recurrence, or an explicit assignee.

- [ ] **Step 5: Run, expect PASS**

- [ ] **Step 6: Bite-test the expand rule**

Make the initial state unconditionally collapsed. The "already needs a photo" and "fed by
a system signal" tests MUST fail. Restore, report both.

- [ ] **Step 7: Commit**

```bash
git commit -m "feat(ops): the builder says what its own fields mean"
```

---

### Task 7: Templates

**Files:**
- Create: `client/src/config/opsTemplates.js`, `client/src/components/ops/TemplatePicker.jsx`
- Modify: `client/src/components/ops/OpsBuilder.jsx`
- Test: `client/src/config/__tests__/opsTemplates.test.js`, `client/src/components/ops/__tests__/TemplatePicker.test.jsx`

- [ ] **Step 1: Write the failing config test**

```js
import { appliesOn } from '../../../../server/src/services/opsRecurrence.service.js';

test.each(OPS_TEMPLATES)('every task in "$name" can actually fire', (tpl) => {
  // A template shipping an unfireable recurrence would be the worst possible
  // first impression — the owner's first checklist would silently never appear.
  const dates = ['2026-08-14', '2026-08-15', '2026-09-01', '2026-02-28', '2026-12-31'];
  for (const t of tpl.tasks) {
    expect(dates.some((d) => appliesOn(t.recurrence, d))).toBe(true);
  }
});

test.each(OPS_TEMPLATES)('every task in "$name" points at one of its own sections', (tpl) => {
  const keys = new Set(tpl.categories.map((c) => c.key));
  for (const t of tpl.tasks) expect(keys.has(t.category)).toBe(true);
});

test('the full-day template wires the four reachable signals', () => {
  const full = OPS_TEMPLATES.find((t) => t.id === 'full-day');
  const sources = full.tasks.map((t) => t.autoSource).filter(Boolean).sort();
  expect(sources).toEqual(['day_closed', 'expense_recorded', 'stock_submitted', 'waste_logged']);
});
```

- [ ] **Step 2: Write the templates**

`client/src/config/opsTemplates.js` — three entries (`cafe-daily`, `closing-routine`,
`full-day`), each `{ id, name, blurb, categories, tasks }`, with the task lists from the
spec. Wire `autoSource` on stock check, wastage entry, expenses sent and day tally in
`full-day`. **Do not set `aggregator_live` on anything** — it is unreachable without the
`aggregatorSync` plan feature, so a template would ship a task that can never tick.

- [ ] **Step 3: Build the picker**

Shown when a process has no tasks, and from *New process*: three cards with name, blurb
and a task count, plus *Start empty*. Choosing one fills the builder **unsaved**, so the
owner edits before committing.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Bite-test the fireability guard**

Change one template task's recurrence to `{ kind: 'weekly', daysOfWeek: [] }`. The
"can actually fire" test MUST fail. Restore, report both.

- [ ] **Step 6: Commit**

```bash
git commit -m "feat(ops): start from a template instead of a blank row"
```

---

### Task 8: The live staff-view preview

**Files:**
- Create: `client/src/components/ops/StaffPreview.jsx`
- Modify: `client/src/components/ops/OpsBuilder.jsx`
- Test: `client/src/components/ops/__tests__/StaffPreview.test.jsx`

- [ ] **Step 1: Write the failing test**

Cover: renders one section per category **in order**; a task with `proof: 'photo'` shows a
photo badge; a task with an `autoSource` shows it is ticked by the system **and no tick
control**; a task whose recurrence excludes today is **not** shown (the preview is
today's view, not the whole process); the multi-process note appears only when another
process is active; an empty process shows a placeholder rather than an empty frame.

- [ ] **Step 2: Run, expect FAIL**

- [ ] **Step 3: Build it**

A phone-shaped panel (`max-w-xs`, rounded, bordered) beside the builder on `lg:`, stacked
below on mobile. It **reuses the real grouping rule** from Task 4 — import the shared
helper rather than re-implementing it, or the preview will drift from the screen it claims
to predict. Reuse `appliesOn` for the today filter.

- [ ] **Step 4: Run, expect PASS**

- [ ] **Step 5: Bite-test the auto rule**

Render the tick control unconditionally. The "no tick control" test MUST fail. Restore.

- [ ] **Step 6: Commit**

```bash
git commit -m "feat(ops): show what staff will actually see while you build it"
```

---

## Final verification

- [ ] Server, from `server/`:

```bash
node --test src/services/opsRecurrence.service.test.js src/services/opsCategory.service.test.js \
  src/models/opsModels.test.js src/models/opsCategories.model.test.js \
  src/services/opsRun.service.test.js src/services/opsAutoSatisfy.service.test.js \
  src/controllers/opsProcess.controller.test.js src/controllers/opsRun.controller.test.js \
  src/scripts/migrateOpsCategories.test.js
```

- [ ] Client, from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/ops src/pages/owner/__tests__ src/config` — compare against the baseline captured before Task 1.
- [ ] `grep -rn "dark:" client/src/components/ops/ client/src/pages/owner/OpsPage.jsx` returns nothing.
- [ ] No `phase` left in ops code: `grep -rn "phase" server/src/models/OpsRun.js server/src/services/opsRun.service.js client/src/components/ops/ client/src/pages/owner/OpsPage.jsx` — only the deprecated `OPS_PHASES` export and the migration should match.
- [ ] App links: `node -e "import('./src/app.js').then(()=>console.log('LINK_OK'))"` from `server/`.
- [ ] Run the migration against the dev DB and confirm Sip & Kush's existing process survives:
      `USE_DEV_DB=1 node src/scripts/migrate-ops-categories.js`
