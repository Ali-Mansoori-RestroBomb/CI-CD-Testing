# Recipe Units + Margin + Deduction Correctness — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix per-item margins (recompute cost live), let recipe/preparation amounts be entered in g/ml/piece (convert to base everywhere), make deduction variant-aware (dimsum 4pc vs 6pc), and let beverage/"pc" items deduct directly from stock with no recipe.

**Architecture:** Three small pure helpers do the heavy lifting and are shared by every consumption point: `computeRecipeCost` (cost), `unitConvert.toBaseQuantity` (kg↔g, litre↔ml, piece), and `resolveLineQuantity` (pick the ordered variant's quantity, base as fallback). Recipe/preparation lines gain optional `variantQuantities`; `MenuItem` gains an optional `stockLink`. The order-stock deduction, max-servable, and cost calc all run `resolveLineQuantity` → `toBaseQuantity`. Existing single-quantity, base-unit, no-link data behaves identically — no migration.

**Tech Stack:** Node ESM + Express + Mongoose (server); React + Vite + Tailwind (client). Spec: `docs/superpowers/specs/2026-06-29-recipe-units-and-margin-design.md`.

## Global Constraints
- **No data migration**; legacy single-quantity base-unit lines and no-recipe/no-link items behave exactly as today.
- The conversion util **never throws** — unknown/cross-family/empty unit → factor 1 (+ soft `console.warn`). A bad unit must never break deduction/availability.
- `currentStock` mutations only via `stockMutator.service.js`. NO emoji (inline SVG). ES modules server-side.
- Server tests: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`. Client tests: `cd client && npx vitest run <path>` under **node 22 x64**; each client task ends `npm run build`.
- `costPerUnit` is per the ingredient's **base unit** (₹/kg). The recipe/prep line `unit` is the **entry unit** (authoritative). Variant match: `variantKey` first, then `variantLabel` (case-insensitive), then base. Don't commit `sdd/`/`.superpowers/`.

## File Structure
**Create:** `server/src/utils/recipeCost.js` (`computeRecipeCost`), `server/src/utils/unitConvert.js` + `client/src/utils/unitConvert.js` (mirror) + `customer-pwa/src/utils/unitConvert.js` is **not** needed (PWA doesn't edit recipes), `server/src/utils/resolveLineQuantity.js`. **Modify:** `server/src/controllers/inventory.controller.js` (use helpers + live recompute), `server/src/services/inventory.service.js` (variant + stockLink deduction), `server/src/services/stockMutator.service.js` (`computeMaxServable` convert+resolve), `server/src/models/Recipe.js` + `Preparation.js` (`variantQuantities`), `server/src/models/MenuItem.js` (`stockLink`), `client/src/pages/owner/inventory/RecipesMixes.jsx` (unit toggle + per-variant + stockLink picker).

---

### Task 1: `computeRecipeCost` helper + live cost recompute (Part A)

**Files:** Create `server/src/utils/recipeCost.js`, `server/src/utils/__tests__`→ test `server/src/utils/recipeCost.test.js`; Modify `server/src/controllers/inventory.controller.js` (`listRecipes` ~235, `listPreparations`, and replace the 4 duplicated cost loops).
**Interfaces — Produces:** `computeRecipeCost(lines, costByIngredientId, yield, { resolveQty } = {})` → Number (per-portion cost). `lines` = `[{ ingredientId, quantity, unit?, variantQuantities? }]`; `costByIngredientId` = `{ [id]: costPerUnit }`. `resolveQty(line)` optional → the base-unit quantity for that line (Tasks 3 injects conversion+variant; Task 1 default = `line.quantity`).

- [ ] **Step 1: Write the failing test** (`recipeCost.test.js`, node:test):
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeRecipeCost } from './recipeCost.js';

test('computeRecipeCost sums qty×cost / yield', () => {
  const lines = [{ ingredientId: 'a', quantity: 2 }, { ingredientId: 'b', quantity: 0.5 }];
  const cost = { a: 10, b: 40 }; // ₹/unit
  assert.equal(computeRecipeCost(lines, cost, 1), 2*10 + 0.5*40); // 40
  assert.equal(computeRecipeCost(lines, cost, 2), (2*10 + 0.5*40)/2); // 20
});
test('missing cost → line contributes 0; empty yield → 1', () => {
  assert.equal(computeRecipeCost([{ ingredientId: 'x', quantity: 3 }], {}, 0), 0);
});
test('uses resolveQty override when provided', () => {
  const cost = { a: 400 };
  const c = computeRecipeCost([{ ingredientId: 'a', quantity: 22, unit: 'g' }], cost, 1, { resolveQty: () => 0.022 });
  assert.equal(c, 0.022 * 400); // 8.8
});
```
- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/recipeCost.test.js` → FAIL.
- [ ] **Step 3: Implement** `recipeCost.js`:
```js
export function computeRecipeCost(lines = [], costByIngredientId = {}, yieldVal = 1, { resolveQty } = {}) {
  const y = Number(yieldVal) || 1;
  let total = 0;
  for (const line of lines) {
    const qty = resolveQty ? Number(resolveQty(line)) || 0 : Number(line.quantity) || 0;
    const cost = Number(costByIngredientId[String(line.ingredientId)]) || 0;
    total += qty * cost;
  }
  return total / y;
}
```
- [ ] **Step 4:** In `inventory.controller.js`: replace each duplicated cost loop (the 4 sites) with `computeRecipeCost(...)`. In `listRecipes` (~235) and `listPreparations`, after `.populate('ingredients.ingredientId','name unit costPerUnit').lean()`, build `costById` from the populated ingredients and set `doc.calculatedCost = computeRecipeCost(doc.ingredients.map(l => ({ ingredientId: l.ingredientId?._id ?? l.ingredientId, quantity: l.quantity })), costById, doc.yield)` for each returned doc (override the stale stored value). (Leave the create/update write-back as-is but route it through the helper too.)
- [ ] **Step 5: Run** the recipeCost test + the existing inventory controller tests → PASS. Add a controller test: a recipe with stored `calculatedCost:0` but ingredients with `costPerUnit` returns a non-zero cost from `listRecipes`.
- [ ] **Step 6: Commit** — `fix(inventory): recompute recipe/preparation cost live (margin ₹0 fix)`

---

### Task 2: `unitConvert` util (server + client) (Part B1)

**Files:** Create `server/src/utils/unitConvert.js`, `client/src/utils/unitConvert.js` (identical), test `server/src/utils/unitConvert.test.js` + `client/src/utils/__tests__/unitConvert.test.js` + a parity check.
**Interfaces — Produces:** `toBaseQuantity(quantity, entryUnit, baseUnit)` → Number; `subUnitFor(baseUnit)` → string; `entryUnitOptions(baseUnit)` → string[]; `normalizeUnit(u)` → canonical string.

- [ ] **Step 1: Write the failing test** (both copies):
```js
// g→kg, ml→litre, piece, aliases, same-unit, empty, unknown
assert.equal(toBaseQuantity(22, 'g', 'kg'), 0.022);
assert.equal(toBaseQuantity(500, 'ml', 'litre'), 0.5);
assert.equal(toBaseQuantity(6, 'piece', 'piece'), 6);
assert.equal(toBaseQuantity(2, 'kg', 'kg'), 2);      // same unit
assert.equal(toBaseQuantity(2, '', 'kg'), 2);        // empty entry → factor 1
assert.equal(toBaseQuantity(2, 'scoop', 'kg'), 2);   // unknown → factor 1 (no throw)
assert.equal(subUnitFor('kg'), 'g');
assert.equal(subUnitFor('litre'), 'ml');
assert.deepEqual(entryUnitOptions('kg'), ['g', 'kg']);
```
- [ ] **Step 2: Run** both → FAIL.
- [ ] **Step 3: Implement** `unitConvert.js` (identical in both locations):
```js
// Measure families: canonical base + sub-units with factor-to-base.
const FAMILIES = [
  { base: 'kg',    aliases: ['kg','kgs','kilogram','kilograms'], sub: { g: 0.001, gram: 0.001, grams: 0.001, gm: 0.001 } },
  { base: 'litre', aliases: ['litre','litres','l','ltr','liter','liters'], sub: { ml: 0.001, millilitre: 0.001, milliliter: 0.001 } },
  { base: 'piece', aliases: ['piece','pieces','pcs','pc','nos','no'], sub: { piece: 1, pcs: 1, pc: 1 } },
];
export function normalizeUnit(u) {
  const s = String(u || '').trim().toLowerCase();
  for (const f of FAMILIES) { if (f.aliases.includes(s)) return f.base; if (s in f.sub) return s; }
  return s;
}
function familyOf(baseUnit) {
  const n = normalizeUnit(baseUnit);
  return FAMILIES.find((f) => f.base === n) || null;
}
export function toBaseQuantity(quantity, entryUnit, baseUnit) {
  const q = Number(quantity) || 0;
  const fam = familyOf(baseUnit);
  const en = String(entryUnit || '').trim().toLowerCase();
  if (!fam || !en) return q;                       // no family / no entry unit → as-is
  if (en === fam.base || fam.aliases.includes(en)) return q; // entry == base
  if (en in fam.sub) return q * fam.sub[en];       // known sub-unit
  try { console.warn(`[unitConvert] unknown unit "${entryUnit}" for base "${baseUnit}" — using factor 1`); } catch {}
  return q;                                         // unknown → factor 1, never throw
}
export function subUnitFor(baseUnit) {
  const fam = familyOf(baseUnit);
  if (!fam) return normalizeUnit(baseUnit) || String(baseUnit || '');
  if (fam.base === 'piece') return 'piece';
  return Object.keys(fam.sub)[0]; // g for kg, ml for litre
}
export function entryUnitOptions(baseUnit) {
  const fam = familyOf(baseUnit);
  if (!fam) return [normalizeUnit(baseUnit) || String(baseUnit || '')];
  if (fam.base === 'piece') return ['piece'];
  return [subUnitFor(baseUnit), fam.base]; // ['g','kg'] / ['ml','litre']
}
```
- [ ] **Step 4: Run** both → PASS. **Step 5:** parity — a test asserts the two files are byte-identical (read both, `assert.equal(serverSrc, clientSrc)`), AND `cd client && npm run build`.
- [ ] **Step 6: Commit** — `feat(inventory): unit conversion util (kg/g, litre/ml, piece)`

---

### Task 3: `resolveLineQuantity` + model `variantQuantities` + wire COST (Part C, cost path)

**Files:** Create `server/src/utils/resolveLineQuantity.js`, test it; Modify `server/src/models/Recipe.js` + `Preparation.js` (add `variantQuantities`), `inventory.controller.js` (cost recompute uses resolve+toBase via the `resolveQty` hook).
**Interfaces — Consumes:** Task 2 `toBaseQuantity`. **Produces:** `resolveLineQuantity(line, orderVariant)` → the line's quantity (in its entry unit) for that variant: `{ variantKey?, variantLabel? }`.

- [ ] **Step 1: Write the failing test** (`resolveLineQuantity.test.js`):
```js
const line = { ingredientId:'a', quantity:6, unit:'piece', variantQuantities:[{variantKey:'4pc',quantity:4},{variantKey:'6pc',quantity:6}] };
assert.equal(resolveLineQuantity(line, { variantKey:'4pc' }), 4);
assert.equal(resolveLineQuantity(line, { variantKey:'6pc' }), 6);
assert.equal(resolveLineQuantity(line, { variantKey:'8pc' }), 6);   // no match → base
assert.equal(resolveLineQuantity(line, {}), 6);                      // no variant → base
// label fallback, case-insensitive
const l2 = { quantity:2, variantQuantities:[{ variantLabel:'Large', quantity:3 }] };
assert.equal(resolveLineQuantity(l2, { variantLabel:'large' }), 3);
// no variantQuantities → base
assert.equal(resolveLineQuantity({ quantity:5 }, { variantKey:'x' }), 5);
```
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `resolveLineQuantity.js`:
```js
export function resolveLineQuantity(line, orderVariant = {}) {
  const vq = line?.variantQuantities;
  if (Array.isArray(vq) && vq.length) {
    const key = orderVariant?.variantKey;
    const label = String(orderVariant?.variantLabel || '').trim().toLowerCase();
    let hit = key ? vq.find((v) => v.variantKey === key) : null;
    if (!hit && label) hit = vq.find((v) => String(v.variantLabel || '').trim().toLowerCase() === label);
    if (hit && hit.quantity != null) return Number(hit.quantity) || 0;
  }
  return Number(line?.quantity) || 0;
}
```
- [ ] **Step 4:** Add to `Recipe.js` + `Preparation.js` ingredient subschema: `variantQuantities: { type: [{ _id: false, variantKey: String, variantLabel: String, quantity: Number }], default: undefined }`. Update `inventory.controller.js` create/update to persist `variantQuantities` from the request body.
- [ ] **Step 5:** Cost recompute (Task 1's `listRecipes`/`listPreparations`) — pass `resolveQty: (l) => toBaseQuantity(resolveLineQuantity(l, /* base variant */ {}), l.unit, l.ingredientId?.unit)`. (Cards show base-variant cost — per the spec.) Import `toBaseQuantity` + `resolveLineQuantity`.
- [ ] **Step 6: Run** the resolve test + model test (a recipe persists `variantQuantities`) + the cost test (a g-unit line costs by 0.001×) → PASS.
- [ ] **Step 7: Commit** — `feat(inventory): per-variant recipe quantities + resolve helper, cost uses convert`

---

### Task 4: Wire conversion + variant into DEDUCTION + MAX-SERVABLE (Part B4 + C)

**Files:** Modify `server/src/services/inventory.service.js` (`deductRecipeStock` + the preparation branch), `server/src/services/stockMutator.service.js` (`computeMaxServable`).
**Interfaces — Consumes:** `toBaseQuantity` (T2), `resolveLineQuantity` (T3).

- [ ] **Step 1: Write the failing test** (`server/src/services/recipeDeduction.test.js`, in-memory Mongo): seed an ingredient "Momo" (unit `piece`, stock 100) + a recipe for a dimsum menu item with line `{ ingredientId, quantity:6, unit:'piece', variantQuantities:[{variantKey:'4pc',quantity:4},{variantKey:'6pc',quantity:6}] }`. Call `deductRecipeStock([{ menuItemId, quantity:1, variantKey:'4pc' }], rid, {})` → Momo stock 96 (deducted 4). Then `'6pc'` → deducts 6. Then a cheese line `{quantity:22, unit:'g'}` on a kg ingredient (stock 5 kg) deducts 0.022 kg. Back-compat: a line with no `unit`/`variantQuantities` deducts its raw quantity for any variant.
- [ ] **Step 2: Run** → FAIL (deduction ignores variant/unit today).
- [ ] **Step 3: Implement** — in `deductRecipeStock`, for each recipe line: `const baseQty = toBaseQuantity(resolveLineQuantity(ri, { variantKey: orderItem.variantKey, variantLabel: orderItem.variantLabel }), ri.unit, <ingredient.unit>); const deduction = (baseQty * qty) / yieldVal;`. (Fetch ingredient units: the deduction already loads ingredients via the mutator; pass an `ingredientUnitById` map — load `unit` alongside in the recipe-ingredient fetch, or fetch ingredient docs once.) Same in the preparation branch. In `computeMaxServable(ingredients, ingMap, orderVariant)`: `const perUnit = toBaseQuantity(resolveLineQuantity(ri, orderVariant), ri.unit, ingMap[id]?.unit); capacity = floor(currentStock / perUnit)`. For max-servable, `recomputeAvailability` should compute per variant where `variantQuantities` exist and treat the item available if ANY variant is servable (else the single base computation). Keep `perUnit<=0` guard (skip / treat as unlimited like today).
- [ ] **Step 4: Run** the deduction test + existing inventory/availability tests → PASS.
- [ ] **Step 5: Commit** — `feat(inventory): variant + unit aware stock deduction and max-servable`

---

### Task 5: Direct-deduct items — `MenuItem.stockLink` (Part D)

**Files:** Modify `server/src/models/MenuItem.js` (add `stockLink`), `server/src/services/inventory.service.js` (`deductRecipeStock` processes `stockLink`), `server/src/services/stockMutator.service.js` (max-servable for stockLink items), `inventory.controller.js` (cost includes stockLink) — and a route/controller to set `stockLink` (reuse the menu-item update or an inventory endpoint).
**Interfaces — Consumes:** T2/T3 helpers.

- [ ] **Step 1: Write the failing test** (extend `recipeDeduction.test.js`): a menu item with `stockLink: { ingredientId, quantityPerSale: 1 }` (a Coke, ingredient stock 50) and NO recipe → `deductRecipeStock([{ menuItemId, quantity: 3 }], rid)` deducts 3 → stock 47. With `variantQuantities` on the stockLink (e.g. a 500ml vs 1L) → deducts the variant's qty. An item with neither recipe nor stockLink deducts nothing.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** — `MenuItem.js`: `stockLink: { type: { ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' }, quantityPerSale: { type: Number, default: 1 }, unit: String, variantQuantities: [{ _id:false, variantKey:String, variantLabel:String, quantity:Number }] }, default: undefined }`. In `deductRecipeStock`: after recipe processing, for each order item whose menu item has `stockLink`, `deduction = toBaseQuantity(resolveLineQuantity(stockLink, variant), stockLink.unit, ingredient.unit) * qty` → add to `recipeInc`. (Load menu items' stockLink alongside recipes.) `computeMaxServable`: treat a stockLink as a one-line recipe. Cost: a stockLink item's `calculatedCost = quantityPerSale_base × costPerUnit` (surface in `listRecipes` or wherever the menu cost is read — at minimum compute it where margins show).
- [ ] **Step 4: Run** → PASS. **Step 5: Commit** — `feat(inventory): direct stock-link deduction for beverage/pc items`

---

### Task 6: Editors — unit toggle, per-variant amounts, stock-link picker (Part B/C/D UI)

**Files:** Modify `client/src/pages/owner/inventory/RecipesMixes.jsx`; Test `client/src/pages/owner/inventory/__tests__/recipeUnitsEditor.test.jsx`.
**Interfaces — Consumes:** client `unitConvert` (T2): `subUnitFor`, `entryUnitOptions`.

- [ ] **Step 1: Write the failing test** (vitest): rendering a recipe line for a kg ingredient shows a unit toggle defaulting to **g**; saving sends the line with `unit:'g'`; for an item with priceVariants, a "per-variant amounts" control appears and saving includes `variantQuantities`. (Mock axios + the menu/ingredient fetches like the existing `recipesMixes.test.jsx`.)
- [ ] **Step 2: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/recipeUnitsEditor.test.jsx` → FAIL.
- [ ] **Step 3: Implement** in `RecipesMixes.jsx` recipe + preparation drawers:
  - Each ingredient line: next to the qty input, a small **unit `<select>`** populated by `entryUnitOptions(ingredient.unit)`, defaulting to `subUnitFor(ingredient.unit)` for a new line (or the saved `line.unit` when editing). Store `unit` in the line state; send it on save.
  - If the recipe's menu item has `priceVariants`, an optional **"Per-variant amounts"** expander: one qty input per variant (default = base). Only include `variantQuantities` in the payload when at least one is set.
  - A **"Draws from stock"** control (for direct-deduct items): pick a stock ingredient + qty-per-sale (+ unit) → saved as `stockLink` (via the menu-item/recipe save path).
  - Card display shows `quantity + unit` as entered ("22 g", "6 piece"); the existing `(ingredient.unit)` label stays.
- [ ] **Step 4: Run** → PASS. **Step 5:** `npm run build` clean. **Step 6: Commit** — `feat(inventory): recipe editor unit toggle + per-variant amounts + stock-link picker`

---

### Task 7: Inventory Home — `inventoryHome` schema flag + port the alert/offer banners

**Files:** Modify `server/src/models/Restaurant.js` (`flags.inventoryHome`), `client/src/pages/owner/inventory/InventoryHome.jsx` (render the two banners); Test `client/src/pages/owner/inventory/__tests__/inventoryHomeBanners.test.jsx`.
**Interfaces — Consumes:** existing `InventoryAlertBanner` (`client/src/components/owner/InventoryAlertBanner.jsx`) + `InventoryOfferSuggestions` (exported from `client/src/pages/owner/InventoryPage.jsx`, also re-used by `UnifiedInventoryPage.jsx:15`).
**Context:** the tile-grid `InventoryHome` (the "new" home gated by `flags.inventoryHome`) is missing the **critical-alerts** + **AI offer-suggestions** banners that `UnifiedInventoryPage` shows. `inventoryHome` is currently NOT a declared schema flag (it persists only because `res.json` serializes the raw field — fragile); declare it properly.

- [ ] **Step 1: Read** `UnifiedInventoryPage.jsx` lines ~6/15/110-111 (how it imports + renders `<InventoryAlertBanner restaurantId={…}/>` + `<InventoryOfferSuggestions restaurantId={…}/>`), and `InventoryHome.jsx` (its top region, where `restaurantId` comes from).
- [ ] **Step 2: Write the failing test** (`inventoryHomeBanners.test.jsx`, vitest): render `InventoryHome` with a mocked restaurant + axios mocked so `GET …/brain/inventory-alerts` returns a critical alert and `GET …/brain/offer-suggestions` returns one suggestion; assert the critical-alerts banner text and the "AI Offer Suggestions" heading both render. (Mirror how `UnifiedInventoryPage` is tested, or mock the two banner components to stubs and assert they're mounted with the restaurantId.)
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/inventoryHomeBanners.test.jsx` → FAIL.
- [ ] **Step 4: Implement.**
  - `Restaurant.js` flags block: add `inventoryHome: { type: Boolean, default: false },` next to `unifiedInventoryPage` (so it's a real, reliably-serialized flag; existing raw values keep working).
  - `InventoryHome.jsx`: import `InventoryAlertBanner` + `InventoryOfferSuggestions` and render both **above** the tile grid (passing `restaurantId`), matching `UnifiedInventoryPage`'s placement + orange/slate styling. NO emoji.
- [ ] **Step 5: Run** the banner test + `npm run build` → PASS + clean. (Server: a quick model load check that `flags.inventoryHome` is a defined path.)
- [ ] **Step 6: Commit** — `feat(inventory): inventoryHome flag + critical-alerts/AI-offer banners on the home`

---

### Task 8: Verification & no-regression
- [ ] **Step 1:** Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/recipeCost.test.js src/utils/unitConvert.test.js src/utils/resolveLineQuantity.test.js src/services/recipeDeduction.test.js` + the existing inventory/stockMutator/availability tests — all pass.
- [ ] **Step 2:** Client: `cd client && npx vitest run src/utils/__tests__/unitConvert.test.js src/pages/owner/inventory/` + `npm run build` clean.
- [ ] **Step 3:** Confirm end-to-end on the four spec parts: margin non-zero (A); a g line deducts/costs by 0.001× (B); dimsum 4pc deducts 4 / 6pc deducts 6 (C); a stockLink beverage deducts with no recipe (D); and a legacy base-unit single-quantity recipe + a no-recipe item are unchanged.
- [ ] **Step 4: Commit** — `test(inventory): verify units/variant/direct-deduct + no-regression`

---

## Self-Review (author)
- **Spec coverage:** A (T1) · B util (T2) + consumption (T4) + editor (T6) · C resolve+model+cost (T3) + deduction/maxServable (T4) + editor (T6) · D stockLink (T5) + editor (T6) · verify (T7). All four parts mapped.
- **Placeholder scan:** No TBD/TODO. The ingredient-unit map passed into deduction/cost is described (load `unit` alongside) — the implementer wires the exact fetch (the controller/service already loads ingredients). `<ingredient.unit>` denotes "that line's ingredient's base unit", resolved from the loaded map.
- **Type consistency:** `computeRecipeCost(lines, costById, yield, {resolveQty})`, `toBaseQuantity(qty, entryUnit, baseUnit)`, `resolveLineQuantity(line, {variantKey,variantLabel})` used identically T1→T6. `variantQuantities: [{variantKey,variantLabel,quantity}]` consistent on recipe/prep lines + stockLink. `MenuItem.stockLink: {ingredientId, quantityPerSale, unit, variantQuantities}`.
- **Risks:** (1) deduction/cost need each line's ingredient *base unit* — load it once into a map (noted in T4/T1). (2) max-servable per-variant — keep it simple (available if any variant servable) and guard `perUnit<=0`. (3) the conversion util must be byte-identical server/client (parity test in T2).
