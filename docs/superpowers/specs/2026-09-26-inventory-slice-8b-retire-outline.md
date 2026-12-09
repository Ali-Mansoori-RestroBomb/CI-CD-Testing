# Inventory v2 — Slice 8b (Retire legacy) — outline

Status: **outline only, not a plan.** Write the plan when the preconditions below hold.
Parent spec: `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` §7 (cutover order,
issue #60). Predecessor: Slice 8a (`docs/superpowers/handoffs/inventory-redesign-ledgers/slice-8a-cutover-readiness--progress.md`).

## Goal

Delete the legacy inventory code, schemas and flags once no outlet reads them, and give the v2
collections their plain names. After 8b there is one inventory, no flag, no branch.

## Preconditions (all must hold before the plan is written)

1. Every outlet has `flags.inventoryV2: true` (query: `Restaurant.countDocuments({ 'flags.inventoryV2': { $ne: true } }) === 0`, including inactive/trial outlets — decide per outlet whether to cut over or archive).
2. **A week clean** on the last outlet to cut over: no legacy-write 409s in logs, no v2 ledger-invariant alarms, no owner-reported number mismatches.
3. Fresh backups of the legacy and `_v2` collections (`ingredients`, `stocklogs`, `recipes`, `dailystocks`, `purchaseorders`, `preparations`, `packagingrules` and their `_v2` twins), restore tested once.
4. Brain and server deployed together from the same commit for the whole of 8b.

## Deletions (in this order)

1. **Legacy branches added in 8a** — every `isInventoryV2` / `refuseIfInventoryV2` branch in Node
   and every `inventory_source` / `is_inventory_v2` branch in Python collapses to its v2 side.
2. **Legacy controllers/routes/services** — `unifiedInventory.controller.js`, the legacy handlers
   in `inventory.controller.js`, `dailyStock.controller.js` (register parts), `packagingRule.controller.js`,
   `stockMutator.service.js` legacy path, `inventory.service.js` / `packaging.service.js` legacy
   deduction (`v2/stockRouter.js` becomes a direct call), orphan-recipe cleanup cron, legacy
   `acceptSuggestedPar` endpoints; their routes and tests.
3. **Legacy client screens** — `InventoryPage`, `DailyStockTab`, `UnifiedInventoryPage`, the
   Direction-D legacy screens, `/inventory/take|restock|waste` routes and their redirects,
   `InventoryV2Gate`'s legacy fallthrough.
4. **Legacy models** — `Ingredient`, `Recipe`, `StockLog`, `DailyStock`, `PurchaseOrder`,
   `Preparation`, `PackagingRule` (`server/src/models/*.js`), after a grep proves no importer
   remains (scripts included — port or retire the onboarding/seed scripts first).
5. **Python** — `src/orchestrator/inventory_source.py` and the legacy field map.
6. **Flags** — `unifiedInventory`, `unifiedInventoryPage`, `inventoryHome`, then
   **`inventoryV2` itself last** (after the rename below ships and settles).

## Collection rename `*_v2 → *`

- One script, **dry-run by default**, `--apply` to act: for each pair, rename legacy `X` →
  `X_legacy_<date>` then `X_v2` → `X` (`renameCollection`, same DB), and repoint every model's
  `collection:` option and Python's collection names in the same deploy.
- Run in **closed hours**; server and Brain stopped or in maintenance for the rename window.
- **Reversible**: the reverse script renames back (`X` → `X_v2`, `X_legacy_<date>` → `X`) and
  the previous deploy is kept ready. Drop `X_legacy_*` only after the week-clean window again.
- Check indexes survive the rename and counts match before/after.

## Follow-ups (not deletions, may ride in 8b or after)

- **`suggestedPar` UI** on v2 (S13) — show and accept the Brain's nightly suggestion in All stock.
- **Connect ingest to v2** — `services/connect/ingest.service.js` still writes legacy `StockLog`;
  port to `applyStockChange` (with rollback by `importId`) before legacy `StockLog` is deleted.
- **Variant-aware dish margins** (D7).
- **Per-day variance valuation** (D11).
- Deferred minors flagged "FINAL REVIEW SHOULD FIX" in the 8a note (e.g. `advice_ledger.py:48`)
  if not already fixed by the 8a final review.
