# Assigned Tasks — Stage 2 (Compliance & the COO view) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** One aggregation, two groupings — an outlet's Report tab and the COO's cross-branch ranking, reading the daily checklist **and** assigned tasks together, with numbers that are honest about what was actually owed.

**Architecture:** A **pure** `opsCompliance.service.js` normalises `OpsRun` entries and `OpsTask` docs into one "work item" shape, then aggregates. Purity is the point: every counting rule is testable without Mongo, and the loader on top is four lines. The chain caller runs the same code per branch through `forEachBranch`.

**Tech Stack:** Node 20+ ESM, Mongoose 8, `node:test`, Vitest + Testing Library, React 18 + Tailwind.

**Spec:** `docs/superpowers/specs/2026-08-18-ops-compliance-and-coo-view-design.md`, as amended by the Stage 2 section of `2026-08-18-ops-assigned-tasks-design.md` (reads both sources; adds on-time, flag and resubmission columns; four columns, never one invented score).

## Global Constraints

- **`flags.ops` gates everything.** Sip & Kush only.
- **Icons are inline `<svg>`.** Never emoji. Palette `gray-*` / `primary-*` / `surface-*`. No `dark:` variants.
- **Server tests `node:test`**; client tests `npx vitest run` from `client/` (**there is no `npm test` script there**).
- **Bite-test every counting rule** — break it, watch the number change, restore.
- **Fixture discipline.** Make the item count, person count, day count and branch count **four different numbers**. Percentages are exactly the trap where two quantities coincide.
- Work in `/Users/dashdub/Documents/SaaS/Chain-Product` on `chain-product`.

---

### Task 1: The pure aggregation

**Files:**
- Create: `server/src/services/opsCompliance.service.js`
- Test: `server/src/services/opsCompliance.service.test.js`

**Produces:**
- `normaliseRunEntries(runs, today)` → `WorkItem[]`
- `normaliseTasks(tasks, today)` → `WorkItem[]`
- `buildComplianceReport({ items, from, to })` → the four views + totals
- `RANGE_MAX_DAYS = 90`, `rangeProblem(from, to)`

**The `WorkItem` shape** — one thing that was owed on one day:

```
{ source: 'checklist'|'task', ymd, key, label, assignee, proof,
  state: 'done'|'pending'|'never_fired', auto,
  doerId, doerName, photoUrls[],
  onTime: true|false|null, flagged: bool, resubmissions: number }
```

**The three states, and the one that decides whether the number is honest:**

| State | Rule |
|---|---|
| `done` | checklist entry `status === 'done'` (auto or by hand); task `submitted` or `accepted` |
| `pending` | not done, and still could be |
| `never_fired` | has an `autoSource`, still pending, **and its business day has ended** |

`never_fired` is **excluded from the denominator** and reported as its own count. Only a *past* day can produce it — today's un-fired auto task is ordinary `pending`, because it may still fire this evening.

**Attribution, stated exactly** (this is the rule most likely to be got wrong):
- Assigned **by name** → counts to that person whether done or not.
- Assigned **by role** and done → counts to whoever did it, numerator and denominator both.
- Assigned **by role** and not done → **`unclaimed`**, tagged with the role. Never silently dropped, and never blamed on an individual who was never named.

A person who only ever picks up role work therefore sits at 100%. That is correct — they did everything they touched — and it is exactly why the report shows **volume beside rate** and never collapses them into one score.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/services/opsCompliance.service.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  normaliseRunEntries, normaliseTasks, buildComplianceReport, rangeProblem, RANGE_MAX_DAYS,
} from './opsCompliance.service.js';

const oid = () => new mongoose.Types.ObjectId();
const TODAY = '2026-08-18';

// ── normalisation ─────────────────────────────────────────────────────────
test('a ticked checklist entry is done, and says who did it', () => {
  const ramesh = oid();
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Open the till', status: 'done', doneBy: ramesh, doneByName: 'Ramesh', proof: 'none' },
  ] }], TODAY);
  assert.equal(item.state, 'done');
  assert.equal(item.source, 'checklist');
  assert.equal(item.doerName, 'Ramesh');
  assert.equal(item.auto, false);
});

