# SDD ledger — plan: docs/superpowers/plans/2026-09-25-inventory-redesign-slice-7-reports.md

Spec: `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` (+ survey
`docs/superpowers/handoffs/inventory-redesign-ledgers/slice-7-reports--legacy-survey.md`).
Worktree: `~/Desktop/restrobomb.worktrees/inventory-redesign`, branch `feat/inventory-redesign`.
Start HEAD `a5a3e5f` (plan commit; Slice 6 ended `32f6f30`). Slice ends at `66fe343f`
(Task 12); this note (Task 13) adds one docs commit on top.

User decisions taken 2026-09-25: scope must-haves + R6/R8; P&L theoretical COGS reads v2
by flag from Slice 7 on; price stamped on each ledger row; structured waste reason field.

## Pre-flight scan

Verified before dispatch (see plan's pre-flight table): `StockLogV2.unitCost` (raw,
pre-yield) feeds `costsAt`/COGS/report values with yield applied only in the cost book;
`loadCostBook` (`usableCost`/`yieldOf`, `toUsableCost`) feeds dish cost and COGS;
`dishCostMap(rid, {menuItemIds})` feeds both analytics readers, `internalPunch` and the
digest; `validateYmdRange`/`reportWindow`/`handleReportError` are shared by the stock
report, variance and waste controllers; the stock-report response shape
(`consumed/sold/orderEdits/usedInMixes/costMissing/isActive/value.*`) feeds
`StockReportTab`; server `WASTE_REASONS` and client `REASONS` stay in the same 6, same
order.

| Pair / task | Produces → consumes | Finding |
|---|---|---|
| T1→T2 | `WASTE_REASONS`/`parseWasteReason`, `StockLogV2.reason` → backfill | ok |
| T1→T3,T6,T7,T9 | `StockLogV2.unitCost` (raw, pre-yield) → `costsAt`, COGS, report values | ok, raw everywhere; yield only in cost book |
| T3→T4,T6 | `loadCostBook.usableCost`/`yieldOf`, `toUsableCost` → dish costs, COGS | ok |
| T3→T7,T8,T9 | `costsAt(rid, ids, at)` → report values | ok |
| T4→T5 | `dishCostMap(rid,{menuItemIds})` → analytics×2, internal punch, digest | ok |
| T7→T8,T9 | `validateYmdRange`/`reportWindow`/`handleReportError`; `reports.controller.js` + `stock.routes.js` + `reports.controller.test.js` edited in sequence | ok |
| T7→T11 | stock report response shape → `StockReportTab` | ok |
| T8→T12, T9→T12 | variance/waste shapes → tabs | ok |
| T11→T12 | `ReportsV2.jsx` tab slots (null in T11) → filled in T12 | ok |
| T1↔T12 | server `WASTE_REASONS` ↔ client `REASONS` parity | ok (same 6, same order) |
| T13 self | no DB writes; owner walk is a checklist | ok (same as Slice 6 R4) |
| all | plan commit commands lack `Co-Authored-By` | R3 |

## Rulings

- **R1 (Task 3)** — `toUsableCost` treats `yieldPercent` 0 / missing / non-numeric as
  100 (the code as written); test (a)'s 4th assert becomes
  `toUsableCost(40, 0) === 40`, plus `toUsableCost(40, 0.5) === 4000` for the clamp to
  1 %. Reason: schema `min` is 1, so 0 is unset data, not "0 % usable"; charging 100× for
  bad data is worse than ignoring it. Cost if wrong: a truly 0-yield row (impossible
  under the schema) costs at raw price.
- **R2 (Task 5)** — the digest cost-map swap (one-line replacement of the cost-map
  build behind a Claude call and daily budget) is verified by review/inspection only, no
  new digest test. Reason: a test would mock more than it checks. Cost if wrong: digest
  margin line wrong on v2 until noticed.
- **R3** — every commit ends with a blank line + `Co-Authored-By: Claude Opus 5.5 (1M
  context) <noreply@anthropic.com>` (session attribution rule). Cost if wrong: none.
