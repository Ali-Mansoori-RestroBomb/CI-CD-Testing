# Inventory v2 redesign: handoff

**Date:** 2026-09-24
**Branch:** `feat/inventory-redesign`. It is pushed. Slice 5 ends at `00bf2960`.
**Worktree used so far:** `~/Documents/SaaS/inventory-redesign`.

This note is for the developer taking over. Read it first. Then read the spec, then the
progress notes for any slice you touch.

---

## 1. What this project is

We are replacing the legacy inventory with two records:

- **`Ingredient`**. This includes prepared mixes. The legacy `Preparation` becomes an
  ingredient with `kind: 'made'`.
- **`Recipe`**. One schema with six `scope` values: `item`, `category`, `option`, `bill`,
  `order_type` and `production`.

Together these replace seven legacy schemas. All v2 code lives under `services/v2`,
`controllers/v2`, `models/v2` and `client/src/pages/owner/inventory/v2`.

**The rule everything depends on:** `Ingredient.stock` always equals the sum of
`StockLog.quantity`. The legacy system broke this, which is why `reopenDailyStock` used
to wipe stock.

- Every stock write goes through `applyStockChange` (the ledger service).
- `verifyLedgerInvariant` checks the rule.
- The tests assert it after every operation.

Keep it that way.

**Docs:**

| What | Path |
|---|---|
| Main spec | `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` |
| Rule conditions + purchasing spec (Parts A/B) | `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` |
| Plans per slice | `docs/superpowers/plans/2026-08-06-inventory-redesign-slice-{1,2,3,4}-*.md`, `2026-08-11-…-slice-4.5-*.md`, `2026-08-19-…-slice-5-*.md` |
| Progress notes and reviews per slice | `docs/superpowers/handoffs/inventory-redesign-ledgers/` |

The progress notes were in `.superpowers/sdd/`, which is gitignored. They are copied into
this folder so you have them.

Each progress note records every review finding, why it was decided the way it was, and
every deferred item. **Check the notes before you "fix" something odd.** A lot of odd
code is deliberate, and the reason is written there.

---

## 2. Status

### Slice numbering

The main spec lists 7 slices. The Part A/B spec changed that on 2026-08-18, and the
owner confirmed the new order: **6 Purchasing, 7 Reports, 8 Retire.** Purchasing comes
before Reports because reports read the rows that purchasing writes. Ignore the older
table in the main spec.

| # | Slice | State |
|---|---|---|
| 1 | Foundation: new collections, one write path, migration script | Done. Already on `main` (merge `d15a1eef`) |
| 2 | Deduction correctness: `applyRules()`, aggregator deduction, sold-out ownership | Done. Already on `main` (merge `d15a1eef`) |
| 3 | Stock screen: list plus Add stock / Count it / Log waste / Produce | Built and reviewed. **Unmerged** |
| 4.5 | Rule conditions: `when.orderType` / `when.variantKey` in model, engine and migration | Built and reviewed. **Unmerged** |
| 4 | Daily register: blind count, % bands, apply once at close, safe reopen | Built and reviewed. **Unmerged** |
| 5 | Recipes editor: one sheet with Ingredients / Served with / Packaging tabs | Built and reviewed. **Unmerged** |
| **6** | **Purchasing & vendors** (Part B) | Built — manual dev-DB walk pending. Spec §4 |
| **7** | **Reports**: expected vs actual usage with bands, yield % in costing | Built — manual dev-DB walk pending. Main spec |
| **8** | **Retire**: delete the old UIs and collections, drop the `_v2` suffix | **Not planned.** Must be last |

**Three slices remain (6, 7, 8).** Slices 3, 4.5, 4 and 5 are finished but have never
been merged.

### Live exposure

Everything is behind flags, and they are off in production.

- `Restaurant.flags.inventoryV2` turns on the whole v2 engine and screens. The Slice 5
  final review counted it off on 51 of 52 production outlets. **Which outlet has it on
  was not recorded. Check with a read-only query before assuming.**
- `Restaurant.flags.dailyRegisterV2` turns on the v2 register. It requires
  `inventoryV2`. It is off everywhere.

While the flags are off, legacy screens and legacy deduction are what run, and nothing in
v2 is reachable.

---

## 3. Do these next, in order

### 3.1 Merge the branch

- `origin/test` is stale. Its last commit is 2026-08-19, and `main` already contains all
  of it. **Merge into `main`**, via a PR, since that is where the rest of the codebase
  now lives.
