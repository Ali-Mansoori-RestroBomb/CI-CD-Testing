# Daily Register Auto-Close + Easier Counting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The inventory v2 Daily register closes itself at end of day by applying what was counted, and the page is quick to fill in.

**Architecture:**
- A count now stores the time it was taken and the expected-stock inputs at that moment. Closing applies the difference (a signed delta through `applyStockChange`) instead of overwriting stock.
- One close routine (`services/v2/closeRegister.js`) is shared by the manual submit and by the existing hourly sweep, which now auto-closes days that have counts and still marks empty days `missed`.
- The page gets compact rows, Enter-to-next, filters and search, an always-usable Close button with the right confirm per role, an auto-close notice, and a date rollover.

**Tech Stack:**
- Server: Node 20 ESM, Express, Mongoose, `node:test` with `mongodb-memory-server`.
- Client: React, Vite, Tailwind, Vitest with Testing Library.

**Spec:** `docs/superpowers/specs/2026-09-29-daily-register-autoclose-and-ux-design.md`

## Global Constraints

- Every change to `IngredientV2.stock` goes through `applyStockChange` (`server/src/services/v2/stockLedger.service.js`). Every server test asserts `verifyLedgerInvariant(RID).ok === true` after stock moves.
- PATCH writes no stock (spec §4.4; existing rule in `patchRegister`).
- Blind count: the expected figure appears only after a count is saved (spec D9).
- Auto-close time: 03:00 outlet time the day after the register's date, or `settings.businessDayStart` + 1h if later. Anything older than yesterday closes on the next sweep (spec D5).
- A day with no counts becomes `missed` and moves no stock (D2).
- An amber/red counted row with no reason gets `varianceReason: 'not_explained'` on auto-close only. A client may never send `not_explained` (D3).
- Owners and managers may close by hand with rows uncounted, via `allowUncounted: true`. Cashiers may not. Anyone closing by hand needs reasons on amber/red rows (D7).
- An auto-close is a normal `submitted` register with a submission `{ auto: true, by: null }`, so Reopen works unchanged (D8).
- Old draft entries that have `counted` but no `countedAt` fall back to today's rule: live expected and `{ set: counted }`. No migration.
- UI copy is exactly as written in this plan. No emoji; inline SVG only.
- Server tests run with `node --test <file>`. Do not pipe test output to `tail`.
- Client tests: `cd client && npx vitest run <path>`.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`. Stage files explicitly (never `git add -A`: the working tree has unrelated changes).

## Review Focus

1. **A count edited after it was saved.** The expected-stock snapshot is re-taken at the new save, not left at the first one. Test: Task 1 (c).
2. **A sweep racing a person pressing Close** on the same register. Exactly one closes it, with one set of ledger rows. Test: Task 3 (f).
3. **The auto-close fails halfway** (`applyStockChange` throws). The register goes back to `draft` with its counts intact, and the next hourly run retries. Test: Task 3 (g).
4. **A cashier sends `allowUncounted: true` by hand.** Still 400. Test: Task 2 (d).
5. **The page left open across midnight.** On focus it moves to the new date instead of PATCHing yesterday's closed register. Test: Task 5 (e).

---

## File Structure

**Server**
- Create `server/src/services/v2/registerBody.js`: `movementSince`, `buildRegisterBody`, `autoCloseMinutes`, `formatClock`. Moved out of the controller so the service layer can use them without importing a controller.
- Create `server/src/services/v2/closeRegister.js`: the one close routine.
- Modify `server/src/models/v2/DailyStock.js`: new entry, submission and document fields; the `not_explained` reason.
- Modify `server/src/controllers/v2/register.controller.js`:
  - PATCH takes count-time snapshots.
  - Submit calls `closeRegister` and accepts `allowUncounted`.
  - It imports the moved helpers.
- Modify `server/src/services/v2/closeMissedRegisters.js`: `isDue`, auto-close through `closeRegister`, and missed only for empty days.
- Tests:
  - `server/src/controllers/v2/register.controller.test.js` (extend)
  - `server/src/services/v2/closeMissedRegisters.test.js` (update and extend)
  - `server/src/services/v2/closeRegister.test.js` (new)

**Client**
- Modify `client/src/api/registerV2.js`: `submitRegister(rid, date, body)`.
- Modify `client/src/pages/owner/inventory/v2/RegisterRow.jsx`: compact layout, Enter-to-next, and the `not_explained` label.
- Modify `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx`:
  - filters and search
  - the location-heading rule
  - the auto-close notice and the auto-closed summary
  - the date rollover
  - focus helpers
- Modify `client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx`: the new close logic and the confirm.
- Tests in `client/src/pages/owner/inventory/v2/__tests__/`: `registerRow.test.jsx`, `dailyRegisterV2.test.jsx` and `registerSubmit.test.jsx` (extend).

---

### Task 1: Count-time snapshot (model + PATCH + body)

**Files:**
- Create: `server/src/services/v2/registerBody.js`
- Modify: `server/src/models/v2/DailyStock.js`
- Modify: `server/src/controllers/v2/register.controller.js` (remove the local `movementSince` and `buildRegisterBody` and import them; change `patchRegister`)
- Test: `server/src/controllers/v2/register.controller.test.js`

**Interfaces:**
- Produces:
  - `movementSince(restaurantId, ingredientIds, since) → Promise<Map<string,{purchases,theoretical}>>`
  - `buildRegisterBody(restaurantId, doc, dateParam) → Promise<Body>`. Each row gains `countedAt: string|null`. For rows with `countedAt`, `purchases`, `theoretical`, `expected` and the variance use the snapshot. `Body` gains `autoCloseTime: 'HH:mm'`, `autoClosedAt: string|null`, `autoSummary: {applied, uncounted, notExplained}|null`.
  - `autoCloseMinutes(businessDayStart: string) → number` (minutes after local midnight)
  - `formatClock(minutes) → 'HH:mm'`
  - `DailyStock` exports `VARIANCE_REASONS` (now including `not_explained`) and `CLIENT_VARIANCE_REASONS` (without it).

- [ ] **Step 1: Write the failing tests** (append to the `patchRegister` describe block in `register.controller.test.js`)

```js
  it('(n) a saved count snapshots the time and the expected-stock inputs at that moment', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });

    const res = mockRes();
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 7.5 }] } }), res, (e) => { throw e; });

    const entry = (await DailyStock.findOne({ restaurantId: RID }).lean()).entries[0];
    assert.ok(entry.countedAt instanceof Date, 'countedAt stamped');
    assert.equal(entry.purchasesAtCount, 0);
    assert.equal(entry.theoreticalAtCount, 2);
    assert.equal(res.body.rows[0].expected, 8);
    assert.equal(res.body.rows[0].countedAt !== null, true);
    await assertInvariant();
  });

  it('(o) the variance stays pinned to the count, not to sales made after it', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 7.5 }] } }), mockRes(), (e) => { throw e; });

    // Six more sold after the count.
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -6 }], { type: 'consumption', referenceType: 'order' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].expected, 8, 'expected is the figure at count time');
    assert.equal(res.body.rows[0].variance, 0.5, 'usage 2.5 against theoretical 2');
  });

  it('(c2) editing a count re-takes the snapshot; clearing it clears the snapshot', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const put = (counted) => ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted }] } }), mockRes(), (e) => { throw e; });

    await put(9);
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -3 }], { type: 'consumption', referenceType: 'order' });
    await put(6.8);
    let entry = (await DailyStock.findOne({ restaurantId: RID }).lean()).entries[0];
    assert.equal(entry.theoreticalAtCount, 3, 're-taken at the second save');

    await put(null);
    entry = (await DailyStock.findOne({ restaurantId: RID }).lean()).entries[0];
    assert.equal(entry.countedAt, null);
    assert.equal(entry.purchasesAtCount, null);
    assert.equal(entry.theoreticalAtCount, null);
  });

  it('(p) a client may not send the system reason not_explained', async () => {
    const ing = await make({ name: 'Milk', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(ing._id), varianceReason: 'not_explained' }] } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(q) the body names the auto-close time from businessDayStart', async () => {
    await makeRestaurant({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '04:30' } });
    await make({ name: 'Milk', countCadence: 'daily' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.autoCloseTime, '05:30');
    assert.equal(res.body.autoClosedAt, null);
    assert.equal(res.body.autoSummary, null);
  });
