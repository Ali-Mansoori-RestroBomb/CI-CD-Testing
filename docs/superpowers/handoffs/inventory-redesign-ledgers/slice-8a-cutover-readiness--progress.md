# SDD ledger — plan: docs/superpowers/plans/2026-09-26-inventory-redesign-slice-8a-cutover-readiness.md

Spec: `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` (§3, §5, §6, §7, §8 row 7)
+ `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` §6, the Slice 7
record `slice-7-reports--progress.md` and `slice-7-reports--legacy-survey.md` (R7, R9, R10).
Worktree: `~/Desktop/restrobomb.worktrees/inventory-redesign`, branch `feat/inventory-redesign`.
Start HEAD `c07dedb5` (plan commit; Slice 7 ended `47b7a8bf`). Slice code ends at `16ff16be`
(Task 18); Task 19 docs `165dafa8`; final-review fixes end at `fd3c97c6`. Nothing pushed.

User decisions taken 2026-09-26: Slice 8 is split into **8a** (this slice — cutover
readiness, everything flag-gated, legacy outlets unchanged) and **8b** (later — delete legacy,
drop `_v2`). Execution: subagent-driven, one implementer + one reviewer per task.

## Decisions (S1–S14, from the plan)

| # | Decision | Reason | Cost if wrong |
|---|---|---|---|
| S1 | Slice 8 split: **8a** cutover readiness, flag-gated; **8b** later deletes legacy code/schemas/flags and drops `_v2`. | User decision 2026-09-26; spec §7 — delete legacy only after every outlet cuts over; none has. | None — 8b is a later plan. |
| S2 | **M8 + I1**: `applyStockChange` stamps a mix (`kind: 'made'`) with its **recipe raw cost** from `loadCostBook` when the caller gives no price, instead of the mix's own `cost` (usually 0). | D6 costs mixes from their recipe; stamping at write time also dates the price (closes I1 for new rows). | Rows written before this keep their old stamp and still use the Slice 7 zero-stamp fallback. |
| S3 | **M1**: P&L v2 COGS prices a row with **no numeric** `unitCost` at `costsAt(rid, ids, end)` (mix fallback), then yield-adjusts. A row stamped exactly `0` keeps today's cost-book behaviour (now commented). | Same instant the stock report uses; changing stamped-0 would zero COGS for items whose cost was unset. | P&L and stock report still differ by yield (D5). |
| S4 | **M7**: variance values at `reportWindow(rid, from, to).end` (outlet tz + business-day start); response carries `timezone`. Register-date filter unchanged. | One end-of-range instant for every report. | None. |
| S5 | **M3**: report presets use `businessToday(restaurant)` (tz **and** `businessDayStart`); the Daily register's "today" uses tz **only**, matching the server's register create check (`ymdInTZ`). | Client must agree with the server rule it is checked against. | Non-midnight business-day outlets see the register roll at local midnight (unchanged server behaviour). |
| S6 | **R7**: v2 outlets get the legacy purchase-suggestion row shape built from `buildSuggestions` (flattened); `OperationsSection` unchanged. | No client change; legacy reads stop on v2. | None. |
| S7 | **R9**: v2 outlets export `inventory.csv` from `stocklogs_v2` with a fixed column list + ingredient name. | A v2 outlet's legacy log stops moving at cutover. | Column set differs from legacy ("every key"). |
| S8 | **R10 + client routes**: on v2, `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` redirect to `/inventory/stock`; `GET /inventory/unified` answers `409`. | These screens hit legacy endpoints on v2. | A bookmarked legacy URL lands on All stock. |
| S9 | **Legacy write sweep**: every legacy inventory **write** handler refuses v2 with `409` (`refuseIfInventoryV2`). Suppliers and ingredient categories untouched (carry over, spec §7). Legacy **reads** left alone (unreachable after S8, deleted in 8b). | Closes the API even where the UI no longer links. | A v2 screen still calling a legacy write breaks loudly. |
| S10 | **Brain writes** (`brain.internal.controller.js`): on v2 go through `applyStockChange` / v2 `createIngredient`; id accepted as v2 `_id` or mapped via `IngredientV2.legacyId`; Brain waste `reason: 'other'`. | Old chat sessions may still hold legacy ids. | None. |
| S11 | **Brain dish cost**: `GET /api/v1/internal/restaurants/:rid/dish-costs` (brain-internal auth) returns `dishCostMap`; Python `menu_doctor` calls it on v2. | One cost book (Slice 7 T3). | One extra HTTP call per Menu Doctor run on v2. |
| S12 | **Python source switch**: `src/orchestrator/inventory_source.py` holds `is_inventory_v2` + the field map; each orchestrator branches through it. | One place to delete in 8b. | None. |
| S13 | `par_suggester` writes `suggestedPar` on v2, but no v2 screen shows/accepts it yet — 8b/follow-up. | YAGNI inside a readiness slice. | Suggestions sit unused on v2 until a UI lands. |
| S14 | Every commit ends with a blank line + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. | Session attribution rule. | None. |