- **Task 7, I1 (referenceType)** — add optional `StockLogV2.legacyReferenceType`
  (legacy enum values); `migrateLedger` writes it from `row.referenceType` on copy; a new
  `backfillLegacyReferenceTypes({ restaurantId?, apply })` in a sibling script
  `backfill-legacy-reftype-v2.js` fills it for already-migrated rows by `legacyId`
  lookup against legacy `stocklogs` (dry-run default, idempotent); `bucketOf` reads
  `referenceType === 'migration' ? (legacyReferenceType || 'migration') : referenceType`;
  P&L's `V2_COGS_MATCH` also admits
  `{ type: 'adjustment', referenceType: 'migration', legacyReferenceType: 'order_cancel' }`.
  Reason: keeps `referenceType: 'migration'` (idempotency + rollback key) while restoring
  the row's real meaning for reports. Cost if wrong: one more optional field; owner runs
  one more dry-run-first script at cutover.
- **Task 7, ⚠️ (costsAt, Task 3 territory)** — pick the **newer** of (latest stamped row
  before T) and (latest `costHistory` entry at/before T); fall back to earliest history,
  then current cost, only when neither exists. Reason: a price edit after the last
  movement must win; load-bearing for Tasks 7–9 values. Cost if wrong: a stamped
  purchase price newer than an edit still wins (correct — the risk was the opposite
  case).
- **Task 7, round 2** — migrated prep inputs are excluded from P&L COGS
  (`consumption`/`migration` with `legacyReferenceType: 'preparation'`). Reason: the
  code's own comment says prep inputs must not be COGS, and the stock report already
  buckets them as Used in mixes; leaving them in COGS made the two disagree. Cost if
  wrong: pre-cutover COGS drops by what went into mixes (the correct direction).
- **Task 13, this task** — Step 1's server command also runs
  `backfill-legacy-reftype-v2.test.js` and every `migrate-inventory-v2*.test.js` (Task 7
  fix round 1 touched both, outside the plan's original glob); the owner walk gains a
  step 1b (`backfill-legacy-reftype-v2.js` dry-run → `--apply` with dev `MONGODB_URI`
  explicit); the cutover checklist gains that script plus the `migrateLedger
  insertMany({ordered:false})` silent-drop minor. Reason: Task 7's ruling added code the
  plan never knew about. Cost if wrong: a few extra lines in a doc.

## Tasks

Task 1: ledger rows remember their raw price (`StockLogV2.unitCost`) and waste rows a
structured `reason`; `WASTE_REASONS`/`parseWasteReason`. Minor (deferred): `addStock`
non-numeric cost ("abc") silently treated as no cost (pre-existing); `newCost` parsed
twice (cosmetic). ⚠️ backfill + reader fallback — owned by Tasks 2 and 9. Complete
(commits `a5a3e5f..11e54c9`, review clean).

Task 2: backfill script for waste rows written before `reason` was a field
(`backfill-waste-reason-v2.js`). Ruling: brief test (a)'s `scanned: 4` is a plan typo — 5
rows seeded, 2 not scanned → 3; implementer's `scanned: 3` stands.
- Review → Needs fixes: **I1** test (c) seeded only a parseable row, so it never proved
  an unparsed row is re-scanned (not re-matched) on a second apply.
- Fix round 1/5 (1 addressed, 0 open; commits `3bcc373..dab1347`).
- Complete (commits `11e54c9..dab1347`, review clean after 1 fix round).

Task 3: one cost book — `costsAt`, `toUsableCost`, yield applied only in costing, mixes
costed from their own recipe recursively with a cycle guard (D5, D6). See Ruling R1.
Minor (deferred): `costHistory` fallback uses `at <= T` while the ledger fallback uses
`createdAt < T` (boundary instant, plan code); `isMissing` true for a legitimately free
ingredient (cost 0) — UI says "Cost not set", acceptable. Note: `costsAt` has no entry
for a non-owned/deleted id — Tasks 7–9 plan code already reads `.get(id) || 0`. Complete
(commits `dab1347..fc0b5cf`, review clean).

Task 4: dish cost with yield (D7 — item-scope recipe, no size condition for `cost`,
`byVariant[key]` also computed). Minor (deferred): `dishCost.missing` omits a line whose
ingredient is deleted (contributes 0 silently, inherits cost book's `isMissing`
contract); `dishCostMap`'s legacy `.filter(r => r.menuItemId)` is dead code (field
required). Complete (commits `fc0b5cf..b600b95`, review clean).

