# Recipe Units + Per-Item Margin Fix — Design Spec

**Date:** 2026-06-29 · `[server + client]` Two related inventory improvements: **(A)** fix per-item margin showing ₹0 (stale `calculatedCost`) by recomputing recipe/preparation cost live, and **(B)** let recipe/preparation quantities be entered in natural sub-units (g for kg, ml for litre, piece for piece) via a stored entry-unit + conversion at every consumption point.

---

## Why / Problem
Two issues found via code audit + the K-Town prod DB:
1. **Margin shows ₹0 / 100% for every recipe.** `Recipe.calculatedCost` (and `Preparation.calculatedCost`) is computed only at create/update and **stored**; `listRecipes` returns that stale value. K-Town's recipes were seeded before/without ingredient costs → frozen at 0. A live join shows real costs (e.g. Hatke-Jatke ₹43.7 / 78%). Cost also goes stale whenever an ingredient price changes.
2. **No unit conversion exists.** Recipe quantity is a dimensionless number in the ingredient's base unit, so a kg ingredient forces `0.022` for 22 g — error-prone (it produced near-zero momo costs). The recipe line already has a `unit` field but it is **display-only**, never used in math. Deduction, max-servable, and cost all assume same-unit.

## Goals
- **(A)** Recipes/Preparations show **correct, current** cost + margin (recompute live).
- **(B)** Enter recipe/preparation amounts in **g / ml / piece** (auto-defaulted, with a per-line unit toggle), stored as an entry unit and **converted to the ingredient's base unit at deduction, max-servable, and cost**.
- **Zero breakage** for existing base-unit recipes (no data migration).

## Non-Goals
- No change to the **Packaging** system (`PackagingRule`) — dips are now recipe lines; plate/tissue stay as packaging rules (mostly pieces). The conversion util is written so packaging *could* adopt it later, but packaging UI/flow is untouched.
- No margin on the **Menu page** (Recipes tab only, per decision).
- No rework of modifier/preparation-cost-into-recipe-cost (dips are recipe lines now, so dish cost already includes them).
- No change to purchase-pack (`purchase.stockPerUnit`) receiving logic.

---

## Part A — Live cost/margin (ships first, independent of B)

**Server:**
- `inventory.controller.js` `listRecipes` (~235) and `listPreparations`: after populating `ingredients.ingredientId` (`name unit costPerUnit`), **recompute** `calculatedCost = Σ(line.quantity_in_base × ingredient.costPerUnit) / yield` per recipe and return it on each doc (overriding the stale stored value). Optionally also write the refreshed value + `lastCostCalculatedAt` back (best-effort, non-blocking) so other readers (analytics/digest) improve over time.
- Extract the cost math into a small shared helper `computeRecipeCost(lines, ingredientCostById, yield)` so create/update, list, and the live recompute all use **one** formula (DRY — today the formula is duplicated in `upsertRecipe`).
- In Part A (before B lands), `line.quantity_in_base === line.quantity` (existing lines are already base-unit), so this is a pure stale-value fix with no conversion. The helper takes an optional `toBase` so Part B drops in cleanly.

**Client:** none required — `RecipesMixes.jsx` already reads `r.calculatedCost`; it just becomes correct. (A "no recipe" / "missing ingredient cost" hint on cards is a nice-to-have, optional.)

---

## Part B — Unit entry + conversion

### B1. Conversion util (shared, server + client)
`unitConvert` (server `server/src/utils/unitConvert.js` + an identical client copy, mirroring the zone-price helper pattern; a parity test keeps them byte-equivalent):
- A registry of **measure families** keyed by canonical base, each with sub-units + factor-to-base:
  - weight: base `kg` → `{ g: 0.001 }` (and accept `kgs`, `gram(s)` aliases)
  - volume: base `litre` (aliases `l`, `liter`, `ltr`) → `{ ml: 0.001 }`
  - count: base `piece` (aliases `pieces`, `pcs`, `pc`) → `{ piece: 1 }`
- `toBaseQuantity(quantity, entryUnit, baseUnit)`:
  - Normalize both unit strings (lowercase/trim/alias).
  - If `entryUnit` is empty, or normalizes to the same canonical unit as `baseUnit` → return `quantity` (factor 1).
  - If `entryUnit` is a known sub-unit of `baseUnit`'s family → `quantity × factor`.
  - Otherwise (unknown / cross-family mismatch) → return `quantity` unchanged **and the caller logs a soft warning** (never throws — safety first; an unrecognized unit must not break deduction).
- `subUnitFor(baseUnit)` → the default entry sub-unit for a base (kg→g, litre→ml, piece→piece, else the base itself), used by the editor to auto-default.
- `entryUnitOptions(baseUnit)` → the toggle choices (e.g. `['g','kg']`, `['ml','litre']`, `['piece']`).