## Pre-flight

- Pre-flight scan (plan table) found no producer/consumer mismatch. Carried notes: T2's
  `CostHistorySchema.source` enum is `add_stock | purchase_order | edit` (plan fixtures'
  `'manual'` invalid → `'edit'`; no `'expense'` value — see Task 10 ruling); T14 → T18
  contract `GET /internal/restaurants/:rid/dish-costs → 200 { costs: { [menuItemId]: number } }`
  (cost > 0 only).
- **P1 (server baseline)**: full `npm run test:node` hung > 19 min on non-inventory files
  (open handles) and was killed — see Rulings.
- **P2 (Brain baseline)**: the planning-session venv (scratchpad `sling-venv`) was gone by
  execution; **recreated at `~/.venvs/sling-inv` (Python 3.14.4)**. Use
  `SLING_PY=~/.venvs/sling-inv/bin/python` and run from `sling-agentic-module/`:
  `$SLING_PY -m pytest -q -p no:cacheprovider`. Baseline at `9ae32e60` (before any Python
  change): **22 failed / 1198 passed**; list in the SDD folder's
  `p2-brain-baseline-failures.txt` (includes the known-red `test_expected_stock` four_week test).

## Rulings

Every `Ruling:` line from the SDD ledger, in order (what — why — cost if wrong).

- **P1 / Task 1 dispatch** — Task 1 dispatched while the P1 baseline suite was still running
  (user said go ahead). Why: saves wall-clock. Cost if wrong: if the baseline showed failures in
  files Task 1 touches, re-run baseline at `c07dedb5` in a throwaway worktree before attributing
  (not needed — see Task 19 Step 1).
- **P1 server suite scope** — full `npm run test:node` hangs > 19 min on non-inventory files
  (`marketing.controller`, `menuAddonsPersistence.repro`, `menuTaxExempt`, `menuZonePersistence`,
  `marketingReview.routes` — open handles); killed. Baseline and Task 19 use the Slice 7 scoped v2
  command + this slice's touched files instead. Why: the hang is outside inventory and would
  block every run. Cost if wrong: a regression in an unscoped non-inventory file goes unseen until
  CI/merge.
- **Task 4 interrupted session** — the first Task 4 session died mid-implementation leaving
  uncommitted red-phase test edits (`range.test.js`, `ReportsV2.test.jsx`,
  `dailyRegisterV2.test.jsx`), no src changes. Re-dispatched a fresh implementer that
  verified/kept those tests rather than discarding. Why: they matched the brief's Step 1. Cost if
  wrong: reviewer catches test drift.
- **Task 7 I1** — add a small nav row on `AllStockV2` linking to the existing v2 routes
  (Recipes & mixes, Order supplies, Reports, Daily register) with today's labels. Why: spec §5
  makes All stock the home of four screens, so the redirect stands and home must reach the other
  three; no new labels (spec §2). Cost if wrong: one small nav component to move/restyle later.
- **Task 7 M1** — accept that legacy `/inventory` now sits behind `InventoryV2Gate`'s
  plan-feature/expiry gate. Why: sidebar entry already `feature: 'inventory'`, API already 403s,
  spec §5.6 intends the gate. Cost if wrong: an out-of-plan legacy outlet sees the plan panel
  instead of a page it could open by URL before.
- **Task 8 scope** — includes legacy `acceptSuggestedPar`/`acceptAllSuggestedPars` + stock-link/
  addon-link config writes. Why: spec §5.2 moves stock links into Recipes & mixes, App.jsx already
  redirects `/inventory/stock-links` on v2, Step 2 grep found no v2 caller. Cost if wrong: a v2
  path we missed gets a 409 instead of a silent legacy write.
- **Task 9** — v2 waste via Sling may take stock negative (no clamp). Why: matches the v2 UI
  `wasteStock` (`stockActions.controller.js`); clamping would need a write outside the ledger.
  Cost if wrong: Brain chat waste can show negative stock where legacy clamped to 0.
- **Task 10** — `costHistory` source = `'add_stock'` for a stock-purchase expense (`'expense'`
  is not in the enum; brief forbids widening). Why: a stock expense is a stock-in outside a PO.
  Cost if wrong: cost history labels expense-driven changes as Add stock.
- **Task 12 I1** — in both v2 scan loops, when `i.legacyId` is set, always `resolveByRef` the
  legacy ref (whether or not the v2 one fires); the v2 notification supersedes it; done in the
  cron, not the flag script, so it self-heals. Cost if wrong: one extra resolve query per
  migrated ingredient per scan.
- **Task 16 four_week** — `test_expected_stock` four_week test stays red with root cause
  reported (plan P2 permits): `FakeCollection.aggregate` ignores `$group`, so `hist_map` keys by
  log `_id` → always `insufficient_data`; a test-fake defect, not a TZ or product bug. Cost if
  wrong: a real expected-stock history bug hides behind a known-red test until fakes get
  aggregation.