```

Also add a unit block (new `describe`) in the same file:

```js
describe('autoCloseMinutes', () => {
  it('defaults to 03:00, and to businessDayStart + 1h when that is later', async () => {
    const { autoCloseMinutes, formatClock } = await import('../../services/v2/registerBody.js');
    assert.equal(formatClock(autoCloseMinutes('00:00')), '03:00');
    assert.equal(formatClock(autoCloseMinutes(undefined)), '03:00');
    assert.equal(formatClock(autoCloseMinutes('01:30')), '03:00');
    assert.equal(formatClock(autoCloseMinutes('04:30')), '05:30');
    assert.equal(formatClock(autoCloseMinutes('23:30')), '23:59', 'never rolls past the day');
    assert.equal(formatClock(autoCloseMinutes('garbage')), '03:00');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/controllers/v2/register.controller.test.js`
Expected: the new tests fail. (n) fails because `countedAt` is undefined, (p) gets status 200, (q) gets `autoCloseTime` undefined, and the `registerBody.js` import fails.

- [ ] **Step 3: Model changes** in `server/src/models/v2/DailyStock.js`

Replace the `VARIANCE_REASONS` block with:

```js
const VARIANCE_REASONS = [
  'wastage', 'theft', 'spillage', 'measurement_error',
  'unrecorded_usage', 'received_unlogged', 'other',
  // Written only by the system, when a day auto-closes with an amber/red row
  // nobody explained (spec D3). Never accepted from a client.
  'not_explained',
];

/** What a person may pick. `not_explained` is the system's, never theirs. */
const CLIENT_VARIANCE_REASONS = VARIANCE_REASONS.filter((r) => r !== 'not_explained');
```

In `EntrySchema`, after `counted`, add:

```js
    // The moment the count was saved, and the expected-stock inputs at that
    // moment. Closing applies (counted − expected-at-count) as a correction, so
    // sales made after the count survive the close (spec §3). null together.
    countedAt: { type: Date, default: null },
    purchasesAtCount: { type: Number, default: null },
    theoreticalAtCount: { type: Number, default: null },
```

In `SubmissionSchema`, add `auto: { type: Boolean, default: false },`.

In `DailyStockSchema`, after `missedAt`, add:

```js
    /** Set when the hourly sweep closed this register by applying what was counted. */
    autoClosedAt: { type: Date, default: null },
    autoSummary: {
      type: new Schema(
        { applied: Number, uncounted: Number, notExplained: Number },
        { _id: false },
      ),
      default: null,
    },
```

Change the export line to `export { VARIANCE_REASONS, CLIENT_VARIANCE_REASONS };`.

- [ ] **Step 4: Create `server/src/services/v2/registerBody.js`**

Move `movementSince` and `buildRegisterBody` out of the controller **verbatim**, including their doc comments, then change `buildRegisterBody` as below. The file header:

```js
import mongoose from 'mongoose';
import StockLog from '../../models/v2/StockLog.js';
import Ingredient from '../../models/v2/Ingredient.js';
import Restaurant from '../../models/Restaurant.js';
import { computeVariance } from './variance.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/** Default auto-close: 03:00 outlet time (spec D5). */
export const AUTO_CLOSE_DEFAULT_MINUTES = 3 * 60;

/**
 * Minutes after local midnight at which yesterday's register auto-closes:
 * 03:00, or businessDayStart + 1h when that is later — spec D5. Capped at
 * 23:59 so a late business-day start never rolls the close into the next day.
 */
export function autoCloseMinutes(businessDayStart) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(businessDayStart || ''));
  const start = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  return Math.min(Math.max(AUTO_CLOSE_DEFAULT_MINUTES, start + 60), 23 * 60 + 59);
}

/** 185 → '03:05'. */
export function formatClock(minutes) {
  const h = Math.floor(minutes / 60);
  const mm = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
```

`export` both moved functions. Inside `buildRegisterBody`:

1. Add `Restaurant.findById(restaurantId).select('settings.businessDayStart').lean()` to the `Promise.all`, as the fourth element `outlet`.
2. Replace the row mapping with:

```js
  const rows = doc.entries.map((e) => {
    const m = movement.get(String(e.ingredientId)) || { purchases: 0, theoretical: 0 };
    // A count carries its own snapshot of purchases/theoretical from the moment
    // it was saved (spec §3). Rows counted before this existed, and uncounted
    // rows, use the live figures — today's behaviour.
    const pinned = e.countedAt != null && e.purchasesAtCount != null && e.theoreticalAtCount != null;
    const purchases = round3(pinned ? e.purchasesAtCount : m.purchases);
    const theoretical = round3(pinned ? e.theoreticalAtCount : m.theoretical);
    const v = computeVariance({ opening: e.opening, purchases, theoretical, counted: e.counted });
    return {
      ingredientId: String(e.ingredientId),
      name: nameById.get(String(e.ingredientId)) || '(deleted)',
      unit: e.unit,
      location: e.location || 'unassigned',
      opening: round3(e.opening),
      purchases,
      theoretical,
      expected: round3(e.opening + purchases - theoretical),
      counted: e.counted,
      countedAt: pinned ? new Date(e.countedAt).toISOString() : null,
      variance: v.variance,
      variancePercent: v.variancePercent,
      band: v.band,
      varianceReason: e.varianceReason,
      varianceNote: e.varianceNote,
    };
  });
```

3. Add to the returned object, after `status`:

```js
    autoCloseTime: formatClock(autoCloseMinutes(outlet?.settings?.businessDayStart)),
    autoClosedAt: doc.autoClosedAt ? new Date(doc.autoClosedAt).toISOString() : null,
    autoSummary: doc.autoSummary
      ? { applied: doc.autoSummary.applied, uncounted: doc.autoSummary.uncounted, notExplained: doc.autoSummary.notExplained }
      : null,
```

In the controller:
- Delete the local `movementSince` and `buildRegisterBody`.
- Add `import { movementSince, buildRegisterBody } from '../../services/v2/registerBody.js';`.
- Remove the now-unused `StockLog` import only if nothing else in the file uses it. `reopenRegister` uses `StockLog`, so keep it.
- Change the reasons import to `import DailyStock, { CLIENT_VARIANCE_REASONS } from '../../models/v2/DailyStock.js';`.

- [ ] **Step 5: Change `patchRegister`**

In the validation loop, replace `!VARIANCE_REASONS.includes(u.varianceReason)` with `!CLIENT_VARIANCE_REASONS.includes(u.varianceReason)`.

Before the `arrayFilters` loop, add:

```js
    // Snapshot the expected-stock inputs for every row being COUNTED in this
    // patch, at this instant (spec §3). One ledger read for the whole patch.
    const now = new Date();
    const countingIds = matched
      .filter(([, u]) => u.counted !== undefined && u.counted !== null)
      .map(([entry]) => entry.ingredientId);
    const movementNow = countingIds.length
      ? await movementSince(restaurantId, countingIds, doc.openedAt || doc.createdAt)
      : new Map();
```

Inside the loop, replace the `if (u.counted !== undefined) { ... }` block with:

```js
      if (u.counted !== undefined) {
        const counted = u.counted === null ? null : round3(u.counted);
        rowSet.counted = counted;
        if (counted === null) {
          // (keep the existing explanatory comment here verbatim)
          rowSet.variance = null;
          rowSet.variancePercent = null;
          rowSet.band = null;
          rowSet.countedAt = null;
          rowSet.purchasesAtCount = null;
          rowSet.theoreticalAtCount = null;
        } else {
          const m = movementNow.get(String(entry.ingredientId)) || { purchases: 0, theoretical: 0 };
          rowSet.countedAt = now;
          rowSet.purchasesAtCount = round3(m.purchases);
          rowSet.theoreticalAtCount = round3(m.theoretical);
        }
      }
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/v2/register.controller.test.js`
Expected: all pass, including the 52 existing tests. Existing test (h) sets `counted` directly with no `countedAt`, so it exercises the fallback path and must still pass unchanged.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/v2/DailyStock.js server/src/services/v2/registerBody.js server/src/controllers/v2/register.controller.js server/src/controllers/v2/register.controller.test.js
git commit -m "feat(inventory-v2): register counts keep the expected stock at the moment they were taken

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: One close routine: corrections, partial close, submit

**Files:**
- Create: `server/src/services/v2/closeRegister.js`
- Create: `server/src/services/v2/closeRegister.test.js`
- Modify: `server/src/controllers/v2/register.controller.js` (`submitRegister`)
- Test: `server/src/controllers/v2/register.controller.test.js`

**Interfaces:**
- Consumes: `buildRegisterBody` (Task 1). Body rows carry `countedAt`, `expected`, `band` and `varianceReason`.
- Produces:
  - `closeRegister(doc, { dateParam, body?, by?, auto?, now? })`
  - It resolves to `{ claimed: false }` when another close won, or `{ claimed: true, applied, submitId, body, counted, uncounted, notExplained }`.
  - It throws only when `applyStockChange` or the post-apply freeze throws, with the same release semantics as today's submit.
  - `isCounted(row) → boolean`

- [ ] **Step 1: Write the failing tests**, in `server/src/services/v2/closeRegister.test.js`

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, DailyStock, ledger, closeRegister;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'closeRegisterTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  DailyStock = (await import('../../models/v2/DailyStock.js')).default;
  ledger = await import('./stockLedger.service.js');
  ({ closeRegister } = await import('./closeRegister.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), DailyStock.deleteMany({})]);
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', countCadence: 'daily', ...fields });
async function assertInvariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
}
/** A draft opened at `openedAt` with `opening` snapshotted from live stock. */
async function openDraft(ings, openedAt = new Date(Date.now() - 60_000)) {
  const fresh = await Ingredient.find({ _id: { $in: ings.map((i) => i._id) } }).lean();
  return DailyStock.create({
    restaurantId: RID, date: new Date('2026-09-28T00:00:00Z'), openedAt,
    entries: fresh.map((i) => ({ ingredientId: i._id, unit: i.unit, location: 'unassigned', opening: i.stock })),
  });
}
const stockOf = async (id) => (await Ingredient.findById(id).lean()).stock;

describe('closeRegister', () => {
  it('(a) applies a pinned count as a correction, keeping sales made after the count', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    // Counted 7.5 when 2 had sold: expected 8, so the correction is -0.5.
    doc.entries[0].counted = 7.5;
    doc.entries[0].countedAt = new Date();
    doc.entries[0].purchasesAtCount = 0;
    doc.entries[0].theoreticalAtCount = 2;
    await doc.save();
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });
    // Six more sold after the count.
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: -6 }], { type: 'consumption', referenceType: 'order' });

    const r = await closeRegister(doc, { dateParam: '2026-09-28', by: null });
    assert.equal(r.claimed, true);
    assert.equal(await stockOf(milk._id), 1.5, '10 - 8 sold - 0.5 correction');
    await assertInvariant();
  });

  it('(b) an unpinned (pre-existing) count still applies as set, today\'s rule', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 9;
    await doc.save();
    await closeRegister(doc, { dateParam: '2026-09-28' });
    assert.equal(await stockOf(milk._id), 9);
    await assertInvariant();
  });

  it('(c) uncounted rows keep their stock and their lastCountedAt', async () => {
    const milk = await make({ name: 'Milk' });
    const rice = await make({ name: 'Rice' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }, { ingredientId: rice._id, delta: 5 }], { type: 'purchase' });
    const doc = await openDraft([milk, rice]);
    doc.entries[0].counted = 10;
    await doc.save();
    const r = await closeRegister(doc, { dateParam: '2026-09-28' });
    assert.equal(r.counted, 1);
    assert.equal(r.uncounted, 1);
    assert.equal(await stockOf(rice._id), 5);
    assert.equal((await Ingredient.findById(rice._id).lean()).lastCountedAt ?? null, null);
    assert.ok((await Ingredient.findById(milk._id).lean()).lastCountedAt);
    await assertInvariant();
  });

  it('(d) auto: an unexplained amber/red row gets not_explained, and the summary is stored', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 4;   // nothing consumed: any variance is red
    await doc.save();
    const now = new Date('2026-09-29T00:00:00Z');
    const r = await closeRegister(doc, { dateParam: '2026-09-28', auto: true, now });
    assert.equal(r.notExplained, 1);
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'submitted');
    assert.equal(after.entries[0].varianceReason, 'not_explained');
    assert.equal(after.autoClosedAt.toISOString(), now.toISOString());
    assert.deepEqual(after.autoSummary, { applied: 1, uncounted: 0, notExplained: 1 });
    assert.equal(after.submissions[0].auto, true);
    assert.equal(after.submissions[0].by ?? null, null);
    await assertInvariant();
  });

  it('(e) a manual close never writes not_explained', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 4;
    doc.entries[0].varianceReason = 'wastage';
    await doc.save();
    await closeRegister(doc, { dateParam: '2026-09-28' });
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.entries[0].varianceReason, 'wastage');
    assert.equal(after.autoClosedAt, null);
  });

  it('(f) a second close of the same draft is refused, and moves nothing', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 9;
    await doc.save();
    const [a, b] = await Promise.all([
      closeRegister(doc, { dateParam: '2026-09-28' }),
      closeRegister(doc, { dateParam: '2026-09-28', auto: true }),
    ]);
    assert.equal([a.claimed, b.claimed].filter(Boolean).length, 1);
    assert.equal(await stockOf(milk._id), 9);
    assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 1);
    await assertInvariant();
  });
});
```

Append to the `submitRegister` describe block in `register.controller.test.js`:

```js
  it('(n) an owner may close with rows uncounted when allowUncounted is sent', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    const b = await make({ name: 'Butter', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: a._id, delta: 5 }, { ingredientId: b._id, delta: 3 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 5 }] } }), mockRes(), (e) => { throw e; });

    const res = mockRes();
    await ctrl.submitRegister(mockReq({ body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.uncounted, 1);
    assert.equal((await DailyStock.findOne({ restaurantId: RID }).lean()).status, 'submitted');
    await assertInvariant();
  });

  it('(o) without allowUncounted the old refusal stands', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    await make({ name: 'Butter', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 0 }] } }), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Still to count: Butter/);
  });

  it('(p) a cashier sending allowUncounted is still refused', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    await make({ name: 'Butter', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 0 }] } }), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq({ role: 'cashier', body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(q) nothing counted at all cannot be closed by hand, even with allowUncounted', async () => {
    await make({ name: 'Atta', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq({ body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'Count at least one item before closing the day');
  });

  it('(r) a manager may close partially; a missing reason still blocks', async () => {
    const a = await make({ name: 'Atta', countCadence: 'daily' });
    await make({ name: 'Butter', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: a._id, delta: 5 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.patchRegister(mockReq({ body: { entries: [{ ingredientId: String(a._id), counted: 1 }] } }), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq({ role: 'manager', body: { allowUncounted: true } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /A reason is needed for: Atta/);
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run:
```bash
cd server
node --test src/services/v2/closeRegister.test.js
node --test src/controllers/v2/register.controller.test.js
```
Expected: `closeRegister.test.js` fails to import. (n) gets 400, and (q) gets the wrong message.

- [ ] **Step 3: Create `server/src/services/v2/closeRegister.js`**

```js
import mongoose from 'mongoose';
import DailyStock from '../../models/v2/DailyStock.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { applyStockChange } from './stockLedger.service.js';
import { requiresReason } from './variance.js';
import { buildRegisterBody } from './registerBody.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export const isCounted = (r) => r.counted !== null && r.counted !== undefined;

/**
 * Close one register — the ONE routine behind both a person pressing "Close
 * the day" (submitRegister) and the end-of-day sweep (closeMissedRegisters).
 * Spec: 2026-09-29-daily-register-autoclose-and-ux-design.md §4.2.
 *
 * Only COUNTED rows move stock. A row counted with a count-time snapshot
 * (`countedAt`) applies `counted − expected-at-count` as a delta, so sales made
 * after the count survive the close (spec §3); an older row without one keeps
 * the original `{ set: counted }`. Uncounted rows are untouched and keep their
 * lastCountedAt, so they stay due tomorrow.
 *
 * Claim → record the submission → apply → freeze, in that order, with the
 * release semantics submitRegister has always had: a throw from
 * applyStockChange hands the claim back (nothing moved); a throw after stock
 * moved does NOT (the submission already names the movement, for reopen).
 *
 * Returns { claimed: false } when another close won the claim.
 */
export async function closeRegister(doc, { dateParam, body, by = null, auto = false, now = new Date() }) {
  const restaurantId = doc.restaurantId;
  const built = body || await buildRegisterBody(restaurantId, doc, dateParam);
  const countedRows = built.rows.filter(isCounted);
  const submitId = new mongoose.Types.ObjectId();

  const claimed = await DailyStock.findOneAndUpdate(
    { _id: doc._id, status: 'draft' },
    {
      $set: { status: 'submitted' },
      $push: { submissions: { submitId, at: now, by: by || undefined, auto } },
    },
    { new: true },
  );
  if (!claimed) return { claimed: false };

  const changes = countedRows.map((r) => (r.countedAt
    ? { ingredientId: r.ingredientId, delta: round3(r.counted - r.expected) }
    : { ingredientId: r.ingredientId, set: r.counted }));

  let applied;
  try {
    ({ applied } = await applyStockChange(restaurantId, changes, {
      type: 'adjustment',
      referenceType: 'daily_stock',
      referenceId: submitId,
      performedBy: by || undefined,
      note: auto ? `Daily register ${dateParam} (closed automatically)` : `Daily register ${dateParam}`,
    }));
  } catch (err) {
    await DailyStock.updateOne(
      { _id: claimed._id, status: 'submitted' },
      { $set: { status: 'draft' }, $pull: { submissions: { submitId } } },
    ).catch((releaseErr) => {
      console.error('[closeRegister] could not release the close claim:', releaseErr.message);
    });
    throw err;
  }

  let notExplained = 0;
  try {
    for (const row of built.rows) {
      const entry = claimed.entries.find((e) => String(e.ingredientId) === row.ingredientId);
      if (!entry) continue;
      entry.purchases = row.purchases;
      entry.theoretical = row.theoretical;
      entry.variance = row.variance;
      entry.variancePercent = row.variancePercent;
      entry.band = row.band;
      if (auto && isCounted(row) && requiresReason(row.band) && !row.varianceReason) {
        entry.varianceReason = 'not_explained';
        notExplained += 1;
      }
    }
    if (auto) {
      claimed.autoClosedAt = now;
      claimed.autoSummary = {
        applied: countedRows.length,
        uncounted: built.rows.length - countedRows.length,
        notExplained,
      };
    }
    await claimed.save();

    if (countedRows.length) {
      await Ingredient.updateMany(
        { _id: { $in: countedRows.map((r) => r.ingredientId) }, restaurantId },
        { $set: { lastCountedAt: now } },
      );
    }
  } catch (err) {
    console.error(
      '[closeRegister] stock moved and the close is recorded, but freezing the closed figures failed:',
      err.message,
    );
    throw err;
  }

  return {
    claimed: true,
    applied,
    submitId,
    body: built,
    counted: countedRows.length,
    uncounted: built.rows.length - countedRows.length,
    notExplained,
  };
}
```

- [ ] **Step 4: Rewrite `submitRegister`** in the controller.

Keep the existing long doc comment and add one paragraph to it: "The claim/apply/freeze body lives in services/v2/closeRegister.js, shared with the end-of-day sweep." Then:

```js
const PARTIAL_CLOSE_ROLES = new Set(['owner', 'manager']);

export async function submitRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register open for that date' });
    if (doc.status === 'submitted') return bad(res, 'This register is already closed');
    if (doc.status === 'missed') {
      return bad(res, `Nobody counted ${req.params.date}, and it has been closed unmarked. Count today's register instead.`);
    }

    const body = await buildRegisterBody(restaurantId, doc, req.params.date);

    const counted = body.rows.filter(isCounted);
    if (!counted.length) return bad(res, 'Count at least one item before closing the day');

    // Owners and managers may close with rows uncounted (spec D7) — those rows
    // keep their stock and stay due tomorrow. A cashier counts everything.
    const uncounted = body.rows.filter((r) => !isCounted(r));
    const mayLeaveUncounted = req.body?.allowUncounted === true && PARTIAL_CLOSE_ROLES.has(req.user?.role);
    if (uncounted.length && !mayLeaveUncounted) {
      return bad(res, `Still to count: ${uncounted.map((r) => r.name).join(', ')}`);
    }

    // A reason is demanded only on amber and red — spec §4.1. The thresholds
    // live in variance.js; never re-implement them here.
    const needReason = counted.filter((r) => requiresReason(r.band) && !r.varianceReason);
    if (needReason.length) {
      return bad(res, `A reason is needed for: ${needReason.map((r) => r.name).join(', ')}`);
    }

    const result = await closeRegister(doc, { dateParam: req.params.date, body, by: req.user?.id });
    if (!result.claimed) {
      const now = await DailyStock.findById(doc._id).select('status autoClosedAt').lean();
      return res.status(409).json({
        error: now?.status === 'missed'
          ? 'This register was closed unmarked while you were submitting it'
          : now?.autoClosedAt
            ? 'This register was closed automatically while you were submitting it'
            : 'This register was already submitted',
      });
    }

    return res.json({
      ok: true,
      applied: result.applied,
      submitId: String(result.submitId),
      amber: body.summary.amber,
      red: body.summary.red,
      uncounted: result.uncounted,
    });
  } catch (err) {
    next(err);
  }
}
```

Imports to add to the controller: `import { closeRegister, isCounted } from '../../services/v2/closeRegister.js';`. Remove the `applyStockChange` import only if `reopenRegister` no longer uses it. It still does, so keep it. Remove `mongoose` from the imports only if unused. `parseRegisterDate` does not use it, so check with a grep before removing.

- [ ] **Step 5: Run the tests to verify they pass**

Run:
```bash
cd server
node --test src/services/v2/closeRegister.test.js
node --test src/controllers/v2/register.controller.test.js
```
Expected: all pass. Existing submit tests (l) and (m) mock the freeze or apply failure through `DailyStock.prototype.save` or `applyStockChange`. If one mocks via the controller module's import binding, point it at the same mechanism the routine now uses, and keep the assertion unchanged.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/closeRegister.js server/src/services/v2/closeRegister.test.js server/src/controllers/v2/register.controller.js server/src/controllers/v2/register.controller.test.js
git commit -m "feat(inventory-v2): one close routine; counts apply as corrections; owners/managers can close partially

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: End-of-day auto-close in the hourly sweep

**Files:**
- Modify: `server/src/services/v2/closeMissedRegisters.js`
- Test: `server/src/services/v2/closeMissedRegisters.test.js`

**Interfaces:**
- Consumes: `closeRegister`, `isCounted` (Task 2) and `autoCloseMinutes` (Task 1).
- Produces:
  - `isDue(dateYmd, now, timeZone, closeMinutes) → boolean`
  - `minutesInTZ(date, timeZone) → number`
  - `closeMissedRegisters({ now }) → { checked, closed, autoClosed, missed, failed }`. `closed = autoClosed + missed`.
  - The file drops `isMissed` and `GRACE_HOUR`, and keeps `hourInTZ` and `previousYmd`.

- [ ] **Step 1: Update and extend the tests**

In `closeMissedRegisters.test.js`:
- Change the import to `import { closeMissedRegisters, isDue, minutesInTZ, hourInTZ, previousYmd } from './closeMissedRegisters.js';`.
- Replace the whole `describe('isMissed — the grace window', …)` block with:

```js
describe('isDue — the end-of-day close time', () => {
  const THREE = 180;
  // 2026-08-15T21:20:00Z is 02:50 on the 16th in Kolkata; 21:40Z is 03:10.
  const before3 = new Date('2026-08-15T21:20:00Z');
  const after3 = new Date('2026-08-15T21:40:00Z');

  test("today's register is never due", () => {
    assert.equal(isDue('2026-08-16', after3, KOLKATA, THREE), false);
  });
  test("yesterday's waits for 03:00, then is due", () => {
    assert.equal(isDue('2026-08-15', before3, KOLKATA, THREE), false);
    assert.equal(isDue('2026-08-15', after3, KOLKATA, THREE), true);
  });
  test('a later business-day start moves the close', () => {
    assert.equal(isDue('2026-08-15', after3, KOLKATA, 5 * 60 + 30), false);
    assert.equal(isDue('2026-08-15', new Date('2026-08-16T00:05:00Z'), KOLKATA, 5 * 60 + 30), true); // 05:35
  });
  test('anything older than yesterday is due at once', () => {
    assert.equal(isDue('2026-08-14', before3, KOLKATA, THREE), true);
  });
  test("the window is the OUTLET's local one", () => {
    assert.equal(isDue('2026-08-15', after3, NEW_YORK, THREE), false); // still the 15th in New York
  });
  test('minutesInTZ renders midnight as 0', () => {
    assert.equal(minutesInTZ(new Date('2026-08-15T18:30:00Z'), KOLKATA), 0);
  });
});
```

In `describe('closeMissedRegisters', …)`, update the timing:
- Every `now: new Date('2026-08-16T00:40:00Z')` stays valid, because 06:10 IST is past 03:00.
- Test `closes a stale draft, and writes NO stock consequence` stays as is: it has empty entries, so it is a `missed` day. Additionally assert `res.missed === 1` and `res.autoClosed === 0`.

Append these tests (they need ingredients and the ledger). Add imports at the top: `import Ingredient from '../../models/v2/Ingredient.js';`, `import StockLog from '../../models/v2/StockLog.js';`, `import * as ledger from './stockLedger.service.js';`. Also add `Ingredient.deleteMany({})` and `StockLog.deleteMany({})` to that block's `beforeEach`.

```js
  const mkCounted = async (date, { counted = 8, openedAt = new Date('2026-08-14T03:00:00Z') } = {}) => {
    const ing = await Ingredient.create({ restaurantId: rid, name: `Milk${Math.random()}`, unit: 'litre', countCadence: 'daily' });
    await ledger.applyStockChange(rid, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    const doc = await DailyStock.create({
      restaurantId: rid, date: new Date(`${date}T00:00:00Z`), openedAt,
      entries: [{ ingredientId: ing._id, unit: 'litre', opening: 10, counted, countedAt: openedAt, purchasesAtCount: 0, theoreticalAtCount: 0 }],
    });
    return { doc, ing };
  };

  test('(a) a counted draft past its close time is auto-closed and its counts applied', async () => {
    const { doc, ing } = await mkCounted('2026-08-14');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.autoClosed, 1);
    assert.equal(res.missed, 0);
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'submitted');
    assert.ok(after.autoClosedAt);
    assert.equal(after.entries[0].varianceReason, 'not_explained');
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 8);
    assert.equal((await ledger.verifyLedgerInvariant(rid)).ok, true);
  });

  test('(b) an empty draft (no counts) is still marked missed, with no stock movement', async () => {
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Rice', unit: 'kg', countCadence: 'daily' });
    const doc = await DailyStock.create({
      restaurantId: rid, date: new Date('2026-08-14T00:00:00Z'),
      entries: [{ ingredientId: ing._id, unit: 'kg', opening: 0 }],
    });
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.missed, 1);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'missed');
    assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 0);
  });

  test("(c) yesterday's counted draft is left alone before the close time", async () => {
    const { doc } = await mkCounted('2026-08-15');
    const res = await closeMissedRegisters({ now: new Date('2026-08-15T21:20:00Z') }); // 02:50 IST
    assert.equal(res.closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'draft');
  });

  test('(d) businessDayStart moves the close time per outlet', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.businessDayStart': '05:00' } });
    const { doc } = await mkCounted('2026-08-15');
    assert.equal((await closeMissedRegisters({ now: new Date('2026-08-15T23:00:00Z') })).closed, 0); // 04:30 IST
    assert.equal((await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') })).closed, 1); // 06:10 IST
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'submitted');
  });

  test('(e) a suspended outlet is skipped', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { isSuspended: true } });
    const { doc } = await mkCounted('2026-08-14');
    assert.equal((await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') })).closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'draft');
  });

  test('(f) two sweeps at once close it once, with one set of ledger rows', async () => {
    await mkCounted('2026-08-14');
    const now = new Date('2026-08-16T00:40:00Z');
    const [a, b] = await Promise.all([closeMissedRegisters({ now }), closeMissedRegisters({ now })]);
    assert.equal(a.autoClosed + b.autoClosed, 1);
    assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 1);
  });

  test('(g) a failure while applying leaves the draft intact, and the next sweep succeeds', async (t) => {
    const { doc } = await mkCounted('2026-08-14');
    const now = new Date('2026-08-16T00:40:00Z');
    const m = t.mock.method(StockLog, 'insertMany', async () => { throw new Error('boom'); });
    const first = await closeMissedRegisters({ now });
    assert.equal(first.failed, 1);
    let after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'draft');
    assert.equal(after.entries[0].counted, 8, 'the count survives');
    m.mock.restore();
    const second = await closeMissedRegisters({ now });
    assert.equal(second.autoClosed, 1);
    after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'submitted');
  });