test('an auto-satisfied entry counts as done, and is labelled so', () => {
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Stock submitted', status: 'done', auto: true, autoSource: 'stock_submitted' },
  ] }], TODAY);
  assert.equal(item.state, 'done');
  assert.equal(item.auto, true, 'it was done; a person simply did not do it');
});

test('an auto entry whose signal never fired on a PAST day is never_fired', () => {
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Aggregator back on', status: 'pending', autoSource: 'aggregator_live' },
  ] }], TODAY);
  assert.equal(item.state, 'never_fired');
});

test("the SAME entry today is ordinary pending — it may still fire this evening", () => {
  const [item] = normaliseRunEntries([{ date: TODAY, entries: [
    { taskId: oid(), label: 'Aggregator back on', status: 'pending', autoSource: 'aggregator_live' },
  ] }], TODAY);
  assert.equal(item.state, 'pending', 'never_fired must need a day that has ENDED');
});

test('a hand-tickable entry left undone on a past day is pending, not never_fired', () => {
  // never_fired is only for signal-fed work. A person who did not do their job
  // must not be excused by it.
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Wipe the counter', status: 'pending' },
  ] }], TODAY);
  assert.equal(item.state, 'pending');
});

test('a submitted or accepted task is done; open and flagged are not', () => {
  const base = { _id: oid(), title: 'Deep clean', dueYmd: '2026-08-17', assignee: { kind: 'role', role: 'kitchen' }, history: [] };
  const states = ['submitted', 'accepted', 'open', 'flagged'].map(
    (status) => normaliseTasks([{ ...base, status }], TODAY)[0].state,
  );
  assert.deepEqual(states, ['done', 'done', 'pending', 'pending']);
});

test('a task never has never_fired — no autoSource, so nothing excuses it', () => {
  const [item] = normaliseTasks([{ _id: oid(), title: 'X', dueYmd: '2026-08-01', status: 'open', assignee: {}, history: [] }], TODAY);
  assert.equal(item.state, 'pending');
});

test('on-time is measured against the due time, and is null without one', () => {
  const mk = (dueTime, submittedAt) => normaliseTasks([{
    _id: oid(), title: 'X', dueYmd: '2026-08-17', dueTime, status: 'submitted',
    submittedAt: new Date(submittedAt), assignee: {}, history: [],
  }], TODAY)[0].onTime;
  assert.equal(mk('18:00', '2026-08-17T12:00:00Z'), true, '17:30 IST beats 18:00');
  assert.equal(mk('18:00', '2026-08-17T14:00:00Z'), false, '19:30 IST misses it');
  assert.equal(mk('', '2026-08-17T14:00:00Z'), null, 'no due time, no judgement');
});

test('a resubmission is counted, and a flag is remembered after it is fixed', () => {
  const [item] = normaliseTasks([{
    _id: oid(), title: 'Deep clean', dueYmd: '2026-08-17', status: 'submitted', assignee: {}, history: [
      { action: 'created' }, { action: 'assigned' },
      { action: 'submitted' }, { action: 'flagged' }, { action: 'submitted' },
    ],
  }], TODAY);
  assert.equal(item.flagged, true, 'a fixed flag still happened');
  assert.equal(item.resubmissions, 1, 'two submissions is one resubmission');
});

// ── aggregation ───────────────────────────────────────────────────────────
const item = (over = {}) => ({
  source: 'checklist', ymd: '2026-08-17', key: 'k1', label: 'A task',
  assignee: { kind: 'role', role: 'kitchen' }, proof: 'none',
  state: 'done', auto: false, doerId: null, doerName: '', photoUrls: [],
  onTime: null, flagged: false, resubmissions: 0, ...over,
});