- **Task 16 I1** — legacy register lookup uses the same exact match
  `{date: datetime(local y,m,d)}` as v2 (keeps `openingStock`). Why: both schemas store UTC
  midnight of the local date, so the brief's range was wrong for offsets < 0. Cost if wrong:
  none for IST outlets (same row either way).
- **Task 16 M2** — `hist_since = today_start − LOOKBACK_WEEKS` so the 4th week isn't clipped
  (weeks can reach 4 → high confidence reachable). Why: cheap, same function. Cost if wrong:
  confidence labels shift up for outlets with 4 full weeks.
- **Task 19 (this task)** — Step 1 does not run the full `npm run test:node` (P1 ruling); runs
  the Slice 7 scoped v2 command, every server test file this slice touched or created, and — as
  extra regression — the node/vitest tests that sit next to every server source file this slice
  touched. Every failure outside the known lists re-run in a throwaway worktree at `47b7a8bf`.

## Tasks

Task 1: a mix is stamped at its recipe (raw) cost when stock moves (S2). Review → I1: edited
Slice 7 I1 tests no longer covered zero-stamped mix rows in stock/waste reports; restored as
legacy-row cases + S2 coverage and invariant asserts. Fix round 1/5 (2 addressed). Complete
(`c07dedb5..d14cebae`).
- Minor (deferred): `needsBook` nested `some()` O(n·m) — a Set of made ids is simpler.
- Minor (deferred): no test pins raw-vs-usable stamp for a mix with `yieldPercent ≠ 100`.

Task 2: P&L prices unstamped v2 history at the period end, not today (S3). Complete
(`d14cebae..6d4a8806`, review clean).
- Minor (deferred): no test for `costsAt` missing entry (deleted ingredient) → unstamped row
  priced 0 (pre-existing contract).

Task 3: variance ₹ valued at the outlet's business-day end; response carries `timezone` (S4).
Controller unchanged (spread already passes `timezone`). Complete (`6d4a8806..4b6699c3`, review
clean).

Task 4: report presets use `businessToday`, the Daily register uses tz only (S5). Session
interrupted once — see Rulings. `useFakeTimers({toFake:['Date']})` deviation (waitFor hang).
Review ⚠️ restaurant-at-mount capture resolved (`OwnerLayout.jsx` gates render on restaurant
load). Complete (`4b6699c3..9912fd3e`, review clean).
- Minor (deferred): `ReportsV2.jsx:20,32` recomputes `businessToday` in `choosePreset` instead
  of reusing the outer `today`.

Task 5: analytics purchase suggestions come from the v2 reorder engine on v2 outlets (S6, R7).
⚠️ other consumers resolved — only `analytics.routes.js:18`; v2 UI uses
`purchasingV2.listSuggestions`. Complete (`9912fd3e..9d3c2383`, review clean).
- Minor (deferred): R7 test never exercises the `avgDaily > 0` branch or multi-row nulls-last sort.
- Minor (deferred): R7b legacy test asserts 3 of 7 row fields.

Task 6: `inventory.csv` export reads `stocklogs_v2` on v2 outlets (S7, R9). ⚠️ empty-ledger
header resolved (csv-stringify emits the header row for `[]`). Complete
(`9d3c2383..81c8a02b`, review clean).
- Minor (deferred): `dataExport.test.js` R9 uses `mockReturnValue` (not `Once`) for
  `StockLogV2`/`IngredientV2.find` — persists across later tests.
- Minor (deferred): no test for orphan `ingredientId` blank-name fallback or empty v2 ledger.

Task 7: old inventory screens redirect to All stock on v2 (S8, R10); `GET /inventory/unified`
409s on v2. Review → I1 (plan-level): v2 outlets had no UI path to Recipes & mixes / Order
supplies / Reports — **All stock now carries a nav row linking to Daily register, Order supplies,
Recipes & mixes and Reports** (Ruling Task 7 I1); M1 accepted (Ruling); M3 folded (each
flag-off screen asserts its own heading). Fix round 1/5 (2 addressed). 5 pre-existing client
failures noted (logWaste / packagingRules / recipeUnitsEditor). Complete (`81c8a02b..2759bab8`).
- Minor (deferred): `routeWiring.test.jsx` hand-copies `App.jsx` route elements (can drift;
  already differs on the `inv-fade` div).
- Minor (deferred): legacy unified path reads `Restaurant.findById` twice (flag + Promise.all);
  cached, harmless.

