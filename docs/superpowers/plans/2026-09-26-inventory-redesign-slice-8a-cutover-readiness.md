# Inventory v2 — Slice 8a (Cutover readiness) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every server, client and Brain path that still reads or writes the legacy inventory collections behave correctly for an outlet with `flags.inventoryV2 === true`, and close the four report minors parked at the end of Slice 7, so an outlet can cut over without a wrong number, a stale screen or a bogus nag. Legacy outlets must see no change.

**Architecture:** Branch on the existing per-outlet flag everywhere (`isInventoryV2(rid)` in Node, a new `is_inventory_v2(db, rid)` in Python). No legacy code is deleted and no collection is renamed — that is Slice 8b, which runs only after every outlet has cut over (spec §7 cutover order; issue #60). Report fixes live in the v2 services Slice 7 built. The one ledger change (M8/I1) is in `applyStockChange`: a mix is stamped at its recipe cost at write time.

**Tech Stack:** Node 20 ESM + Express + Mongoose, `node:test` + MongoMemoryServer (server); React + Vite + vitest + Testing Library (client); Python 3 FastAPI + motor + pytest-asyncio with hand-written fakes (Brain).

**Spec:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` (§3, §5, §6, §7, §8 row 7), `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` (§6 slice order), and the Slice 7 record `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-7-reports--progress.md` ("Deferred items — cutover checklist" and "Slice 8 follow-ups from final review (parked)"), plus `slice-7-reports--legacy-survey.md` (R7, R9, R10).

**Worktree:** `~/Desktop/restrobomb.worktrees/inventory-redesign`, branch `feat/inventory-redesign`. Start HEAD `47b7a8bf`. All paths below are relative to the worktree root.

## Decisions (taken while planning, 2026-09-26)

| # | Decision | Reason | Cost if wrong |
|---|---|---|---|
| S1 | Slice 8 is split. **8a (this plan)**: cutover readiness, flag-gated. **8b (later)**: delete legacy code/schemas/flags, drop `_v2`. | User decision 2026-09-26. Spec §7: delete legacy only after every outlet cuts over; none has. | None — 8b is a later plan. |
| S2 | **M8 + I1**: `applyStockChange` stamps a mix (`kind: 'made'`) with its **recipe raw cost** from `loadCostBook` when the caller gives no price, instead of the mix's own `cost` field (usually 0). | D6 says mixes are costed from their recipe; the cost book already does that; only the stamp disagreed. Stamping at write time also dates the price, which closes I1 for new rows. | Rows written before this keep their old stamp (own cost or 0) and still go through the Slice 7 zero-stamp fallback. |
| S3 | **M1**: in P&L v2 COGS a row with **no numeric** `unitCost` is priced at `costsAt(rid, ids, end)` (mix fallback applied), then yield-adjusted. A row stamped exactly `0` keeps today's behaviour (cost book), now commented. | Same instant the stock report uses. Changing the stamped-0 rule would silently zero COGS for bought items whose cost was unset when the row was written. | P&L and stock report still differ by yield (D5, documented). |
| S4 | **M7**: variance values at `reportWindow(rid, from, to).end` (outlet timezone + business-day start), and the response carries `timezone` like stock and waste. The register-date filter (UTC midnight labels) is unchanged. | One end-of-range instant for every report. | None. |
| S5 | **M3**: report presets use `businessToday(restaurant)` (timezone **and** `businessDayStart`, matching server `reportWindow`). The Daily register's "today" uses timezone **only**, because the server's register create check (`register.controller.js` Finding 6, `ymdInTZ`) ignores `businessDayStart`. | Client must agree with the server rule it is checked against; changing the server register rule is out of scope. | An outlet with a non-midnight business-day start sees the register roll at local midnight (unchanged from the server today). |
| S6 | **R7**: v2 outlets get the legacy row shape built from `buildSuggestions` (flattened), so `OperationsSection` renders unchanged. | No client change; legacy `Ingredient`/`Recipe` reads stop for v2. | None. |
| S7 | **R9**: v2 outlets export `inventory.csv` from `stocklogs_v2` with a fixed column list and the ingredient name. | A v2 outlet's legacy log stops moving at cutover. | Column set differs from legacy (legacy was "every key"). |
| S8 | **R10 + client routes**: on a v2 outlet `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` redirect to `/inventory/stock` (All stock row actions — spec §5.1/§5.2); `GET /inventory/unified` answers `409` for v2. | These screens hit legacy endpoints on v2 today (App.jsx comment says they "disappear in Slice 7"; they didn't). | A bookmarked legacy URL lands on All stock. |
| S9 | **Legacy write sweep**: every legacy inventory **write** handler refuses v2 with `409` (existing `refuseIfInventoryV2`). Suppliers and ingredient categories are **not** touched (they carry over, spec §7). Legacy **reads** are left alone (unreachable after S8, deleted in 8b). | Cheap, closes the API even where the UI no longer links. | A v2 client screen still calling a legacy write breaks loudly — Task 8 Step 1 greps for that first. |
| S10 | **Brain writes** (`brain.internal.controller.js`): on v2 go through `applyStockChange` / v2 `createIngredient`; an id is accepted as a v2 `_id` or mapped from a legacy id via `IngredientV2.legacyId`; Brain waste gets `reason: 'other'`. | `owner_tools` passes ids it read; after Task 15 those are v2 ids, but an old chat session may still hold legacy ids. | None. |
| S11 | **Brain dish cost**: Node gets `GET /api/v1/internal/restaurants/:rid/dish-costs` (brain-internal auth) returning `dishCostMap`; Python `menu_doctor` calls it on v2. No second cost engine in Python. | One cost book (Slice 7 T3). | One extra HTTP call per Menu Doctor run on v2. |
| S12 | **Python source switch**: one module `src/orchestrator/inventory_source.py` holds `is_inventory_v2` and the field map; each orchestrator branches through it. | One place to delete in 8b. | None. |
| S13 | `suggestedPar` gets written by `par_suggester` on v2, but no v2 screen shows or accepts it yet — noted as an 8b/follow-up item, not built here. | YAGNI inside a readiness slice. | Suggestions sit unused on v2 until a UI lands. |
| S14 | Commit trailer: every commit ends with a blank line + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. | Session attribution rule. | None. |

## Global Constraints

- Legacy outlets (`flags.inventoryV2` false/missing) must behave **exactly** as before. Every task that adds a v2 branch keeps or adds a legacy-path test proving that.
- Server v2 flag check: `isInventoryV2(restaurantId)` from `server/src/services/v2/inventoryFlag.js` (30 s cache; tests call `__clearFlagCache()` in `beforeEach`). Bulk form for crons: `Restaurant.find({ 'flags.inventoryV2': true }).select('_id').lean()`.
- `Ingredient.stock` (v2) is written only by `server/src/services/v2/stockLedger.service.js` (`applyStockChange`, `createIngredient`). Never `$set`/`$inc` stock anywhere else. Assert `verifyLedgerInvariant(rid).ok === true` after any v2 write in a test.
- Waste reasons: `WASTE_REASONS = ['spoilage', 'cooking_error', 'over_portion', 'breakage', 'expired', 'other']` (`server/src/services/v2/wasteReason.js`).
- Field map legacy → v2: `currentStock → stock`, `minimumStock → par`, `costPerUnit → cost`, `suggestedMinimumStock/At/Basis → suggestedPar/At/Basis`; `supplierId`, `expiryDate`, `isActive`, `name`, `unit` unchanged. Collections: `ingredients_v2`, `stocklogs_v2`, `recipes_v2`, `dailystocks_v2`, `purchaseorders_v2`.
- `dailystocks_v2.date` is UTC midnight of the outlet-local `YYYY-MM-DD` (`parseRegisterDate`); entries use `opening` (not `openingStock`); `status ∈ draft|submitted|missed`.
- `recipes_v2.match` is a **String**; item-scope recipes have `scope: 'item'`, `match: String(menuItemId)`, `lines[].ingredientId`.
- User-facing vocabulary does not change (spec §2).
- API error shape `{ error: 'message' }`.
- No `--apply`, no DB access against any real database, no push. Owner-run steps go in the Task 19 checklist.
- Server tests: `node:test` + `node:assert/strict` + MongoMemoryServer, models imported dynamically in `before` (copy the file you're editing). Client: vitest. Brain: pytest (`asyncio_mode = auto`), fakes from `tests/conftest.py` — **these fakes ignore filters and pipelines**, so a Python test proves which collection/fields are read and how results are shaped, not the query itself.

## Review Focus

1. **A legacy outlet after this slice.** Every branch added here must be dead code for `inventoryV2: false`. Reviewer: for each changed function, find the legacy-path test; if none exists, the task is not done.
2. **A mix with no recipe, or a recipe whose inputs have no cost (S2).** Stamp must fall back to the mix's own cost, never `NaN`, never throw, and must not load the cost book when no mix is in the change set (the ledger is on the hot order path). Pinned in Task 1 tests (b), (c), (e).
3. **IST outlet, 00:00–05:30 local, and a non-midnight `businessDayStart` (S4, S5, Task 16).** Presets, variance end and Brain "today" must agree with the server's rule for that surface. Pinned in Task 3 (b), Task 4 (a)(b)(d), Task 16 (c).
4. **Old chat/Brain session sends a legacy ingredient id to a v2 outlet (S10).** Must map through `legacyId`, not 404 and not write legacy. Pinned in Task 9 (b).
5. **Cron across a mixed fleet** (some outlets v2, some not). Legacy scan must exclude v2 outlets and v2 scan must only include them — no double notification, no nag for an outlet with nothing due. Pinned in Task 12 (a)(c)(e).

---

## Pre-flight (controller, before dispatching Task 1)

- [ ] **P1: server + client baselines green.**

```bash
cd server && npm run test:node 2>&1 | tail -5
cd ../client && npx vitest run 2>&1 | tail -5
```
Expected: last Slice 7 counts (server v2-scoped 652, client v2-scoped 326) with 0 fail; record the full-suite numbers in the ledger.

- [ ] **P2: Brain venv.** The worktree's `sling-agentic-module/.venv.bak` points at a removed Python 3.10. Create a venv **outside the repo** and record the path in the ledger; every Python task uses it as `$SLING_PY`.

```bash
python3 -m venv ~/.venvs/sling-inv && ~/.venvs/sling-inv/bin/pip install -q -r sling-agentic-module/requirements.txt -r sling-agentic-module/requirements-dev.txt
cd sling-agentic-module && ~/.venvs/sling-inv/bin/python -m pytest tests/test_expected_stock.py tests/test_par_suggester.py tests/test_query_inventory.py tests/test_advisor_predictive.py tests/test_advice_ledger.py -q
```
**Done during planning (2026-09-26):** deps install on Python 3.14.4. Venv at `/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/d5f89656-384f-43a0-8874-8baf098976cd/scratchpad/sling-venv` (session scratchpad — use it as `$SLING_PY=<that>/bin/python`; recreate at `~/.venvs/sling-inv` with the command above if the session changes). Baseline on those three files: **18 pass, 1 fail** — `tests/test_expected_stock.py::TestGetExpectedStock::test_returns_finite_forecast_with_four_week_history` asserts confidence in high/medium/low, gets `insufficient_data`. Pre-existing (no code changed yet); suspected clock/UTC-day dependence (Task 16 territory). **Task 16 must either make it pass (if the TZ fix is the cause) or report its root cause** — it must not be deleted or skipped. Run the remaining two files (`test_advisor_predictive.py`, `test_advice_ledger.py`) at P2 and record.

---

### Task 1: Mixes are stamped at their recipe cost (M8, I1)

**Files:**
- Modify: `server/src/services/v2/stockLedger.service.js:55-80` (`applyStockChange` owned-ingredient read + stamp)
- Modify: `server/src/services/v2/ingredientCost.js:71-84` (doc comment on `priceWithMixFallback` only)
- Test: `server/src/services/v2/stockLedger.service.test.js`

**Interfaces:**
- Consumes: `loadCostBook(restaurantId) → { byId, usableCost(id), rawCost(id), yieldOf(id), isMissing(id) }` (`ingredientCost.js:21`).
- Produces: `StockLogV2.unitCost` on a mix row = `book.rawCost(mixId)` when the caller passes no valid price and that is `> 0`; else the mix's own `cost`. Non-mix stamps unchanged.

- [ ] **Step 1: Check the import is safe.** `grep -n "import" server/src/services/v2/ingredientCost.js` — it must not import `stockLedger.service.js` (no cycle). If it does, stop and report.

- [ ] **Step 2: Write the failing tests** (append a `describe` to `stockLedger.service.test.js`, reusing its `before`/`after` MongoMemoryServer setup and model imports; add `Recipe` = `(await import('../../models/v2/Recipe.js')).default` if not already imported).

```js
describe('applyStockChange — mix stamp (Slice 8a S2)', () => {
  async function mixWithRecipe(rid, { mixCost = 120 } = {}) {
    const flour = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'kg', cost: 40 });
    const batter = await Ingredient.create({ restaurantId: rid, name: 'Batter', unit: 'kg', kind: 'made', cost: mixCost });
    await Recipe.create({ restaurantId: rid, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }] });
    return { flour, batter }; // recipe raw cost = 40 / 2 = 20 per kg
  }

  it('(a) a mix with own cost and a recipe is stamped at the recipe cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const { batter } = await mixWithRecipe(rid, { mixCost: 120 });
    await applyStockChange(rid, [{ ingredientId: batter._id, delta: 3 }], { type: 'production', referenceType: 'preparation' });
    const row = await StockLogV2.findOne({ ingredientId: batter._id });
    assert.equal(row.unitCost, 20);
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  it('(b) a mix with no recipe keeps its own cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const m = await Ingredient.create({ restaurantId: rid, name: 'Chutney', unit: 'kg', kind: 'made', cost: 55 });
    await applyStockChange(rid, [{ ingredientId: m._id, delta: 1 }], { type: 'production', referenceType: 'preparation' });
    assert.equal((await StockLogV2.findOne({ ingredientId: m._id })).unitCost, 55);
  });

  it('(c) a mix whose recipe inputs cost nothing keeps its own cost (never 0 over a real price)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const free = await Ingredient.create({ restaurantId: rid, name: 'Water', unit: 'litre', cost: 0 });
    const m = await Ingredient.create({ restaurantId: rid, name: 'Stock', unit: 'litre', kind: 'made', cost: 9 });
    await Recipe.create({ restaurantId: rid, scope: 'production', match: String(m._id), yield: 1,
      lines: [{ ingredientId: free._id, qty: 1, unit: 'litre' }] });
    await applyStockChange(rid, [{ ingredientId: m._id, delta: 1 }], { type: 'production', referenceType: 'preparation' });
    assert.equal((await StockLogV2.findOne({ ingredientId: m._id })).unitCost, 9);
  });

  it('(d) a caller-supplied price still wins for a mix', async () => {
    const rid = new mongoose.Types.ObjectId();
    const { batter } = await mixWithRecipe(rid);
    await applyStockChange(rid, [{ ingredientId: batter._id, delta: 1, unitCost: 33 }], { type: 'adjustment', referenceType: 'manual' });
    assert.equal((await StockLogV2.findOne({ ingredientId: batter._id })).unitCost, 33);
  });

  it('(e) a bought-only change never loads the cost book and stamps own cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const { flour } = await mixWithRecipe(rid);
    const before = Recipe.find;
    let recipeReads = 0;
    Recipe.find = function (...a) { recipeReads += 1; return before.apply(this, a); };
    try {
      await applyStockChange(rid, [{ ingredientId: flour._id, delta: -1 }], { type: 'consumption', referenceType: 'order' });
    } finally { Recipe.find = before; }
    assert.equal(recipeReads, 0);
    assert.equal((await StockLogV2.findOne({ ingredientId: flour._id })).unitCost, 40);
  });
});
```

- [ ] **Step 3: Run, see (a) fail** (stamps 120), (b)–(e) may pass.

```bash
cd server && node --test src/services/v2/stockLedger.service.test.js
```

- [ ] **Step 4: Implement.** In `applyStockChange`:

```js
import { loadCostBook } from './ingredientCost.js';
// ...
  const owned = await Ingredient.find({ _id: { $in: requestedIds }, restaurantId: rid })
    .select('_id stock cost kind')
    .lean();
  const priorById = new Map(owned.map((i) => [String(i._id), Number(i.stock) || 0]));
  const costById = new Map(owned.map((i) => [String(i._id), Number(i.cost) || 0]));

  // S2 (Slice 8a): a mix is costed from its recipe (D6), so its stamp is the
  // recipe's raw cost at the moment of the move — which also dates the price
  // for reports (I1). Loaded only when a mix without a caller price is in
  // this change set; the order path rarely moves mixes, so it stays one read.
  const needsBook = changes.some((c) => !validPrice(c.unitCost)
    && owned.some((i) => i.kind === 'made' && String(i._id) === String(toObjectId(c.ingredientId))));
  if (needsBook) {
    const book = await loadCostBook(rid);
    for (const i of owned) {
      if (i.kind !== 'made') continue;
      const recipeRaw = Number(book.rawCost(String(i._id))) || 0;
      if (recipeRaw > 0) costById.set(String(i._id), recipeRaw);
    }
  }