```

`applyStockChange` writes its ledger rows with `StockLog.insertMany` (`stockLedger.service.js:126`), so mocking it makes the apply step throw before anything moves.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/services/v2/closeMissedRegisters.test.js`
Expected: the import fails (`isDue` and `minutesInTZ` are not exported).

- [ ] **Step 3: Rewrite `closeMissedRegisters.js`**

Replace the file's top doc comment with this updated version. Its last paragraph used to say it writes no stock.

```js
/**
 * End of day for the Daily register — spec 2026-09-29-daily-register-autoclose-and-ux-design.md.
 *
 * A v2 register sits in `draft` until someone closes it. When nobody does, this
 * hourly sweep closes it at the outlet's close time (03:00, or businessDayStart
 * + 1h when later — autoCloseMinutes):
 *
 *   - If anything was counted, it closes the day through the SAME routine a
 *     person uses (closeRegister), applying ONLY the counted rows. Uncounted
 *     rows keep their stock and stay due tomorrow; an amber/red count nobody
 *     explained is recorded as `not_explained`. Nothing is guessed — every
 *     number applied is one a person typed.
 *   - If nothing was counted, it is marked `missed` and writes no stock, as
 *     before: there is nothing to apply.
 *
 * Either way the register leaves `draft`, which is what stops a stale draft
 * being submitted days later against an old `opening` snapshot — submit and
 * this sweep both claim on `status: 'draft'`, so they can never both apply.
 */
```