Task 8: every legacy inventory write refuses v2 outlets with 409 (S9) — 20 new sites, scope per
Ruling Task 8. Review → Spec ❌: new sites omitted the brief's message
`'This outlet is on the new inventory.'`; fixed at all 20 sites + exact-message and two seeded
no-write cases (M2). Fix round 1/5 (2 addressed). Pre-existing: `quickPurchase.test.js` (a)/(b)
time out on `menuitems.find` buffering. Complete (`2759bab8..9368bebc`).
- Minor (deferred): legacy-outlet refusal cases only assert "not 409" (guard-only change).
- Minor (deferred): Step-2 URL grep misses API-helper callers — future slices grep helper names too.

Task 9: Sling chat stock writes (add / waste / create) go through the v2 ledger on v2 outlets
(S10). `initial_stock` goes through `createIngredient` opening balance (ledger) — verified.
Complete (`9368bebc..4ed1bfc8`, review clean).
- Minor (deferred): before/after from two reads, not atomic with the write (display only).
- Minor (deferred): `findV2Ingredient` doesn't filter `kind`/`isActive` — Brain can add stock to a
  made/inactive row (legacy 404'd preps).
- Minor (deferred): no tests for v2 create `initial_stock`, waste below zero, explicit
  `inventoryV2: false` restaurant.
- Minor (deferred): stray line break `brainInternalOperator.test.js:238-239`; S10e passes in RED
  (brief-mandated).

Task 10: a stock-purchase expense updates the v2 ingredient cost (source per Ruling Task 10).
Review → I1: epsilon-skip compared each line against a pre-loop snapshot (duplicate lines 40→45→40
left 45); now compares against the running cost. Fix round 1/5 (2 addressed). Pre-existing:
`expenses.controller.test.js` 2 summary timeouts. Complete (`4ed1bfc8..a79068ce`).
- Minor (deferred): `COST_HISTORY_LIMIT`/`COST_EPSILON` imported controller→controller; better
  home is `models/v2/Ingredient.js`.

Task 11: returning a dish to auto re-derives it with the v2 engine on v2 outlets. Review → I1:
`expireManualAvailability` per-outlet loop had no try/catch (one outlet's throw left later outlets
stale); fixed + M2 test title + M3 two-outlet test. Fix round 1/5 (3 addressed). Complete
(`a79068ce..6113bd18`).
- Minor (deferred): stale `unavailableReason: 'manual'` after reset/expiry shows in
  `MenuItemDrawer` (owner-only; pre-existing; changing it alters legacy).
- Minor (deferred): combos reset to auto aren't re-derived (legacy parity).
- Minor (deferred): the failing outlet's dishes stay auto-but-stale (logged, not retried).

Task 12: low-stock, expiry and register-pending notifications read v2 on v2 outlets. Review → I1:
open legacy `low_stock`/`expiring_stock` notifications (refId = legacy `_id`) on a cut-over outlet
never resolved and v2 opened a duplicate — **the v2 scan now resolves the legacy ref of every
migrated ingredient, so pre-cutover notifications self-heal** (Ruling Task 12 I1); M1 per-branch
/outlet try/catch, M2 isolation test. Fix round 1/5 (3 addressed; draft `lastCountedAt` question:
not real). Complete (`6113bd18..313cd50a`).
- Minor (deferred): single-outlet `scanLowStock(io, rid)` path has no caller and no test.
- Minor (deferred): 17:00 UTC reminder names the next day for zones far east of IST
  (brief-mandated schedule; fleet is IST).
- Noted out of scope (for final review): pre-existing `requireDailyRegisterV2` cutover-gate race
  (submit vs reopen).

Task 13: weekly digest low-stock lines read v2 on v2 outlets. ⚠️ consumers resolved — only
`digest.service.js:108-119` reads the lists. Complete (`313cd50a..74a8a2e7`, review clean).
- Minor (deferred): v2 fetches all active ingredients and filters in JS (vs two targeted queries).

Task 14: internal dish-cost endpoint for the Brain (S11). Complete (`74a8a2e7..9ae32e60`,
review clean).
- Minor (deferred): `menuItemIds` query filter not exposed (YAGNI).

Task 15: Brain `inventory_source.py` (`inventory_source(db, rid)` → LEGACY|V2 dict,
`is_inventory_v2(db, rid)` → bool, flag `is True`); inventory alerts (and pulse through them),
chat `query_inventory`, advisor/advice ledger read v2 on v2 outlets (S12). Complete
(`9ae32e60..a2e2dcbe`, review clean).
- **Minor (deferred, FINAL REVIEW SHOULD FIX):** `advice_ledger.py:48` `await _ing_coll` now does
  I/O outside the try — breaks "best-effort: failures return {}", can drop the
  `review_and_record` result; `if coll is None` is dead.
- Minor (deferred): `test_inventory_alerts_v2` doesn't assert `minimum_stock == 10` /
  `cost_per_unit == 60`.
- Minor (deferred): `LoggingFakeDatabase` copied into 3 test files — belongs in `tests/conftest.py`.
- Minor (deferred): `test_query_inventory` v2 case doesn't assert the legacy collection untouched.
- Minor (deferred): `compute_inventory_alerts` resolves `inventory_source` twice.

Task 16: Brain expected stock reads v2 and uses the outlet's day. DONE_WITH_CONCERNS (four_week
test — Ruling). Review → I1 legacy register lookup (Ruling Task 16 I1), M2 `hist_since` (Ruling),
M3 local-date pin tests. Fix round 1/5 (3 addressed). Complete (`a2e2dcbe..411659a2`).
- Minor (deferred): two `restaurants.find_one` per call (tz + source).