Task 5: one `dishCostMap` reader feeds both analytics profitability endpoints, the
bogus-punch cost check and the weekly digest margin line on v2 outlets (see Ruling R2).
Minor (deferred): `mockRes()` redefined in `analytics.dishCost.v2.test.js`
(repo-wide pattern). Complete (commits `b600b95..ea0207f`, review clean; digest swap
verified by inspection per R2).

Task 6: P&L theoretical COGS reads the v2 ledger on v2 outlets, with yield (D2).
Minor (deferred): COGS treats a stamped `unitCost` of 0 as unstamped for every
ingredient (intended for mixes; a genuinely free bought item reprices from the cost
book) — needs a comment. Note: v2 fixtures use a ±5 min window around now
(`applyStockChange` stamps `createdAt`); boundary tests live in Task 7. Complete
(commits `ea0207f..4d38b75`, review clean).

Task 7: stock report from the v2 ledger — Opening/Purchased/Produced/Adjusted/Sold/Used
in mixes/Order edits/Wasted/Closing, value on shelf at both ends (D8, D9). The
highest-risk task in the slice.
- Review (Opus) → Spec ✅, quality Approved as briefed; **I1** plan gap: migration
  overwrote every legacy row's `referenceType` with `'migration'`, so a migrated legacy
  `order_cancel` give-back (an adjustment) fell into Adjusted instead of netting Sold
  down, overstating Sold/Consumed for any pre-cutover window (Review Focus 2 on
  history); the same gap nets nothing in Task 6's COGS. See Ruling Task 7-I1 above.
- ⚠️ (Task 3 territory) `costsAt` picked the latest stamped row even when a newer
  `costHistory` "edit" existed. See Ruling Task 7-⚠️ above.
- Fix round 1 also took Minor #2 (impossible calendar dates like `2026-02-30` accepted —
  round-trip check in `validateYmdRange`) and Minor #3 (report treated an explicit
  `null` `unitCost` as unpriced but `costsAt` used `$exists` — made `costsAt` match on
  `{ $type: 'number' }`). Other minors deferred: #4 full-history scan per request; #5
  test (j) can't catch a missing `restaurantId` on the `$match`; #6 round helpers
  duplicated; #7 fixture sets stock directly.
- Fix round 1/5 (3 addressed, 1 open — M2 regression: out-of-range month/day
  (`2026-13-01`) now 500 not 400; commits `acddb66..8c78b83`).
- Round 2 also excludes migrated prep inputs from P&L COGS. See Ruling Task 7-round-2
  above.
- Minor (deferred → cutover checklist): `migrateLedger`'s `insertMany({ordered:false})`
  silently drops rows failing validation (pre-existing; the new
  `legacyReferenceType` enum adds a path) — opening balance absorbs the gap.
- Note: session lost to a laptop restart 2026-09-25 after round-2 fix commits
  (`1a52376`, `c9b2859`); round-2 re-review result lost, round-2 re-review re-dispatched.
- Fix round 2/5 (2 addressed, 0 open; commits `8c78b83..c9b2859`).
- Note: `costsAt` tie (a stamped row and a `costHistory` entry at the same instant) →
  stamped wins; acceptable.
- Complete (commits `4d38b75..c9b2859`, review clean after 2 fix rounds).