```

Leave the stamp line (`validPrice(c.unitCost) ? … : costById.get(…)`) unchanged. Update the `priceWithMixFallback` doc comment: "Needed for rows written before Slice 8a S2 (mixes stamped at own cost, usually 0). New mix rows are stamped at the recipe cost."

- [ ] **Step 5: Run the file plus every reader of stamps; all pass.**

```bash
cd server && node --test src/services/v2/stockLedger.service.test.js src/services/v2/ingredientCost.test.js src/services/v2/stockReport.test.js src/services/v2/wasteReport.test.js src/services/v2/varianceReport.test.js src/services/pnl.service.test.js src/services/v2/orderStock.service.test.js
```
If a Slice 7 test asserted a mix row stamped `0` from a production move with a recipe, it now sees the recipe cost: update that assertion only if the fixture's mix has a recipe with priced inputs, and say so in the report.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/stockLedger.service.js server/src/services/v2/ingredientCost.js server/src/services/v2/stockLedger.service.test.js
git commit -m "fix(inventory-v2): a mix is stamped at its recipe cost when stock moves

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: P&L prices unstamped history at the cost on the period's end (M1)

**Files:**
- Modify: `server/src/services/pnl.service.js:13` (imports), `:111-125` (`computeRecipeCogsV2`)
- Test: `server/src/services/pnl.service.test.js` (describe at `:210`)

**Interfaces:**
- Consumes: `costsAt(restaurantId, ingredientIds, at) → Map<idString, rawCost>`; `priceWithMixFallback(book, id, price)`; `toUsableCost(raw, yieldPercent)`; `loadCostBook`.
- Produces: `computeRecipeCogsV2(rid, start, end)` — same return shape `{ theoretical }`.

- [ ] **Step 1: Failing test** (add after test (d) at `:298`, same fixtures):

```js
test('(M1) a migrated row with no stamp is valued at the cost on the period end, not today', async () => {
  const restaurant = await v2Restaurant(); const rid = restaurant._id;
  const { start, end } = window();
  const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 45, yieldPercent: 100,
    costHistory: [{ cost: 45, at: new Date(start.getTime() - 86_400_000), source: 'manual' }] });
  await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2 }], { type: 'consumption', referenceType: 'migration' });
  const row = await StockLogV2.findOne({ ingredientId: rice._id, referenceType: 'migration' });
  await StockLogV2.collection.updateOne({ _id: row._id }, { $unset: { unitCost: '' } });
  // price edit AFTER the period ends
  await IngredientV2.updateOne({ _id: rice._id }, { $set: { cost: 60 },
    $push: { costHistory: { cost: 60, at: new Date(end.getTime() + 60_000), source: 'manual' } } });
  const r = await computeRecipeCogs(rid, start, end);
  assert.equal(r.theoretical, 90); // 2 × 45, not 2 × 60
});