Task 17: Brain par suggester writes `suggestedPar`/`At`/`Basis` on v2 outlets. ⚠️ no v2 reader of
`suggestedPar` — resolved by S13 (8b follow-up). Complete (`411659a2..90331504`, review clean).
- Minor (deferred): `opening_balance $ne` is redundant with the type filter (brief-mandated;
  commented).

Task 18: Menu Doctor reads v2 dish costs via the Node endpoint; offer engine reads v2
ingredients/recipes on v2 outlets. Header/URL/key alignment verified against Node. Complete
(`90331504..16ff16be`, review clean).
- Minor (deferred): `menu_doctor` imports private `_internal_headers` from `owner_tools`
  (brief-directed) — shared internal_http module later.

## Task 19 — whole-slice verification and cutover notes

### Step 1 — suites

Run on `16ff16be` (+ this task's doc edits only). No `head`/`tail` truncation of the runs
themselves; counts from the runner summary.

**Server, Slice 7 scoped v2 command** (unchanged from the Slice 7 note):

```bash
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/middleware/requirePurchasingV2.test.js src/controllers/expenses.v2stock.test.js src/scripts/migrate-inventory-v2.purchasing.test.js src/scripts/backfill-waste-reason-v2.test.js src/services/pnl.service.test.js src/services/dishCostMap.test.js src/services/creditPOs.service.test.js src/services/masterRegister.service.test.js src/utils/internalPunch.test.js src/controllers/analytics.dishCost.v2.test.js src/scripts/backfill-legacy-reftype-v2.test.js src/scripts/migrate-inventory-v2.test.js --include='*.test.js')
```

Result: **667 tests, 104 suites, 667 pass, 0 fail** (Slice 7 ended at 652).

**Server, this slice's touched node:test files not already in the command above:**

```bash
cd server && node --test --test-timeout=120000 src/controllers/analytics.purchaseSuggestions.v2.test.js src/controllers/brainInternalOperator.test.js src/controllers/legacyInventoryV2Refusal.test.js src/controllers/menuAvailability.controller.test.js src/controllers/unifiedInventory.controller.test.js src/services/cron.service.test.js src/services/digest.lowStock.v2.test.js src/services/notificationCron.service.test.js src/services/registerReminder.test.js
```

Result: **129 tests, 16 suites, 129 pass, 0 fail.**

**Server, vitest files** (the one touched vitest file + its sibling, per the brief):

```bash
cd server && npx vitest run src/controllers/__tests__/dataExport.test.js src/controllers/__tests__/dataExport.formulaInjection.test.js
```

Result: **2 files, 22 tests, 22 pass.**

**Server, extra regression — untouched tests next to every source file this slice touched**
(expenses, quick purchase, analytics, daily stock, packaging rules, unified inventory, brain
extension):

```bash
cd server && node --test --test-timeout=120000 src/controllers/analytics.internalExclusion.test.js src/controllers/analyticsMovers.test.js src/controllers/analyticsOverview.test.js src/controllers/dailyStockSystemExpected.test.js src/controllers/editExpense.test.js src/controllers/expenseCashSource.test.js src/controllers/expenseStockPurchase.test.js src/controllers/expenses.controller.test.js src/controllers/expensesLegacyRefusal.test.js src/controllers/expensesSummary.cutover.test.js src/controllers/expensesSummary.test.js src/controllers/inventoryLock.test.js src/controllers/inventorySuggestedPar.test.js src/controllers/packagingRule.test.js src/controllers/quickPurchase.test.js src/controllers/unifiedInventoryServable.test.js src/controllers/__tests__/inventoryCostRecompute.test.js
cd server && npx vitest run src/controllers/__tests__/brainExtension.crosstenant.test.js src/controllers/__tests__/brainExtension.test.js src/controllers/__tests__/expenses.integration.test.js
```

Result: node **109 tests, 105 pass, 4 fail**; vitest **3 files, 20 tests, 19 pass, 1 fail**.
All 5 failures are **pre-existing** — the same files at `47b7a8bf` in a throwaway worktree fail
identically:

| Failure | At `47b7a8bf` | Class |
|---|---|---|
| `quickPurchase.test.js` (a), (b) — `menuitems.find()` buffering timed out after 10000 ms | same 2 fail | pre-existing (ledger, Task 8) |
| `expenses.controller.test.js` summary: "shapes totals + breakdowns…", "rejects a malformed from date with 400" — 10 s timeouts | same 2 fail | pre-existing (ledger, Task 10) |
| `__tests__/expenses.integration.test.js` "closeShift nets only approved + non-voided + cash + in-window expenses" — `expected 100 to be 1100` | same assertion fails | pre-existing (new to the ledger; not touched by this slice) |

**Client, full suite:**

```bash
cd client && npx vitest run
```

The full run **never finishes, on this branch or at `47b7a8bf`**:
`src/pages/owner/connect/__tests__/ConnectFirstPulsePage.test.jsx` hangs its worker (pre-existing,
file untouched by this slice). So the suite was run in parts, each part on both trees:

| Part | Branch | `47b7a8bf` |
|---|---|---|
| Full run until the hang (233 files reported) | 2499 pass, 68 fail | 2486 pass, 66 fail |
| The 214 files the hang starved, run by name | 901 pass, 7 fail | 899 pass, 7 fail |
| `ConnectFirstPulsePage.test.jsx` | hangs | hangs |

The 7 failures in the second part are the same tests on both trees. In the first part the branch
has two extra: `ordersRowActions.test.jsx` "does NOT show Start prep or Ready…" and "row overflow
menu opens the Cancel order modal". Both also fail at `47b7a8bf` when that file runs alone (load
order in the full run decides whether they pass), and this slice touches no orders code.
**0 new failures.** This slice's touched client test files (`routeWiring`, `allStockV2`,
`dailyRegisterV2`, `ReportsV2`, `range`) all pass: 57/57.

