# Chain Finance Targets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chain CFO sets a target on a P&L metric, and the chain Finance screen states whether each branch met it.

**Architecture:** A new `ChainTarget` collection holds one row per (group, metric, scope, branch), with the active `value` and any open `pending` proposal on the same document. A shared metric registry defines each metric's kind (money/ratio) and direction (min/max). Pure resolution functions in a service turn stored targets into per-branch and chain-total verdicts, which `buildPnlData` attaches to the existing P&L response. An executive holding the `finance` module writes proposals; only the chain owner approves them.

**Tech Stack:** Node 22 + Express 4 (ESM) + Mongoose; `node:test` + `node:assert/strict` server-side; React 18 + Vite + Tailwind + Zustand; vitest + @testing-library/react client-side.

**Spec:** `docs/superpowers/specs/2026-08-11-chain-finance-targets-design.md`

## Global Constraints

- **ESM everywhere on the server** — `import`/`export`, never `require`. `server/package.json` is `"type": "module"`.
- **Money targets are stored PER-DAY. Ratio targets are stored as a percentage.** Never store a period unit beside the value.
- **`direction` is a property of the metric, never user-configurable.** `min` = higher is better, `max` = lower is better.
- **A chain-scope target is a per-branch DEFAULT, not a chain aggregate.** Resolution order per branch: branch override → chain default → no target.
- **Target approval is owner-only and must NOT reuse `finance:approve`.** The CFO holds that permission and would approve their own changes. Use `requireChainOwner` plus an `OWNER_ONLY` path entry.
- **Conditional updates, never read-then-save**, for any state transition (`actGroupApproval` in `groupFinance.controller.js:173` is the reference).
- **No `dark:` Tailwind classes in any new client UI.** `client/tailwind.config.js` sets no `darkMode` key, so `dark:` fires from the visitor's OS while both console shells are hard light.
- **Real inline `<svg>` icons, never emoji.** Surfaces `gray-*`, accent `primary-*`, matching `GroupLayout`.
- **State is never carried by colour alone** — always an icon or a label too.
- **Bite-test every new guard:** after a guard's test passes, revert the guard's line, confirm the test goes red, restore it. Five guards on this branch turned out to assert nothing.
- **Run server tests from `server/`:** `node --test src/<path>.test.js`. Do NOT pipe the output to `tail`/`head` — it makes a passing run look like a hang.
- **Run client tests under nvm Node 22 x64:** `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run <path>` from `client/`. There is no `test` npm script.
- Working directory for all paths: `/Users/dashdub/Documents/SaaS/Chain-Product`, branch `chain-product`.

---

## File Structure

**Server — create:**
- `src/config/financeMetrics.js` — the metric registry: key, label, kind, direction. No imports, so the client test can load it directly.
- `src/models/ChainTarget.js` — the collection.
- `src/services/chainTarget.service.js` — pure functions: day counting, resolution, per-row verdicts, chain-total verdicts. No DB access, so it is unit-testable without mongodb-memory-server.
- `src/controllers/groupTarget.controller.js` — the four HTTP handlers.

**Server — modify:**
- `src/controllers/groupFinance.controller.js` — extract the branch-row mapper, widen it, join targets onto the P&L.
- `src/models/ChainAuditLog.js` — five new actions, one new target type.
- `src/config/groupModules.js` — a `targets` segment under `finance`; an `OWNER_ONLY` entry for the id-bearing target paths.
- `src/routes/group.routes.js` — mount four routes; add `tid` to `validateObjectId`.

**Client — create:**
- `src/config/financeMetrics.js` — mirror of the server registry.
- `src/config/__tests__/financeMetrics.test.js` — drift guard against the server file.
- `src/components/group/finance/TargetsTab.jsx` — the editor: the chain default per metric (Task 8), plus the per-branch override disclosure (Task 9).

**Client — modify:**
- `src/api/group.js` — four API functions.
- `src/components/group/finance/PnlTab.jsx` — target annotation on the tables.
- `src/pages/group/GroupFinance.jsx` — register the Targets tab.

---

### Task 1: Widen the P&L branch projection

The chain P&L accumulates `labour` and `operating` into the chain total but drops them from each branch row, and computes `grossMarginPct` only on the total. Three of the nine targetable metrics therefore have no per-branch actual. Extract the row mapper into an exported pure function and widen it.

**Files:**
- Modify: `server/src/controllers/groupFinance.controller.js:19-41`
- Test: `server/src/controllers/pnlBranchRow.test.js` (create)

**Interfaces:**
- Produces: `branchPnlRow(row, current) -> object` exported from `groupFinance.controller.js`. `row` is a `forEachBranch` result (`{ restaurantId, name, access, error? }`), `current` is the `.current` block of a `buildPnlReport` result (or `undefined`). Returns a branch row carrying `restaurantId, name, access, live, revenue, cogs, grossProfit, labour, operating, netProfit, grossMarginPct, netMarginPct, foodCostPct`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/pnlBranchRow.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { branchPnlRow } from './groupFinance.controller.js';

const CURRENT = { netSales: 100000, cogs: 30000, grossProfit: 70000, labour: 20000, operating: 10000, netProfit: 40000 };
const ROW = { restaurantId: 'r1', name: 'Andheri', access: 'full' };

test('branchPnlRow carries every line the chain total accumulates', () => {
  const out = branchPnlRow(ROW, CURRENT);
  assert.equal(out.revenue, 100000);
  assert.equal(out.cogs, 30000);
  assert.equal(out.grossProfit, 70000);
  assert.equal(out.labour, 20000);
  assert.equal(out.operating, 10000);
  assert.equal(out.netProfit, 40000);
});

test('branchPnlRow computes all three ratios against revenue', () => {
  const out = branchPnlRow(ROW, CURRENT);
  assert.equal(out.grossMarginPct, 70);
  assert.equal(out.netMarginPct, 40);
  assert.equal(out.foodCostPct, 30);
});

test('a branch that failed to compute is not live and reports zeroes, not NaN', () => {
  const out = branchPnlRow({ ...ROW, error: 'boom' }, undefined);
  assert.equal(out.live, false);
  assert.equal(out.revenue, 0);
  assert.equal(out.foodCostPct, 0);
  assert.equal(Number.isNaN(out.netMarginPct), false);
});