Replace the imports and everything from `export const GRACE_HOUR` to the end of the file with:

```js
import DailyStock from '../../models/v2/DailyStock.js';
import Restaurant from '../../models/Restaurant.js';
import { ymdInTZ } from './countDue.js';
import { autoCloseMinutes } from './registerBody.js';
import { closeRegister } from './closeRegister.js';

// (keep hourInTZ and previousYmd exactly as they are)

/** Minutes after local midnight, in the outlet's own zone. */
export function minutesInTZ(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t)?.value || 0);
  return get('hour') * 60 + get('minute');
}

export function isDue(dateYmd, now, timeZone, closeMinutes) {
  const today = ymdInTZ(now, timeZone);
  if (dateYmd >= today) return false;                        // today's, or dated ahead
  if (dateYmd < previousYmd(today)) return true;             // older than yesterday
  return minutesInTZ(now, timeZone) >= closeMinutes;         // yesterday's: wait for the close time
}

const hasCount = (doc) => (doc.entries || []).some((e) => e.counted !== null && e.counted !== undefined);

export async function closeMissedRegisters({ now = new Date() } = {}) {
  const drafts = await DailyStock.find({ status: 'draft' });
  if (drafts.length === 0) return { checked: 0, closed: 0, autoClosed: 0, missed: 0, failed: 0 };

  const ids = [...new Set(drafts.map((d) => String(d.restaurantId)))];
  const restaurants = await Restaurant.find({ _id: { $in: ids } })
    .select('settings.timezone settings.businessDayStart isSuspended')
    .lean();
  const byId = new Map(restaurants.map((r) => [String(r._id), r]));

  let autoClosed = 0;
  let missed = 0;
  let failed = 0;
  for (const draft of drafts) {
    const outlet = byId.get(String(draft.restaurantId));
    if (outlet?.isSuspended) continue;
    const timeZone = outlet?.settings?.timezone || 'Asia/Kolkata';
    const dateYmd = new Date(draft.date).toISOString().slice(0, 10);
    if (!isDue(dateYmd, now, timeZone, autoCloseMinutes(outlet?.settings?.businessDayStart))) continue;

    try {
      if (hasCount(draft)) {
        const r = await closeRegister(draft, { dateParam: dateYmd, auto: true, now });
        if (r.claimed) autoClosed += 1;
      } else {
        // Conditional on `draft` so an operator submitting at this exact
        // moment wins — their count is real, this sweep's verdict is a default.
        const marked = await DailyStock.findOneAndUpdate(
          { _id: draft._id, status: 'draft' },
          { $set: { status: 'missed', missedAt: now } },
          { new: true },
        );
        if (marked) missed += 1;
      }
    } catch (err) {
      failed += 1;
      console.error(`[register] auto-close failed for ${draft.restaurantId} ${dateYmd}:`, err.message);
    }
  }
  return { checked: drafts.length, closed: autoClosed + missed, autoClosed, missed, failed };
}
```