test('(M1b) an unstamped row is yield-adjusted after costsAt', async () => {
  const restaurant = await v2Restaurant(); const rid = restaurant._id;
  const { start, end } = window();
  const onion = await IngredientV2.create({ restaurantId: rid, name: 'Onion', unit: 'kg', cost: 30, yieldPercent: 75 });
  await applyStockChange(rid, [{ ingredientId: onion._id, delta: -3 }], { type: 'consumption', referenceType: 'order' });
  await StockLogV2.collection.updateMany({ ingredientId: onion._id }, { $unset: { unitCost: '' } });
  const r = await computeRecipeCogs(rid, start, end);
  assert.equal(r.theoretical, 120); // 3 × 30 / 0.75
});
```

- [ ] **Step 2: Run, (M1) fails with 120** (today's 60).

```bash
cd server && node --test src/services/pnl.service.test.js
```

- [ ] **Step 3: Implement.**

```js
import { loadCostBook, toUsableCost, costsAt, priceWithMixFallback } from './v2/ingredientCost.js';
// ...
  if (!rows.length) return null;
  const book = await loadCostBook(rid);
  const unstampedIds = [...new Set(rows.filter((r) => typeof r.unitCost !== 'number').map((r) => String(r.ingredientId)))];
  const atEnd = unstampedIds.length ? await costsAt(rid, unstampedIds, end) : new Map();
  let theoretical = 0;
  for (const r of rows) {
    const id = String(r.ingredientId);
    let perUsable;
    if (typeof r.unitCost !== 'number') {
      // M1: no stamp (migrated, or pre-Slice-7) → the price in force at the
      // period end, same instant the stock report uses.
      perUsable = toUsableCost(priceWithMixFallback(book, id, atEnd.get(id)), book.yieldOf(id));
    } else if (r.unitCost > 0) {
      perUsable = toUsableCost(r.unitCost, book.yieldOf(id));
    } else {
      // Stamped 0: a mix written before Slice 8a S2, or a bought item whose
      // cost was unset when it moved. Both reprice from today's cost book —
      // treating 0 as "free" would zero COGS for every unpriced ingredient.
      perUsable = book.usableCost(id);
    }
    theoretical += -(Number(r.quantity) || 0) * perUsable;
  }