test('never_fired is excluded from the denominator, and reported on its own', () => {
  // 5 items: 3 done, 1 pending, 1 never_fired -> 3/4, not 3/5.
  const r = buildComplianceReport({ items: [
    item(), item({ key: 'k2' }), item({ key: 'k3' }),
    item({ key: 'k4', state: 'pending' }),
    item({ key: 'k5', state: 'never_fired' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.totals.owed, 4, 'never_fired is not owed');
  assert.equal(r.totals.done, 3);
  assert.equal(r.totals.neverFired, 1);
  assert.equal(r.totals.rate, 75);
});

test('a range where nothing was owed reports null, not 0%', () => {
  // 0% reads as total failure; null reads as "nothing was due", which is true.
  const r = buildComplianceReport({ items: [item({ state: 'never_fired' })], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.totals.rate, null);
});

test('a named assignee is counted whether they did it or not', () => {
  const ramesh = oid(), priya = oid();
  const r = buildComplianceReport({ items: [
    item({ key: 'a', assignee: { kind: 'staff', staffId: ramesh }, state: 'done', doerId: ramesh, doerName: 'Ramesh' }),
    item({ key: 'b', assignee: { kind: 'staff', staffId: ramesh }, state: 'pending' }),
    item({ key: 'c', assignee: { kind: 'staff', staffId: priya }, state: 'done', doerId: priya, doerName: 'Priya' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  const r1 = r.people.find((p) => String(p.staffId) === String(ramesh));
  // 2 owed, 1 done, 50% — three different numbers.
  assert.equal(r1.owed, 2);
  assert.equal(r1.done, 1);
  assert.equal(r1.rate, 50);
  assert.equal(r.people.find((p) => String(p.staffId) === String(priya)).rate, 100);
});

test('a role task nobody did lands in unclaimed, never on a person', () => {
  const r = buildComplianceReport({ items: [
    item({ key: 'a', assignee: { kind: 'role', role: 'kitchen' }, state: 'pending' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.people.length, 0, 'nobody is blamed for work never assigned to them');
  assert.equal(r.unclaimed.length, 1);
  assert.equal(r.unclaimed[0].role, 'kitchen');
  assert.equal(r.unclaimed[0].count, 1);
});

test('a role task someone DID is credited to them', () => {
  const ramesh = oid();
  const r = buildComplianceReport({ items: [
    item({ key: 'a', assignee: { kind: 'role', role: 'kitchen' }, state: 'done', doerId: ramesh, doerName: 'Ramesh' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.people[0].name, 'Ramesh');
  assert.equal(r.people[0].rate, 100);
  assert.equal(r.unclaimed.length, 0);
});

test('per-task rates surface the line that is unrealistic, not the person', () => {
  const r = buildComplianceReport({ items: [
    item({ key: 'fryer', label: 'Deep clean the fryer', state: 'pending' }),
    item({ key: 'fryer', label: 'Deep clean the fryer', ymd: '2026-08-16', state: 'pending' }),
    item({ key: 'till', label: 'Open the till', state: 'done' }),
  ], from: '2026-08-16', to: '2026-08-17' });
  const fryer = r.tasks.find((t) => t.key === 'fryer');
  assert.equal(fryer.owed, 2);
  assert.equal(fryer.done, 0);
  assert.equal(fryer.rate, 0);
  assert.equal(r.tasks.find((t) => t.key === 'till').rate, 100);
});

test('the trend has one row per day that had work, in date order', () => {
  const r = buildComplianceReport({ items: [
    item({ ymd: '2026-08-16', state: 'done' }),
    item({ ymd: '2026-08-16', key: 'k2', state: 'pending' }),
    item({ ymd: '2026-08-17', key: 'k3', state: 'done' }),
  ], from: '2026-08-16', to: '2026-08-17' });
  assert.deepEqual(r.trend.map((d) => d.ymd), ['2026-08-16', '2026-08-17']);
  assert.equal(r.trend[0].rate, 50);
  assert.equal(r.trend[1].rate, 100);
});

test('photo proof is collected with enough context to be reviewed', () => {
  const r = buildComplianceReport({ items: [
    item({ key: 'a', label: 'Opening photo', photoUrls: ['u1', 'u2'], doerName: 'Ramesh' }),
    item({ key: 'b', photoUrls: [] }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.photos.length, 2, 'one row per photo, not per task');
  assert.equal(r.photos[0].label, 'Opening photo');
  assert.equal(r.photos[0].doerName, 'Ramesh');
  assert.equal(r.photos[0].ymd, '2026-08-17');
});

test('the task-only columns are reported separately from the rate', () => {
  const r = buildComplianceReport({ items: [
    item({ source: 'task', key: 'a', onTime: true }),
    item({ source: 'task', key: 'b', onTime: false, flagged: true, resubmissions: 1 }),
    item({ source: 'task', key: 'c', onTime: null }),
  ], from: '2026-08-17', to: '2026-08-17' });
  // 3 items, 2 judgeable for lateness, 1 on time, 1 flag — four numbers.
  assert.equal(r.totals.onTime, 1);
  assert.equal(r.totals.onTimeOf, 2, 'the one with no due time is not judged');
  assert.equal(r.totals.flagged, 1);
  assert.equal(r.totals.resubmissions, 1);
});

test('both sources land in one report', () => {
  const r = buildComplianceReport({ items: [
    item({ source: 'checklist', key: 'a', state: 'done' }),
    item({ source: 'task', key: 'b', state: 'pending' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.totals.owed, 2);
  assert.equal(r.totals.bySource.checklist, 1);
  assert.equal(r.totals.bySource.task, 1);
});

// ── range ─────────────────────────────────────────────────────────────────
test('90 days is accepted and 91 is refused', () => {
  assert.equal(RANGE_MAX_DAYS, 90);
  assert.equal(rangeProblem('2026-05-21', '2026-08-18'), null, '90 days inclusive');
  assert.match(rangeProblem('2026-05-20', '2026-08-18'), /90 days/);
});

test('a backwards or malformed range is refused', () => {
  assert.match(rangeProblem('2026-08-18', '2026-08-17'), /before|after|order/i);
  assert.match(rangeProblem('friday', '2026-08-18'), /date/i);
});
```

- [ ] **Step 2: Run to verify it fails** — `cd server && node --test src/services/opsCompliance.service.test.js`. Expected: module not found.

- [ ] **Step 3: Implement `server/src/services/opsCompliance.service.js`** to satisfy exactly those tests. Required behaviour, restated so it is not inferred from the tests alone:
  - `rate` is a whole-number percentage, or **`null`** when nothing was owed — never `0`.
  - `never_fired` is excluded from every denominator: totals, per-person, per-task and per-day.
  - `people[]` sorted worst-rate first (that is the reason the screen is opened), `tasks[]` likewise.
  - `trend[]` sorted by `ymd` ascending, one row per day that had work.
  - `photos[]` is one row **per photo**, carrying `{ url, label, ymd, doerName }`.
  - `totals.bySource` counts owed items per source.
  - `onTime` compares `submittedAt` against `dueYmd` + `dueTime` **in IST** — the same business clock `todayYmd` uses.

- [ ] **Step 4: Run to verify it passes.** Expected: 21 tests.

- [ ] **Step 5: Bite-test the two rules the whole report rests on**
  1. Fold `never_fired` back into the denominator. `never_fired is excluded…` must FAIL (75 → 60). Restore.
  2. Make role-assigned undone items attribute to a person instead of `unclaimed`. `a role task nobody did…` must FAIL. Restore.

- [ ] **Step 6: Commit** — `feat(ops): the compliance aggregation, honest about what was owed`

---

### Task 2: The outlet report route

**Files:**
- Modify: `server/src/controllers/opsRun.controller.js` — add `getReport`
- Modify: `server/src/routes/ops.routes.js` — one route
- Test: `server/src/controllers/opsReport.controller.test.js`

**Route:** `GET /:restaurantId/ops/report?from&to`, through `buildGate` (owner/manager, then id shape, outlet match, `flags.ops`).

- [ ] **Step 1** Write `loadComplianceItems(restaurantId, from, to, today)` in `opsCompliance.service.js` — loads `OpsRun` in `[from, to]` and `OpsTask` in `[from, to]`, normalises both, concatenates. Four lines plus the queries; keep the aggregation pure above it.
- [ ] **Step 2** `getReport`: default range = last 30 days ending today (IST), `rangeProblem` refuses anything longer than 90 or malformed with a 400, then `buildComplianceReport`. Respond `{ from, to, ...report }`.
- [ ] **Step 3** Test: default range is 30 days and ends today; an explicit 91-day range 400s; a 90-day one does not; another outlet's runs never appear (`restaurantId` in the **filter**, not a post-filter).
- [ ] **Step 4** Bite-test the tenancy filter: drop `restaurantId` from the query and watch the cross-outlet test go red.
- [ ] **Step 5** Commit — `feat(ops): an outlet can read its own compliance report`

---

### Task 3: The chain compliance route

**Files:**
- Modify: `server/src/controllers/groupOperations.controller.js` — add `getGroupCompliance`
- Modify: `server/src/config/groupModules.js` + `client/src/config/groupModules.js` — add the `compliance` segment
- Modify: `server/src/routes/group.routes.js` — one route
- Test: `server/src/controllers/groupCompliance.controller.test.js`

**Declare the segment in the same commit as the route** — the governance guard computes the hollow set from the live router and fails the build in both directions.

- [ ] **Step 1** `summariseCompliance(rows)`, pure and exported: one row per branch carrying `{ restaurantId, name, error, notEnabled, totals }`, plus a chain average that **excludes `notEnabled` and errored branches**. A branch with `flags.ops` off is `not_enabled`, never 0% — the chain-level twin of the `never_fired` mistake.
- [ ] **Step 2** Tests: 4 branches — one healthy, one errored, one `notEnabled`, one healthy-with-different-numbers. Assert the errored and not-enabled rows survive with `totals: null`, and that the average is over the **two** healthy branches only. Bite-test by including them and watching the average move.
- [ ] **Step 3** Route `GET /group/operations/compliance` through `chainGate`, reusing `forEachBranch` and `loadComplianceItems`.
- [ ] **Step 4** Run the governance guard: `node --test src/config/groupModulesGovernance.test.js src/config/groupModules.test.js src/config/groupModulesComingSoon.test.js`
- [ ] **Step 5** Commit — `feat(chain): the COO's cross-branch compliance view`

---

### Task 4: The outlet Report tab

**Files:**
- Modify: `client/src/api/ops.js` — `getOpsReport(rid, from, to)`
- Create: `client/src/components/ops/ComplianceReport.jsx`
- Modify: `client/src/pages/owner/OpsPage.jsx` — a fourth tab, owner/manager only
- Test: `client/src/components/ops/__tests__/ComplianceReport.test.jsx`

The component is shared with the chain drill-in (Task 5) — that is the whole point of one aggregation, so it takes a report object and renders, doing no fetching of its own.

- [ ] **Step 1** Tests: renders the four views; shows `never_fired` as its own count and **not** inside the percentage; shows "No work was due" rather than 0% when `rate` is null; shows volume beside every rate; a person with no misses and a person with several are distinguishable.
- [ ] **Step 2** Build it. Rate, volume, on-time and flags as **four columns**, denominator always visible. No composite score.
- [ ] **Step 3** Add the Report tab to `OpsPage` (owner/manager only — a cashier has no business reading the whole outlet's rates). **Add the new API exports to all four `vi.mock` factories** for `api/ops.js`, or every OpsPage test fails with "No export is defined".
- [ ] **Step 4** `npx vitest run src/components/ops src/pages/owner/__tests__/OpsPage.test.jsx`
- [ ] **Step 5** Commit — `feat(ops): the outlet Report tab`

---

### Task 5: The chain Compliance view

**Files:**
- Modify: `client/src/api/group.js` — `getGroupCompliance(from, to)`
- Modify: `client/src/pages/group/GroupOperations.jsx` — Tasks / Compliance tabs
- Test: `client/src/pages/group/__tests__/GroupOperations.test.jsx` — extend

- [ ] **Step 1** Tests: branches ranked worst first; an errored branch says **"Could not be read"**; a `notEnabled` branch says **"Not using Operations yet"** and is visibly outside the ranking; drilling into a branch renders the same `ComplianceReport` component the outlet tab uses.
- [ ] **Step 2** Build it. No `dark:` variants.
- [ ] **Step 3** `npx vitest run src/pages/group` and `npx vite build`
- [ ] **Step 4** Commit — `feat(chain): rank branches by compliance, honestly`

---

## Done when

- A percentage is never over work that could not have been done.
- A branch not using Operations, and a branch that failed to load, are both visibly different from a branch at 0%.
- A role task nobody did is `unclaimed`, not blamed on a person.
- The outlet Report tab and the chain drill-in render through the same component.
- `npm run test:node` in `server/` shows no NEW failures against the 5 pre-existing ones, and `npx vitest run` in `client/` passes.