Also update the `startMissedRegisterCron` log line in `server/src/services/cron.service.js`:

```js
      const { closed, checked, autoClosed, missed, failed } = await closeMissedRegisters({ now: new Date() });
      if (closed > 0 || failed > 0) {
        console.log(`[cron] Registers: auto-closed ${autoClosed}, missed ${missed}, failed ${failed} of ${checked} open draft(s)`);
      }
```

Search for other callers first: `grep -rn "isMissed\|GRACE_HOUR" server/src client/src`. Update any import it finds. The client must not use them; the server should only have this file and its test.

- [ ] **Step 4: Run the tests to verify they pass**

Run:
```bash
cd server
node --test src/services/v2/closeMissedRegisters.test.js
node --test src/services/v2/closeRegister.test.js
node --test src/controllers/v2/register.controller.test.js
```
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/closeMissedRegisters.js server/src/services/v2/closeMissedRegisters.test.js server/src/services/cron.service.js
git commit -m "feat(inventory-v2): the register closes itself at end of day, applying what was counted

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Compact row + Enter-to-next

**Files:**
- Modify: `client/src/pages/owner/inventory/v2/RegisterRow.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx`

**Interfaces:**
- Produces:
  - `RegisterRow` props: `{ row, onSave, readOnly, onEnter }`.
  - `onEnter(ingredientId)` is called when Enter is pressed in the Count box.
  - The Count input keeps `id="counted-${ingredientId}"`, which the parent uses to focus rows.
  - The row's `<li>` gains `data-reason-missing="yes|no"`.