test('zero revenue does not divide by zero', () => {
  const out = branchPnlRow(ROW, { netSales: 0, cogs: 0, grossProfit: 0, labour: 0, operating: 0, netProfit: 0 });
  assert.equal(out.foodCostPct, 0);
  assert.equal(out.netMarginPct, 0);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run from `server/`: `node --test src/controllers/pnlBranchRow.test.js`
Expected: FAIL — `branchPnlRow` is not exported.

- [ ] **Step 3: Extract and widen the mapper**

In `server/src/controllers/groupFinance.controller.js`, add this above `buildPnlData`:

```js
/**
 * One branch's P&L line, as the chain screen reads it.
 *
 * Extracted from buildPnlData so it can be tested without a database, and
 * because `labour`, `operating` and `grossMarginPct` were being accumulated
 * into the chain total while never reaching the branch row — leaving three
 * targetable metrics with no per-branch actual to compare against.
 *
 * Additive only: every key the Finance screen already reads keeps its meaning.
 */
export function branchPnlRow(row, current) {
  const c = current;
  const live = !row.error && !!c;
  const revenue = c?.netSales || 0;
  return {
    restaurantId: row.restaurantId,
    name: row.name,
    access: row.access,
    live,
    revenue: r2(revenue),
    cogs: r2(c?.cogs),
    grossProfit: r2(c?.grossProfit),
    labour: r2(c?.labour),
    operating: r2(c?.operating),
    netProfit: r2(c?.netProfit),
    grossMarginPct: marginPct(c?.grossProfit, revenue),
    netMarginPct: marginPct(c?.netProfit, revenue),
    foodCostPct: marginPct(c?.cogs, revenue),
  };
}
```

Then replace the body of the `rows.map` inside `buildPnlData` so it keeps accumulating the combined totals but delegates the row:

```js
  const branches = rows.map((row) => {
    const c = row.value;
    const revenue = c?.netSales || 0;
    if (c) { combined.revenue += revenue; combined.cogs += c.cogs || 0; combined.grossProfit += c.grossProfit || 0; combined.labour += c.labour || 0; combined.operating += c.operating || 0; combined.netProfit += c.netProfit || 0; }
    return branchPnlRow(row, c);
  });
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/controllers/pnlBranchRow.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 5: Confirm nothing that reads the old shape broke**

Run from `server/`: `node --test src/controllers/groupMarketing.controller.test.js src/config/groupModules.test.js`
Expected: PASS. These exercise the chain console's other controllers and its route wiring.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/groupFinance.controller.js server/src/controllers/pnlBranchRow.test.js
git commit -m "fix(chain): P&L branch rows were missing labour, operating and gross margin"
```

---

### Task 2: The shared metric registry and its mirror

**Files:**
- Create: `server/src/config/financeMetrics.js`
- Create: `server/src/config/financeMetrics.test.js`
- Create: `client/src/config/financeMetrics.js`
- Create: `client/src/config/__tests__/financeMetrics.test.js`

**Interfaces:**
- Consumes: `branchPnlRow` from Task 1.
- Produces, from `server/src/config/financeMetrics.js`:
  - `FINANCE_METRICS: Array<{ key, label, kind: 'money'|'ratio', direction: 'min'|'max' }>`
  - `FINANCE_METRIC_KEYS: string[]`
  - `financeMetric(key) -> object|null`
  The client mirror exports `FINANCE_METRICS` and `FINANCE_METRIC_KEYS` with identical values.

- [ ] **Step 1: Write the failing server test**

Create `server/src/config/financeMetrics.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { FINANCE_METRICS, FINANCE_METRIC_KEYS, financeMetric } from './financeMetrics.js';
import { branchPnlRow } from '../controllers/groupFinance.controller.js';

test('every targetable metric has an actual on the P&L branch row', () => {
  // The guard that would have caught labour/operating/grossMarginPct being
  // absent from the branch row. A metric you can target but cannot measure
  // renders a target against a blank.
  const row = branchPnlRow(
    { restaurantId: 'r1', name: 'A', access: 'full' },
    { netSales: 1000, cogs: 300, grossProfit: 700, labour: 200, operating: 100, netProfit: 400 }
  );
  for (const key of FINANCE_METRIC_KEYS) {
    assert.equal(typeof row[key], 'number', `metric "${key}" has no actual on the branch row`);
  }
});

test('cost metrics point down and profit metrics point up', () => {
  assert.equal(financeMetric('foodCostPct').direction, 'max');
  assert.equal(financeMetric('cogs').direction, 'max');
  assert.equal(financeMetric('labour').direction, 'max');
  assert.equal(financeMetric('operating').direction, 'max');
  assert.equal(financeMetric('revenue').direction, 'min');
  assert.equal(financeMetric('netProfit').direction, 'min');
  assert.equal(financeMetric('netMarginPct').direction, 'min');
});

test('percentage metrics are ratios and rupee metrics are money', () => {
  for (const m of FINANCE_METRICS) {
    const expected = m.key.endsWith('Pct') ? 'ratio' : 'money';
    assert.equal(m.kind, expected, `${m.key} has the wrong kind`);
  }
});

test('an unknown metric resolves to null rather than throwing', () => {
  assert.equal(financeMetric('sales'), null);
  assert.equal(financeMetric(undefined), null);
});

test('keys are unique', () => {
  assert.equal(new Set(FINANCE_METRIC_KEYS).size, FINANCE_METRIC_KEYS.length);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/config/financeMetrics.test.js`
Expected: FAIL — cannot find `./financeMetrics.js`.

- [ ] **Step 3: Write the server registry**

Create `server/src/config/financeMetrics.js`:

```js
/**
 * The P&L metrics a chain target can be attached to.
 *
 * `direction` is a property of the METRIC, never a user choice: a 40% food cost
 * is not the good outcome under any chain's strategy. Making it configurable
 * would only let someone mis-set a target into being permanently green.
 *
 * `kind` decides how the stored number is read:
 *   money — rupees PER DAY, compared against value × days-in-range
 *   ratio — a percentage, compared as-is over any range
 * Storing money per-day is why one number in the database has exactly one
 * meaning whatever date range the screen happens to be showing.
 *
 * Every key here must exist on a P&L branch row — see the test.
 *
 * NO IMPORTS. The client mirror's drift guard loads this file directly, the
 * same way client/src/config/__tests__/groupModules.test.js loads its server
 * counterpart. An import of anything server-only would break that.
 */
export const FINANCE_METRICS = [
  { key: 'revenue', label: 'Revenue', kind: 'money', direction: 'min' },
  { key: 'grossProfit', label: 'Gross profit', kind: 'money', direction: 'min' },
  { key: 'netProfit', label: 'Net profit', kind: 'money', direction: 'min' },
  { key: 'cogs', label: 'COGS', kind: 'money', direction: 'max' },
  { key: 'labour', label: 'Labour', kind: 'money', direction: 'max' },
  { key: 'operating', label: 'Operating cost', kind: 'money', direction: 'max' },
  { key: 'grossMarginPct', label: 'Gross margin', kind: 'ratio', direction: 'min' },
  { key: 'netMarginPct', label: 'Net margin', kind: 'ratio', direction: 'min' },
  { key: 'foodCostPct', label: 'Food cost', kind: 'ratio', direction: 'max' },
];

export const FINANCE_METRIC_KEYS = FINANCE_METRICS.map((m) => m.key);

const BY_KEY = new Map(FINANCE_METRICS.map((m) => [m.key, m]));

/** @returns {object|null} the metric definition, or null if the key is unknown. */
export function financeMetric(key) {
  return BY_KEY.get(String(key ?? '')) || null;
}
```

- [ ] **Step 4: Run the server test to verify it passes**

Run from `server/`: `node --test src/config/financeMetrics.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 5: Write the client mirror**

Create `client/src/config/financeMetrics.js`:

```js
/**
 * Mirrors server/src/config/financeMetrics.js — the SERVER is the source of
 * truth and enforces these; this copy exists only so the UI can label and
 * format a target without a round trip.
 *
 * Kept honest by the drift guard in __tests__/financeMetrics.test.js. The
 * chain groupModules mirror shipped without one and silently lost a whole
 * module, which broke the console nav for every executive.
 */
export const FINANCE_METRICS = [
  { key: 'revenue', label: 'Revenue', kind: 'money', direction: 'min' },
  { key: 'grossProfit', label: 'Gross profit', kind: 'money', direction: 'min' },
  { key: 'netProfit', label: 'Net profit', kind: 'money', direction: 'min' },
  { key: 'cogs', label: 'COGS', kind: 'money', direction: 'max' },
  { key: 'labour', label: 'Labour', kind: 'money', direction: 'max' },
  { key: 'operating', label: 'Operating cost', kind: 'money', direction: 'max' },
  { key: 'grossMarginPct', label: 'Gross margin', kind: 'ratio', direction: 'min' },
  { key: 'netMarginPct', label: 'Net margin', kind: 'ratio', direction: 'min' },
  { key: 'foodCostPct', label: 'Food cost', kind: 'ratio', direction: 'max' },
];

export const FINANCE_METRIC_KEYS = FINANCE_METRICS.map((m) => m.key);

const BY_KEY = new Map(FINANCE_METRICS.map((m) => [m.key, m]));

/** @returns {object|null} the metric definition, or null if the key is unknown. */
export function financeMetric(key) {
  return BY_KEY.get(String(key ?? '')) || null;
}
```

- [ ] **Step 6: Write the mirror drift guard**

Create `client/src/config/__tests__/financeMetrics.test.js`:

```js
// The client keeps a hand-written mirror of the server's finance metric
// registry. The SERVER is the source of truth; this copy only labels and
// formats. When the two drift, the UI offers a metric the server refuses —
// or silently mislabels a cost target as a profit one, which turns a red
// verdict green.
//
// Imports the server file directly rather than scraping it: the server module
// has no imports of its own, so it loads cleanly here, and a structural
// comparison cannot be fooled by formatting.

import { describe, it, expect } from 'vitest';

import { FINANCE_METRICS, FINANCE_METRIC_KEYS } from '../financeMetrics.js';
import { FINANCE_METRICS as SERVER_METRICS } from '../../../../server/src/config/financeMetrics.js';

describe('financeMetrics mirror', () => {
  it('has the same keys as the server, in the same order', () => {
    expect(SERVER_METRICS.length).toBeGreaterThan(0);
    expect(FINANCE_METRIC_KEYS).toEqual(SERVER_METRICS.map((m) => m.key));
  });

  it('agrees with the server on every field', () => {
    // Label included on purpose: it is the whole of what the CFO reads when
    // choosing what to target. Direction and kind decide whether a verdict
    // reads as met or missed, so a drift there is a wrong answer, not a typo.
    expect(FINANCE_METRICS).toEqual(SERVER_METRICS);
  });
});
```

- [ ] **Step 7: Run the client test**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/config/__tests__/financeMetrics.test.js`
Expected: PASS, 2 tests.

- [ ] **Step 8: Bite-test the drift guard**

Temporarily change `label: 'Food cost'` to `label: 'Food costs'` in `client/src/config/financeMetrics.js` only. Re-run the client test — it MUST fail on the "agrees with the server" case. Restore the label and re-run to confirm green.

- [ ] **Step 9: Commit**

```bash
git add server/src/config/financeMetrics.js server/src/config/financeMetrics.test.js client/src/config/financeMetrics.js client/src/config/__tests__/financeMetrics.test.js
git commit -m "feat(chain): finance metric registry, mirrored client-side with a drift guard"
```

---

### Task 3: The ChainTarget model and audit vocabulary

**Files:**
- Create: `server/src/models/ChainTarget.js`
- Modify: `server/src/models/ChainAuditLog.js:38-53`
- Test: `server/src/models/chainTarget.model.test.js` (create)

**Interfaces:**
- Consumes: `FINANCE_METRIC_KEYS` from `../config/financeMetrics.js`.
- Produces: default-exported Mongoose model `ChainTarget` with fields `groupId, metric, scope, restaurantId, value, pending{value, proposedBy, proposedByName, proposedAt, note}, updatedBy, updatedByName` plus timestamps. Unique compound index on `(groupId, metric, scope, restaurantId)`.
- Produces: `ChainAuditLog.action` accepts `target.set`, `target.proposed`, `target.approved`, `target.rejected`, `target.cleared`; `ChainAuditLog.target.type` accepts `'target'`.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/chainTarget.model.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import ChainTarget from './ChainTarget.js';
import ChainAuditLog from './ChainAuditLog.js';

const oid = () => new mongoose.Types.ObjectId();

// IMPORTANT: use the ASYNC validate(), never validateSync(). validateSync
// skips pre('validate') hooks entirely, so a test written against it passes
// while asserting nothing about them. That exact mistake shipped on this
// branch once already.

test('a branch-scope target without a restaurantId is rejected', async () => {
  const t = new ChainTarget({ groupId: oid(), metric: 'foodCostPct', scope: 'branch', value: 30 });
  await assert.rejects(() => t.validate(), /restaurantId/i);
});

test('a chain-scope target has its restaurantId forced to null', async () => {
  const t = new ChainTarget({ groupId: oid(), metric: 'foodCostPct', scope: 'chain', restaurantId: oid(), value: 30 });
  await t.validate();
  assert.equal(t.restaurantId, null);
});

test('an unknown metric is rejected', async () => {
  const t = new ChainTarget({ groupId: oid(), metric: 'vibes', scope: 'chain', value: 30 });
  await assert.rejects(() => t.validate(), /vibes/);
});

test('a target with no value is valid — a proposal can exist before an approval', async () => {
  const t = new ChainTarget({
    groupId: oid(), metric: 'revenue', scope: 'chain',
    pending: { value: 25000, proposedByName: 'Priya' },
  });
  await t.validate();
  assert.equal(t.value, null);
  assert.equal(t.pending.value, 25000);
});

test('the natural key is unique', () => {
  const idx = ChainTarget.schema.indexes().find(([keys]) =>
    keys.groupId === 1 && keys.metric === 1 && keys.scope === 1 && keys.restaurantId === 1);
  assert.ok(idx, 'no index on (groupId, metric, scope, restaurantId)');
  assert.equal(idx[1].unique, true);
});

test('the audit log accepts the target vocabulary', () => {
  const actions = ChainAuditLog.schema.path('action').enumValues;
  for (const a of ['target.set', 'target.proposed', 'target.approved', 'target.rejected', 'target.cleared']) {
    assert.ok(actions.includes(a), `audit action "${a}" is missing`);
  }
  assert.ok(ChainAuditLog.schema.path('target.type').enumValues.includes('target'));
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/models/chainTarget.model.test.js`
Expected: FAIL — cannot find `./ChainTarget.js`.

- [ ] **Step 3: Write the model**

Create `server/src/models/ChainTarget.js`:

```js
import mongoose from 'mongoose';
import { FINANCE_METRIC_KEYS } from '../config/financeMetrics.js';

const { Schema } = mongoose;

/**
 * An executive's proposed change, held on the target it changes.
 *
 * One row per target rather than a row per proposal: there is never a question
 * of which of three pending rows is the real one, and a second proposal simply
 * replaces the first. The history lives in ChainAuditLog, which is what it is
 * for.
 */
const PendingSchema = new Schema(
  {
    value: { type: Number, required: true },
    proposedBy: { type: Schema.Types.ObjectId, default: null },
    proposedByName: { type: String, default: '' },
    proposedAt: { type: Date, default: Date.now },
    note: { type: String, default: '' },
  },
  { _id: false }
);

const ChainTargetSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true, index: true },
    metric: { type: String, enum: FINANCE_METRIC_KEYS, required: true },

    // 'chain' is the DEFAULT for every branch, not a chain aggregate. A branch
    // opening tomorrow inherits it with no write at all, because resolution
    // falls through rather than copying.
    scope: { type: String, enum: ['chain', 'branch'], required: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },

    // Money metrics store rupees PER DAY; ratio metrics store a percentage.
    // null means "proposed but never approved" — it annotates nothing.
    value: { type: Number, default: null },
    pending: { type: PendingSchema, default: null },

    updatedBy: { type: Schema.Types.ObjectId, default: null },
    updatedByName: { type: String, default: '' },
  },
  { timestamps: true }
);

// Mongo treats distinct nulls as equal in a unique index, which is exactly what
// we want: one chain-scope row per metric.
ChainTargetSchema.index({ groupId: 1, metric: 1, scope: 1, restaurantId: 1 }, { unique: true });

ChainTargetSchema.pre('validate', function normaliseScope(next) {
  if (this.scope === 'branch' && !this.restaurantId) {
    return next(new Error('A branch-scope target needs a restaurantId.'));
  }
  // Belt and braces against a chain row that carries a stray branch id: it
  // would occupy a second slot in the unique index and shadow the real default.
  if (this.scope === 'chain') this.restaurantId = null;
  next();
});

export default mongoose.model('ChainTarget', ChainTargetSchema);
```

- [ ] **Step 4: Extend the audit vocabulary**

In `server/src/models/ChainAuditLog.js`, replace the `action` enum array and the `target.type` enum:

```js
  action: {
    type: String,
    required: true,
    enum: [
      'member.created', 'member.updated', 'member.deactivated',
      'member.reactivated', 'member.password_reset',
      'finance.approved', 'finance.rejected',
      'offer.published', 'offer.updated',
      // Finance targets. `target.set` is the owner writing one directly;
      // `target.proposed` is an executive asking. The audit document's own
      // field is also called `target`, so a row reads
      // { action: 'target.approved', target: { type: 'target', ... } } —
      // repetitive, but unambiguous.
      'target.set', 'target.proposed', 'target.approved', 'target.rejected', 'target.cleared',
    ],
  },

  target: {
    type: { type: String, enum: ['member', 'expense', 'offer', 'target'], required: true },
    id: { type: Schema.Types.ObjectId, default: null },
    label: { type: String, default: '' },
  },
```

- [ ] **Step 5: Run the test to verify it passes**

Run from `server/`: `node --test src/models/chainTarget.model.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 6: Bite-test the scope guard**

Temporarily delete the `if (this.scope === 'branch' && !this.restaurantId)` block from the pre-validate hook. Re-run — the first test MUST fail. Restore it and re-run to confirm green. (This is the check that `validateSync` would have silently skipped.)

- [ ] **Step 7: Confirm existing audit tests still pass**

Run from `server/`: `node --test src/controllers/chainAuditMembers.test.js src/controllers/chainAuditMoney.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add server/src/models/ChainTarget.js server/src/models/ChainAuditLog.js server/src/models/chainTarget.model.test.js
git commit -m "feat(chain): ChainTarget model and target audit vocabulary"
```

---

### Task 4: Target resolution, scaling and chain-total rules

All pure functions, no database. This is where every rule that could silently lie about performance lives, so it gets the densest tests.

**Files:**
- Create: `server/src/services/chainTarget.service.js`
- Test: `server/src/services/chainTarget.service.test.js` (create)

**Interfaces:**
- Consumes: `FINANCE_METRICS`, `financeMetric` from `../config/financeMetrics.js`.
- Produces:
  - `daysInRange(from, to) -> number` — inclusive count of YYYY-MM-DD dates; `1` when `from` is missing or the range is malformed/inverted.
  - `resolveTargets(rows, restaurantId) -> Map<string, {value: number, source: 'chain'|'branch'}>` — only rows with a non-null `value`.
  - `targetsForRow(row, resolved, days) -> object` — keyed by metric; each entry `{ target, actual, met, direction, kind, source }` plus `perDay` for money.
  - `combinedTargets(blocks, combinedRow) -> object` — `blocks` is the array of per-branch target blocks for LIVE branches only.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/chainTarget.service.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { daysInRange, resolveTargets, targetsForRow, combinedTargets } from './chainTarget.service.js';

const chainT = (metric, value) => ({ metric, scope: 'chain', restaurantId: null, value });
const branchT = (metric, value, rid) => ({ metric, scope: 'branch', restaurantId: rid, value });

test('daysInRange counts inclusively', () => {
  assert.equal(daysInRange('2026-08-01', '2026-08-31'), 31);
  assert.equal(daysInRange('2026-08-11', '2026-08-11'), 1);
  assert.equal(daysInRange('2026-08-11', null), 1);
});

test('daysInRange never returns zero or a negative for junk input', () => {
  assert.equal(daysInRange(null, null), 1);
  assert.equal(daysInRange('nonsense', '2026-08-11'), 1);
  assert.equal(daysInRange('2026-08-31', '2026-08-01'), 1); // inverted
});

test('daysInRange is not thrown off by a month boundary or a DST-free IST', () => {
  assert.equal(daysInRange('2026-02-01', '2026-03-01'), 29); // 2026 is not a leap year → Feb has 28
});

test('a branch override beats the chain default whatever the document order', () => {
  const rows = [branchT('foodCostPct', 26, 'r1'), chainT('foodCostPct', 30)];
  const reversed = [chainT('foodCostPct', 30), branchT('foodCostPct', 26, 'r1')];
  for (const set of [rows, reversed]) {
    const r = resolveTargets(set, 'r1');
    assert.equal(r.get('foodCostPct').value, 26);
    assert.equal(r.get('foodCostPct').source, 'branch');
  }
});

test('a branch with no override inherits the chain default', () => {
  const r = resolveTargets([chainT('foodCostPct', 30), branchT('foodCostPct', 26, 'r1')], 'r2');
  assert.equal(r.get('foodCostPct').value, 30);
  assert.equal(r.get('foodCostPct').source, 'chain');
});

test('a proposal that was never approved annotates nothing', () => {
  const r = resolveTargets([{ metric: 'revenue', scope: 'chain', restaurantId: null, value: null, pending: { value: 25000 } }], 'r1');
  assert.equal(r.has('revenue'), false);
});

test('a money target scales by the number of days; a ratio target does not', () => {
  const resolved = resolveTargets([chainT('revenue', 25000), chainT('foodCostPct', 30)], 'r1');
  const row = { revenue: 700000, foodCostPct: 28 };
  const out = targetsForRow(row, resolved, 30);
  assert.equal(out.revenue.target, 750000);
  assert.equal(out.revenue.perDay, 25000);
  assert.equal(out.foodCostPct.target, 30);
  assert.equal(out.foodCostPct.perDay, undefined);
});

test('direction decides the verdict', () => {
  const resolved = resolveTargets([chainT('revenue', 25000), chainT('foodCostPct', 30)], 'r1');
  const out = targetsForRow({ revenue: 700000, foodCostPct: 28 }, resolved, 30);
  assert.equal(out.revenue.met, false);    // 700,000 < 750,000, and higher is better
  assert.equal(out.foodCostPct.met, true); // 28 <= 30, and lower is better
});

test('hitting a target exactly counts as met, both directions', () => {
  const resolved = resolveTargets([chainT('revenue', 25000), chainT('foodCostPct', 30)], 'r1');
  const out = targetsForRow({ revenue: 750000, foodCostPct: 30 }, resolved, 30);
  assert.equal(out.revenue.met, true);
  assert.equal(out.foodCostPct.met, true);
});

test('a metric with no actual on the row is skipped rather than compared to undefined', () => {
  const resolved = resolveTargets([chainT('labour', 5000)], 'r1');
  assert.deepEqual(targetsForRow({ revenue: 1000 }, resolved, 1), {});
});

test('the chain total sums money targets when every branch is covered', () => {
  const blocks = [
    { revenue: { target: 750000, perDay: 25000, kind: 'money', direction: 'min' } },
    { revenue: { target: 300000, perDay: 10000, kind: 'money', direction: 'min' } },
  ];
  const out = combinedTargets(blocks, { revenue: 1100000 });
  assert.equal(out.revenue.target, 1050000);
  assert.equal(out.revenue.met, true);
  assert.equal(out.revenue.coveredBranches, 2);
});

test('partial coverage yields no verdict — the total would flatter the chain', () => {
  // The chain total sums BOTH branches' revenue but the target covers one.
  const blocks = [{ revenue: { target: 750000, kind: 'money', direction: 'min' } }, {}];
  const out = combinedTargets(blocks, { revenue: 1100000 });
  assert.equal(out.revenue.partial, true);
  assert.equal(out.revenue.met, undefined);
  assert.equal(out.revenue.target, undefined);
  assert.equal(out.revenue.coveredBranches, 1);
  assert.equal(out.revenue.totalBranches, 2);
});

test('ratio targets that disagree across branches are mixed, never averaged', () => {
  const blocks = [
    { foodCostPct: { target: 28, kind: 'ratio', direction: 'max' } },
    { foodCostPct: { target: 32, kind: 'ratio', direction: 'max' } },
  ];
  const out = combinedTargets(blocks, { foodCostPct: 30 });
  assert.equal(out.foodCostPct.mixed, true);
  assert.equal(out.foodCostPct.target, undefined);
  assert.equal(out.foodCostPct.met, undefined); // 30 sits between 28 and 32 — an average would call this met
});

test('ratio targets that agree across every branch compare directly', () => {
  const blocks = [
    { foodCostPct: { target: 30, kind: 'ratio', direction: 'max' } },
    { foodCostPct: { target: 30, kind: 'ratio', direction: 'max' } },
  ];
  const out = combinedTargets(blocks, { foodCostPct: 28.5 });
  assert.equal(out.foodCostPct.target, 30);
  assert.equal(out.foodCostPct.met, true);
});

test('no branch has a target, so the chain total says nothing at all', () => {
  assert.deepEqual(combinedTargets([{}, {}], { revenue: 100 }), {});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/services/chainTarget.service.test.js`
Expected: FAIL — cannot find `./chainTarget.service.js`.

- [ ] **Step 3: Write the service**

Create `server/src/services/chainTarget.service.js`:

```js
import { FINANCE_METRICS, financeMetric } from '../config/financeMetrics.js';

const r2 = (n) => Math.round((n || 0) * 100) / 100;

/**
 * Inclusive count of IST dates in a P&L range.
 *
 * Parsed as UTC midnight on both ends so the subtraction is a whole number of
 * days regardless of the process timezone. IST has no DST, so there is no hour
 * to lose. Anything malformed or inverted falls back to 1 — a money target
 * must never be scaled by zero, which would declare every branch a winner.
 */
export function daysInRange(from, to) {
  if (!from) return 1;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to || from}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 1;
  return Math.round((b - a) / 86400000) + 1;
}

/**
 * Which target applies to one branch, per metric.
 *
 * Two passes rather than one, so a branch override wins regardless of the order
 * Mongo hands the documents back. A single pass would make the answer depend on
 * insertion order, which is the kind of bug that only shows up on one customer's
 * data.
 *
 * Rows whose `value` is null are proposals nobody has approved. They annotate
 * nothing.
 */
export function resolveTargets(rows, restaurantId) {
  const out = new Map();
  const rid = restaurantId ? String(restaurantId) : null;
  const live = (rows || []).filter((t) => t && t.value !== null && t.value !== undefined);

  for (const t of live) {
    if (t.scope === 'chain') out.set(t.metric, { value: t.value, source: 'chain' });
  }
  for (const t of live) {
    if (t.scope === 'branch' && rid && String(t.restaurantId) === rid) {
      out.set(t.metric, { value: t.value, source: 'branch' });
    }
  }
  return out;
}

/** One branch row's verdicts. Metrics with no actual on the row are skipped. */
export function targetsForRow(row, resolved, days) {
  const out = {};
  for (const [metric, { value, source }] of resolved) {
    const def = financeMetric(metric);
    if (!def) continue;
    const actual = row?.[metric];
    if (typeof actual !== 'number') continue;

    const target = def.kind === 'money' ? r2(value * days) : value;
    const entry = {
      target,
      actual,
      met: def.direction === 'min' ? actual >= target : actual <= target,
      direction: def.direction,
      kind: def.kind,
      source,
    };
    if (def.kind === 'money') entry.perDay = value;
    out[metric] = entry;
  }
  return out;
}

/**
 * The chain-total verdicts.
 *
 * @param {object[]} blocks per-branch target blocks, LIVE branches only
 * @param {object} combinedRow the chain totals
 */
export function combinedTargets(blocks, combinedRow) {
  const out = {};
  const total = (blocks || []).length;

  for (const def of FINANCE_METRICS) {
    const present = (blocks || []).map((b) => b?.[def.key]).filter(Boolean);
    const actual = combinedRow?.[def.key];
    if (!present.length || typeof actual !== 'number') continue;

    // Partial coverage gets no verdict. The chain total is computed over EVERY
    // live branch, so measuring it against a target covering only some of them
    // flatters the chain by exactly the branches nobody set a target for — a
    // chain "beating" its revenue target on revenue from outlets that were
    // never in it. Report the gap; let the UI say so.
    if (present.length < total) {
      out[def.key] = {
        partial: true, coveredBranches: present.length, totalBranches: total,
        direction: def.direction, kind: def.kind,
      };
      continue;
    }

    if (def.kind === 'ratio') {
      const distinct = [...new Set(present.map((e) => e.target))];
      // Never average percentages across branches. The mean of the branch
      // targets is not the chain's target — a revenue-weighted blend would be,
      // and there is no target-weighted revenue to blend with. "Mixed" is
      // honest; an average is a number nobody can act on.
      if (distinct.length > 1) {
        out[def.key] = { mixed: true, direction: def.direction, kind: def.kind };
        continue;
      }
    }

    const target = def.kind === 'money'
      ? r2(present.reduce((sum, e) => sum + e.target, 0))
      : present[0].target;

    out[def.key] = {
      target,
      actual,
      met: def.direction === 'min' ? actual >= target : actual <= target,
      direction: def.direction,
      kind: def.kind,
      coveredBranches: present.length,
      totalBranches: total,
    };
  }
  return out;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/services/chainTarget.service.test.js`
Expected: PASS, 15 tests.

- [ ] **Step 5: Bite-test the two rules that could lie**

1. Change the partial-coverage early return in `combinedTargets` to fall through (delete the `continue` and the block). Re-run — "partial coverage yields no verdict" MUST fail. Restore.
2. Change the ratio `distinct.length > 1` guard to average instead (`present.reduce((s,e)=>s+e.target,0)/present.length`). Re-run — "ratio targets that disagree" MUST fail. Restore.

Confirm green after restoring both.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/chainTarget.service.js server/src/services/chainTarget.service.test.js
git commit -m "feat(chain): target resolution, day-scaling and chain-total rules"
```

---

### Task 5: Read and write targets (GET, PUT)

**Files:**
- Create: `server/src/controllers/groupTarget.controller.js`
- Modify: `server/src/routes/group.routes.js:20` (add `tid`), and the finance route block around line 78
- Modify: `server/src/config/groupModules.js` — add a `targets` segment to the `finance` module
- Modify: `client/src/config/groupModules.js` — same segment in the mirror
- Test: `server/src/controllers/groupTarget.controller.test.js` (create)

**Interfaces:**
- Consumes: `ChainTarget` (Task 3); `financeMetric`, `FINANCE_METRICS` (Task 2); `resolveActor` from `../services/chainAudit.service.js`; `record` from the same; `isChainMember` from `../middleware/groupPermissions.middleware.js`.
- Produces: `listTargets(req, res, next)` and `upsertTarget(req, res, next)`.
  - `GET /group/finance/targets` → `{ targets: [{ id, metric, scope, restaurantId, value, pending, updatedByName, updatedAt }], metrics: FINANCE_METRICS }`
  - `PUT /group/finance/targets` body `{ metric, scope, restaurantId?, value, note? }` → `{ ok: true, target: {...}, status: 'active' | 'pending' }`

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupTarget.controller.test.js`. This one needs a database — follow the pattern in `server/src/controllers/groupMemberAdmin.test.js` for `mongodb-memory-server` setup.

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainTarget from '../models/ChainTarget.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { listTargets, upsertTarget } from './groupTarget.controller.js';

let mongod;
let groupId;
const RID_A = new mongoose.Types.ObjectId();
const RID_B = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await ChainTarget.deleteMany({});
  await ChainAuditLog.deleteMany({});
  await RestaurantGroup.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'Owner', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_A, access: 'full' }, { restaurantId: RID_B, access: 'full' }],
  });
  groupId = g._id;
});

const ownerReq = (body = {}) => ({ user: { groupId: String(groupId), role: 'group_owner', id: String(groupId) }, body, params: {}, headers: {} });
const cfoReq = (body = {}) => ({
  user: { groupId: String(groupId), role: 'group_member', id: 'm1', groupMemberId: 'm1', groupPerms: ['finance'] },
  body, params: {}, headers: {},
});

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

test('the owner writes a target that is active immediately', async () => {
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'foodCostPct', scope: 'chain', value: 30 }), res, boom);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'active');
  const row = await ChainTarget.findOne({ groupId, metric: 'foodCostPct' });
  assert.equal(row.value, 30);
  assert.equal(row.pending, null);
});

test('an executive writes a proposal, not an active target', async () => {
  const res = mockRes();
  await upsertTarget(cfoReq({ metric: 'foodCostPct', scope: 'chain', value: 28, note: 'Q3 push' }), res, boom);
  assert.equal(res.body.status, 'pending');
  const row = await ChainTarget.findOne({ groupId, metric: 'foodCostPct' });
  assert.equal(row.value, null);
  assert.equal(row.pending.value, 28);
  assert.equal(row.pending.note, 'Q3 push');
});

test("an executive's proposal never overwrites the live target", async () => {
  await upsertTarget(ownerReq({ metric: 'foodCostPct', scope: 'chain', value: 30 }), mockRes(), boom);
  await upsertTarget(cfoReq({ metric: 'foodCostPct', scope: 'chain', value: 22 }), mockRes(), boom);
  const row = await ChainTarget.findOne({ groupId, metric: 'foodCostPct' });
  assert.equal(row.value, 30);
  assert.equal(row.pending.value, 22);
});

test('a second write replaces the first rather than creating a duplicate row', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 27000 }), mockRes(), boom);
  const rows = await ChainTarget.find({ groupId, metric: 'revenue' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].value, 27000);
});

test('a chain target and a branch override coexist as separate rows', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'branch', restaurantId: String(RID_A), value: 40000 }), mockRes(), boom);
  const rows = await ChainTarget.find({ groupId, metric: 'revenue' }).sort({ scope: 1 });
  assert.equal(rows.length, 2);
});

test('a branch that is not in this group is refused', async () => {
  const res = mockRes();
  const stranger = new mongoose.Types.ObjectId();
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'branch', restaurantId: String(stranger), value: 100 }), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal(await ChainTarget.countDocuments({}), 0);
});

test('an unknown metric is a 400, not a stored row', async () => {
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'vibes', scope: 'chain', value: 1 }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal(await ChainTarget.countDocuments({}), 0);
});

test('a ratio target above 100 percent is refused', async () => {
  const res = mockRes();
  await upsertTarget(ownerReq({ metric: 'foodCostPct', scope: 'chain', value: 150 }), res, boom);
  assert.equal(res.statusCode, 400);
});

test('a negative or non-numeric target is refused', async () => {
  for (const bad of [-5, 'lots', null]) {
    const res = mockRes();
    await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: bad }), res, boom);
    assert.equal(res.statusCode, 400, `value ${bad} should be refused`);
  }
});

test('every write records exactly one audit row, with the right action', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await upsertTarget(cfoReq({ metric: 'foodCostPct', scope: 'chain', value: 28 }), mockRes(), boom);
  const rows = await ChainAuditLog.find({ groupId }).sort({ createdAt: 1 });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].action, 'target.set');
  assert.equal(rows[0].target.type, 'target');
  assert.equal(rows[0].amount, 25000);
  assert.equal(rows[1].action, 'target.proposed');
});

test('the list returns this group only', async () => {
  await upsertTarget(ownerReq({ metric: 'revenue', scope: 'chain', value: 25000 }), mockRes(), boom);
  await ChainTarget.create({ groupId: new mongoose.Types.ObjectId(), metric: 'revenue', scope: 'chain', value: 999 });
  const res = mockRes();
  await listTargets(ownerReq(), res, boom);
  assert.equal(res.body.targets.length, 1);
  assert.equal(res.body.targets[0].value, 25000);
  assert.ok(res.body.metrics.length >= 9);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/groupTarget.controller.test.js`
Expected: FAIL — cannot find `./groupTarget.controller.js`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/groupTarget.controller.js`:

```js
import ChainTarget from '../models/ChainTarget.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { FINANCE_METRICS, financeMetric } from '../config/financeMetrics.js';
import { record, resolveActor } from '../services/chainAudit.service.js';
import { isChainMember } from '../middleware/groupPermissions.middleware.js';

/** The wire shape. Ids as strings so the client never handles a BSON type. */
export function targetPayload(doc) {
  return {
    id: String(doc._id),
    metric: doc.metric,
    scope: doc.scope,
    restaurantId: doc.restaurantId ? String(doc.restaurantId) : null,
    value: doc.value ?? null,
    pending: doc.pending
      ? {
          value: doc.pending.value,
          proposedByName: doc.pending.proposedByName || '',
          proposedAt: doc.pending.proposedAt || null,
          note: doc.pending.note || '',
        }
      : null,
    updatedByName: doc.updatedByName || '',
    updatedAt: doc.updatedAt || null,
  };
}

export async function listTargets(req, res, next) {
  try {
    const groupId = req.user?.groupId;
    if (!groupId) return res.status(404).json({ error: 'Group not found' });
    const rows = await ChainTarget.find({ groupId }).lean();
    res.json({ targets: rows.map(targetPayload), metrics: FINANCE_METRICS });
  } catch (err) { next(err); }
}

export async function upsertTarget(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.user?.groupId);
    if (!group) return res.status(404).json({ error: 'Group not found' });

    const { metric, scope, restaurantId, value, note } = req.body || {};
    const def = financeMetric(metric);
    if (!def) return res.status(400).json({ error: 'Unknown metric.' });
    if (scope !== 'chain' && scope !== 'branch') {
      return res.status(400).json({ error: "scope must be 'chain' or 'branch'." });
    }

    // Never trust a restaurantId from the body. Same check actGroupApproval
    // makes before touching an expense.
    let rid = null;
    if (scope === 'branch') {
      rid = String(restaurantId || '');
      const link = group.branches.find((b) => String(b.restaurantId) === rid);
      if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });
    }

    const num = Number(value);
    if (value === null || value === '' || !Number.isFinite(num) || num < 0) {
      return res.status(400).json({ error: 'A target must be a number of 0 or more.' });
    }
    if (def.kind === 'ratio' && num > 100) {
      return res.status(400).json({ error: `${def.label} is a percentage — it cannot exceed 100.` });
    }

    const actor = await resolveActor(req);
    // The chain owner is anyone in group context who is NOT an executive.
    // requireChainOwner uses the same test; this is the read-only half of it.
    const isOwner = !isChainMember(req.user);
    const filter = { groupId: group._id, metric, scope, restaurantId: rid };

    const update = isOwner
      ? { $set: { value: num, pending: null, updatedBy: actor.id, updatedByName: actor.name } }
      : {
          $set: {
            pending: {
              value: num,
              proposedBy: actor.id,
              proposedByName: actor.name,
              proposedAt: new Date(),
              note: note || '',
            },
          },
        };

    const doc = await ChainTarget.findOneAndUpdate(filter, update, {
      new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true,
    });

    await record(req, {
      groupId: group._id,
      action: isOwner ? 'target.set' : 'target.proposed',
      target: { type: 'target', id: doc._id, label: def.label },
      amount: num,
      restaurantId: rid,
      note: note || '',
    });

    res.json({ ok: true, target: targetPayload(doc), status: isOwner ? 'active' : 'pending' });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the routes**

In `server/src/routes/group.routes.js`:

1. Add the import beside the other controller imports:

```js
import * as groupTarget from '../controllers/groupTarget.controller.js';
```

2. Widen the id guard on line 20 so a malformed target id is a 400, not a CastError 500:

```js
router.use(validateObjectId('rid', 'mid', 'tid'));
```

3. Add these two lines directly after the `/group/finance/approvals/:rid/:expenseId` route:

```js
// Targets. Reads and proposals ride the `finance` module — a CFO holding it is
// exactly who should reach these. The owner-only half is mounted below.
router.get('/group/finance/targets', ...chainGate, groupTarget.listTargets);
router.put('/group/finance/targets', ...chainGate, groupTarget.upsertTarget);
```

- [ ] **Step 5: Map the segment in both groupModules files**

In `server/src/config/groupModules.js`, inside the `finance` module's `segments` array, add after the `approvals` entry:

```js
      { key: 'targets', label: 'Targets' },
```

and update that module's `hint` to `'P&L, GST, cash position, expense approvals, targets'`.

Make the identical two edits in `client/src/config/groupModules.js`.

- [ ] **Step 6: Run the tests**

Run from `server/`: `node --test src/controllers/groupTarget.controller.test.js src/config/groupModules.test.js`
Expected: PASS. The drift guard in `groupModules.test.js` proves both new routes resolve to a module.

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/config/__tests__/groupModules.test.js`
Expected: PASS — the mirror matches.

- [ ] **Step 7: Bite-test the tenancy guard**

Temporarily delete the `if (!link) return res.status(403)...` line in `upsertTarget`. Re-run the controller test — "a branch that is not in this group is refused" MUST fail. Restore it and confirm green.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/groupTarget.controller.js server/src/controllers/groupTarget.controller.test.js server/src/routes/group.routes.js server/src/config/groupModules.js client/src/config/groupModules.js
git commit -m "feat(chain): read and write finance targets; executives propose, owner sets"
```

---

### Task 6: Approve, reject and clear — owner only

**Files:**
- Modify: `server/src/controllers/groupTarget.controller.js` (append two handlers)
- Modify: `server/src/config/groupModules.js` — `OWNER_ONLY` entry
- Modify: `server/src/routes/group.routes.js` — two routes on `ownerGate`
- Test: `server/src/controllers/groupTargetOwner.test.js` (create)

**Interfaces:**
- Produces: `decideTarget(req, res, next)` — `POST /group/finance/targets/:tid/decision`, body `{ action: 'approve'|'reject', note? }` → `{ ok: true, target, status: 'active'|'unchanged' }`.
- Produces: `deleteTarget(req, res, next)` — `DELETE /group/finance/targets/:tid` → `{ ok: true, id }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupTargetOwner.test.js`:

```js
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainTarget from '../models/ChainTarget.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { decideTarget, deleteTarget } from './groupTarget.controller.js';
import { canAccessGroupPath } from '../config/groupModules.js';

let mongod;
let groupId;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await ChainTarget.deleteMany({});
  await ChainAuditLog.deleteMany({});
  await RestaurantGroup.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'Owner', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [],
  });
  groupId = g._id;
});

const ownerReq = (tid, body = {}) => ({
  user: { groupId: String(groupId), role: 'group_owner', id: String(groupId) },
  params: { tid: String(tid) }, body, headers: {},
});
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

const seedProposal = () => ChainTarget.create({
  groupId, metric: 'foodCostPct', scope: 'chain', value: 30,
  pending: { value: 27, proposedByName: 'Priya', note: 'tighter' },
});

test('approving promotes the proposal and clears it', async () => {
  const t = await seedProposal();
  const res = mockRes();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), res, boom);
  assert.equal(res.statusCode, 200);
  const row = await ChainTarget.findById(t._id);
  assert.equal(row.value, 27);
  assert.equal(row.pending, null);
});

test('rejecting drops the proposal and leaves the live target alone', async () => {
  const t = await seedProposal();
  await decideTarget(ownerReq(t._id, { action: 'reject' }), mockRes(), boom);
  const row = await ChainTarget.findById(t._id);
  assert.equal(row.value, 30);
  assert.equal(row.pending, null);
});

test('a second decision on the same proposal is told it is no longer pending', async () => {
  const t = await seedProposal();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), mockRes(), boom);
  const res = mockRes();
  await decideTarget(ownerReq(t._id, { action: 'approve' }), res, boom);
  assert.equal(res.statusCode, 404);
  // And exactly one audit row for the one decision that actually happened.
  assert.equal(await ChainAuditLog.countDocuments({ groupId, action: 'target.approved' }), 1);
});

test('a bad action is a 400 and changes nothing', async () => {
  const t = await seedProposal();
  const res = mockRes();
  await decideTarget(ownerReq(t._id, { action: 'maybe' }), res, boom);
  assert.equal(res.statusCode, 400);
  assert.equal((await ChainTarget.findById(t._id)).pending.value, 27);
});

test('a target belonging to another group cannot be decided', async () => {
  const other = await ChainTarget.create({
    groupId: new mongoose.Types.ObjectId(), metric: 'revenue', scope: 'chain',
    value: 1, pending: { value: 2 },
  });
  const res = mockRes();
  await decideTarget(ownerReq(other._id, { action: 'approve' }), res, boom);
  assert.equal(res.statusCode, 404);
  assert.equal((await ChainTarget.findById(other._id)).pending.value, 2);
});

test('the audit records the value that was actually approved or rejected', async () => {
  const a = await seedProposal();
  await decideTarget(ownerReq(a._id, { action: 'approve' }), mockRes(), boom);
  const approved = await ChainAuditLog.findOne({ groupId, action: 'target.approved' });
  assert.equal(approved.amount, 27);

  await ChainTarget.updateOne({ _id: a._id }, { $set: { pending: { value: 19 } } });
  await decideTarget(ownerReq(a._id, { action: 'reject' }), mockRes(), boom);
  const rejected = await ChainAuditLog.findOne({ groupId, action: 'target.rejected' });
  assert.equal(rejected.amount, 19);
});

test('deleting removes the target and records it', async () => {
  const t = await seedProposal();
  const res = mockRes();
  await deleteTarget(ownerReq(t._id), res, boom);
  assert.equal(res.body.ok, true);
  assert.equal(await ChainTarget.findById(t._id), null);
  assert.equal(await ChainAuditLog.countDocuments({ groupId, action: 'target.cleared' }), 1);
});

test("deleting another group's target does nothing", async () => {
  const other = await ChainTarget.create({ groupId: new mongoose.Types.ObjectId(), metric: 'revenue', scope: 'chain', value: 1 });
  const res = mockRes();
  await deleteTarget(ownerReq(other._id), res, boom);
  assert.equal(res.statusCode, 404);
  assert.ok(await ChainTarget.findById(other._id));
});

// ── The gate that is the whole point of the design ───────────────────────────

test('finance:approve does NOT open the target decision route', () => {
  // The CFO holds finance:approve for expenses. If target approval rode on it,
  // they would approve their own proposals and the gate would be decorative.
  const path = '/group/finance/targets/6a0e8bdc35155700d62aef1a/decision';
  assert.equal(canAccessGroupPath(['finance', 'finance:approve'], path, 'POST'), false);
});

test('no tick list at all opens the target decision or delete routes', () => {
  const path = '/group/finance/targets/6a0e8bdc35155700d62aef1a/decision';
  const del = '/group/finance/targets/6a0e8bdc35155700d62aef1a';
  for (const perms of [['finance'], ['finance', 'finance:targets'], ['overview', 'reports', 'finance', 'marketing', 'offers', 'branches']]) {
    assert.equal(canAccessGroupPath(perms, path, 'POST'), false);
    assert.equal(canAccessGroupPath(perms, del, 'DELETE'), false);
  }
});

test('the id-less targets route stays open to the finance module', () => {
  assert.equal(canAccessGroupPath(['finance'], '/group/finance/targets', 'GET'), true);
  assert.equal(canAccessGroupPath(['finance'], '/group/finance/targets', 'PUT'), true);
  assert.equal(canAccessGroupPath(['finance:targets'], '/group/finance/targets', 'GET'), true);
  // View-only on targets is not a licence to write one.
  assert.equal(canAccessGroupPath(['finance:targets'], '/group/finance/targets', 'PUT'), false);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/groupTargetOwner.test.js`
Expected: FAIL — `decideTarget` is not exported.

- [ ] **Step 3: Append the two handlers**

Add to the end of `server/src/controllers/groupTarget.controller.js`:

```js
/**
 * The owner's ruling on an executive's proposal.
 *
 * Owner-only and NOT gated by `finance:approve`: the CFO holds that permission
 * for expenses, so reusing it here would let them approve their own target
 * changes. See OWNER_ONLY in config/groupModules.js and requireChainOwner.
 */
export async function decideTarget(req, res, next) {
  try {
    const groupId = req.user?.groupId;
    if (!groupId) return res.status(404).json({ error: 'Group not found' });

    const { action, note } = req.body || {};
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ error: "action must be 'approve' or 'reject'." });
    }

    const actor = await resolveActor(req);
    // Filtered on an OPEN proposal, so two tabs deciding at once produce exactly
    // one winner and one honest 404 — never two audit rows for one decision.
    // Same first-to-ack shape as actGroupApproval and the print-job queue.
    const filter = { _id: req.params.tid, groupId, pending: { $ne: null } };

    let doc;
    let amount;
    if (action === 'approve') {
      // An aggregation-pipeline update so the promoted value comes from the
      // document itself. Reading pending.value first and writing it back would
      // approve a STALE number if a fresh proposal landed in between.
      doc = await ChainTarget.findOneAndUpdate(
        filter,
        [{ $set: { value: '$pending.value', pending: null, updatedBy: actor.id, updatedByName: actor.name } }],
        { new: true }
      );
      amount = doc?.value;
    } else {
      // new:false returns the PRE-image, which still carries the proposal — so
      // the audit records exactly the number that was rejected, with no
      // separate read to go stale.
      doc = await ChainTarget.findOneAndUpdate(filter, { $set: { pending: null } }, { new: false });
      amount = doc?.pending?.value;
    }
    if (!doc) return res.status(404).json({ error: 'No open proposal for that target.' });

    const def = financeMetric(doc.metric);
    await record(req, {
      groupId,
      action: action === 'approve' ? 'target.approved' : 'target.rejected',
      target: { type: 'target', id: doc._id, label: def?.label || doc.metric },
      amount,
      restaurantId: doc.restaurantId || null,
      note: note || '',
    });

    const fresh = action === 'approve' ? doc : await ChainTarget.findById(doc._id);
    res.json({ ok: true, target: fresh ? targetPayload(fresh) : null, status: action === 'approve' ? 'active' : 'unchanged' });
  } catch (err) { next(err); }
}

/** Removing a target is the owner's call — an executive may propose, not clear. */
export async function deleteTarget(req, res, next) {
  try {
    const groupId = req.user?.groupId;
    if (!groupId) return res.status(404).json({ error: 'Group not found' });

    // groupId in the FILTER, not checked afterwards: another chain's id must
    // miss, not match-then-fail.
    const doc = await ChainTarget.findOneAndDelete({ _id: req.params.tid, groupId });
    if (!doc) return res.status(404).json({ error: 'Target not found.' });

    const def = financeMetric(doc.metric);
    await record(req, {
      groupId,
      action: 'target.cleared',
      target: { type: 'target', id: doc._id, label: def?.label || doc.metric },
      amount: doc.value ?? undefined,
      restaurantId: doc.restaurantId || null,
    });

    res.json({ ok: true, id: String(doc._id) });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Close the paths to executives**

In `server/src/config/groupModules.js`, add to the `OWNER_ONLY` array, after the `/group/history` entry:

```js
  // Deciding a target is the owner's alone. Deliberately NOT `finance:approve`:
  // the CFO holds that for expenses, so reusing it would let them approve their
  // own proposals. Only the id-bearing paths are listed — /group/finance/targets
  // itself stays on the `finance` module so a CFO can read and propose.
  /^\/group\/finance\/targets\/[^/]+(\/|$)/,
```

- [ ] **Step 5: Mount the routes**

In `server/src/routes/group.routes.js`, after the two target routes from Task 5:

```js
// Owner-only, two independent gates: OWNER_ONLY in groupModules refuses
// executives by path, requireChainOwner refuses them by identity.
router.post('/group/finance/targets/:tid/decision', ...ownerGate, groupTarget.decideTarget);
router.delete('/group/finance/targets/:tid', ...ownerGate, groupTarget.deleteTarget);
```

Note `ownerGate` is declared at line 60, above the finance block, so it is in scope.

- [ ] **Step 6: Run the tests**

Run from `server/`: `node --test src/controllers/groupTargetOwner.test.js src/controllers/groupTarget.controller.test.js src/config/groupModules.test.js`
Expected: PASS. The drift guard proves both new routes resolve to a module (`chain-owner`).

- [ ] **Step 7: Bite-test the owner gate**

Temporarily comment out the new `OWNER_ONLY` regex. Re-run `groupTargetOwner.test.js` — "finance:approve does NOT open the target decision route" and "no tick list at all opens..." MUST fail. Restore and confirm green.

Then temporarily change the decision route from `...ownerGate` to `...chainGate`, run `node --test src/config/groupModules.test.js` to confirm the path is still mapped, restore, and re-run the full set.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/groupTarget.controller.js server/src/controllers/groupTargetOwner.test.js server/src/config/groupModules.js server/src/routes/group.routes.js
git commit -m "feat(chain): owner-only target approval, rejection and clearing"
```

---

### Task 7: Join targets onto the chain P&L

**Files:**
- Modify: `server/src/controllers/groupFinance.controller.js` — `buildPnlData`
- Test: `server/src/controllers/pnlTargetJoin.test.js` (create)

**Interfaces:**
- Consumes: `daysInRange`, `resolveTargets`, `targetsForRow`, `combinedTargets` (Task 4); `ChainTarget` (Task 3); `branchPnlRow` (Task 1).
- Produces: `attachTargets(payload, targetRows, from, to) -> payload` exported from `groupFinance.controller.js`. Mutates and returns the P&L payload, adding `targets` to every live branch row and to `combined`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/pnlTargetJoin.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { attachTargets } from './groupFinance.controller.js';

const payload = () => ({
  range: { from: '2026-08-01', to: '2026-08-30' },
  combined: { revenue: 1100000, foodCostPct: 29 },
  branches: [
    { restaurantId: 'r1', name: 'Andheri', live: true, revenue: 800000, foodCostPct: 28 },
    { restaurantId: 'r2', name: 'Bandra', live: true, revenue: 300000, foodCostPct: 31 },
  ],
});

test('a chain target reaches every branch, marked as inherited', () => {
  const out = attachTargets(payload(), [{ metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30 }], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[0].targets.foodCostPct.target, 30);
  assert.equal(out.branches[0].targets.foodCostPct.source, 'chain');
  assert.equal(out.branches[0].targets.foodCostPct.met, true);   // 28 <= 30
  assert.equal(out.branches[1].targets.foodCostPct.met, false);  // 31 > 30
});

test('a branch override replaces the inherited target on that branch only', () => {
  const out = attachTargets(payload(), [
    { metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30 },
    { metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 33 },
  ], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[0].targets.foodCostPct.source, 'chain');
  assert.equal(out.branches[1].targets.foodCostPct.source, 'branch');
  assert.equal(out.branches[1].targets.foodCostPct.met, true);   // 31 <= 33
});

test('a money target is scaled by the days in the requested range', () => {
  const out = attachTargets(payload(), [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[0].targets.revenue.target, 750000); // 25,000 × 30 days
  assert.equal(out.branches[0].targets.revenue.perDay, 25000);
});

test('a single-day view scales the same money target down to one day', () => {
  const p = payload();
  p.range = { from: '2026-08-11', to: '2026-08-11' };
  const out = attachTargets(p, [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-11', '2026-08-11');
  assert.equal(out.branches[0].targets.revenue.target, 25000);
});

test('the chain total sums money targets across covered branches', () => {
  const out = attachTargets(payload(), [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-01', '2026-08-30');
  assert.equal(out.combined.targets.revenue.target, 1500000); // both branches × 750,000
  assert.equal(out.combined.targets.revenue.met, false);
});

test('a dead branch gets no targets and is excluded from the chain verdict', () => {
  const p = payload();
  p.branches[1].live = false;
  const out = attachTargets(p, [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[1].targets, undefined);
  // Only the live branch counts, so the total target is one branch's worth.
  assert.equal(out.combined.targets.revenue.target, 750000);
  assert.equal(out.combined.targets.revenue.totalBranches, 1);
});

test('no targets at all leaves the payload as it was, with empty blocks', () => {
  const out = attachTargets(payload(), [], '2026-08-01', '2026-08-30');
  assert.deepEqual(out.combined.targets, {});
  assert.deepEqual(out.branches[0].targets, {});
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `server/`: `node --test src/controllers/pnlTargetJoin.test.js`
Expected: FAIL — `attachTargets` is not exported.

- [ ] **Step 3: Implement the join**

In `server/src/controllers/groupFinance.controller.js`, add these imports at the top:

```js
import ChainTarget from '../models/ChainTarget.js';
import { daysInRange, resolveTargets, targetsForRow, combinedTargets } from '../services/chainTarget.service.js';
```

Add this function above `buildPnlData`:

```js
/**
 * Hang the chain's targets off a P&L payload.
 *
 * Separated from the query so it can be tested without a database, and pure
 * apart from writing onto the payload it is handed.
 *
 * `from`/`to` are the RESOLVED range — the same values the report was actually
 * computed over — not `payload.range`, which keeps the caller's nulls so the
 * screen can tell "today" from an explicit single-day pick.
 */
export function attachTargets(payload, targetRows, from, to) {
  const days = daysInRange(from, to);
  for (const b of payload.branches) {
    // A branch that failed to compute gets nothing: a variance against a
    // missing number is worse than a blank.
    if (!b.live) continue;
    b.targets = targetsForRow(b, resolveTargets(targetRows, b.restaurantId), days);
  }
  const liveBlocks = payload.branches.filter((b) => b.live).map((b) => b.targets || {});
  payload.combined.targets = combinedTargets(liveBlocks, payload.combined);
  return payload;
}
```

Then, at the end of `buildPnlData`, replace the `return { range: { from, to }, combined, branches };` line with:

```js
  // One query for the whole group, resolved in memory. Deliberately NOT a
  // forEachBranch fan-out: targets all live on one collection keyed by group,
  // so fanning out would be N queries for data a single find already has.
  const targetRows = await ChainTarget.find({ groupId: group._id }).lean();
  return attachTargets({ range: { from, to }, combined, branches }, targetRows, f, t);
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `server/`: `node --test src/controllers/pnlTargetJoin.test.js src/controllers/pnlBranchRow.test.js`
Expected: PASS, 11 tests total.

- [ ] **Step 5: Confirm the server still boots**

Run from `server/`: `node -e "import('./src/app.js').then(() => console.log('app.js linked OK')).catch((e) => { console.error(e); process.exit(1); })"`
Expected: `app.js linked OK`. This catches an ESM link error from a missing or misspelled export before it reaches a browser.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/groupFinance.controller.js server/src/controllers/pnlTargetJoin.test.js
git commit -m "feat(chain): annotate the chain P&L with resolved targets"
```

---

### Task 8: The Targets editor

**Files:**
- Modify: `client/src/api/group.js`
- Create: `client/src/components/group/finance/TargetsTab.jsx`
- Modify: `client/src/pages/group/GroupFinance.jsx:52-57` (the `TABS` array) and the `TabIcon` switch
- Test: `client/src/components/group/finance/__tests__/TargetsTab.test.jsx` (create)

**Interfaces:**
- Consumes: `FINANCE_METRICS`, `financeMetric` from `../../../config/financeMetrics.js`.
- Produces, from `client/src/api/group.js`:
  - `getGroupTargets() -> Promise<{ targets, metrics }>`
  - `putGroupTarget(body) -> Promise<{ ok, target, status }>`
  - `decideGroupTarget(id, action, note) -> Promise<{ ok, target, status }>`
  - `deleteGroupTarget(id) -> Promise<{ ok, id }>`
- Produces: default-exported `TargetsTab` component. Props: none — it loads its own data.

- [ ] **Step 1: Add the API functions**

In `client/src/api/group.js`, after the `actGroupApproval` line:

```js
export const getGroupTargets = () => axiosInstance.get('/group/finance/targets').then((r) => r.data);
export const putGroupTarget = (body) => axiosInstance.put('/group/finance/targets', body).then((r) => r.data);
export const decideGroupTarget = (id, action, note) =>
  axiosInstance.post(`/group/finance/targets/${id}/decision`, { action, note }).then((r) => r.data);
export const deleteGroupTarget = (id) => axiosInstance.delete(`/group/finance/targets/${id}`).then((r) => r.data);
```

- [ ] **Step 2: Write the failing component test**

Create `client/src/components/group/finance/__tests__/TargetsTab.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/group.js', () => ({
  getGroupTargets: vi.fn(),
  putGroupTarget: vi.fn(),
  decideGroupTarget: vi.fn(),
  deleteGroupTarget: vi.fn(),
  getGroupMe: vi.fn(),
}));

import { getGroupTargets, putGroupTarget, decideGroupTarget, getGroupMe } from '../../../../api/group.js';
import TargetsTab from '../TargetsTab.jsx';

const OWNER = { member: null, branches: [{ restaurantId: 'r1', name: 'Andheri' }] };
const CFO = { member: { title: 'CFO', permissions: ['finance'], branches: [] }, branches: [{ restaurantId: 'r1', name: 'Andheri' }] };

beforeEach(() => {
  vi.clearAllMocks();
  getGroupTargets.mockResolvedValue({ targets: [], metrics: [] });
  getGroupMe.mockResolvedValue(OWNER);
});

describe('TargetsTab', () => {
  it('lists every targetable metric even before any target exists', async () => {
    render(<TargetsTab />);
    expect(await screen.findByText('Food cost')).toBeInTheDocument();
    expect(screen.getByText('Revenue')).toBeInTheDocument();
    expect(screen.getByText('Net margin')).toBeInTheDocument();
  });

  it('shows a money target as a per-day figure and a ratio as a percentage', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 't1', metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000, pending: null },
        { id: 't2', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
      ],
      metrics: [],
    });
    render(<TargetsTab />);
    expect(await screen.findByText(/25,000\s*\/\s*day/i)).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
  });

  it('an executive sees their pending proposal and no approve control', async () => {
    getGroupMe.mockResolvedValue(CFO);
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30,
        pending: { value: 27, proposedByName: 'Priya', note: '' } }],
      metrics: [],
    });
    render(<TargetsTab />);
    expect(await screen.findByText(/waiting for the owner/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
  });

  it('the owner sees approve and reject on a pending proposal', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [{ id: 't1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30,
        pending: { value: 27, proposedByName: 'Priya', note: '' } }],
      metrics: [],
    });
    decideGroupTarget.mockResolvedValue({ ok: true });
    render(<TargetsTab />);
    const approve = await screen.findByRole('button', { name: /approve/i });
    await userEvent.click(approve);
    await waitFor(() => expect(decideGroupTarget).toHaveBeenCalledWith('t1', 'approve', ''));
  });

  it('saving a money target sends the per-day value, not the monthly one', async () => {
    putGroupTarget.mockResolvedValue({ ok: true, status: 'active' });
    render(<TargetsTab />);
    // `$` anchors past the sibling "Revenue target period" select.
    const input = await screen.findByLabelText(/revenue target$/i);
    await userEvent.clear(input);
    await userEvent.type(input, '25000');
    await userEvent.click(screen.getByRole('button', { name: /save revenue/i }));
    await waitFor(() =>
      expect(putGroupTarget).toHaveBeenCalledWith(expect.objectContaining({ metric: 'revenue', scope: 'chain', value: 25000 })));
  });

  it('a monthly figure is divided to per-day before it is sent, and shown first', async () => {
    putGroupTarget.mockResolvedValue({ ok: true, status: 'active' });
    render(<TargetsTab />);
    await screen.findByLabelText(/revenue target$/i);
    await userEvent.selectOptions(screen.getByLabelText(/revenue target period/i), 'month');
    await userEvent.type(screen.getByLabelText(/revenue target$/i), '750000');
    // The CFO sees what will be stored before storing it.
    expect(await screen.findByText(/25,000\s*\/\s*day/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save revenue/i }));
    await waitFor(() =>
      expect(putGroupTarget).toHaveBeenCalledWith(expect.objectContaining({ metric: 'revenue', value: 25000 })));
  });

  it('surfaces a server refusal instead of failing silently', async () => {
    putGroupTarget.mockRejectedValue({ response: { data: { error: 'Food cost is a percentage — it cannot exceed 100.' } } });
    render(<TargetsTab />);
    const input = await screen.findByLabelText(/food cost target/i);
    await userEvent.clear(input);
    await userEvent.type(input, '150');
    await userEvent.click(screen.getByRole('button', { name: /save food cost/i }));
    expect(await screen.findByText(/cannot exceed 100/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group/finance/__tests__/TargetsTab.test.jsx`
Expected: FAIL — cannot resolve `../TargetsTab.jsx`.

- [ ] **Step 4: Write the component**

Create `client/src/components/group/finance/TargetsTab.jsx`:

```jsx
import { useEffect, useState, useCallback } from 'react';
import { FINANCE_METRICS } from '../../../config/financeMetrics.js';
import { getGroupMe, getGroupTargets, putGroupTarget, decideGroupTarget, deleteGroupTarget } from '../../../api/group.js';
import { Panel, SectionTitle, ReportHead, LoadingState, ErrorState } from '../reports/ui.jsx';

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 6 8 15l-4-4" />
    </svg>
  );
}
function ClockIcon() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.5 2" />
    </svg>
  );
}

const inrPlain = (n) => Number(n || 0).toLocaleString('en-IN');

/** How a stored value reads back to a human. Money is per-day; ratio is a percentage. */
function displayValue(metric, value) {
  if (value === null || value === undefined) return null;
  return metric.kind === 'money' ? `₹${inrPlain(value)} / day` : `${value}%`;
}

/**
 * The chain's finance targets.
 *
 * Every metric is listed whether or not it has a target — an absent row would
 * make "no target" indistinguishable from "metric not supported", and the CFO
 * would have no way to discover what they are allowed to set.
 */
export default function TargetsTab() {
  const [rows, setRows] = useState([]);
  const [branches, setBranches] = useState([]);
  const [member, setMember] = useState(undefined);
  const [drafts, setDrafts] = useState({});
  // Per-metric input unit for money targets. The STORED value is always
  // per-day; this only decides what the CFO types, because owners think in
  // monthly figures and doing the division in their head is where mistakes
  // of a factor of thirty come from.
  const [units, setUnits] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [me, data] = await Promise.all([getGroupMe(), getGroupTargets()]);
      setMember(me?.member ?? null);
      setBranches(me?.branches || []);
      setRows(data?.targets || []);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not load targets.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // `member` is null for the chain owner. Only the owner decides proposals —
  // deliberately not `finance:approve`, which the CFO holds for expenses.
  const isOwner = member === null;
  const canPropose = isOwner || (member?.permissions || []).includes('finance');

  const chainRowFor = (key) => rows.find((r) => r.metric === key && r.scope === 'chain') || null;

  /** What a typed figure means once stored: money is always per-day. */
  const perDayValue = (metric, raw) => {
    const n = Number(raw);
    if (metric.kind !== 'money' || units[metric.key] !== 'month') return n;
    return Math.round((n / 30) * 100) / 100;
  };

  const save = async (metric) => {
    const raw = drafts[metric.key];
    setBusy(metric.key); setError('');
    try {
      await putGroupTarget({ metric: metric.key, scope: 'chain', value: perDayValue(metric, raw) });
      setDrafts((d) => ({ ...d, [metric.key]: undefined }));
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not save that target.');
    } finally { setBusy(''); }
  };

  const decide = async (id, action) => {
    setBusy(id); setError('');
    try { await decideGroupTarget(id, action, ''); await load(); }
    catch (e) { setError(e?.response?.data?.error || e?.message || 'Could not record that decision.'); }
    finally { setBusy(''); }
  };

  const clear = async (id) => {
    setBusy(id); setError('');
    try { await deleteGroupTarget(id); await load(); }
    catch (e) { setError(e?.response?.data?.error || e?.message || 'Could not clear that target.'); }
    finally { setBusy(''); }
  };

  return (
    <div className="space-y-4">
      <ReportHead
        eyebrow="Targets"
        title="Chain targets"
        hint="One number per metric. Every branch inherits it unless you override that branch."
      />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && (
        <Panel>
          <SectionTitle hint={isOwner
            ? 'Your changes apply straight away.'
            : 'Your changes go to the chain owner to approve.'}>
            Every metric
          </SectionTitle>
          <ul className="divide-y divide-gray-100">
            {FINANCE_METRICS.map((m) => {
              const row = chainRowFor(m.key);
              const current = displayValue(m, row?.value);
              const draft = drafts[m.key];
              const inputId = `target-${m.key}`;
              return (
                <li key={m.key} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-gray-900">{m.label}</p>
                    <p className="text-xs text-gray-500">
                      {m.direction === 'min' ? 'Aim to stay above' : 'Aim to stay below'}
                      {' · '}
                      {m.kind === 'money' ? 'per day' : 'percentage'}
                    </p>
                    {row?.pending ? (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        <ClockIcon />
                        {displayValue(m, row.pending.value)} proposed
                        {row.pending.proposedByName ? ` by ${row.pending.proposedByName}` : ''}
                        {isOwner ? '' : ' — waiting for the owner'}
                      </p>
                    ) : null}
                  </div>

                  <div className="text-right">
                    <p className="text-sm font-semibold text-gray-900">{current || <span className="text-gray-400">No target</span>}</p>
                    {row?.value !== null && row?.value !== undefined ? (
                      <p className="inline-flex items-center gap-1 text-[11px] text-green-700"><CheckIcon />Active</p>
                    ) : null}
                  </div>

                  {canPropose ? (
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-2">
                        <label className="sr-only" htmlFor={inputId}>{`${m.label} target`}</label>
                        <input
                          id={inputId}
                          type="number"
                          min="0"
                          inputMode="decimal"
                          value={draft ?? ''}
                          onChange={(e) => setDrafts((d) => ({ ...d, [m.key]: e.target.value }))}
                          placeholder={m.kind === 'money' ? 'amount' : '%'}
                          className="w-28 rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-900"
                        />
                        {m.kind === 'money' ? (
                          <>
                            <label className="sr-only" htmlFor={`${inputId}-unit`}>{`${m.label} target period`}</label>
                            <select
                              id={`${inputId}-unit`}
                              value={units[m.key] || 'day'}
                              onChange={(e) => setUnits((u) => ({ ...u, [m.key]: e.target.value }))}
                              className="rounded-md border border-gray-200 px-2 py-1.5 text-xs text-gray-700"
                            >
                              <option value="day">per day</option>
                              <option value="month">per month</option>
                            </select>
                          </>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy === m.key || draft === undefined || draft === ''}
                          onClick={() => save(m)}
                          className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-40"
                        >
                          {`Save ${m.label}`}
                        </button>
                      </div>
                      {/* Show the number that will actually be stored, before it
                          is stored. A monthly figure silently divided by 30 is
                          how a target ends up wrong by a factor of thirty with
                          nobody able to see where it happened. */}
                      {m.kind === 'money' && units[m.key] === 'month' && draft ? (
                        <p className="text-[11px] text-gray-500">
                          Saves as ₹{inrPlain(perDayValue(m, draft))} / day
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* An executive never sees a control that will 403 — a primary
                      action that dead-ends reads as broken software rather than
                      as a boundary. Same rule as BranchStatusBoard. */}
                  {isOwner && row?.pending ? (
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={busy === row.id} onClick={() => decide(row.id, 'approve')}
                        className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-40">
                        Approve
                      </button>
                      <button type="button" disabled={busy === row.id} onClick={() => decide(row.id, 'reject')}
                        className="rounded-md border border-gray-200 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40">
                        Reject
                      </button>
                    </div>
                  ) : null}

                  {isOwner && row && row.value !== null && row.value !== undefined ? (
                    <button type="button" disabled={busy === row.id} onClick={() => clear(row.id)}
                      className="text-xs font-medium text-red-600 hover:underline disabled:opacity-40">
                      Clear
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {branches.length > 1 ? (
            <p className="mt-3 text-xs text-gray-500">
              These apply to all {branches.length} branches, including any branch you open later.
            </p>
          ) : null}
        </Panel>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Register the tab**

In `client/src/pages/group/GroupFinance.jsx`:

1. Add the import beside the other tab imports:

```js
import TargetsTab from '../../components/group/finance/TargetsTab.jsx';
```

2. Add to the `TABS` array, after the `approvals` entry:

```js
  { key: 'targets', label: 'Targets', Component: TargetsTab },
```

3. In `TabIcon`, add before the fallback `return`:

```jsx
  if (tab === 'targets') return <svg {...common}><circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="3" /><path d="M10 3v2M10 15v2M3 10h2M15 10h2" /></svg>;
```

- [ ] **Step 6: Run the test to verify it passes**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group/finance/__tests__/TargetsTab.test.jsx`
Expected: PASS, 7 tests.

- [ ] **Step 7: Confirm no `dark:` classes crept in**

Run from the repo root: `grep -n "dark:" client/src/components/group/finance/TargetsTab.jsx`
Expected: no output. Any match must be removed — the console shells are hard light and `dark:` fires from the visitor's OS.

- [ ] **Step 8: Commit**

```bash
git add client/src/api/group.js client/src/components/group/finance/TargetsTab.jsx client/src/components/group/finance/__tests__/TargetsTab.test.jsx client/src/pages/group/GroupFinance.jsx
git commit -m "feat(chain): Targets tab on the chain Finance screen"
```

---

### Task 9: Per-branch overrides in the editor

The chain default is set. This adds the disclosure that lets one branch depart from it — a new-format outlet on a 35% food cost while the rest hold 30%.

**Files:**
- Modify: `client/src/components/group/finance/TargetsTab.jsx`
- Test: `client/src/components/group/finance/__tests__/TargetsTabOverrides.test.jsx` (create)

**Interfaces:**
- Consumes: `putGroupTarget`, `deleteGroupTarget` (Task 8); the `branches` array from `getGroupMe()`, entries shaped `{ restaurantId, name, city, logo, access, isActive }`.
- Produces: no new exports. `TargetsTab` gains a per-metric expandable branch list.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/group/finance/__tests__/TargetsTabOverrides.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/group.js', () => ({
  getGroupTargets: vi.fn(),
  putGroupTarget: vi.fn(),
  decideGroupTarget: vi.fn(),
  deleteGroupTarget: vi.fn(),
  getGroupMe: vi.fn(),
}));

import { getGroupTargets, putGroupTarget, deleteGroupTarget, getGroupMe } from '../../../../api/group.js';
import TargetsTab from '../TargetsTab.jsx';

const ME = {
  member: null,
  branches: [
    { restaurantId: 'r1', name: 'Andheri', access: 'full', isActive: true },
    { restaurantId: 'r2', name: 'Bandra', access: 'full', isActive: true },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  getGroupMe.mockResolvedValue(ME);
  getGroupTargets.mockResolvedValue({
    targets: [{ id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null }],
    metrics: [],
  });
});

describe('TargetsTab per-branch overrides', () => {
  it('hides the branch list until it is asked for', async () => {
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    expect(screen.queryByText('Andheri')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByText('Andheri')).toBeInTheDocument();
    expect(screen.getByText('Bandra')).toBeInTheDocument();
  });

  it('shows a branch with no override as inheriting the chain figure', async () => {
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findAllByText(/inherits 30%/i)).toHaveLength(2);
  });

  it('saves an override against the branch, not the chain', async () => {
    putGroupTarget.mockResolvedValue({ ok: true, status: 'active' });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    const input = await screen.findByLabelText(/food cost target for bandra/i);
    await userEvent.type(input, '35');
    await userEvent.click(screen.getByRole('button', { name: /save bandra/i }));
    await waitFor(() => expect(putGroupTarget).toHaveBeenCalledWith({
      metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 35,
    }));
  });

  it('an existing override reads as an override, and can be dropped back to the default', async () => {
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 35, pending: null },
      ],
      metrics: [],
    });
    deleteGroupTarget.mockResolvedValue({ ok: true });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByText(/overridden to 35%/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /use the chain target for bandra/i }));
    await waitFor(() => expect(deleteGroupTarget).toHaveBeenCalledWith('b1'));
  });

  it('an executive can propose an override but never remove one', async () => {
    getGroupMe.mockResolvedValue({ ...ME, member: { title: 'CFO', permissions: ['finance'], branches: [] } });
    getGroupTargets.mockResolvedValue({
      targets: [
        { id: 'c1', metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30, pending: null },
        { id: 'b1', metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 35, pending: null },
      ],
      metrics: [],
    });
    render(<TargetsTab />);
    await screen.findByText('Food cost');
    await userEvent.click(screen.getByRole('button', { name: /override food cost per branch/i }));
    expect(await screen.findByRole('button', { name: /save bandra/i })).toBeInTheDocument();
    // Clearing is owner-only on the server; a control that 403s reads as broken.
    expect(screen.queryByRole('button', { name: /use the chain target for bandra/i })).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group/finance/__tests__/TargetsTabOverrides.test.jsx`
Expected: FAIL — no "Override … per branch" control exists.

- [ ] **Step 3: Add the disclosure**

In `client/src/components/group/finance/TargetsTab.jsx`, add an `open` state beside the others:

```jsx
  const [open, setOpen] = useState({});
```

Add these helpers beside `chainRowFor`:

```jsx
  const branchRowFor = (key, rid) =>
    rows.find((r) => r.metric === key && r.scope === 'branch' && r.restaurantId === rid) || null;

  const saveBranch = async (metric, rid) => {
    const dk = `${metric.key}:${rid}`;
    setBusy(dk); setError('');
    try {
      await putGroupTarget({ metric: metric.key, scope: 'branch', restaurantId: rid, value: perDayValue(metric, drafts[dk]) });
      setDrafts((d) => ({ ...d, [dk]: undefined }));
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not save that override.');
    } finally { setBusy(''); }
  };
```

Then, inside the `<li>` for each metric, after the closing tag of the chain-level controls and still inside the `<li>`, add the disclosure. Change the `<li>` wrapper from a single flex row to a column holding the row plus the panel:

```jsx
                <li key={m.key} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    {/* …everything the row already contained, unchanged… */}
                  </div>

                  {branches.length > 1 && canPropose ? (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => setOpen((o) => ({ ...o, [m.key]: !o[m.key] }))}
                        className="text-xs font-medium text-primary-700 hover:underline"
                      >
                        {`Override ${m.label} per branch`}
                      </button>

                      {/* Rendered only when asked for. Nine metrics × N branches
                          on screen at once turns the one number that matters —
                          the chain default — into a needle in a grid. */}
                      {open[m.key] ? (
                        <ul className="mt-2 space-y-2 rounded-lg bg-gray-50 p-3">
                          {branches.map((b) => {
                            const br = branchRowFor(m.key, b.restaurantId);
                            const dk = `${m.key}:${b.restaurantId}`;
                            const fieldId = `t-${m.key}-${b.restaurantId}`;
                            return (
                              <li key={b.restaurantId} className="flex flex-wrap items-center gap-2">
                                <span className="min-w-0 flex-1 truncate text-sm text-gray-900">{b.name}</span>
                                <span className="text-[11px] text-gray-500">
                                  {br && br.value !== null && br.value !== undefined
                                    ? `Overridden to ${displayValue(m, br.value)}`
                                    : `Inherits ${displayValue(m, chainRowFor(m.key)?.value) || 'no target'}`}
                                </span>
                                <label className="sr-only" htmlFor={fieldId}>{`${m.label} target for ${b.name}`}</label>
                                <input
                                  id={fieldId}
                                  type="number"
                                  min="0"
                                  inputMode="decimal"
                                  value={drafts[dk] ?? ''}
                                  onChange={(e) => setDrafts((d) => ({ ...d, [dk]: e.target.value }))}
                                  className="w-24 rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-900"
                                />
                                <button
                                  type="button"
                                  disabled={busy === dk || !drafts[dk]}
                                  onClick={() => saveBranch(m, b.restaurantId)}
                                  className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-40"
                                >
                                  {`Save ${b.name}`}
                                </button>
                                {isOwner && br ? (
                                  <button
                                    type="button"
                                    disabled={busy === br.id}
                                    onClick={() => clear(br.id)}
                                    className="text-xs font-medium text-gray-600 hover:underline disabled:opacity-40"
                                  >
                                    {`Use the chain target for ${b.name}`}
                                  </button>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                </li>
```

Note the override input has no per-day/per-month select: it inherits the metric row's unit via `perDayValue`, so switching the chain row to "per month" switches its overrides too. That is deliberate — two independent unit pickers for the same metric is how one gets saved in the wrong one.

- [ ] **Step 4: Run both TargetsTab suites**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group/finance/__tests__/TargetsTab.test.jsx src/components/group/finance/__tests__/TargetsTabOverrides.test.jsx`
Expected: PASS, 12 tests. Task 8's suite must still be green — the `<li>` restructure is the only change to what it exercises.

- [ ] **Step 5: Bite-test the owner-only clear control**

Temporarily change `{isOwner && br ? (` to `{br ? (`. Re-run — "an executive can propose an override but never remove one" MUST fail. Restore and confirm green.

- [ ] **Step 6: Commit**

```bash
git add client/src/components/group/finance/TargetsTab.jsx client/src/components/group/finance/__tests__/TargetsTabOverrides.test.jsx
git commit -m "feat(chain): per-branch target overrides in the chain Targets editor"
```

---

### Task 10: Show the verdict on the P&L

**Files:**
- Modify: `client/src/components/group/finance/PnlTab.jsx`
- Test: `client/src/components/group/finance/__tests__/PnlTabTargets.test.jsx` (create)

**Interfaces:**
- Consumes: the `targets` block that Task 7 attaches to `combined` and to each live branch row.
- Produces: no new exports. `PnlTab` renders a verdict beside each metric that has one.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/group/finance/__tests__/PnlTabTargets.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/group.js', () => ({
  getGroupPnl: vi.fn(),
  enterBranchApi: vi.fn(),
  groupReportExportUrl: vi.fn(() => '#'),
}));

import { getGroupPnl } from '../../../../api/group.js';
import PnlTab from '../PnlTab.jsx';

const RANGE = { from: '2026-08-01', to: '2026-08-30' };

const withTargets = {
  range: RANGE,
  combined: {
    revenue: 1100000, cogs: 330000, grossProfit: 770000, labour: 200000, operating: 100000,
    netProfit: 470000, netMarginPct: 42.7, grossMarginPct: 70, foodCostPct: 30,
    targets: {
      foodCostPct: { target: 28, actual: 30, met: false, direction: 'max', kind: 'ratio', coveredBranches: 2, totalBranches: 2 },
    },
  },
  branches: [
    { restaurantId: 'r1', name: 'Andheri', live: true, access: 'full', revenue: 800000, netProfit: 340000, netMarginPct: 42.5, foodCostPct: 27,
      targets: { foodCostPct: { target: 28, actual: 27, met: true, direction: 'max', kind: 'ratio', source: 'chain' } } },
    { restaurantId: 'r2', name: 'Bandra', live: true, access: 'full', revenue: 300000, netProfit: 130000, netMarginPct: 43.3, foodCostPct: 39,
      targets: { foodCostPct: { target: 28, actual: 39, met: false, direction: 'max', kind: 'ratio', source: 'branch' } } },
  ],
};

const renderTab = () => render(<MemoryRouter><PnlTab range={RANGE} /></MemoryRouter>);

beforeEach(() => vi.clearAllMocks());

describe('PnlTab target annotation', () => {
  it('states met and missed in words, not only in colour', async () => {
    getGroupPnl.mockResolvedValue(withTargets);
    renderTab();
    expect(await screen.findByText(/on target/i)).toBeInTheDocument();
    expect(screen.getAllByText(/over target|under target/i).length).toBeGreaterThan(0);
  });

  it('leads with the gap as a number, not only a percentage', async () => {
    getGroupPnl.mockResolvedValue(withTargets);
    renderTab();
    // Bandra ran 39% against a 28% target — 11 points over, and that number is
    // what the CFO acts on.
    expect(await screen.findByText(/11\.0 pts over target/i)).toBeInTheDocument();
  });

  it('marks a branch whose target was overridden', async () => {
    getGroupPnl.mockResolvedValue(withTargets);
    renderTab();
    expect(await screen.findByText(/branch target/i)).toBeInTheDocument();
  });

  it('says how many branches a partial chain target covers, and gives no verdict', async () => {
    getGroupPnl.mockResolvedValue({
      ...withTargets,
      combined: { ...withTargets.combined, targets: { revenue: { partial: true, coveredBranches: 1, totalBranches: 2, direction: 'min', kind: 'money' } } },
    });
    renderTab();
    expect(await screen.findByText(/1 of 2 branches/i)).toBeInTheDocument();
  });

  it('says the chain targets disagree rather than inventing an average', async () => {
    getGroupPnl.mockResolvedValue({
      ...withTargets,
      combined: { ...withTargets.combined, targets: { foodCostPct: { mixed: true, direction: 'max', kind: 'ratio' } } },
    });
    renderTab();
    expect(await screen.findByText(/differs by branch/i)).toBeInTheDocument();
  });

  it('renders unchanged when the payload carries no targets at all', async () => {
    const { targets, ...combined } = withTargets.combined;
    getGroupPnl.mockResolvedValue({
      ...withTargets, combined,
      branches: withTargets.branches.map(({ targets: _t, ...b }) => b),
    });
    renderTab();
    expect(await screen.findByText('Chain P&L')).toBeInTheDocument();
    expect(screen.queryByText(/on target/i)).toBeNull();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group/finance/__tests__/PnlTabTargets.test.jsx`
Expected: FAIL — no "on target" text is rendered.

- [ ] **Step 3: Add the verdict rendering**

In `client/src/components/group/finance/PnlTab.jsx`, add these helpers above the component:

```jsx
function TargetMetIcon({ met }) {
  const common = { viewBox: '0 0 20 20', width: 12, height: 12, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  return met
    ? <svg {...common}><path d="M16 6 8 15l-4-4" /></svg>
    : <svg {...common}><path d="M10 6v5M10 14v.01" /></svg>;
}

/**
 * The verdict for one metric.
 *
 * The state is carried by an icon AND a label, never by colour alone: the whole
 * point of the annotation is that someone glancing at the row learns whether the
 * number was good, and colour alone excludes anyone who cannot distinguish it.
 */
function TargetVerdict({ entry, showTarget = false }) {
  if (!entry) return null;
  if (entry.mixed) {
    return <span className="text-[11px] text-gray-500">Target differs by branch</span>;
  }
  if (entry.partial) {
    return (
      <span className="text-[11px] text-gray-500">
        Target covers {entry.coveredBranches} of {entry.totalBranches} branches
      </span>
    );
  }

  const fmt = (n) => (entry.kind === 'money'
    ? `₹${Math.round(n).toLocaleString('en-IN')}`
    : `${Number(n).toFixed(1)} pts`);

  // The GAP is the headline, not the percentage. "₹60,000 under target" is
  // something a CFO can act on; "8% below" needs a second calculation before it
  // means anything.
  const delta = Math.abs(entry.actual - entry.target);
  // Derived from the numbers, never from `direction`: "over" has to mean the
  // actual sits above the target, whichever way good happens to point.
  const above = entry.actual > entry.target;
  const word = entry.met
    ? (delta < 0.005 ? 'On target' : `On target · ${fmt(delta)} clear`)
    : `${fmt(delta)} ${above ? 'over' : 'under'} target`;
  const targetLabel = entry.kind === 'money' ? `₹${Number(entry.target).toLocaleString('en-IN')}` : `${entry.target}%`;

  return (
    <span
      title={`Target ${targetLabel}`}
      className={`inline-flex items-center gap-1 text-[11px] font-semibold ${entry.met ? 'text-green-700' : 'text-red-700'}`}
    >
      <TargetMetIcon met={entry.met} />
      {word}
      {showTarget ? <span className="font-normal text-gray-500">of {targetLabel}</span> : null}
      {entry.source === 'branch' ? <span className="font-normal text-gray-500">· branch target</span> : null}
    </span>
  );
}
```

Then, inside the returned JSX, add a targets strip under the `StatBand` — insert it directly after the `</StatBand>`-producing element and before the `<Panel>` that holds the combined P&L:

```jsx
          {Object.keys(payload?.combined?.targets || {}).length ? (
            <Panel>
              <SectionTitle hint="How the chain did against the targets you set.">Against target</SectionTitle>
              <ul className="flex flex-wrap gap-x-6 gap-y-2">
                {Object.entries(payload.combined.targets).map(([key, entry]) => (
                  <li key={key} className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">{key.replace(/Pct$/, '')}</span>
                    <TargetVerdict entry={entry} showTarget />
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
```

Finally, widen the Detail table so each branch's food-cost figure carries its verdict. Replace the `Detail` `LedgerTable` block with:

```jsx
            <LedgerTable
              head={['Branch', 'Revenue', 'Net profit', 'Net %', 'Food cost %', 'Against target']}
              right={[1, 2, 3, 4]} mono={[1, 2, 3, 4]}
              rows={branches.map((b) => [
                b.name,
                inr(b.revenue),
                inr(b.netProfit),
                `${Number(b.netMarginPct || 0).toFixed(1)}%`,
                `${Number(b.foodCostPct || 0).toFixed(1)}%`,
                <TargetVerdict key={`${b.restaurantId}-t`} entry={b.targets?.foodCostPct} />,
              ])}
              empty="No P&L data for this window." />
```

- [ ] **Step 4: Run the test to verify it passes**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group/finance/__tests__/PnlTabTargets.test.jsx`
Expected: PASS, 6 tests.

If `LedgerTable` renders cells with `String(cell)` rather than as React children, the last test will show `[object Object]`. In that case change the `rows` entry to a plain string built from the same fields (`entry.met ? 'On target' : 'Over target'`) and render the icon in a `<Panel>` list instead — do NOT change `LedgerTable`, which four other tabs share.

- [ ] **Step 5: Confirm the whole chain client suite is green**

Run from `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/components/group src/pages/group src/config`
Expected: PASS. Compare any failure against `git stash`-ed base — five client failures are known pre-existing on this branch and are not yours to fix.

- [ ] **Step 6: Check for `dark:` classes**

Run from the repo root: `grep -n "dark:" client/src/components/group/finance/PnlTab.jsx`
Expected: no output.

- [ ] **Step 7: Commit**

```bash
git add client/src/components/group/finance/PnlTab.jsx client/src/components/group/finance/__tests__/PnlTabTargets.test.jsx
git commit -m "feat(chain): show each branch's P&L against its target"
```

---

## Final verification

- [ ] Run the full server chain suite from `server/`:

```bash
node --test src/config/financeMetrics.test.js src/config/groupModules.test.js \
  src/models/chainTarget.model.test.js src/services/chainTarget.service.test.js \
  src/controllers/pnlBranchRow.test.js src/controllers/pnlTargetJoin.test.js \
  src/controllers/groupTarget.controller.test.js src/controllers/groupTargetOwner.test.js \
  src/controllers/chainAuditMembers.test.js src/controllers/chainAuditMoney.test.js \
  src/controllers/groupMarketing.controller.test.js
```

- [ ] Confirm the app still links: `node -e "import('./src/app.js').then(() => console.log('OK'))"` from `server/`.
- [ ] Confirm no target route is ungoverned — the drift guard in `groupModules.test.js` covers this and must be green.
- [ ] Two known-pre-existing server failures (`getCashPosition two-pool`, `expenses.controller summary` in the full suite) and five client failures are NOT caused by this work. Verify against the base commit before investigating.