- The branch is **714 commits behind `origin/main`** and 95 ahead of `test`.
- A trial `git merge-tree` against `origin/main` found **one conflict: `server/server.js`**.
  `App.jsx`, `OwnerLayout.jsx`, `Restaurant.js` and `cron.service.js` auto-merge, but
  review them. The v2 route gates in `App.jsx` (around lines 265–274) must survive the
  merge.
- After merging, run both suites (§5) and compare against `main` alone. Both suites
  already had unrelated failures on `main`, so compare the lists of failing tests, not
  pass counts.

### 3.2 Before `inventoryV2` goes ON for any outlet

1. **Check that a recipe line's unit matches the ingredient's unit family.**
   - Today, "500 g" on a `piece` ingredient deducts 500 pieces. It fails silently. Only a
     `console.warn` fires.
   - `UnitPicker` offers every unit regardless of the ingredient's family, so this is easy
     to hit by accident.
   - Cause: `familyOf` in `client/src/utils/unitConvert.js` matches a family by its base
     name. Only `kg`, `litre` and `piece` have families. A `g`-based ingredient has no
     family at all, so `toBaseQuantity` returns factor 1.
   - Fix both sides:
     - The server refuses a mismatched unit in `saveRecipe` (`server/src/controllers/v2/recipe.controller.js`).
     - The editor only offers units that can convert.
   - Test it by reintroducing the bug and confirming the new test fails.
   - This is the only known open item that produces a *wrong stock number*.
2. **Walk through cutover on a test outlet** (§4) before any real one.

### 3.3 Before `dailyRegisterV2` goes ON for any outlet

**Cutover gate: a submit can race a reopen.** This is written in
`server/src/middleware/requireDailyRegisterV2.js`.

- `submitRegister` and `reopenRegister` each claim their register atomically.
- But a submit that computes variance while a reopen is still reversing can apply its
  change on top of stock that hasn't been reversed yet.
- The ledger rule still holds, and `verifyLedgerInvariant` **cannot see this**. The result
  is a wrong number on that day's register.
- Closing it needs a Mongo transaction, or a lock shared by both handlers.

### 3.4 Slice 6: Purchasing & vendors

This is the slice that unblocks customers.

**Status: built — manual dev-DB walk pending.** All 14 tasks are implemented and reviewed
clean; both v2 suites are green (server 476/476, client 188/188). What has not happened
yet is the manual walk-through on `restrobomb_test` (flag flip, Order supplies, send,
receive, expense void, `verifyLedgerInvariant`) — that step touches a shared dev database
and needs a human, so it was left as an unchecked checklist rather than run by an agent.
See `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-6-purchasing--progress.md`
for the full task-by-task ledger, the checklist, the rulings, and every deferred item.

- **Receiving a purchase order returns 409 on a v2 outlet**, and so does "quick purchase
  from an Expense". So **9 Teas and K-Town cannot move to v2** until this ships. Outlets
  that buy at the market and don't use purchase orders can.