- [ ] **Step 1: Write the failing tests** (append to `registerRow.test.jsx`, using its existing render helpers and base `row` fixture)

```jsx
  it('calls onEnter with its ingredient id when Enter is pressed in the count box', async () => {
    const onEnter = vi.fn();
    render(<ul><RegisterRow row={{ ...baseRow, counted: null }} onSave={vi.fn()} onEnter={onEnter} /></ul>);
    const input = screen.getByLabelText(new RegExp(`Counted ${baseRow.name}`));
    await userEvent.type(input, '4{Enter}');
    expect(onEnter).toHaveBeenCalledWith(baseRow.ingredientId);
  });

  it('shows "Not explained" for a system-recorded reason instead of a picker', () => {
    render(<ul><RegisterRow row={{ ...baseRow, counted: 1, band: 'red', variance: 3, variancePercent: 30, varianceReason: 'not_explained' }} readOnly /></ul>);
    expect(screen.getByText('Not explained')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('an uncounted row has no "Not counted yet" line — the empty box says it', () => {
    render(<ul><RegisterRow row={{ ...baseRow, counted: null }} onSave={vi.fn()} /></ul>);
    expect(screen.queryByText('Not counted yet')).toBeNull();
  });
```

If the file's base fixture is not called `baseRow`, use its actual name. If the file does not import `userEvent`, add `import userEvent from '@testing-library/user-event';`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx`
Expected: the 3 new tests fail.

- [ ] **Step 3: Implement**

In `RegisterRow.jsx`:
- Add `onEnter` to the props.
- Add to the input: `onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(row.ingredientId); } }}` and `enterKeyHint="next"`.
- Add `data-reason-missing={reasonMissing ? 'yes' : 'no'}` on the `<li>`.
- Replace the returned card body (everything inside `<div className="py-3 pl-4 pr-3">`) with a compact one-line layout:

```jsx
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 pl-3 pr-2">
        <div className="min-w-0 flex-1 basis-32">
          <p className="line-clamp-2 break-words text-sm font-semibold text-slate-900" title={row.name}>{row.name}</p>
          {isCounted && (
            <p data-testid={`expected-${row.ingredientId}`} className="text-xs text-slate-500">
              should be {fmt(row.expected)} {row.unit}
            </p>
          )}
        </div>

        {isCounted && row.band && (
          <span
            data-testid={`band-${row.ingredientId}`}
            data-band={row.band}
            className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums ${BAND_STYLE[row.band]}`}
          >
            {row.variancePercent === null
              ? `${fmt(row.variance)} ${row.unit}`
              : `${row.variancePercent > 0 ? '+' : ''}${fmt(row.variancePercent)}%`}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-1.5">
          <label className="sr-only" htmlFor={`counted-${row.ingredientId}`}>Counted {row.name}</label>
          <div className="flex items-center rounded-lg border border-slate-200 focus-within:border-slate-400">
            <input
              id={`counted-${row.ingredientId}`}
              type="number"
              inputMode="decimal"
              enterKeyHint="next"
              step="any"
              placeholder="Count"
              value={counted}
              onChange={onCountChange}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter?.(row.ingredientId); } }}
              onFocus={() => { focused.current = true; }}
              onBlur={() => { focused.current = false; }}
              disabled={readOnly}
              className="min-h-[44px] w-20 rounded-l-lg bg-transparent px-2.5 text-base tabular-nums outline-none disabled:text-slate-400"
            />
            <span className="pr-2.5 text-xs text-slate-500">{row.unit}</span>
          </div>
          <span className="w-4" aria-live="polite">
            {saved && (
              <svg data-testid={`saved-${row.ingredientId}`} width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" className="text-emerald-600" aria-label="Saved">
                <path d="M2.5 6.5 5 9l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        </div>

        {showReason && (
          <div className="basis-full">
            {row.varianceReason === 'not_explained' ? (
              <p className="text-xs font-medium text-red-700">Not explained</p>
            ) : (
              <>
                <label className="block text-xs font-medium text-slate-700" htmlFor={`reason-${row.ingredientId}`}>
                  {reasonMissing ? 'Needs a reason before you can close the day' : 'Reason'}
                </label>
                <select
                  id={`reason-${row.ingredientId}`}
                  value={row.varianceReason || ''}
                  onChange={(e) => onSave?.({ ingredientId: row.ingredientId, varianceReason: e.target.value })}
                  disabled={readOnly}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border px-2 text-sm disabled:bg-slate-50 disabled:text-slate-400 ${
                    reasonMissing ? 'border-amber-300 bg-amber-50' : 'border-slate-200'
                  }`}
                >
                  <option value="">Pick a reason</option>
                  {VARIANCE_REASONS.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </>
            )}
          </div>
        )}
      </div>
```

Update the component doc comment's first paragraph: "The row is one line: name, then (after a count) what it should have been and the band, then the Count box."

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx`
Expected: all pass. If an existing test asserted the literal "Saved" text, it now finds the icon by `data-testid="saved-…"`. Change that assertion to `getByTestId`, keeping its intent.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RegisterRow.jsx client/src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx
git commit -m "feat(inventory-v2): compact register rows; Enter moves to the next count

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Page: filters, headings, auto-close notice and summary, date rollover

**Files:**
- Modify: `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx`

**Interfaces:**
- Consumes:
  - `RegisterRow`'s `onEnter` (Task 4).
  - The body fields `autoCloseTime`, `autoClosedAt`, `autoSummary` and each row's `varianceReason` (Task 1).
- Produces:
  - `focusCount(ingredientId)` and `focusReason(ingredientId)` helpers.
  - The `filter` state, one of `'all' | 'todo' | 'reason' | 'done'`, with its setter.
  - Props passed to `RegisterSubmitBar` (Task 6): `onJumpToReason()`, `onJumpToUncounted()`, `role`.

- [ ] **Step 1: Write the failing tests** (append to `dailyRegisterV2.test.jsx`, reusing its `mockGet` and render helper; the fixture builder below is local)

```jsx
const reg = (over = {}) => ({
  date: '2026-09-29', status: 'draft', autoCloseTime: '03:00', autoClosedAt: null, autoSummary: null,
  locations: ['unassigned'],
  summary: { due: 3, total: 3, counted: 1, amber: 0, red: 1 },
  rows: [
    { ingredientId: 'a', name: 'Atta', unit: 'kg', location: 'unassigned', counted: null, expected: 5, band: null, varianceReason: null },
    { ingredientId: 'b', name: 'Butter', unit: 'kg', location: 'unassigned', counted: 1, expected: 3, variance: 2, variancePercent: null, band: 'red', varianceReason: null },
    { ingredientId: 'c', name: 'Cheese', unit: 'kg', location: 'unassigned', counted: null, expected: 2, band: null, varianceReason: null },
  ],
  ...over,
});

  it('(a) hides the location heading when everything is in one location', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderPage();
    await screen.findByText('Atta');
    expect(screen.queryByTestId('location-heading')).toBeNull();
  });

  it('(b) shows "No location" for unassigned when there are several locations', async () => {
    const d = reg({ locations: ['dry-store', 'unassigned'] });
    d.rows[0].location = 'dry-store';
    mockGet.mockResolvedValue({ data: d });
    renderPage();
    await screen.findByText('Atta');
    expect(screen.getAllByTestId('location-heading').map((h) => h.textContent)).toEqual(['dry-store', 'No location']);
  });

  it('(c) filters and search narrow the list without changing the counts', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderPage();
    await screen.findByText('Atta');
    await userEvent.click(screen.getByRole('button', { name: /^To count/ }));
    expect(screen.queryByText('Butter')).toBeNull();
    expect(screen.getByText('Atta')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Needs reason/ }));
    expect(screen.getByText('Butter')).toBeInTheDocument();
    expect(screen.queryByText('Atta')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /^All/ }));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search ingredients' }), 'chee');
    expect(screen.getByText('Cheese')).toBeInTheDocument();
    expect(screen.queryByText('Atta')).toBeNull();
    expect(screen.getByText(/1 of 3 counted|1\s*of\s*3/)).toBeInTheDocument();
  });

  it('(d) tells the operator when the day closes itself', async () => {
    mockGet.mockResolvedValue({ data: reg() });
    renderPage();
    expect(await screen.findByTestId('autoclose-note')).toHaveTextContent(
      'Closes automatically at 3:00 am — everything counted by then is applied.',
    );
  });

  it('(e) moves to the new day on focus once the outlet date has changed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-09-29T18:00:00Z')); // 23:30 IST on the 29th
    mockGet.mockResolvedValue({ data: reg() });
    renderPage();
    await screen.findByText('Atta');
    expect(mockGet).toHaveBeenLastCalledWith(expect.stringContaining('/register/2026-09-29'));
    vi.setSystemTime(new Date('2026-09-29T19:00:00Z')); // 00:30 IST on the 30th
    window.dispatchEvent(new Event('focus'));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith(expect.stringContaining('/register/2026-09-30')));
    expect(await screen.findByTestId('rolled-over-note')).toHaveTextContent(
      "Moved to today's register — yesterday's closes automatically.",
    );
    vi.useRealTimers();
  });

  it('(f) an auto-closed day shows what happened', async () => {
    mockGet.mockResolvedValue({ data: reg({
      status: 'submitted', autoClosedAt: '2026-09-29T21:30:00.000Z',
      autoSummary: { applied: 1, uncounted: 2, notExplained: 1 },
    }) });
    renderPage();
    expect(await screen.findByTestId('register-status')).toHaveTextContent('Closed automatically at 3:00 am');
    expect(screen.getByTestId('autoclose-summary')).toHaveTextContent('1 applied · 2 not counted · 1 not explained');
  });
