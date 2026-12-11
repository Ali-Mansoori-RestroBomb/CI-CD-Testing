# Slice 7 (Reports): what legacy reports a v2 outlet loses or gets wrong

**Date:** 2026-09-24. This was a read-only survey of `feat/inventory-redesign` with `origin/main` merged in. It is the input for writing the Slice 7 plan.

Items marked **UNVERIFIED** were found by reading files, not by grepping for callers. Grep them before planning.

## The headline

Every legacy report reads the legacy collections: `ingredients`, `stocklogs`, `recipes.calculatedCost` and `dailystocks`. On a v2 outlet those collections stop moving, so each report below either **freezes** or **quietly shrinks**. Nothing errors. Nothing checks `flags.inventoryV2` on a GET.

## Must have a v2 equivalent before any outlet cuts over

| # | Surface | Where | Legacy computation | v2 status |
|---|---|---|---|---|
| R1 | **Stock report** (Purchased · Consumed · Wasted · Adjusted · Produced, opening/closing, CSV) | `GET /inventory/stock-report` → `inventory.controller.js:905 stockReport`; UI `client/src/pages/owner/inventory/InventoryReports.jsx:182`, CSV at `:204` | closing = currentStock − Σlogs since end; opening = closing − (in − out) | **None.** `App.jsx:283` renders the same legacy page on the v2 branch |
| R2 | **Variance, theoretical vs actual, with 3/5 % bands** | none today (the new requirement, parent spec §4.1) | — | `services/v2/variance.js` exists (`computeVariance`, `bandFor`, AMBER_AT = 3, RED_AT = 5). The register already stores per-day entries in `dailystocks_v2` |
| R3 | **Value on shelf** | `GET /inventory/dashboard` → `:1207 stockDashboard` (Σ currentStock × costPerUnit) | — | Already exists as `listStock().summary.valueOnShelf`. Reports needs a *dated* value, using `costHistory` |
| R4 | **Food cost / P&L theoretical COGS** | `pnl.service.js:88 computeRecipeCogs`, `:112 buildPnlPeriod`; CSV `pnlReport.controller.js:188`, PDF `:211`; group P&L through `groupFinance.controller.js` | Σ \|consumption qty\| × costPerUnit from **legacy** stocklogs | **Silently shrinks on v2**, because consumption now goes to `stocklogs_v2` |
| R5 | **Dish cost / margin** (profitability, menu matrix, Menu Doctor, digest top-dish margins, giveaway `costValue`) | `analytics.controller.js:561, :625`; `utils/internalPunch.js:7-24`; `digest.service.js:69-84`; Brain `menu_doctor.py:87` | stored `Recipe.calculatedCost`, **no ingredient yield %** | **None.** Needs v2 recipe cost with `yieldPercent`, the parent spec's gap #4 |

## Should follow, or be deliberately retired

| # | Surface | Where | Note |
|---|---|---|---|
| R6 | Waste log list and filter by reason | `GET /inventory/waste` → `:777` (WasteLog) | v2 writes no WasteLog. The reason is only the **note prefix** `"reason — note"` on a `waste` ledger row. Reports needs a structured reason (see gotcha 3) |
| R7 | Purchase suggestions (analytics) | `analytics.controller.js:698` | Superseded by Slice 6 `buildSuggestions`. Retire it in Slice 8 |
| R8 | Credit POs on the master register and the shift drawer | `masterRegister.service.js:61,83`, `shift.controller.js:296,323` | They read legacy `PurchaseOrder`. After Slice 6 they must also read `purchaseorders_v2` |
| R9 | Data export `inventory.csv` | `dataExport.controller.js:66` | A dump of the legacy StockLog |
| R10 | Unified inventory payload | `unifiedInventory.controller.js:56` | Its header already says "SLICE 3 MUST MOVE THIS". This is a Slice 8 deletion |

## Brain and crons still on legacy (not reports, but they send numbers)

- `expected_stock.py`, `par_suggester.py` (it **writes** the legacy `suggestedMinimumStock`; v2 uses `suggestedPar`), `inventory_alerts.py`, `pulse.py`.
- `notificationCron.service.js:9,32` (low stock, expiring), `cron.service.js:1153-1177`. The 22:30 "register pending" WhatsApp reads **legacy** DailyStock, so it **will nag v2 outlets**. Fix this at cutover.
- Unguarded legacy writes: `brain.internal.controller.js:309, 333, 357` (addIngredientStock, logIngredientWaste, createIngredient). This is a correctness issue for v2 outlets and belongs to the cutover checklist.

## Data gotchas for a v2 stock report

1. **Prep inputs are typed differently.** v2 Produce writes inputs as `type: 'consumption', referenceType: 'preparation'`, where legacy wrote negative `production`. Split them by `referenceType`, or "Consumed" will include what went into mixes.
2. **Opening balances look like purchases.** Migration writes `type: 'purchase', referenceType: 'opening_balance'`. Exclude them from Purchased, or day one shows the whole shelf as bought. Slice 1 also wrote **negative** reconciliations as `adjustment`.
3. **The waste reason is text.** Decide in the Slice 7 plan whether to add a structured field or parse the prefix. The prefix is fragile.
4. **Corrections are not sales.** `reconcile` rows are edits to already-punched orders. Show them separately from `order`.
5. **Voided expenses** (Slice 6 D7) are negative `purchase` rows with `referenceType: 'expense_void'`. They correctly net Purchased down.
6. **PO receipts** are `purchase` rows with `referenceType: 'purchase_order'` and `referenceId = purchaseorders_v2._id`. Spend per supplier joins through the PO.

## Reusable v2 pieces

`stocklogs_v2` indexes `{restaurantId, createdAt}` and `{restaurantId, ingredientId, createdAt}`; `verifyLedgerInvariant`; `costHistory[]` (capped at 50: **too short for a year of a daily-priced item**, so plan for it); `yieldPercent`; `variance.js`; `register.controller.js:57 movementSince`; `utils/recipeCost.js:12 computeRecipeCost` (pure; needs v2 lines × cost ÷ yield%); `services/v2/usage.js` (Slice 6).

## Open questions for the Slice 7 plan

1. Does P&L theoretical COGS (R4) switch to v2 by flag in Slice 7, or wait for Retire? Recommendation: Slice 7. It is silently wrong from the moment of cutover.
2. Is `costHistory`'s cap of 50 enough for dated valuation, or does cost-at-time need its own collection?
3. Is the waste reason structured or parsed?
4. Does Reports fold into Stock as a date-range toggle? Parent spec §11 says no for now, and to revisit after Slice 6.