- Spec §4 covers the reorder suggestion, the PO flow, receiving, and sending by WhatsApp.
- Owner decisions:
  - Confirmed: vendors get no login or portal.
  - Still assumptions nobody has asked the owner about (spec §9 #2–#5): nothing is ever
    auto-sent, no standing orders, conditions are order type and variant only, and no
    invoice photo is required. Confirm them before planning.
- Known deferred: no PDF attachment on a sent PO (D4); no registered Meta WhatsApp
  template yet — name it in `META_WA_PO_TEMPLATE` when one exists (D2); the Brain
  `/brain/reorder` endpoint is unused and still reads legacy; `Supplier.items[]` is
  ignored on v2 (D8).

#### Per-outlet cutover order for 9 Teas and K-Town

Now that Slice 6 ships purchasing, these two outlets can move off legacy. In order:

1. Close the handoff's §3.2.1 unit-family gap first — the unmatched-unit-family bug
   (recipe unit vs. ingredient unit) must be fixed before `inventoryV2` goes on for any
   real outlet, purchasing included.
2. Run `migrate-inventory-v2.js`, and read `purchaseOrders.skipped` in its output — any
   legacy PO that failed migration (duplicate number, oversized notes) is listed there by
   `poNumber` and reason; check each one before proceeding. Also read
   `purchaseOrders.flagged`: those POs were copied, but they have a pack-ingredient line
   whose legacy quantities may be in packs rather than stock units. Check each one's
   ordered and received quantities before anyone receives against it.
3. `set-inventory-v2-flag.js --on` for the outlet.
4. `set-store-flag.js` for `purchasingV2` on the outlet — remember it matches store names
   by substring (see §4's Branch B warning).
5. Restart the API workers. The `inventoryV2`/`purchasingV2` flags are cached for 30s per
   process and the CLI has no socket to announce the change on.

### 3.5 Slice 7: Reports, then Slice 8 (Retire)

**Status: built — manual dev-DB walk pending.** All 13 tasks are implemented and
reviewed clean; the final whole-branch review's fix wave is in; both v2 suites are
green (server 652/652, client 326/326). What has not
happened yet is the manual walk-through on `restrobomb_test` (backfill scripts, Stock
report reconciliation, waste-by-reason, a >5% variance register, yield % in dish cost,
P&L theoretical COGS, a credit PO on the register) — that step touches a shared dev
database and needs a human, so it was left as an unchecked checklist rather than run by
an agent. See
`docs/superpowers/handoffs/inventory-redesign-ledgers/slice-7-reports--progress.md` for
the full task-by-task ledger, the checklist, the rulings, and every deferred item.

- **Reports** screen (Stock report / Variance / Waste tabs): stock report shows Opening
  · Purchased · Produced · Adjusted · Sold · Used in mixes · Order edits · Wasted ·
  Closing with value on shelf at both ends of a date range; Variance reuses the
  purchasing slice's `bandFor` (3%/5% bands) over submitted daily registers; Waste
  groups by the structured `reason` field, falling back to parsing old free-text notes.
  P&L's theoretical COGS reads the v2 ledger (with yield) on v2 outlets from this slice
  on. Dish cost and margin readers (analytics profitability ×2, the digest, the
  bogus-punch cost check) share one cost book that applies `yieldPercent` in costing
  only, not in deduction quantities. Credit POs on the master register/drawer read both
  legacy and v2 purchase orders, de-duped, counted once.
- **Decisions D1–D11** (full table in the plan;
  `.superpowers/sdd/2026-09-25-inventory-redesign-slice-7-reports/global-constraints.md`):
  - D1: Scope is R1 stock report, R2 variance, R3 dated value on shelf, R4 P&L
    theoretical COGS, R5 dish cost/margin, R6 waste by reason, R8 credit POs; R7/R9/R10
    and the Brain/cron readers go on the cutover checklist instead.
  - D2: P&L theoretical COGS reads `stocklogs_v2` when `flags.inventoryV2` is on,
    legacy otherwise — correct from cutover day since migrated history makes v2
    complete on its own.
  - D3: every new `StockLogV2` row stamps `unitCost` (raw, pre-yield); price at a past
    date is the latest stamped row before it, else `costHistory`, else current cost —
    removes the 50-row `costHistory` cap problem.
  - D4: `StockLogV2.reason` (the six waste reasons) is written on every new waste row;
    a backfill parses old `"reason — note"` prefixes; reports fall back to the same
    parse, then "Reason not recorded".
  - D5: yield % is applied in costing only (cost per usable unit = raw cost × 100 ÷
    yield%); deduction quantities are unchanged.
  - D6: a mix with a production recipe is costed recursively from its inputs (cycle
    guarded); if that comes to 0, the mix's own `cost` is used.
  - D7: dish cost uses the dish's item-scope recipe only, lines with no
    `when.orderType`; `cost` is the no-size-condition lines, `byVariant[key]` is also
    computed but readers use `cost` — matches legacy `Recipe.calculatedCost`'s one
    number per dish; variant-aware margins are a follow-up.
  - D8: stock-report buckets — `opening_balance` → Opening; `purchase` → Purchased;
    `production` (+) → Produced; prep consumption / migrated negative production →
    Used in mixes; other consumption → Sold (adjustment/order_cancel nets it down);
    `reconcile` → Order edits; `waste` → Wasted; other `adjustment` → Adjusted.
    Consumed = Sold + Order edits; frozen column names stay verbatim.
  - D9: report windows use outlet timezone + business-day start (`dateRangeInTZ`),
    capped at 366 days; Variance uses register dates instead, since a register is a
    day.
  - D10: credit POs read both `PurchaseOrder` and `PurchaseOrderV2`, dropping a legacy
    PO whose `_id` is some v2 PO's `legacyId` — no flag branch, since a cutover month
    holds both.
  - D11: variance ₹ is valued at the cost at the end of the range (one `costsAt`
    call), not per day — simple and stable.
- **Cutover checklist** — not built in this slice, must be handled before or at
  cutover for any outlet moving to v2:
  - **Run `backfill-legacy-reftype-v2.js` at cutover for already-migrated outlets.** A
    migration flattens every legacy ledger row's `referenceType` to `'migration'`; this
    script backfills `StockLogV2.legacyReferenceType` from the legacy row so a migrated
    cancel give-back reports as a give-back (not a sale) and a migrated prep input
    reports as Used in mixes (not COGS). Dry-run first (reads `scanned`/`matched`/
    `missingLegacy`), then `--apply`, with the dev/prod `MONGODB_URI` passed explicitly
    — like `backfill-waste-reason-v2.js`, it does not support `USE_DEV_DB` and has no
    other guard against hitting PROD.
    **Run it once per outlet with `--restaurant=<id>`**, not across the whole DB: the
    unscoped run builds one `$in` over every migrated row's `legacyId`, which on a large
    DB can exceed Mongo's 16 MB BSON limit. It fails before writing anything, so a
    failed run is safe — just re-run per `--restaurant=`.
  - **Stock report Consumed ₹ is raw; P&L COGS is yield-adjusted (D5).** The two differ
    whenever an ingredient's `yieldPercent` is below 100 %. That is by design (the stock
    report values what left the shelf, COGS what the usable part cost) — expect it when
    reconciling the two.
  - **`migrateLedger`'s `insertMany({ordered:false})` silently drops rows that fail
    Mongo validation** (pre-existing; the new `legacyReferenceType` enum adds one more
    path for a row to fail). Opening balance absorbs the gap — the ledger sum still
    equals live stock — but check row counts (legacy vs. migrated) after any migration
    run.
  - **Brain Python still reads legacy**: `expected_stock.py`, `par_suggester.py`
    (writes legacy `suggestedMinimumStock`; v2 uses `suggestedPar`),
    `inventory_alerts.py`, `pulse.py`, `menu_doctor.py:87` (`Recipe.calculatedCost`).
  - **Crons still read legacy**: `notificationCron.service.js:9,32` (low stock /
    expiring) and the 22:30 "register pending" WhatsApp
    (`cron.service.js:1153-1177`) — the latter **will nag v2 outlets**, since it has no
    way to know a v2 register was already submitted.
  - **Unguarded legacy writes**: `brain.internal.controller.js:309, 333, 357`.
  - `digest.service.js:80-84` low-stock lines still read legacy `Ingredient.currentStock`.
  - R7 (analytics purchase suggestions), R9 (`inventory.csv` data export) and R10
    (unified inventory payload) are out of scope here — Slice 8.
  - Variant-aware dish margins and per-day variance valuation are stated follow-ups,
    not bugs.
- **Slice 8 follow-ups from the Slice 7 final review** (parked minors — small report
  disagreements, not wrong totals):
  - M1: P&L prices migrated unstamped rows at today's cost book, while the stock report
    prices the same rows at `costsAt(end)`.
  - M3: Reports date presets use the browser's calendar date, not the outlet's business
    day / timezone.
  - M7: Variance ₹ is valued at UTC midnight of `to + 1`, not at the business-day end.
  - M8: a mix with both its own cost and a recipe — COGS uses the stamped own cost, the
    cost book prefers the recipe.
  - Also from the final review (fixed, see the progress note): mixes in the stock /
    waste / variance reports fall back to today's recipe cost, not the cost at the
    report date.
- Retire comes last:
  - Delete `StockLinkPage.jsx`, `RecipesMixes.jsx`, `PackagingRules.jsx` and the other
    legacy screens that are still the `legacy=` branch in `App.jsx`.
  - Delete the legacy collections.
  - Drop the `_v2` suffix.
  - Only do this once no outlet is on legacy.

---

## 4. Cutover and running it locally

**Test only on Sip & Kush on the `restrobomb_test` database** (id
`69a9a9afd8c7faa0e4f76bf3`). It is already migrated with both flags on. Never test on a
live store.

- **`server/src/scripts/migrate-inventory-v2.js`** copies legacy data into v2.
  - It reads `MONGODB_URI` directly and does **not** support `USE_DEV_DB`. Pass the dev
    URI explicitly, or it will hit PROD.
  - It refuses to run on an outlet that already has `inventoryV2` on. That is
    deliberate: re-migrating a trading outlet rolls back its stock.
- **`server/src/scripts/set-inventory-v2-flag.js`** is the **only** writer of
  `flags.inventoryV2`.
  - It has the same `MONGODB_URI`-only caveat.
  - Turning the flag on also changes the menu. It checks the outlet will still have a
    sold-out mechanism (`assertSoldOutSurvives`; override with `--accept-no-sold-out`),
    clears stale sold-out marks, then recomputes the whole menu from v2 rules. Turning it
    off does the reverse, so rollback is real.
  - Never set the flag by hand.
- **After flipping the flag, restart the API workers.** The flag is cached for 30s per
  process (`services/v2/inventoryFlag.js`), and the CLI has no socket to announce the
  change on. The CLI prints `announced: false` and tells you this.
- **`set-store-flag.js`** does support `USE_DEV_DB=1`, but it matches store names by
  **substring**. `"Sip & Kush"` also hits the Branch B fixture, so read the apply output.
- `npm run dev` sets `DISABLE_CRONS=1`, so the hourly "missed register" sweep and the
  midnight jobs don't run in dev.

Open items to check at cutover, from the Slice 2 notes:

- A v2 reconcile can half-apply and then return 500 (`orderReconcile.service.js`
  ~lines 65/85, uncaught), and a retry re-applies it.
- Dyno 0→6 (Swiggy cancelling before accept) is refused by `VALID_TRANSITIONS`.
- Other PM2 workers can route to legacy for up to 30s after the flip.

---

## 5. Tests

```bash
# server: all v2 suites (node:test) — the base v2 dirs plus the files Slices 6 and 7
# added outside them (purchasing guard/expenses/migration/backfill scripts, P&L,
# dish-cost map, credit POs, master register, internal punch, analytics dish cost)
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/middleware/requirePurchasingV2.test.js src/controllers/expenses.v2stock.test.js src/scripts/migrate-inventory-v2.purchasing.test.js src/scripts/backfill-waste-reason-v2.test.js src/services/pnl.service.test.js src/services/dishCostMap.test.js src/services/creditPOs.service.test.js src/services/masterRegister.service.test.js src/utils/internalPunch.test.js src/controllers/analytics.dishCost.v2.test.js src/scripts/backfill-legacy-reftype-v2.test.js src/scripts/migrate-inventory-v2.test.js --include='*.test.js')

# client: v2 screens + shared inventory components + API client + expenses + cash register
# (expenses/cash-register added by Slices 6/7, which touch v2 stock pickers and readers there)
cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js src/pages/owner/expenses src/pages/owner/cash-register
```

Last full run (Slice 7 Task 13, 2026-09-25) was **647/647** on the server (103 suites)
and **323/323** on the client (41 files). `register.controller.test.js`'s known
`submitRegister` flake under parallel `node --test` did not reproduce, either in the
full run or re-run alone.

Two things about test output:

- Don't pipe it through `head` or `tail`. A partial output can look like a hang or a pass.
- The full repo suites don't finish cleanly even on `main`. Use the v2-scoped commands
  above.

**How this branch was reviewed:** by mutation. Break the guarded line and confirm the test
goes red. More than once, a test's comment claimed it caught something it didn't. See
`recipeCoverage.test.js` in the Slice 5 final review. Do the same for anything you add.

---

## 6. Deferred small items

None of these block anything. The full lists with reasons are in the progress notes;
these are the ones worth knowing:

- Slice 5:
  - Duplicate DOM ids when two recipe lines use the same ingredient (`RecipeLineRow.jsx`).
  - Missing search icon on the recipes landing.
  - "Deleted ingredient/dish" fallback text has no tests.
  - `deleteRecipe` in `client/src/api/recipesV2.js` is exported but nothing calls it.
  - `Recipe.js:70-71` has a comment about a "sparse index" that doesn't exist.
- Slice 5 M7: `variantOptions` is filled only for `item` scope. A migrated `category` rule
  that has a size condition shows that condition but can't edit it. It still saves
  correctly.
- Slice 4: a PATCH that repeats an `ingredientId` returns 500, and it can't be reached
  from the UI.
- Slice 1: a migrated `Preparation` gets the unit `piece`. Legacy had no unit field, so
  check weight and volume mixes after migrating.

---

## 7. Things found only by testing live

- **Only kg, litre and piece convert.** See §3.2.1.
- The register is a **blind count**: the expected figure stays hidden until a count is saved.
- **A stale register draft is marked `missed`** by an hourly sweep, which writes no stock.
  Submit is deliberately *not* limited to today, because a count done at 23:50 has to be
  submittable at 00:05.
- Opening stock is always safe. It is a snapshot of live stock, and live stock is always
  the ledger sum. A skipped day loses that day's reconciliation, never the opening.