```

Use the helper this file already has to render the page (it wraps the page in `MemoryRouter`). If it isn't named `renderPage`, rename the calls above to match it. Add `import userEvent from '@testing-library/user-event';` if it's missing.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx`
Expected: the 6 new tests fail.

- [ ] **Step 3: Implement** in `DailyRegisterV2.jsx`

1. Add helpers above the component:

```jsx
/** '03:00' → '3:00 am', '15:30' → '3:30 pm'. */
function clockLabel(hhmm) {
  const [h, m] = String(hhmm || '03:00').split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${suffix}`;
}

const isCounted = (r) => r.counted !== null && r.counted !== undefined;
const needsReason = (r) => (r.band === 'amber' || r.band === 'red') && !r.varianceReason;

const FILTERS = [
  ['all', 'All', () => true],
  ['todo', 'To count', (r) => !isCounted(r)],
  ['reason', 'Needs reason', needsReason],
  ['done', 'Done', (r) => isCounted(r) && !needsReason(r)],
];

function focusField(id) {
  const el = document.getElementById(id);
  if (el) { el.scrollIntoView?.({ block: 'center' }); el.focus(); }
}
```

2. Date state and rollover. Replace `const [date] = useState(() => todayKey(restaurant));` with:

```jsx
  const [date, setDate] = useState(() => todayKey(restaurant));
  const [rolledOver, setRolledOver] = useState(false);

  // A tab left open past midnight must not keep writing into yesterday
  // (spec §5). Re-read the outlet date on focus/visibility and once a minute.
  useEffect(() => {
    const check = () => {
      const now = todayKey(restaurant);
      setDate((prev) => {
        if (prev !== now) { setRolledOver(true); return now; }
        return prev;
      });
    };
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVis);
    const t = setInterval(check, 60_000);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(t);
    };
  }, [restaurant]);
```

3. Filter and search state: `const [filter, setFilter] = useState('all');` and `const [query, setQuery] = useState('');`.

4. Visible rows and grouping. Replace the `groups` computation with:

```jsx
  const matchFilter = (FILTERS.find(([k]) => k === filter) || FILTERS[0])[2];
  const q = query.trim().toLowerCase();
  const visible = (data?.rows || []).filter((r) => matchFilter(r) && (!q || r.name.toLowerCase().includes(q)));
  const showHeadings = (data?.locations || []).length > 1;
  const groups = (data?.locations || []).map((location) => ({
    location,
    rows: visible.filter((r) => r.location === location),
  })).filter((g) => g.rows.length > 0);
  const order = groups.flatMap((g) => g.rows.map((r) => r.ingredientId));

  const onEnter = (ingredientId) => {
    const i = order.indexOf(ingredientId);
    const next = order[i + 1];
    if (next) focusField(`counted-${next}`);
    else document.getElementById('register-close')?.focus();
  };
  const jumpToReason = () => {
    const r = (data?.rows || []).find(needsReason);
    if (!r) return;
    setFilter('reason');
    setTimeout(() => focusField(`reason-${r.ingredientId}`), 0);
  };
  const jumpToUncounted = () => {
    const r = (data?.rows || []).find((x) => !isCounted(x));
    if (!r) return;
    setFilter('todo');
    setTimeout(() => focusField(`counted-${r.ingredientId}`), 0);
  };
```

5. `close` accepts options: `const close = useCallback(async (opts = {}) => { ... await submitRegister(rid, date, opts.allowUncounted ? { allowUncounted: true } : undefined); ... }, [rid, date, load]);`

6. Header card:
   - Replace the `submitted` pill with:

```jsx
              {data.status === 'submitted' && (
                <span data-testid="register-status" className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                  {data.autoClosedAt ? `Closed automatically at ${clockLabel(data.autoCloseTime)}` : 'Closed'}
                </span>
              )}
```

   - Below the progress bar, add:

```jsx
            {data.status === 'draft' && (
              <p data-testid="autoclose-note" className="mt-2 text-xs text-slate-500">
                Closes automatically at {clockLabel(data.autoCloseTime)} — everything counted by then is applied.
              </p>
            )}
            {data.autoSummary && (
              <p data-testid="autoclose-summary" className="mt-2 text-xs text-slate-600">
                {data.autoSummary.applied} applied · {data.autoSummary.uncounted} not counted · {data.autoSummary.notExplained} not explained
              </p>
            )}
```

   - Above the header card, add:

```jsx
      {rolledOver && (
        <p data-testid="rolled-over-note" className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">
          Moved to today's register — yesterday's closes automatically.
        </p>
      )}
```

7. Filter chips and search, rendered after the header card, when `data && data.rows.length > 0`:

```jsx
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {FILTERS.map(([key, label, test]) => {
              const n = data.rows.filter(test).length;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                  className={`min-h-[36px] rounded-full border px-3 text-xs font-medium ${
                    filter === key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700'
                  }`}
                >
                  {label} <span className="tabular-nums opacity-70">{n}</span>
                </button>
              );
            })}
            <input
              type="search"
              aria-label="Search ingredients"
              placeholder="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="min-h-[36px] w-full rounded-lg border border-slate-200 px-3 text-sm sm:ml-auto sm:w-48"
            />
          </div>
```

8. Group rendering:
   - Show the heading block only when `showHeadings`, and display `location === 'unassigned' ? 'No location' : location`.
   - Render the rows as `<ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">`.
   - Pass `onEnter={onEnter}` to `RegisterRow`.
   - When `visible.length === 0` and `data.rows.length > 0`, render `<p className="mt-6 text-center text-sm text-slate-500">Nothing matches this filter.</p>`.