**Brain, full suite:**

```bash
cd sling-agentic-module && ~/.venvs/sling-inv/bin/python -m pytest -q -p no:cacheprovider
```

Result: **22 failed, 1226 passed.** The failing set is byte-identical to
`p2-brain-baseline-failures.txt` (22 tests, sorted `diff` empty) — 0 new. `test_expected_stock`
four_week is among them by ruling (test-fake root cause).

### Step 2 — legacy-grep audit

```bash
grep -rn "from '../models/Ingredient.js'\|models/StockLog.js\|models/DailyStock.js\|models/Recipe.js\|models/PurchaseOrder.js\|models/Preparation.js\|models/PackagingRule.js" server/src --include='*.js' | grep -v test | grep -v "/v2/"
grep -rn '"ingredients"\|"stocklogs"\|"recipes"\|"dailystocks"' sling-agentic-module/src
```

**Server — runtime code:**

| File | Status |
|---|---|
| `controllers/inventory.controller.js` | Writes refuse v2 with 409 (Task 8, incl. accept-suggested-par). Legacy GETs left alone — unreachable on v2 (Task 7 redirects; S9). |
| `controllers/dailyStock.controller.js` | patch/submit/reopen refuse v2 (Task 8). `getDailyStock` legacy read — unreachable on v2 (v2 uses the Daily register, Slice 4). |
| `controllers/packagingRule.controller.js` | create/update/delete refuse v2 (Task 8); list is a legacy read, unreachable on v2. |
| `controllers/unifiedInventory.controller.js` | `GET /inventory/unified` answers 409 on v2 (Task 7). |
| `controllers/analytics.controller.js` | Purchase suggestions v2-branched (Task 5); profitability/menu matrix via `dishCostMap` (Slice 7 T5). |
| `controllers/dataExport.controller.js` | `inventory.csv` v2-branched (Task 6). |
| `controllers/expenses.controller.js` | Stock-purchase expense v2-branched (Task 10; stock move was already v2 in Slice 6). |
| `controllers/menuAvailability.controller.js` | Reset-to-auto v2-branched (Task 11). |
| `controllers/brain.internal.controller.js` | add stock / waste / create v2-branched (Task 9); `GET /dish-costs` (Task 14). |
| `services/cron.service.js` | Manual-availability expiry (Task 11) and 22:30 register reminder (Task 12) v2-branched; legacy `DailyStock` read only for non-v2 outlets. Orphan-recipe cleanup (`Recipe.deleteMany`, ~L1465) touches only the legacy `recipes` collection — harmless on v2; deleted in 8b. |
| `services/notificationCron.service.js` | Low-stock / expiry scans v2-branched, legacy refs self-heal (Task 12). |
| `services/digest.service.js` | Low-stock lines v2-branched (Task 13). |
| `services/pnl.service.js` | COGS v2-branched (Slice 7 T6; unstamped pricing Task 2). |
| `services/dishCostMap.js` | v2-branched (Slice 7 T4/T5). |
| `services/stockMutator.service.js` | v2-branched (`flags.inventoryV2` at ~L422; `recomputeWholeMenuV2` at ~L572) — earlier slices. |
| `services/inventory.service.js`, `services/packaging.service.js` | Reached only via `services/v2/stockRouter.js`, which routes legacy outlets there and v2 outlets to the v2 ledger (Slice 2). |
| `services/creditPOs.service.js` | Reads both `PurchaseOrder` and `PurchaseOrderV2`, de-duped by `legacyId` (Slice 7 T10 + final I2). |
| `services/connect/ingest.service.js:59,69` | **Still open (by decision).** Connect import writes/rolls back legacy `StockLog` — not a v2 outlet path yet. Follow-up in 8b outline. |
| Brain `expectedStock` Node proxy (`brain.controller.js:478`) | Not a legacy import; served on v2 by the Python branch (Task 16). |