```

Confirm the `.select(...)` still includes `unitCost`.

- [ ] **Step 4: Run** the pnl file plus `src/services/v2/ingredientCost.test.js`; all pass (existing (d) stays 90).

- [ ] **Step 5: Commit** — `fix(pnl): unstamped v2 history is priced at the period end, not today` + trailer.

---

### Task 3: Variance ₹ is valued at the business-day end (M7)

**Files:**
- Modify: `server/src/services/v2/varianceReport.js:7,15,37-41`
- Modify: `server/src/controllers/v2/reports.controller.js:22-29`
- Test: `server/src/services/v2/varianceReport.test.js`, `server/src/controllers/v2/reports.controller.test.js`

**Interfaces:**
- Consumes: `reportWindow(restaurantId, from, to) → { from, to, start, end, timezone }` (validates the range itself).
- Produces: `buildVarianceReport(rid, { from, to })` returns its existing shape **plus** `timezone`; controller responds `{ from, to, timezone, ...data }`.

- [ ] **Step 1: Failing tests.** In `varianceReport.test.js` import `Restaurant` in `before` (`(await import('../../models/Restaurant.js')).default`) and copy the minimal owner/restaurant fixture from `pnl.service.test.js:236-240`.

```js
it('(M7) values at the outlet business-day end, not UTC midnight of to+1', async () => {
  const r = await makeRestaurant({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00' } });
  const rid = r._id;
  // 40 until 01:30 IST on 2 Sep (= 20:00Z on 1 Sep), then 50
  const dal = await Ingredient.create({ restaurantId: rid, name: 'Dal', unit: 'kg', cost: 50,
    costHistory: [{ cost: 40, at: new Date('2026-08-01T00:00:00Z'), source: 'manual' },
                  { cost: 50, at: new Date('2026-09-01T20:00:00Z'), source: 'manual' }] });
  await makeRegister(rid, '2026-09-01', [{ ingredientId: dal._id, opening: 10, purchases: 0, theoretical: 4, counted: 5, band: 'red' }]);
  const rep = await report.buildVarianceReport(rid, { from: '2026-09-01', to: '2026-09-01' });
  const row = rep.rows.find((x) => x.name === 'Dal');
  assert.equal(row.varianceValue, round2(row.variance * 40));
  assert.equal(rep.timezone, 'Asia/Kolkata');
});

it('(M7b) business-day start shifts the valuation instant', async () => {
  const r = await makeRestaurant({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '05:00' } });
  // business day 1 Sep ends 05:00 IST 2 Sep = 23:30Z 1 Sep → the 20:00Z edit is inside → 50
  // (same fixture as above with rid = r._id)
  // assert varianceValue === round2(variance * 50)
});

it('(M7c) invalid range is still a 400', async () => {
  await assert.rejects(() => report.buildVarianceReport(RID, { from: '2026-13-01', to: '2026-13-02' }), (e) => e.status === 400);
});
```

Write (M7b) out fully (copy (M7)'s body, change `businessDayStart` and the expected price) — do not leave the comment form. Define `round2` locally if the test file lacks it. In `reports.controller.test.js` add an assertion to the existing variance happy-path test that `res.body.timezone` is a non-empty string.

- [ ] **Step 2: Run; (M7) fails** (UTC midnight `to+1` = 2 Sep 00:00Z is after 20:00Z → 50).

- [ ] **Step 3: Implement.**

```js
import { reportWindow } from './reportWindow.js';
// ...
export async function buildVarianceReport(restaurantId, { from, to }) {
  const { end, timezone } = await reportWindow(restaurantId, from, to); // also validates
  // register date filter unchanged (labels are UTC midnight of the local date)
  // ...
  const [ings, cost, book] = await Promise.all([ /* … */, costsAt(rid, ids, end), loadCostBook(rid)]);
  // ...
  return { ...existing, timezone };
}
```

Delete `endOfRange` and the now-unused `validateYmdRange` import. Controller: pass `timezone` through (it already spreads `data`; ensure the key is not overwritten).

- [ ] **Step 4: Run** `varianceReport.test.js` and `reports.controller.test.js`; all pass (existing fixtures with no Restaurant fall back to Kolkata/offset 0 — if one of them now differs by the 5.5 h shift, fix the fixture to price at a time outside both windows and say so).

- [ ] **Step 5: Commit** — `fix(inventory-v2): variance is valued at the outlet's business-day end` + trailer.

---

### Task 4: Report presets and the register's "today" use the outlet's day (M3)

**Files:**
- Modify: `client/src/pages/owner/inventory/v2/reports/range.js`
- Modify: `client/src/pages/owner/inventory/v2/reports/ReportsV2.jsx:19-30`
- Modify: `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx:23-28` (+ its call sites)
- Test: `client/src/pages/owner/inventory/v2/reports/__tests__/range.test.js`, `.../reports/__tests__/ReportsV2.test.jsx`, `client/src/pages/owner/inventory/v2/__tests__/` (DailyRegisterV2 test, find with `ls`)

**Interfaces:**
- Consumes: `businessToday(restaurant, now?) → 'YYYY-MM-DD'` (`client/src/utils/businessDay.js:79`); `addDaysStr`, `startOfWeekStr`, `startOfMonthStr`, `endOfMonthStr` (`client/src/utils/reportDates.js`).
- Produces: `presetRange(key, todayYmd: string) → { from, to }` (string in, string out; no `Date`). `ymdLocal` removed if unused after the change (grep first).

- [ ] **Step 1: Failing tests.** Rewrite `range.test.js` to the string signature:

```js
import { describe, it, expect } from 'vitest';
import { presetRange } from '../range.js';
const T = '2026-09-25'; // Fri
describe('presetRange (outlet day)', () => {
  it('today', () => expect(presetRange('today', T)).toEqual({ from: T, to: T }));
  it('yesterday', () => expect(presetRange('yesterday', T)).toEqual({ from: '2026-09-24', to: '2026-09-24' }));
  it('this week starts Monday', () => expect(presetRange('this_week', T)).toEqual({ from: '2026-09-21', to: T }));
  it('this month', () => expect(presetRange('this_month', T)).toEqual({ from: '2026-09-01', to: T }));
  it('last month', () => expect(presetRange('last_month', T)).toEqual({ from: '2026-08-01', to: '2026-08-31' }));
  it('year boundary', () => expect(presetRange('last_month', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' }));
});
```

In `ReportsV2.test.jsx`, give the `useRestaurant` mock `settings: { timezone: 'Asia/Kolkata', businessDayStart: '17:00' }`, fake the clock with `vi.useFakeTimers(); vi.setSystemTime(new Date('2026-07-07T19:00:00Z'))` (00:30 IST on the 8th → business day the 7th), and assert the first stock-report request carries `to=2026-07-07` (read the mocked axios call's params the way the file already does). Replace the `presetRange(…, new Date())` expectations at `:70`, `:114` with `presetRange(key, '2026-07-07')`. Restore real timers in `afterEach`.

DailyRegisterV2 test: with the same fake clock and `settings: { timezone: 'Asia/Kolkata', businessDayStart: '17:00' }`, assert the register GET is for `2026-07-08` (timezone only — S5), and with `timezone: 'America/New_York'` at `2026-07-08T02:00:00Z` it is `2026-07-07`.

- [ ] **Step 2: Run; tests fail.**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2
```

- [ ] **Step 3: Implement.**

`range.js`:
```js
/**
 * Report presets, as outlet-day strings. The caller passes today's outlet
 * business date (businessToday) — never the browser's calendar (M3).
 */
import { addDaysStr, startOfWeekStr, startOfMonthStr, endOfMonthStr } from '../../../../../utils/reportDates.js';

export function presetRange(key, today) {
  switch (key) {
    case 'yesterday': { const y = addDaysStr(today, -1); return { from: y, to: y }; }
    case 'this_week': return { from: startOfWeekStr(today), to: today };
    case 'this_month': return { from: startOfMonthStr(today), to: today };
    case 'last_month': {
      const lastDay = addDaysStr(startOfMonthStr(today), -1);
      return { from: startOfMonthStr(lastDay), to: endOfMonthStr(lastDay) };
    }
    default: return { from: today, to: today };
  }
}
```
Check the relative import depth against the real path before committing.

`ReportsV2.jsx`: `const today = businessToday(restaurant);` then `useState(() => presetRange('this_month', today))` and `setRange(presetRange(key, businessToday(restaurant)))`.

`DailyRegisterV2.jsx`: replace `todayKey()` with
```js
/** Today at the outlet — timezone only, the same rule the server's register create check uses (S5). */
function todayKey(restaurant) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  return new Date().toLocaleDateString('en-CA', { timeZone: tz });
}
```
and pass the restaurant from the context the component already uses (add `useRestaurant()` if absent).

- [ ] **Step 4: Run** `npx vitest run src/pages/owner/inventory/v2 src/utils`; all pass.

- [ ] **Step 5: Commit** — `fix(inventory-v2): report presets and the register use the outlet's day, not the browser's` + trailer.

---

### Task 5: Analytics purchase suggestions read v2 on v2 outlets (R7)

**Files:**
- Modify: `server/src/controllers/analytics.controller.js:689` (`getPurchaseSuggestions`), `:8` (drop dead `PurchaseOrder` import)
- Test: `server/src/controllers/analytics.dishCost.v2.test.js` (add a describe; same setup) — or a new `analytics.purchaseSuggestions.v2.test.js` copying that file's harness.

**Interfaces:**
- Consumes: `buildSuggestions(restaurantId, { now }) → { groups: [{ lines: [{ ingredientId, name, unit, stock, par, avgDaily, qty, unitCost, … }] }] }` (`services/v2/reorder.js:57`).
- Produces: v2 response = flat array, legacy row shape `{ ingredientId, name, unit, currentStock, minimumStock, costPerUnit, dailyUsageRate, daysOfStockLeft, suggestedOrderQty, estimatedCost }`, sorted by `daysOfStockLeft` ascending (`null` last).

- [ ] **Step 1: Failing test.**

```js
test('(R7) a v2 outlet gets suggestions from the v2 reorder engine in the legacy row shape', async () => {
  const restaurant = await v2Restaurant(); const rid = restaurant._id;
  const milk = await IngredientV2.create({ restaurantId: rid, name: 'Milk', unit: 'litre', cost: 60, par: 20 });
  await applyStockChange(rid, [{ ingredientId: milk._id, delta: 4 }], { type: 'purchase', referenceType: 'manual' });
  const res = mockRes();
  await getPurchaseSuggestions({ params: { restaurantId: String(rid) }, user: { restaurantId: rid, role: 'owner' } }, res, (e) => { throw e; });
  const row = res.body.find((r) => r.name === 'Milk');
  assert.ok(row);
  assert.equal(row.currentStock, 4);
  assert.equal(row.minimumStock, 20);
  assert.ok(row.suggestedOrderQty > 0);
  assert.equal(row.estimatedCost, Math.round(row.suggestedOrderQty * 60 * 100) / 100);
});

test('(R7b) a legacy outlet still gets the legacy computation', async () => {
  // legacy Restaurant (no flag) + legacy Ingredient below minimumStock → row present, reads legacy fields
});
```
Write (R7b) fully against legacy `Ingredient` (`minimumStock: 10, currentStock: 2, costPerUnit: 5`) and assert the row's `currentStock === 2`.

- [ ] **Step 2: Run; (R7) fails** (no v2 branch → empty/legacy).

- [ ] **Step 3: Implement** at the top of `getPurchaseSuggestions` (after the restaurant-id check):

```js
if (await isInventoryV2(restaurantId)) {
  const { groups } = await buildSuggestions(restaurantId);
  const r2 = (n) => Math.round(n * 100) / 100;
  const rows = groups.flatMap((g) => g.lines).map((l) => ({
    ingredientId: l.ingredientId,
    name: l.name,
    unit: l.unit,
    currentStock: l.stock,
    minimumStock: l.par,
    costPerUnit: l.unitCost,
    dailyUsageRate: l.avgDaily,
    daysOfStockLeft: l.avgDaily > 0 ? Math.round(l.stock / l.avgDaily) : null,
    suggestedOrderQty: l.qty,
    estimatedCost: r2((Number(l.qty) || 0) * (Number(l.unitCost) || 0)),
  })).sort((a, b) => (a.daysOfStockLeft ?? Infinity) - (b.daysOfStockLeft ?? Infinity));
  return res.json(rows);
}
```
Match the handler's existing response call (`res.json` vs `res.status(200).json`).

- [ ] **Step 4: Run** the test file + `src/services/v2/reorder.test.js`; pass.
- [ ] **Step 5: Commit** — `fix(analytics): purchase suggestions come from the v2 reorder engine on v2 outlets` + trailer.

---

### Task 6: `inventory.csv` export reads the v2 ledger on v2 outlets (R9)

**Files:**
- Modify: `server/src/controllers/dataExport.controller.js:66-67`
- Test: `server/src/controllers/__tests__/dataExport.test.js` (vitest — follow its mocking style)

**Interfaces:**
- Produces: v2 `inventory.csv` columns, in order: `date, ingredient, unit, type, quantity, unitCost, referenceType, legacyReferenceType, reason, note, referenceId`. `date` = ISO string of `createdAt`. Every value goes through the file's existing `csvSafe`.

- [ ] **Step 1: Failing test.** Mock `isInventoryV2` → `true`, `StockLogV2.find` → one row `{ createdAt: new Date('2026-09-01T10:00:00Z'), ingredientId: 'i1', type: 'waste', quantity: -2, unit: 'kg', unitCost: 30, referenceType: 'waste_log', reason: 'spoilage', note: '=cmd' }`, `IngredientV2.find` → `[{ _id: 'i1', name: 'Tomato' }]`. Assert the appended `inventory.csv` content starts with the header above, contains `Tomato`, and the note cell is formula-guarded (starts with `'`, as the file's other guard test expects). Add a legacy case asserting `StockLog.find` is still called when the flag is false.

- [ ] **Step 2: Run** `cd server && npx vitest run src/controllers/__tests__/dataExport.test.js`; fails.

- [ ] **Step 3: Implement.**

```js
const INVENTORY_V2_COLUMNS = ['date', 'ingredient', 'unit', 'type', 'quantity', 'unitCost', 'referenceType', 'legacyReferenceType', 'reason', 'note', 'referenceId'];
// ...
if (await isInventoryV2(req.user.restaurantId)) {
  const logs = await StockLogV2.find({ restaurantId: req.user.restaurantId }).sort({ createdAt: 1 }).lean();
  const names = new Map((await IngredientV2.find({ restaurantId: req.user.restaurantId }).select('name').lean())
    .map((i) => [String(i._id), i.name]));
  const rows = logs.map((l) => ({
    date: l.createdAt ? new Date(l.createdAt).toISOString() : '',
    ingredient: names.get(String(l.ingredientId)) || '',
    unit: l.unit, type: l.type, quantity: l.quantity, unitCost: l.unitCost ?? '',
    referenceType: l.referenceType, legacyReferenceType: l.legacyReferenceType || '',
    reason: l.reason || '', note: l.note || '', referenceId: l.referenceId ? String(l.referenceId) : '',
  }));
  archive.append(stringify(rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, csvSafe(v)]))),
    { header: true, columns: INVENTORY_V2_COLUMNS }), { name: 'inventory.csv' });
} else {
  /* existing legacy two lines, unchanged */
}
```
Keep `auditTargetCount` counting the rows actually exported.

- [ ] **Step 4: Run** both dataExport test files; pass.
- [ ] **Step 5: Commit** — `fix(data-export): inventory.csv comes from the v2 ledger on v2 outlets` + trailer.

---

### Task 7: v2 outlets never land on a legacy inventory screen (R10, S8)