Task 8: variance report — theoretical vs actual over submitted registers, `bandFor`
reused verbatim (3 %/5 %), register-dated windows (D9). Minor (deferred):
`varianceReport.js:54` redundant `e.counted === undefined` check. Note: `/reports/variance`
sits behind base v2 guards only, not `requireDailyRegisterV2` — matches the brief and
`stock.routes.js:172`'s policy comment; reviewer judged no gap. Complete (commits
`c9b2859..b378eb9`, review clean).

Task 9: waste by reason, reading old notes where `reason` is missing (falls back to
prefix-parsing, then "Reason not recorded", per D4). Minor (deferred): `wasteReport`'s
`totals.value` sums the rounded `byReason` values (round-then-sum, plan-mandated, same
pattern as the stock report). Complete (commits `b378eb9..3ed4aef`, review clean).

Task 10: credit POs on the master register and drawer read both `PurchaseOrder` and
`PurchaseOrderV2`, de-duped by legacy `_id` == some v2 PO's `legacyId` (D10, R8, review
focus #5). Minor (deferred): a prior trailer (`b255165`) reads "Claude Haiku 4.5" not
the R3 attribution string — accurate authorship, left as is (no history rewrite);
`creditPOs` test (e) combines `receivedOnly` true/false in one `test()`. ⚠️ test
execution resolved by controller run: 22/22 pass. Complete (commits `3ed4aef..b255165`,
review clean).

Task 11: Reports screen shell — the v2 stock report tab, date range picker, CSV export.
Minor (deferred): `ReportsV2` tabs have `role=tab`/`aria-selected` but no
`tabpanel`/`aria-controls`; `StockReportTab` shows "Loading…" forever when `rid` is
falsy (mirrors `AllStockV2`). Complete (commits `b255165..c2297ba`, review clean).

Task 12: Variance and Waste tabs filled into the Reports shell. Minor (deferred): the
`money()` formatter is now copied in `StockReportTab`/`VarianceTab`/`WasteTab` — extract
to `v2/format.js`. Note: `VarianceTab` adds a `Band` `<th>` not in the brief (a11y;
reviewer judged fine). Complete (commits `c2297ba..66fe343`, review clean).

## Task 13 — whole-slice verification and cutover notes

### Step 1 — both v2 suites, in full, plus the Task-13-brief additions

Per Ruling (Task 13, this task) and the controller ruling for this task, the server
command adds `backfill-legacy-reftype-v2.test.js` and `migrate-inventory-v2.test.js` to
the glob already listing the purchasing one:

```bash
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/middleware/requirePurchasingV2.test.js src/controllers/expenses.v2stock.test.js src/scripts/migrate-inventory-v2.purchasing.test.js src/scripts/backfill-waste-reason-v2.test.js src/services/pnl.service.test.js src/services/dishCostMap.test.js src/services/creditPOs.service.test.js src/services/masterRegister.service.test.js src/utils/internalPunch.test.js src/controllers/analytics.dishCost.v2.test.js src/scripts/backfill-legacy-reftype-v2.test.js src/scripts/migrate-inventory-v2.test.js --include='*.test.js')
```

Result: **647 tests, 103 suites, 647 pass, 0 fail, 0 cancelled, 0 skipped.**
`controllers/v2/register.controller.test.js` (the file the ledger names as flaky for
`submitRegister` under parallel `node --test`) ran inside this command and passed
cleanly — no re-run needed, but see below for the record.

```bash
cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js src/pages/owner/expenses src/pages/owner/cash-register
```

Result: **41 test files, 323 tests, 323 pass, 0 fail.**

Both commands were run in full, no `head`/`tail`. No failures occurred, so there was
nothing to triage against `main`/pre-existing flakes.

**Known-flake record (brief-mandated):** `register.controller.test.js`'s
`submitRegister` did not fail in the full parallel run above. Re-ran the file alone for
the record:

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Result: pass, alone (all tests in that file green). Both runs (full-suite and isolated)
are clean; the flake did not reproduce in this session.

### Step 2 — manual walk (NOT run by this implementer; per the task's hard rules — no
DB access, no `--apply`)

