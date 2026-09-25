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
| **7** | **Reports**: expected vs actual usage with bands, yield % in costing | **Not planned.** Main spec |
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

### 3.5 Slice 7 (Reports), then Slice 8 (Retire)

- Reports: expected vs actual usage with tolerance bands, and yield % in costing. It reads
  the same ledger rows that purchasing writes, so there is no second source of truth.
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
# server: all v2 suites (node:test)
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 --include='*.test.js')

# client: v2 screens + shared inventory components + API client
cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js
```

Last full run was 406/406 on the server and 153/153 on the client. After that, the final
tab fix (`00bf2960`) ran its own file: 12/12.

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