**Server — scripts** (one-off, not on any request/cron path; legacy-only by nature):
`migrate-inventory-v2.js` and `backfill-legacy-reftype-v2.js` read legacy on purpose (they are
the migration); onboarding/seed/setup scripts (`seed-9teas-*`, `setup-radhe-packaging`,
`import_hk_menu`, `migrate-add-data-origin-field`, `onboard-*`, `migrate-inventory-items`,
`chain/*`, `triggerAiFeatures`) write legacy — **still open**: running one against a v2 outlet
would seed legacy collections it no longer reads. Retire or port in 8b.

**Brain:** every hit resolves the collection through `inventory_source` (`src[...]`) —
`owner_tools.py` (Task 15), `offer_engine.py` (Task 18), `advisor_predictive.py` +
`advice_ledger.py` (Task 15), `par_suggester.py` (Task 17), `expected_stock.py` (Task 16),
`inventory_alerts.py` (Task 15). `menu_doctor.py:120` `db["recipes"]` is the **legacy branch
only** — v2 returns earlier via the Node dish-costs endpoint (Task 18). `inventory_source.py` is
the map itself. `advisor.py:38` and `search.py:50,131` are dict keys, not collections. No
single-quoted collection names remain.

### Step 3 — owner's manual walk (NOT run here — no DB access)

On `restrobomb_test`, Sip & Kush, `69a9a9afd8c7faa0e4f76bf3`. **Never a live store.** Brain and
server both from this branch.

- [ ] 1. All stock → a mix with a recipe: Add stock; Reports → Stock report values that row at
      the recipe cost.
- [ ] 2. P&L this month: `recipeCogs.theoretical` non-null; change an ingredient's cost today →
      last month's P&L does not move.
- [ ] 3. Reports presets on a laptop set to another timezone still show the outlet's today.
- [ ] 4. Variance tab response carries `timezone`.
- [ ] 5. Analytics → Operations shows purchase suggestions for a v2 ingredient below par.
- [ ] 6. Settings → Data export → `inventory.csv` lists v2 ledger rows with names.
- [ ] 7. Visit `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` → All
      stock. All stock's nav row reaches Order supplies, Recipes & mixes and Reports. Daily
      register appears on All stock only once `flags.dailyRegisterV2` is on for the outlet —
      keep it off (see the cutover checklist below).
- [ ] 8. Sling chat: "add 2 kg paneer" → All stock shows +2; "log 1 kg waste of paneer" → −1
      with reason other.
- [ ] 9. Log a stock-purchase expense → ingredient cost updated in All stock → Edit details.
- [ ] 10. Set a dish manual-unavailable then back to auto → availability follows stock.
- [ ] 11. Wait for (or call) the low-stock scan → notification deep-links to All stock; any
      low-stock/expiry notification opened before cutover is resolved on that scan (no duplicate).
- [ ] 12. Brain: Ask "what's low on stock?" → names v2 items; Menu Doctor shows margins.

### Step 4 — cutover checklist

Carried forward from Slice 7, minus what 8a closed, plus 8a items. Per outlet, in order:

**Before the first live cutover (once):**
- [ ] **Redeploy the Brain service from this branch** before any live outlet flips — every v2
      read in Python (alerts, pulse, chat inventory, advisor, expected stock, par suggester, Menu
      Doctor, offers) ships with the Brain, not the server. Deploy server and Brain together.
- [ ] **Re-release nothing on the agents** — no print-agent / Android change in 8a.
- [ ] Owner walk above passes on `restrobomb_test`.
- [ ] **Keep `flags.dailyRegisterV2` off on every live outlet** until the submit-vs-reopen race in
      `server/src/middleware/requireDailyRegisterV2.js` is closed. The flag stays off from Slice 4
      on; this just makes it explicit for 8a's cutover.

**Per outlet, before flipping `flags.inventoryV2`:**
- [ ] Run `backfill-waste-reason-v2.js --restaurant=<id>` dry-run → read `matched`/`unparsed` → `--apply`.
- [ ] Run `backfill-legacy-reftype-v2.js --restaurant=<id>` dry-run → read
      `scanned`/`matched`/`missingLegacy` → `--apply`. **Per outlet** — an unscoped run builds one
      `$in` over every migrated row's `legacyId` and can exceed 16 MB BSON (fails before writing,
      safe to repeat per outlet).
- [ ] Both scripts read `MONGODB_URI` directly (no `USE_DEV_DB`): pass the intended URI
      explicitly every time.