9. Pass the new props to `RegisterSubmitBar`: `role={role}`, `onJumpToReason={jumpToReason}` and `onJumpToUncounted={jumpToUncounted}`. Change `onSubmit={close}` so it passes through: `onSubmit={(opts) => close(opts)}`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx`
Expected: all pass. The existing test "rows render grouped under location headings" uses several locations, so its headings still render. If its fixture has a single location, give it a second location so it still covers headings, and do not weaken its assertion.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx client/src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
git commit -m "feat(inventory-v2): register filters, search, auto-close notice and summary, midnight rollover

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Close the day: always usable, the right answer per role

**Files:**
- Modify: `client/src/api/registerV2.js`
- Modify: `client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx`

**Interfaces:**
- Consumes: from Task 5, `onSubmit(opts?: { allowUncounted: boolean })`, `onJumpToReason()`, `onJumpToUncounted()` and `role`.
- Produces: the button has `id="register-close"`, which Task 5's Enter-at-the-last-row focuses.

- [ ] **Step 1: Write the failing tests** (append to `registerSubmit.test.jsx`, which renders `RegisterSubmitBar` directly)

```jsx
const rowsOf = (spec) => spec.map(([id, counted, band = null, varianceReason = null]) => ({ ingredientId: id, name: id, counted, band, varianceReason }));
const bar = (over = {}) => {
  const props = {
    status: 'draft', busy: false, isOwner: true, role: 'owner',
    onSubmit: vi.fn(), onReopen: vi.fn(), onJumpToReason: vi.fn(), onJumpToUncounted: vi.fn(),
    ...over,
  };
  const rows = props.rows || rowsOf([['a', 1], ['b', null]]);
  const summary = { due: rows.length, counted: rows.filter((r) => r.counted !== null).length };
  render(<RegisterSubmitBar {...props} rows={rows} summary={summary} />);
  return props;
};

  it('(n) is enabled with at least one count, and an owner gets a confirm for the rest', async () => {
    const p = bar();
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('1 not counted — they keep their current stock and stay due tomorrow. Close anyway?');
    await userEvent.click(screen.getByRole('button', { name: 'Close anyway' }));
    expect(p.onSubmit).toHaveBeenCalledWith({ allowUncounted: true });
  });

  it('(o) a manager gets the same confirm; Cancel closes nothing', async () => {
    const p = bar({ role: 'manager', isOwner: false });
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(p.onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(p) a cashier is pointed at the uncounted rows instead', async () => {
    const p = bar({ role: 'cashier', isOwner: false });
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('1 still to count — an owner or manager can close with items uncounted');
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(p.onJumpToUncounted).toHaveBeenCalled();
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it('(q) a missing reason jumps to it, for everyone, before anything else', async () => {
    const p = bar({ rows: rowsOf([['a', 1, 'red'], ['b', null]]) });
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(p.onJumpToReason).toHaveBeenCalled();
    expect(p.onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('(r) nothing counted: disabled', () => {
    bar({ rows: rowsOf([['a', null]]) });
    expect(screen.getByRole('button', { name: 'Close the day' })).toBeDisabled();
  });

  it('(s) everything counted and explained: closes straight away, no confirm', async () => {
    const p = bar({ rows: rowsOf([['a', 1], ['b', 2, 'amber', 'wastage']]) });
    await userEvent.click(screen.getByRole('button', { name: 'Close the day' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(p.onSubmit).toHaveBeenCalledWith({ allowUncounted: false });
  });
```

The existing tests in this file assert that Close is disabled while rows are uncounted. That is the old rule, and this task changes it on purpose (spec D7). Update those tests to the new behaviour:
- An uncounted row alone no longer disables the button when something is counted. The owner path shows the confirm.
- "No counts at all" is still disabled.

Keep every existing reopen and missed test as it is.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx`
Expected: the new tests fail.

- [ ] **Step 3: Implement**

In `client/src/api/registerV2.js`:

```js
export const submitRegister = (rid, date, body) => axios.post(`${base(rid, date)}/submit`, body || {});
```

Replace `RegisterSubmitBar.jsx`'s component body. Update its doc comment: "Close is usable once anything is counted. A missing reason is always fixed first (the server refuses without one). Uncounted rows: owner/manager confirm and close with allowUncounted; a cashier is taken to them. Spec D7."

```jsx
import { useState } from 'react';

const PARTIAL_CLOSE_ROLES = new Set(['owner', 'manager']);

export default function RegisterSubmitBar({
  summary, rows = [], status, busy, onSubmit, onReopen, isOwner, role,
  onJumpToReason, onJumpToUncounted,
}) {
  const [confirming, setConfirming] = useState(false);
  const counted = summary?.counted ?? 0;
  const due = summary?.due ?? 0;
  const toCount = Math.max(0, due - counted);
  const toExplain = rows.filter(
    (r) => (r.band === 'amber' || r.band === 'red') && !r.varianceReason,
  ).length;
  const mayLeaveUncounted = PARTIAL_CLOSE_ROLES.has(role);

  const hint = status === 'missed'
    ? 'Closed unmarked — nobody counted this day'
    : status === 'submitted'
      ? 'Closed for today'
      : counted === 0
        ? 'Count at least one item to close the day'
        : toExplain > 0
          ? `${toExplain} ${toExplain === 1 ? 'row needs' : 'rows need'} a reason`
          : toCount > 0
            ? (mayLeaveUncounted
              ? `${toCount} still to count`
              : `${toCount} still to count — an owner or manager can close with items uncounted`)
            : 'Everything counted';

  function onClose() {
    if (toExplain > 0) { onJumpToReason?.(); return; }
    if (toCount > 0) {
      if (mayLeaveUncounted) { setConfirming(true); return; }
      onJumpToUncounted?.();
      return;
    }
    onSubmit?.({ allowUncounted: false });
  }

  const ready = status === 'draft' && counted > 0 && toExplain === 0 && toCount === 0;

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 lg:max-w-4xl lg:px-3">
        <span
          data-testid="submit-hint"
          className={`text-xs font-medium ${ready || status === 'submitted' ? 'text-emerald-700' : 'text-slate-600'}`}
        >
          {hint}
        </span>

        {status === 'missed' ? null : status === 'submitted' ? (
          isOwner && (
            <button
              type="button"
              onClick={onReopen}
              disabled={busy}
              className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 disabled:opacity-40"
            >
              {busy ? 'Reopening…' : 'Reopen'}
            </button>
          )
        ) : (
          <button
            id="register-close"
            type="button"
            onClick={onClose}
            disabled={busy || counted === 0}
            className="min-h-[44px] shrink-0 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {busy ? 'Closing…' : 'Close the day'}
          </button>
        )}
      </div>

      {confirming && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div role="dialog" aria-modal="true" aria-label="Close the day" className="w-full max-w-sm rounded-2xl bg-white p-4 shadow-xl">
            <p className="text-sm text-slate-800">
              {toCount} not counted — they keep their current stock and stay due tomorrow. Close anyway?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => { setConfirming(false); onSubmit?.({ allowUncounted: true }); }}
                className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white"
              >
                Close anyway
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run:
```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
```
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/registerV2.js client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx client/src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx
git commit -m "feat(inventory-v2): Close the day is always usable — reason first, owner/manager confirm, cashier guided

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Full verification + a live check on the test DB

**Files:** none (verification only). A fix found here is committed in its own commit.

- [ ] **Step 1: The whole v2 server suite**

Run: `cd server && node --test src/controllers/v2/*.test.js src/services/v2/*.test.js`
Expected: every test passes, with 0 failures.

- [ ] **Step 2: The whole v2 client suite and a build**

Run:
```bash
cd client
npx vitest run src/pages/owner/inventory/v2
npx vite build --outDir /private/tmp/claude-501/-Users-dashdub-Documents-SaaS-restrobomb-nosync/72c01d98-dd28-47bc-a571-5a5580930bff/scratchpad/regbuild
```
Expected: all tests pass, and the build succeeds.

- [ ] **Step 3: Live check on Sip & Kush, test DB only**

1. Turn the register on for Sip & Kush only. Use a node one-off against `MONGODB_URI_DEV`: refuse unless the URI contains `/restrobomb_test?`, and match `_id: 69a9a9afd8c7faa0e4f76bf3` with `slug: 'sk'`. Set `flags.dailyRegisterV2: true`.
2. On http://localhost:5173 open `/daily-stock`. Check each of these:
   - The rows are compact.
   - Enter moves to the next row.
   - The filters and search work.
   - The notice reads "Closes automatically at 3:00 am".
   - Count 2 of the items and press Close: the confirm appears for the owner or manager, and the day closes.
   - Reopen works.
3. Drive the sweep directly. Run a node one-off against the test DB that calls `closeMissedRegisters({ now })`, with `now` set to 03:10 IST on the day after the register's date. Check:
   - the register is `submitted` with `autoClosedAt` set;
   - uncounted items kept their stock;
   - `verifyLedgerInvariant(rid).ok` is `true`.
4. Report what was seen.

- [ ] **Step 4: Push**

```bash
git push origin fixes-and-enhancement
```