### B2. Storage (no migration)
- Recipe/Preparation line stays `{ ingredientId, quantity, unit }`; `unit` becomes the **authoritative entry unit** (the unit `quantity` is expressed in).
- **Existing data**: lines today carry `unit` = the ingredient's base unit (e.g. `kg`) or empty → both resolve to factor 1 → identical behavior. No migration needed.
- New/edited lines store the chosen entry unit (e.g. `g`).

### B3. Editors (`RecipesMixes.jsx` — recipe drawer + preparation drawer)
- Each ingredient line: the existing quantity input **plus a unit toggle** showing `entryUnitOptions(ingredient.unit)`; the toggle **defaults to `subUnitFor(ingredient.unit)`** for a new line, or the line's saved `unit` when editing.
- The ingredient label keeps showing the base unit (e.g. "Cheddar Cheese (kg)") so context is clear; the toggle controls what you *type*.
- On save, send `{ ingredientId, quantity: Number, unit: <entryUnit> }`.
- The card view (and any "X kg" display) renders `quantity + unit` as entered (so you see "22 g", not "0.022 kg").

### B4. Convert at consumption (the load-bearing change)
Everywhere recipe/preparation `quantity` is consumed, convert to base first via `toBaseQuantity(line.quantity, line.unit, ingredient.unit)`:
- **Stock deduction** — `inventory.service.js` `deductRecipeStock` (`deduction = (toBase(line) × orderQty) / yield`) and the modifier-preparation branch.
- **Max-servable / availability** — `stockMutator.service.js` `recomputeAvailability` (`floor(currentStock / toBase(line))`).
- **Cost** — `computeRecipeCost` helper (Part A) takes the `toBase`'d quantity × `costPerUnit`.
- **Production recipe** (`productionRecipe.components`) — same treatment if/when those gain units; for v1 they keep base-unit (components have no `unit` field today) — out of scope, noted.

### B5. Cost correctness
`costPerUnit` is per the ingredient's **base unit** (₹/kg). After conversion, `cost = toBase(quantity) × costPerUnit`, so "22 g of a ₹400/kg cheese" = `0.022 × 400 = ₹8.8`. Correct by construction.

---

## Data flow (B, end to end)
Owner enters "Cheese 22 g" → saved line `{ ingredientId, quantity: 22, unit: 'g' }` → on order, `deductRecipeStock` does `toBase(22,'g','kg')=0.022` kg deducted → `recomputeAvailability` uses 0.022 for max-servable → `computeRecipeCost` uses 0.022 × ₹/kg for the dish cost/margin.

## Error handling / edge cases
- Unknown or cross-family entry unit → factor 1 + soft log (never throw; deduction/availability must not break).
- Missing ingredient `costPerUnit` → that line contributes ₹0 to cost (margin still computes; optionally flag on the card).
- `yield` 0/empty → treat as 1 (existing behavior).
- A made/sauce ingredient used as a recipe line converts by its own base unit like any ingredient.

## Testing
- **Util:** `toBaseQuantity` — g→kg, ml→litre, piece→piece, aliases, same-unit, empty unit, unknown unit (factor 1 + no throw); `subUnitFor`/`entryUnitOptions`. Parity test: server util ≡ client util.
- **Part A:** `listRecipes`/`listPreparations` recompute live — a recipe whose stored `calculatedCost` is 0 but whose ingredients have costs returns a non-zero cost; cost reflects current `costPerUnit`; `computeRecipeCost` helper unit-tested.
- **Part B consumption:** `deductRecipeStock` deducts the base-converted amount (22 g line → 0.022 kg); `recomputeAvailability` max-servable uses converted qty; cost uses converted qty. Back-compat: a legacy line with `unit:'kg'` (or empty) deducts/costs exactly as before.
- **Editor:** new kg line defaults the toggle to g; saving sends `unit:'g'`; editing preserves the saved unit; card shows "22 g".
- **No-regression:** existing inventory/recipe/availability tests stay green.

## Build slices
1. **Margin fix (A)** — `computeRecipeCost` helper + live recompute in `listRecipes`/`listPreparations` (+ optional write-back). Immediate value.
2. **Conversion util (B1)** — `unitConvert` server + client + parity test.
3. **Wire conversion into consumption (B4/B5)** — deduction, max-servable, cost helper all call `toBaseQuantity`. (Server-only; legacy data unaffected.)
4. **Editors (B2/B3)** — recipe + preparation line unit toggle + auto sub-unit + card display.
5. **Verify** — util/consumption/editor tests + no-regression sweep.

## Constraints
- ES modules server; React/Vite/Tailwind client; no emoji (inline SVG). Server tests via in-memory Mongo; client vitest node 22 x64; `npm run build` clean. `currentStock` mutations only via `stockMutator.service.js`. No data migration; legacy base-unit lines must behave identically. The conversion util never throws (soft-fallback to factor 1).