**Files:**
- Modify: `client/src/App.jsx:251-277` (`/inventory`, `take`, `restock`, `waste` routes; update the stale comment at `:262-266`)
- Modify: `client/src/pages/owner/InventoryRouteGate.jsx` (only if the `/inventory` v2 branch is cleaner there — prefer wrapping in `InventoryV2Gate` in App.jsx)
- Modify: `server/src/controllers/unifiedInventory.controller.js:56` (v2 → 409)
- Test: `client/src/pages/owner/inventory/__tests__/routeWiring.test.jsx`; `server/src/controllers/unifiedInventory.controller.test.js`

**Interfaces:**
- Consumes: `InventoryV2Gate({ v2, legacy })` (`client/src/components/inventory/InventoryV2Gate.jsx`); `isInventoryV2`.
- Produces: routes — v2: `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` → `<Navigate to="/inventory/stock" replace />`; legacy unchanged. Server: `GET /inventory/unified` → `409 { error: 'This outlet is on the new inventory. Use All stock.' }` for v2.

- [ ] **Step 1: Failing tests.** In `routeWiring.test.jsx`, following its existing v2/legacy harness, add: for each of `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` with `flags.inventoryV2: true` → renders the AllStockV2 screen (use the file's existing AllStockV2 mock/test id); with the flag off → renders the same component it renders today (Home/Unified/legacy per `InventoryRouteGate` flags, StockTakeToday, Restock, LogWaste). In `unifiedInventory.controller.test.js` add: v2 restaurant → status 409 and no legacy `Ingredient.find` performed (spy); legacy restaurant → existing 200 test untouched.

- [ ] **Step 2: Run both; fail.**

```bash
cd client && npx vitest run src/pages/owner/inventory/__tests__/routeWiring.test.jsx
cd ../server && node --test src/controllers/unifiedInventory.controller.test.js
```

- [ ] **Step 3: Implement.**

```jsx
<Route
  path="inventory"
  element={(
    <InventoryV2Gate
      v2={<Navigate to="/inventory/stock" replace />}
      legacy={<InventoryRouteGate legacy={<InventoryPage />} next={<UnifiedInventoryPage />} home={<div className="inv-fade"><InventoryHome /></div>} />}
    />
  )}
/>
<Route path="inventory/take"    element={<InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div className="inv-fade"><StockTakeToday /></div>} />} />
<Route path="inventory/restock" element={<InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div className="inv-fade"><Restock /></div>} />} />
<Route path="inventory/waste"   element={<InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div className="inv-fade"><LogWaste /></div>} />} />
```
Rewrite the comment above them: "Slice 8a (S8): Take stock, Restock and Log waste are row actions on All stock for a v2 outlet (spec §5.1), so their old URLs redirect there. Flag-off outlets keep the legacy screens until Slice 8b." Check `InventoryV2Gate` still applies the plan-feature gate to the `v2` branch (read it); if it doesn't, the old `InventoryRouteGate` did — keep the gate.

Server, first lines of `getUnifiedInventory` after the restaurant check:
```js
if (await isInventoryV2(restaurantId)) {
  return res.status(409).json({ error: 'This outlet is on the new inventory. Use All stock.' });
}
```
Update the file header comment "SLICE 3 MUST MOVE THIS" → "Legacy only; v2 outlets are refused (Slice 8a). Deleted in Slice 8b."

- [ ] **Step 4: Grep for v2 callers of `getUnifiedInventory`:** `grep -rn "getUnifiedInventory\|inventory/unified" client/src --include=*.jsx --include=*.js | grep -v __tests__`. Every caller must be a legacy-only screen (AllStock, Restock, UnifiedInventoryPage, InventoryTable). If a v2 screen calls it, stop and report.

- [ ] **Step 5: Run** both files + `npx vitest run src/pages/owner/inventory src/components/inventory`; pass.
- [ ] **Step 6: Commit** — `fix(inventory-v2): old inventory screens redirect to All stock on v2 outlets` + trailer.

---

### Task 8: Legacy inventory writes refuse v2 outlets (S9)

**Files:**
- Modify: `server/src/controllers/inventory.controller.js` (every write handler not yet calling `refuseIfInventoryV2`)
- Modify: `server/src/controllers/packagingRule.controller.js:19,44,66,108`
- Modify: `server/src/controllers/dailyStock.controller.js` (writes only — check which already refuse: `:261,308,377`)
- Test: new `server/src/controllers/legacyInventoryV2Refusal.test.js`

**Interfaces:**
- Consumes: `refuseIfInventoryV2(restaurantId, res, message?)` — move it from a private function in `inventory.controller.js` to an export of `server/src/services/v2/inventoryFlag.js` so all three controllers share one copy (update the existing callers' import).
- Produces: `409 { error }` for every legacy inventory write on a v2 outlet.

- [ ] **Step 1: List the handlers.** From `server/src/routes/`, collect every `POST|PUT|PATCH|DELETE` route whose handler is in `inventory.controller.js`, `packagingRule.controller.js` or `dailyStock.controller.js`. Exclude supplier and ingredient-category handlers (they carry over — spec §7). Write the list into the test file as a table `[ [label, handlerName, controllerModule], … ]`.

- [ ] **Step 2: Check no v2 screen calls them.** For each route path in the list: `grep -rn "<path fragment>" client/src/pages/owner/inventory/v2 client/src/components/inventory client/src/api/*V2* client/src/api/inventoryV2*`. Any hit → stop and report; do not refuse a route a v2 screen uses.

- [ ] **Step 3: Failing test** — table-driven:

```js
for (const [label, handlerName, modPath] of HANDLERS) {
  test(`(S9) ${label} refuses a v2 outlet with 409`, async () => {
    const restaurant = await v2Restaurant();
    const mod = await import(modPath);
    const res = mockRes();
    await mod[handlerName]({ params: { restaurantId: String(restaurant._id), id: String(new mongoose.Types.ObjectId()) },
      user: { restaurantId: restaurant._id, role: 'owner', id: String(new mongoose.Types.ObjectId()) }, body: {} },
      res, (e) => { throw e; });
    assert.equal(res.statusCode, 409);
  });
}
test('(S9) a legacy outlet is not refused by createIngredient', async () => {
  // legacy restaurant; valid body { name: 'Salt', unit: 'kg' } → 201 (or the handler's existing success status)
});
```
Write the legacy case fully. Use each controller's real param names (read the route file: some use `:ingredientId`, `:recipeId`).

- [ ] **Step 4: Run; all refusal cases fail.**
- [ ] **Step 5: Implement.** Add as the first line after `assertRestaurantMatch` in each listed handler:
```js
if (await refuseIfInventoryV2(restaurantId, res, 'This outlet is on the new inventory.')) return;
```
Keep each existing refusal's own message.
- [ ] **Step 6: Run** the new test + `node --test src/controllers/inventory*.test.js src/controllers/packagingRule*.test.js src/controllers/dailyStock*.test.js` (whatever exists); pass.
- [ ] **Step 7: Commit** — `fix(inventory): legacy inventory writes refuse v2 outlets` + trailer.

---

### Task 9: Brain chat writes go through the v2 ledger (S10)

**Files:**
- Modify: `server/src/controllers/brain.internal.controller.js:309` (`addIngredientStock`), `:333` (`logIngredientWaste`), `:357` (`createIngredient`)
- Test: `server/src/controllers/brainInternalOperator.test.js`

**Interfaces:**
- Consumes: `applyStockChange(rid, [{ ingredientId, delta }], { type, referenceType, note, reason })`; v2 `createIngredient(rid, fields)` (`stockLedger.service.js:156`); `IngredientV2` (`models/v2/Ingredient.js`, has `legacyId`).
- Produces: same response shapes as today — add-stock/waste `{ name, unit, before, after }`, create `{ ingredient_id, name, unit, minimumStock, currentStock }` (keys kept for the Brain contract; values from v2 `par`/`stock`).

- [ ] **Step 1: Failing tests** (reuse the file's harness; add a v2 restaurant helper):

```js
test('(S10a) add-stock on a v2 outlet writes the v2 ledger', async () => {
  const r = await v2Restaurant(); const rid = r._id;
  const ing = await IngredientV2.create({ restaurantId: rid, name: 'Paneer', unit: 'kg', cost: 300 });
  const res = mockRes();
  await addIngredientStock({ params: { restaurantId: String(rid), ingredientId: String(ing._id) }, body: { quantity: 2 } }, res, fail);
  assert.deepEqual(res.body, { name: 'Paneer', unit: 'kg', before: 0, after: 2 });
  assert.equal((await IngredientV2.findById(ing._id)).stock, 2);
  assert.equal(await StockLog.countDocuments({ restaurantId: rid }), 0); // legacy untouched
  assert.equal((await verifyLedgerInvariant(rid)).ok, true);
});
test('(S10b) a legacy id is mapped through legacyId', async () => {
  const r = await v2Restaurant(); const rid = r._id;
  const legacyId = new mongoose.Types.ObjectId();
  const ing = await IngredientV2.create({ restaurantId: rid, name: 'Oil', unit: 'litre', cost: 150, legacyId });
  const res = mockRes();
  await addIngredientStock({ params: { restaurantId: String(rid), ingredientId: String(legacyId) }, body: { quantity: 1 } }, res, fail);
  assert.equal(res.body.after, 1);
  assert.equal((await IngredientV2.findById(ing._id)).stock, 1);
});
test('(S10c) waste on v2 records reason other and a negative row', async () => { /* stock 5, waste 2 → after 3; StockLogV2 row type waste, reason 'other', quantity -2 */ });
test('(S10d) create on v2 makes an IngredientV2 with par', async () => { /* body { name:'Salt', unit:'kg', minimum_stock: 3 } → IngredientV2 par 3, stock 0; 409 on duplicate name case-insensitive */ });
test('(S10e) unknown id on v2 → 404', async () => { /* random id, no legacyId match */ });
```
Write (c)–(e) fully. Keep the existing legacy tests untouched — they are the legacy-path proof. Read the existing create handler for the body key name of the minimum (`minimum_stock` vs `minimumStock`) and use that.

- [ ] **Step 2: Run; v2 cases fail.**

- [ ] **Step 3: Implement** a local resolver and a v2 branch at the top of each handler (after id/quantity validation):

```js
async function findV2Ingredient(restaurantId, id) {
  return (await IngredientV2.findOne({ _id: id, restaurantId }).select('name unit stock').lean())
    || IngredientV2.findOne({ legacyId: id, restaurantId }).select('name unit stock').lean();
}
// addIngredientStock
if (await isInventoryV2(restaurantId)) {
  const ing = await findV2Ingredient(restaurantId, ingredientId);
  if (!ing) return res.status(404).json({ error: 'Ingredient not found' });
  await applyStockChange(restaurantId, [{ ingredientId: ing._id, delta: quantity }],
    { type: 'purchase', referenceType: 'manual', note: String(req.body?.note || 'Added via Sling chat').slice(0, 200) });
  const fresh = await IngredientV2.findById(ing._id).select('stock').lean();
  return res.json({ name: ing.name, unit: ing.unit, before: Number(ing.stock) || 0, after: Number(fresh?.stock) || 0 });
}
```
Waste: same, `delta: -quantity`, `{ type: 'waste', referenceType: 'waste_log', reason: 'other', note }`. Create: duplicate check on `IngredientV2` (case-insensitive, same regex the legacy branch uses), then `createIngredient(restaurantId, { name, unit, par: minimum })`, respond `{ ingredient_id: String(doc._id), name, unit, minimumStock: doc.par, currentStock: doc.stock }`.

- [ ] **Step 4: Run** `node --test src/controllers/brainInternalOperator.test.js src/services/v2/stockLedger.service.test.js`; pass.
- [ ] **Step 5: Commit** — `fix(brain-internal): Sling stock writes use the v2 ledger on v2 outlets` + trailer.

---

### Task 10: A stock-purchase expense updates the v2 cost (expenses)

**Files:**
- Modify: `server/src/controllers/expenses.controller.js:~197` (the `Ingredient.bulkWrite` after the stock branch)
- Test: `server/src/controllers/expenses.v2stock.test.js`

**Interfaces:**
- Produces: on v2, for each purchased line with `quantity > 0`, `IngredientV2.cost = round2(amount / quantity)` and a `costHistory` entry `{ cost, at: now, source: 'expense', performedBy }` pushed with `$slice: -COST_HISTORY_LIMIT` — the same pattern as `purchaseReceive.controller.js:171-176` (import its limit constant or the model's; do not hard-code 50). Skip the write when the cost is unchanged (`COST_EPSILON`). Legacy branch unchanged.

- [ ] **Step 1: Check `source` enum** on `CostHistorySchema` (`models/v2/Ingredient.js:42`). If `'expense'` is not allowed, use the closest existing value and say which in the report (do not widen the enum in this task).
- [ ] **Step 2: Failing test** in `expenses.v2stock.test.js` (reuse its harness): create a stock expense on a v2 outlet for 4 kg at ₹200 total on an ingredient with `cost: 40` → `IngredientV2.cost === 50`, one new `costHistory` entry with `cost: 50`; legacy `Ingredient.countDocuments({ costPerUnit: 50 }) === 0`. Second case: same price as current cost → no new history entry.
- [ ] **Step 3: Run; fails.**
- [ ] **Step 4: Implement** — replace the unconditional legacy `bulkWrite` with `if (onV2) { …v2 cost update… } else { …existing bulkWrite… }` (reuse the handler's existing `onV2` variable).
- [ ] **Step 5: Run** `node --test src/controllers/expenses.v2stock.test.js` + any legacy expenses node test; pass.
- [ ] **Step 6: Commit** — `fix(expenses): a stock-purchase expense updates the v2 ingredient cost` + trailer.

---

### Task 11: Returning a dish to auto re-derives it with the v2 engine

**Files:**
- Modify: `server/src/controllers/menuAvailability.controller.js:66-70` (`resetAvailability`)
- Modify: `server/src/services/cron.service.js:~1332` (manual-availability expiry)
- Test: `server/src/controllers/menuAvailability.controller.test.js` (create if absent, copying a node:test controller harness), and a cron test for the expiry function if one exists (grep `manualUnavailableUntil` in `*.test.js`); if the cron body is inline in `cron.schedule`, extract it to an exported `expireManualAvailability(now)` in the same file first and test that.

**Interfaces:**
- Consumes: `recomputeAvailabilityV2(restaurantId, ingredientIds)` (`services/v2/recomputeAvailability.js:99`), `recomputeWholeMenuV2(restaurantId)` (`:450`).
- Produces: on v2, after reset/expiry the dish's `isAvailable` comes from the v2 engine; legacy path unchanged.

- [ ] **Step 1: Failing tests.** v2 outlet, dish in manual mode unavailable, item-scope v2 recipe with ample stock and auto-disable on (read how `soldOutV2.test.js` sets the per-outlet auto-disable setting and copy it) → after `resetAvailability` the dish is `availabilityMode: 'auto'` and `isAvailable: true`; with zero stock → `isAvailable: false`. Same two for the expiry function with `manualUnavailableUntil` in the past. Legacy case: existing behaviour (spy that legacy `recomputeAvailability` is still called).
- [ ] **Step 2: Run; fail.**
- [ ] **Step 3: Implement.** In each site:
```js
if (await isInventoryV2(restaurantId)) {
  const recipe = await RecipeV2.findOne({ restaurantId, scope: 'item', match: String(item._id) }).select('lines.ingredientId').lean();
  const ids = (recipe?.lines || []).map((l) => l.ingredientId);
  if (ids.length) await recomputeAvailabilityV2(restaurantId, ids);
} else {
  /* existing legacy Recipe + recomputeAvailability */
}
```
In the cron, group expired items by restaurant and branch per restaurant (one `isInventoryV2` call per outlet).
- [ ] **Step 4: Run** the new tests + `src/services/v2/soldOutV2.test.js`; pass.
- [ ] **Step 5: Commit** — `fix(menu): a dish returned to auto is re-derived by the v2 engine on v2 outlets` + trailer.

---

### Task 12: Low-stock, expiry and register-pending notifications on v2 outlets

**Files:**
- Modify: `server/src/services/notificationCron.service.js:9-45`
- Modify: `server/src/services/cron.service.js:1153-1180` (`startDailyStockReminderCron` — extract the body to exported `sendRegisterReminders(now = new Date())`)
- Test: `server/src/services/notificationCron.service.test.js`; new `server/src/services/registerReminder.test.js`

**Interfaces:**
- Consumes: `IngredientV2`; `dueIngredients(restaurantId, { now, timeZone })`, `ymdInTZ(date, tz)` (`services/v2/countDue.js`); `parseRegisterDate('YYYY-MM-DD')` (`controllers/v2/register.controller.js:26`); `DailyStockV2`.
- Produces:
  - `scanLowStock(io, rid?)`: legacy query adds `restaurantId: { $nin: v2Ids }` (or, when `rid` is given and that outlet is v2, skips legacy); plus a v2 scan over `IngredientV2 { isActive: true, par: { $gt: 0 }, restaurantId ∈ v2Ids }` → notify when `stock <= par`, else `resolveByRef`. Notification body/meta keep legacy keys (`currentStock`, `minimumStock`) with v2 values; `deepLink: '/inventory/stock'` for v2.
  - `scanExpiringStock`: same split, v2 over `IngredientV2 { isActive: true, expiryDate: { $ne: null, $lte: cutoff } }`, `deepLink: '/inventory/stock'`.
  - `sendRegisterReminders(now)`: legacy outlets (not v2) unchanged. v2 outlets: skip unless `flags.dailyRegisterV2`; compute `ymd = ymdInTZ(now, tz)`; skip if `dueIngredients(...)` is empty; skip if `DailyStockV2.exists({ restaurantId, date: parseRegisterDate(ymd), status: 'submitted' })`; else send the same WhatsApp text.

- [ ] **Step 1: Failing tests.**
  - (a) mixed fleet: legacy outlet A with legacy ingredient below min, v2 outlet B with a **legacy** ingredient below min (left over from migration) and an `IngredientV2` below par → notifications: one for A's legacy ingredient, one for B's v2 ingredient, **none** for B's legacy ingredient.
  - (b) v2 ingredient back above par → `resolveByRef` called with the v2 `_id`.
  - (c) expiring: same mixed-fleet shape for `expiryDate`.
  - (d) reminders: legacy outlet with no submitted legacy register → sent (existing behaviour).
  - (e) v2 outlet with `dailyRegisterV2: true`, one ingredient due, no submitted register → sent; submitted register for the outlet-local date → not sent; nothing due → not sent; `dailyRegisterV2: false` → not sent.
  Stub `sendWhatsApp` via the module's existing seam; if none exists, add an optional `{ send = sendWhatsApp }` parameter to `sendRegisterReminders` and inject a spy (do not mock ESM imports).
- [ ] **Step 2: Run; fail.**
- [ ] **Step 3: Implement** as specified in Interfaces; `startDailyStockReminderCron` becomes `cron.schedule('0 17 * * *', () => sendRegisterReminders().catch((e) => console.error('[cron] register reminder', e.message)))`.
- [ ] **Step 4: Run** both test files + `src/services/v2/closeMissedRegisters.test.js`; pass.
- [ ] **Step 5: Commit** — `fix(crons): stock alerts and the register reminder read v2 on v2 outlets` + trailer.

---

### Task 13: Weekly digest low-stock lines read v2 on v2 outlets

**Files:**
- Modify: `server/src/services/digest.service.js:78-82`
- Test: new `server/src/services/digest.lowStock.v2.test.js` (copy the harness of `digest.internalExclusion.test.js:37`)

**Interfaces:**
- Produces: whatever internal shape the digest builder uses for `lowStockItems` / `nearLowStock` (read `:78-100` first) — same shape, v2 source: out = `IngredientV2 { isActive: true, stock: { $lte: 0 } }`; near = `par > 0 && 0 < stock <= par`.

- [ ] **Step 1:** Find the smallest exported function that returns these lists (or the digest payload). If the lists are built inline in a function that also calls Claude, extract `lowStockLines(restaurantId) → { lowStockItems, nearLowStock }` into the same file and export it.
- [ ] **Step 2: Failing test:** v2 outlet with one v2 ingredient at 0 and one at `stock 2, par 5`, plus a stale legacy ingredient at 0 → lists contain only the two v2 names. Legacy outlet → legacy names (unchanged).
- [ ] **Step 3: Run; fail. Step 4: Implement** with `isInventoryV2`. **Step 5: Run; pass.**
- [ ] **Step 6: Commit** — `fix(digest): low-stock lines read v2 on v2 outlets` + trailer.

---

### Task 14: Internal dish-cost endpoint for the Brain (S11)

**Files:**
- Modify: `server/src/routes/brain.internal.routes.js` (add route)
- Modify: `server/src/controllers/brain.internal.controller.js` (add `getDishCosts`)
- Test: `server/src/controllers/brainInternalOperator.test.js` (or a new `brainInternal.dishCosts.test.js` copying its harness)

**Interfaces:**
- Consumes: `dishCostMap(restaurantId, { menuItemIds? })` (`server/src/services/dishCostMap.js`) — read its return type first (Map or object).
- Produces: `GET /api/v1/internal/restaurants/:restaurantId/dish-costs` behind `requireBrainInternal` (router-level) + `validateObjectId('restaurantId')` → `200 { costs: { [menuItemId]: number } }` (only items with cost `> 0`). Works for legacy and v2 (dishCostMap already dispatches).

- [ ] **Step 1: Failing test:** v2 outlet, dish with item-scope recipe 0.2 kg of an ingredient at ₹100/kg yield 100 → `res.body.costs[String(dishId)] === 20`; a dish with no recipe is absent.
- [ ] **Step 2: Run; fail. Step 3: Implement:**
```js
export async function getDishCosts(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const map = await dishCostMap(restaurantId);
    const entries = map instanceof Map ? [...map.entries()] : Object.entries(map || {});
    const costs = {};
    for (const [id, v] of entries) {
      const n = Number(typeof v === 'object' && v !== null ? v.cost : v) || 0;
      if (n > 0) costs[String(id)] = Math.round(n * 100) / 100;
    }
    res.json({ costs });
  } catch (err) { next(err); }
}
```
Adjust the `v.cost` access to `dishCostMap`'s real value shape.
- [ ] **Step 4: Run; pass. Step 5: Commit** — `feat(brain-internal): dish costs endpoint for the Brain` + trailer.

---

### Task 15: Brain inventory source switch + alerts, pulse, chat inventory, advisor (S12)

All Python commands run from `sling-agentic-module/` with the P2 venv: `$SLING_PY -m pytest …`.

**Files:**
- Create: `sling-agentic-module/src/orchestrator/inventory_source.py`
- Modify: `src/orchestrator/inventory_alerts.py:49,104`; `src/tools/owner_tools.py:~690-713` (`query_inventory`); `src/orchestrator/advisor_predictive.py:64,70`; `src/orchestrator/advice_ledger.py:30,~44`
- Test: create `tests/test_inventory_source.py`, `tests/test_inventory_alerts_v2.py`; extend `tests/test_query_inventory.py`, `tests/test_advisor_predictive.py`, `tests/test_advice_ledger.py`

**Interfaces:**
- Produces (`inventory_source.py`):
```python
"""Which inventory collections an outlet reads — legacy or v2 (Slice 8a S12).
Deleted with the legacy branch in Slice 8b."""
from src.orchestrator.tz_util import _rid

LEGACY = {"ingredients": "ingredients", "stocklogs": "stocklogs", "recipes": "recipes", "dailystocks": "dailystocks",
          "stock": "currentStock", "par": "minimumStock", "cost": "costPerUnit"}
V2 = {"ingredients": "ingredients_v2", "stocklogs": "stocklogs_v2", "recipes": "recipes_v2", "dailystocks": "dailystocks_v2",
      "stock": "stock", "par": "par", "cost": "cost"}

async def is_inventory_v2(db, restaurant_id) -> bool:
    r = await db["restaurants"].find_one({"_id": _rid(restaurant_id)}, {"flags.inventoryV2": 1})
    return bool(((r or {}).get("flags") or {}).get("inventoryV2") is True)

async def inventory_source(db, restaurant_id) -> dict:
    return V2 if await is_inventory_v2(db, restaurant_id) else LEGACY
```
  Read `tz_util._rid` first; if it has another name, import that.
- Each consumer reads `src = await inventory_source(db, rid)` and uses `db[src["ingredients"]]` and `src["stock"]`/`src["par"]`/`src["cost"]` in filters, projections and `$expr`. **Output dict keys stay legacy** (`currentStock`, `minimumStock`, `costPerUnit`, `low`) — they are the LLM/agent contract (`advisor.py:38-40`).

- [ ] **Step 1: Failing tests.**
  - `test_inventory_source.py`: flag true → V2; flag false/missing/no restaurant → LEGACY.
  - `test_inventory_alerts_v2.py`: `FakeDatabase({"restaurants": [{"_id": ObjectId(FAKE_RID), "name": "X", "flags": {"inventoryV2": True}}], "ingredients_v2": [{"_id": ObjectId(), "name": "Milk", "stock": 1, "par": 10, "unit": "litre", "cost": 60, "isActive": True}], "ingredients": []})` → the low-stock result lists Milk with `currentStock == 1`, `minimumStock == 10`. Because the fakes ignore filters, assert the collection used by recording names: wrap `FakeDatabase.__getitem__` in the test to log accessed collection names and assert `"ingredients"` was not accessed. Legacy twin test: flag false, data only in `ingredients` → result from legacy.
  - `test_query_inventory.py`: v2 outlet → returned rows carry `currentStock`/`minimumStock` from `stock`/`par`, and `low` computed the same way.
  - `test_advisor_predictive.py`: v2 outlet → reads `ingredients_v2` + `stocklogs_v2`.
  - `test_advice_ledger.py`: v2 outlet → ingredient name resolved from `ingredients_v2`.
  Copy each existing test file's patch target (`get_mongo_client` / `_get_db`) exactly.
- [ ] **Step 2: Run; fail.**
```bash
cd sling-agentic-module && $SLING_PY -m pytest tests/test_inventory_source.py tests/test_inventory_alerts_v2.py tests/test_query_inventory.py tests/test_advisor_predictive.py tests/test_advice_ledger.py -q
```
- [ ] **Step 3: Implement.** In `inventory_alerts._query_low_stock`: `{"restaurantId": rid, "isActive": {"$ne": False}, src["par"]: {"$exists": True, "$gt": 0}, "$expr": {"$lt": [f"${src['stock']}", {"$multiply": [f"${src['par']}", LOW_STOCK_MULTIPLIER]}]}}`, projection by `src` keys, then map each doc to the legacy keys before returning. Same for `_query_expiring` (`expiryDate` unchanged). `advice_ledger._ing_coll` becomes async and takes `(db, rid)` — update its callers. `pulse.py` needs no change (it calls `compute_inventory_alerts`); add one assertion to the alerts test that `format_inventory_warnings_for_pulse` on the v2 result names Milk.
- [ ] **Step 4: Run** the five files + `tests/test_advisor.py`; pass. Then the whole Brain suite once: `$SLING_PY -m pytest -q` — record count; any failure also failing on the P2 baseline is pre-existing (say so), anything new is yours.
- [ ] **Step 5: Commit** — `feat(brain): inventory alerts, chat inventory and advisor read v2 on v2 outlets` + trailer.

---

### Task 16: Brain expected stock reads v2, in the outlet's day

**Files:**
- Modify: `sling-agentic-module/src/orchestrator/expected_stock.py:61-62,88-163`
- Test: `tests/test_expected_stock.py`

**Interfaces:**
- Consumes: `inventory_source(db, rid)` (Task 15); `get_business_tz(db, rid)`, `to_local(dt, tz)` (`tz_util.py`).
- Produces: unchanged return shape. "Today" = the outlet-local date: `today_start_utc` = local midnight of `now_local.date()` converted to naive UTC; the stocklogs windows use it; the register lookup is `dailystocks_v2.find_one({"restaurantId": rid, "date": datetime(d.year, d.month, d.day)})` reading `entries[].opening` on v2, and the existing legacy query on legacy (legacy query now also uses `today_start_utc` / `+1 day` — the TZ fix applies to both).

- [ ] **Step 1: Failing tests.**
  - (a) v2 outlet: `ingredients_v2` doc `{"stock": 3.5}`, `dailystocks_v2` doc with `entries: [{"ingredientId": ing_id, "opening": 5}]`, `stocklogs_v2` aggregate rows → result's `actual == 3.5` and opening 5.
  - (b) legacy outlet unchanged (existing tests).
  - (c) TZ: pure-function test — extract `local_day_bounds(now_utc: datetime, tz: str) -> tuple[datetime, datetime]` (naive UTC start/end of the outlet-local day) and assert for `now = datetime(2026, 9, 25, 20, 0)` (01:30 IST on the 26th), `tz="Asia/Kolkata"` → `(datetime(2026, 9, 25, 18, 30), datetime(2026, 9, 26, 18, 30))`; and for `now = datetime(2026, 9, 25, 10, 0)` → `(datetime(2026, 9, 24, 18, 30), datetime(2026, 9, 25, 18, 30))`.
- [ ] **Step 2: Run; fail.**
- [ ] **Step 3: Implement** `local_day_bounds` with `zoneinfo.ZoneInfo` (DST-safe: build local midnight with `tzinfo`, convert to UTC, drop tzinfo). Resolve `tz` **before** the first window is computed. Replace `_day_start(now)` uses with the bounds; delete `_day_start` if unused.
- [ ] **Step 4: Run** `tests/test_expected_stock.py` + any test importing `expected_stock` (`grep -l expected_stock tests/`); pass.
- [ ] **Step 5: Commit** — `fix(brain): expected stock reads v2 and uses the outlet's day` + trailer.

---

### Task 17: Brain par suggester writes `suggestedPar` on v2 outlets

**Files:**
- Modify: `sling-agentic-module/src/orchestrator/par_suggester.py:81-168`
- Modify: `sling-agentic-module/src/services/par_cron.py:36` (no filter change needed — confirm the orchestrator does the branching)
- Test: `tests/test_par_suggester.py`

**Interfaces:**
- Consumes: `inventory_source`.
- Produces: v2 outlet → aggregate on `stocklogs_v2` (types `consumption`, `production` as today — **exclude** `referenceType: 'opening_balance'` rows via `$match`), ingredients from `ingredients_v2`, same set as legacy (all active, mixes included — a mix has a par too); bulk write to `ingredients_v2` with `$set: {suggestedPar, suggestedParAt, suggestedParBasis}`. Legacy unchanged.

- [ ] **Step 1: Failing test** using the file's own `_Collection`/`_Database` fakes: v2 restaurant doc, canned aggregate row for an ingredient in `ingredients_v2` → `bulk_ops` recorded against `ingredients_v2` with keys `suggestedPar`, `suggestedParAt`, `suggestedParBasis`; nothing written to `ingredients`. Extend the fake `_Database` to key collections by name if it doesn't already.
- [ ] **Step 2: Run; fail. Step 3: Implement. Step 4: Run** `tests/test_par_suggester.py` + `grep -l par_ tests/` files; pass.
- [ ] **Step 5: Commit** — `feat(brain): par suggester writes suggestedPar on v2 outlets` + trailer.

---

### Task 18: Menu Doctor and offer engine read v2 on v2 outlets

**Files:**
- Modify: `sling-agentic-module/src/orchestrator/menu_doctor.py:~90-100`
- Modify: `sling-agentic-module/src/orchestrator/offer_engine.py:48,76`
- Test: new `tests/test_menu_doctor_costs.py`, new `tests/test_offer_engine_v2.py` (or extend existing if `ls tests | grep -i -E "menu_doctor|offer"` finds them)

**Interfaces:**
- Consumes: Task 14's `GET /api/v1/internal/restaurants/{rid}/dish-costs` → `{ costs }`; `_internal_headers()` + `settings.node_internal_url` pattern from `owner_tools.py:512-525`; `inventory_source`.
- Produces: `menu_doctor`'s cost-map helper returns `dict[str menuItemId, float]` from the endpoint on v2 (empty dict on HTTP failure, logged — same fail-soft as today's empty result); legacy path unchanged. `offer_engine`: expiring ingredients from `src["ingredients"]`; recipes on v2 via `{"restaurantId": rid, "scope": "item", "lines.ingredientId": {"$in": exp_ids}}` and menu item id = `ObjectId(doc["match"])` (skip non-ObjectId matches).

- [ ] **Step 1: Failing tests.** menu_doctor: patch `httpx.AsyncClient` (copy how an existing owner_tools write test patches it; `grep -rn "AsyncClient" tests/ | head`) to return `{"costs": {"m1": 20.0}}` → helper returns `{"m1": 20.0}`; on 500 → `{}`; legacy outlet → still reads `recipes.calculatedCost` (FakeDatabase). offer_engine: v2 outlet with `recipes_v2` doc `{"scope": "item", "match": str(menu_id), "lines": [{"ingredientId": ing_id}]}` → the affected menu item id is `menu_id`.
- [ ] **Step 2: Run; fail. Step 3: Implement. Step 4: Run** new files + whole Brain suite; pass (pre-existing failures noted as in Task 15).
- [ ] **Step 5: Commit** — `feat(brain): menu doctor and offers read v2 costs and recipes on v2 outlets` + trailer.

---

### Task 19: Whole-slice verification, progress note, cutover checklist, 8b outline

**Files:**
- Create: `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-8a-cutover-readiness--progress.md`
- Create: `docs/superpowers/specs/2026-09-26-inventory-slice-8b-retire-outline.md` (outline only — not a plan)
- Modify: `CLAUDE.md` only if a documented fact became false (e.g. Brain reads) — one line each, no new sections.

- [ ] **Step 1: Run every suite in full** (no `head`/`tail`, record counts):
```bash
cd server && npm run test:node
cd server && npx vitest run src/controllers/__tests__/dataExport.test.js src/controllers/__tests__/dataExport.formulaInjection.test.js
cd client && npx vitest run
cd sling-agentic-module && $SLING_PY -m pytest -q
```
Any failure: check it against `47b7a8bf` (`git stash`-free: run the same file in a throwaway `git worktree add` at `47b7a8bf`) and record pre-existing vs new. New failures block.

- [ ] **Step 2: Legacy-grep audit.** `grep -rn "from '../models/Ingredient.js'\|models/StockLog.js\|models/DailyStock.js\|models/Recipe.js\|models/PurchaseOrder.js\|models/Preparation.js\|models/PackagingRule.js" server/src --include=*.js | grep -v test | grep -v "/v2/"` and `grep -rn '"ingredients"\|"stocklogs"\|"recipes"\|"dailystocks"' sling-agentic-module/src`. For each hit record in the progress note: v2-branched (task #), legacy-only route refused/unreachable on v2 (task #), or **still open** (with reason). Known open by decision: `services/connect/ingest.service.js:59,69` (Connect import writes legacy StockLog — not a v2 outlet path yet), legacy GET handlers (unreachable on v2 after Task 7), brain `expectedStock` Node proxy (served by Task 16).

- [ ] **Step 3: Progress note** — same structure as `slice-7-reports--progress.md`: decisions S1–S14, per-task outcome + deferred minors, suites, and the owner's manual walk (Sip & Kush `69a9a9afd8c7faa0e4f76bf3` on `restrobomb_test`, **never a live store**):
  1. All stock → a mix with a recipe: Add stock; Reports → Stock report values that row at the recipe cost.
  2. P&L this month: `recipeCogs.theoretical` non-null; change an ingredient's cost today → last month's P&L does not move.
  3. Reports presets on a laptop set to another timezone still show the outlet's today.
  4. Variance tab response carries `timezone`.
  5. Analytics → Operations shows purchase suggestions for a v2 ingredient below par.
  6. Settings → Data export → `inventory.csv` lists v2 ledger rows with names.
  7. Visit `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` → All stock.
  8. Sling chat: "add 2 kg paneer" → All stock shows +2; "log 1 kg waste of paneer" → −1 with reason other.
  9. Log a stock-purchase expense → ingredient cost updated in All stock → Edit details.
  10. Set a dish manual-unavailable then back to auto → availability follows stock.
  11. Wait for (or call) the low-stock scan → notification deep-links to All stock.
  12. Brain: Ask "what's low on stock?" → names v2 items; Menu Doctor shows margins.

- [ ] **Step 4: Cutover checklist** (in the progress note), carrying forward Slice 7's list minus what this slice closed, plus: re-release nothing (no agent change); Brain service must be redeployed with this branch before the first live cutover; `par_suggester` will start writing `suggestedPar` on v2 outlets (no UI yet — S13); run Slice 7's two backfill scripts per outlet before flipping.

- [ ] **Step 5: 8b outline** — a short spec stub (not a plan): preconditions (every outlet `inventoryV2: true`, a week clean on the last one, backups), then the deletions: legacy models (`Ingredient`, `Recipe`, `StockLog`, `DailyStock`, `PurchaseOrder`, `Preparation`, `PackagingRule`), legacy controllers/routes/screens (`InventoryPage`, `DailyStockTab`, `UnifiedInventoryPage`, Direction-D legacy screens, `unifiedInventory.controller.js`, legacy branches added in 8a), flags (`unifiedInventory`, `unifiedInventoryPage`, `inventoryHome`, `inventoryV2` itself last), `inventory_source.py`, the collection rename `*_v2 → *` (script with dry-run, run in closed hours, reversible via rename back), and follow-ups (suggestedPar UI — S13; Connect ingest to v2; variant-aware margins D7; per-day variance valuation D11).

- [ ] **Step 6: Commit** — `docs(inventory-v2): slice 8a progress note, cutover checklist, 8b outline` + trailer.