To be run by hand by the owner on `restrobomb_test`, Sip & Kush, id
`69a9a9afd8c7faa0e4f76bf3`. Never run this against a live store.

- [ ] 1. Run `backfill-waste-reason-v2.js` dry-run with the dev `MONGODB_URI` passed
      explicitly (the script does not support `USE_DEV_DB` and would otherwise hit
      PROD). Read `matched`/`unparsed`. Re-run with `--apply`.
- [ ] 1b. Run `backfill-legacy-reftype-v2.js` dry-run with the dev `MONGODB_URI` passed
      explicitly (same caveat — it reads `MONGODB_URI` directly and has no
      `USE_DEV_DB` support). Read `scanned`/`matched`/`missingLegacy`. Re-run with
      `--apply`.
- [ ] 2. Open **Reports → Stock report** for this month. Pick one ingredient and check
      Opening + Purchased + Produced + Adjusted − Consumed − Used in mixes − Wasted =
      Closing, and Closing equals All stock for "Today".
- [ ] 3. Log waste with a reason; the Waste tab shows it under that reason.
- [ ] 4. Submit a daily register with one line off by > 5 %; the Variance tab shows it
      as `Problem`.
- [ ] 5. Set an onion `yieldPercent` to 85; the dish using it shows a higher cost on
      Analytics → profitability.
- [ ] 6. Open the P&L for this month; `recipeCogs.theoretical` is non-null.
- [ ] 7. Receive a PO on credit; the master register and drawer list it once.

### Deferred items (brief-mandated) — cutover checklist

Not built in this slice; must be handled before or at cutover:

- **Brain Python still reads legacy**: `expected_stock.py`, `par_suggester.py` (writes
  legacy `suggestedMinimumStock`; v2 uses `suggestedPar`), `inventory_alerts.py`,
  `pulse.py`, `menu_doctor.py:87` (`Recipe.calculatedCost`).
- **Crons still read legacy**: `notificationCron.service.js:9,32` (low stock /
  expiring) and the 22:30 "register pending" WhatsApp
  (`cron.service.js:1153-1177`) — the latter **will nag v2 outlets** since it doesn't
  know a v2 register was already submitted.