- [ ] After any `migrateLedger` run, compare legacy vs migrated row counts —
      `insertMany({ordered:false})` silently drops rows that fail validation (opening balance
      absorbs the gap, so the ledger still sums to live stock).
- [ ] **One-shot, after the first v2 low-stock/expiry scan runs post-flip:** resolve any still-open
      `low_stock` / `expiring_stock` notification whose `refId` is not a v2 ingredient `_id`. The
      scan's self-heal (Task 12) only resolves a legacy ref for a v2 ingredient the v2 query
      itself returns — it misses a v2 twin with `par` 0, a v2 twin that no longer expires, or any
      legacy ingredient with no v2 twin at all, so those stay open forever otherwise (final review
      M5).

**What changes for the outlet at the flip (tell the owner):**
- [ ] `/inventory`, `/inventory/take`, `/inventory/restock`, `/inventory/waste` land on
      **All stock**, which now links to **Order supplies / Recipes & mixes / Reports** (Task 7).
      Daily register does not appear there until `flags.dailyRegisterV2` is also on — keep it off
      for now (see "Before the first live cutover"). Legacy inventory write endpoints answer 409.
- [ ] Open low-stock / expiring-stock notifications from before the flip **self-heal**: the
      first v2 scan after cutover resolves each migrated ingredient's legacy notification and, if
      still low, opens one under the v2 id (Task 12). No manual cleanup.
- [ ] `par_suggester` starts writing `suggestedPar` on v2 ingredients nightly — **no UI shows or
      accepts it yet** (S13); the legacy accept endpoints answer 409.
- [ ] Sling chat waste can take stock negative on v2 (Ruling Task 9) — same as the v2 UI.
- [ ] Cost history labels expense-driven cost changes as "Add stock" (Ruling Task 10).

**Known, expected differences (not bugs):**
- Stock report Consumed ₹ is raw; P&L COGS is yield-adjusted (D5).
- Mix rows written before 8a keep their old stamp (own cost or 0) and use the Slice 7
  zero-stamp fallback at today's recipe cost (S2).
- Variant-aware dish margins (D7) and per-day variance valuation (D11) are follow-ups.

**Still open, not blocking a cutover:**
- Connect import (`services/connect/ingest.service.js`) writes legacy `StockLog` — do not run a
  Connect inventory import for a v2 outlet.
- Onboarding/seed scripts write legacy collections — do not run them against a v2 outlet.
- Pre-existing `requireDailyRegisterV2` cutover-gate race (submit vs reopen) — noted in Task 12;
  now covered by the "keep `flags.dailyRegisterV2` off" line above instead of blocking this merge.
- Task 15 `advice_ledger.py:48` best-effort break — fixed (`fix(brain): keep advice_ledger's
  best-effort contract when source lookup fails`).
- Deferred review minors (final review below): M2 the order-punch cost-book load
  for a mix dish is unmeasured; M3 the v2 register reminder isn't plan-gated; M4 v2 "days of
  stock left" can show negative; M5 the low-stock/expiry self-heal still misses some v2 twins in
  code (mitigated above by the one-shot cleanup step, not yet fixed in the scan itself); M6 a
  known-red Brain test (`test_expected_stock` four-week) isn't marked `xfail`; M7 a zero-amount
  expense line zeroes the v2 ingredient's cost.

### Step 5 — 8b outline

`docs/superpowers/specs/2026-09-26-inventory-slice-8b-retire-outline.md`.

## Final review

Whole slice `c07dedb5..165dafa8`, Opus. **With fixes: 0 Critical, 2 Important, 7 Minor.**

- **I1** — All stock's Daily register link was dead on v2 outlets without `dailyRegisterV2`
  (every live outlet). Fixed `8b21ac29`: link shows only with the flag; tests both states.
- **I2** — v2 `inventory.csv` had a blank `unit` for rows written after cutover (ledger rows
  carry no unit). Fixed `db347083`: unit from `IngredientV2`; R9 fixture no longer fakes it.
- **M1** — `advice_ledger.py` lookup outside the `try`. Fixed `f0a6542e`.
- Checklist corrected and extended (keep `dailyRegisterV2` off; one-shot stale-notification
  cleanup) `fd3c97c6`.
- M2–M7 deferred (listed under "Still open" above). Ruling: none blocks an `inventoryV2`
  cutover; M3 is latent until `dailyRegisterV2` flips — cost if wrong: odd numbers on those
  edges until a follow-up.
- Every other ledger minor triaged "can wait". Worth doing before the first live cutover:
  Sling chat's `findV2Ingredient` should filter `isActive: true` (adding stock to an archived row
  is confusing).

Scoped re-review of `165dafa8..fd3c97c6`: all four addressed, no new breakage. Tests after
fixes: client 31/31 (touched files), server dataExport 22/22, Brain 1227 pass / 22 fail = the
pre-slice baseline set exactly.