- **Unguarded legacy writes**: `brain.internal.controller.js:309, 333, 357`.
- `digest.service.js:80-84` low-stock lines still read legacy `Ingredient.currentStock`.
- **Run `backfill-legacy-reftype-v2.js` at cutover for already-migrated outlets.** It
  fills `StockLogV2.legacyReferenceType` so migrated cancels and prep inputs report
  correctly (stock report buckets, P&L COGS). Dry-run first, then `--apply`, with the
  dev/prod `MONGODB_URI` passed explicitly (see Step 2 item 1b above; same pattern at
  cutover on the real outlet's DB).
  **Run it per outlet with `--restaurant=<id>`** — an unscoped run builds one `$in`
  over every migrated row's `legacyId`, which can exceed the 16 MB BSON limit on a
  large DB (it fails before writing, so a failed run is safe to repeat per outlet).
- **Stock report Consumed ₹ is raw; P&L COGS is yield-adjusted (D5)**, so the two
  differ when an ingredient's yield is below 100 %. Expected, not a bug.
- **`migrateLedger`'s `insertMany({ordered:false})` silently drops rows that fail
  validation.** Pre-existing; the new `legacyReferenceType` enum adds one more path for
  a row to fail. Opening balance absorbs the gap (the ledger sum still equals live
  stock), but check row counts (legacy vs. migrated) after any migration run.
- **R7 (analytics purchase suggestions), R9 (`inventory.csv` data export), R10
  (unified inventory payload)** → Slice 8.
- **Variant-aware dish margins (D7)** and **per-day variance valuation (D11)** are
  follow-ups, not bugs — stated as deferred in the plan's decisions table.

## Final review fix wave (2026-09-25)

Whole-branch review (range a5a3e5f..HEAD) came back "With fixes". Fixed in this wave,
each test-first (RED seen, then GREEN):

- **I1** — mixes (`kind: 'made'`) were valued ₹0 in the stock, waste and variance
  reports (every mix row is stamped `unitCost: 0`, D6) while P&L COGS and dish cost
  priced them from the recipe. Fixed in the readers: `priceWithMixFallback` in
  `ingredientCost.js` + a `rawCost` accessor on the cost book; a mix whose stamp or
  `costsAt` value is 0 falls back to its recipe raw (pre-yield) cost. Stamping is
  unchanged. Tests: `(I1)` in `stockReport.test.js`, `wasteReport.test.js`,
  `varianceReport.test.js`.
- **I2** — `findCreditPOs` built its twin set from the already-filtered v2 list, so a
  legacy PO whose v2 twin was paid or cancelled came back as owed. Twins are now looked
  up unfiltered by `legacyId`. Tests: two `(I2)` cases in `creditPOs.service.test.js`.
- **M4** — CSV guard also prefixes a leading tab / CR; a cell containing CR is quoted.
- **M5** — Stock report, Variance and Waste tabs ignore a slow earlier response that
  lands after a newer one (ignore flag in the effect cleanup; same code in all three,
  proven on `WasteTab.test.jsx (M5)`).
- **M6, M2** — cutover checklist notes above (backfill per `--restaurant=`; Consumed ₹
  raw vs COGS yield-adjusted).

Suites after the wave: server 652/652, client 326/326.

### Slice 8 follow-ups from final review (parked)

- **M1** P&L prices migrated unstamped rows at today's cost book; the stock report uses
  `costsAt(end)`.
- **M3** Reports date presets use the browser's calendar date, not the outlet's
  business day / timezone.
- **M7** Variance ₹ is valued at UTC midnight of `to + 1`, not the business-day end.
- **M8** A mix with both its own cost and a recipe: COGS uses the stamped own cost, the
  cost book prefers the recipe.
- I1's fallback uses today's recipe cost, not the cost at the report date.

## Final-review rulings (verbatim from the SDD ledger)

- Final: Ruling: final review range = slice start a5a3e5f..HEAD, not merge-base main — branch carries unmerged slices 3–6 already reviewed in their own runs. — cost if wrong: cross-slice interactions only seen via the reviewer reading surrounding code.
- Final: review (opus) → With fixes: I1 mixes (kind 'made') valued ₹0 in stock/waste/variance reports while P&L + dish cost price them from recipe; I2 creditPOs twinned set built from filtered v2 → paid/cancelled twin resurrects legacy PO as owed. 8 minors, all deferred minors triaged "fine to leave".
- Final: Ruling: I1 — fix in the readers, not produceStock: in stock/waste/variance reports a mix (kind 'made') whose row stamp or costsAt value is 0/unpriced falls back to the cost book's raw (pre-yield) per-unit cost. — keeps the one write path untouched and matches COGS's stamped-0 rule; changing produceStock stamps is a bigger ledger change for Slice 8. — cost if wrong: mix values use today's recipe cost, not the cost at the report date.
- Final: Ruling: I2 — build twinned from an unfiltered PurchaseOrderV2 lookup by legacyId $in legacy ids; add paid-twin + cancelled-twin tests. — cost if wrong: none.
- Final: Ruling: fix wave also takes cheap minors M4 (CSV guard adds leading \t/\r and quotes \r), M5 (ignore-stale-response flag in the three tabs), M6 doc (cutover checklist: run backfill-legacy-reftype-v2 per --restaurant), M2 doc (handoff note: Stock report Consumed ₹ is raw, P&L COGS yield-adjusted). Parked: M1 migrated-row pricing P&L vs costsAt(end); M3 presets use browser date not outlet business day; M7 variance valued at UTC midnight; M8 mix with own cost + recipe — all → Slice 8 list in handoff. — cost if wrong: small report disagreements owners may notice before Slice 8.
- Final: BASE 36729ff
- Final: fix wave (commits 36729ff..767fb7c) re-review clean — 6/6 addressed, no new breakage; controller-run suites server 652/652, client 326/326
