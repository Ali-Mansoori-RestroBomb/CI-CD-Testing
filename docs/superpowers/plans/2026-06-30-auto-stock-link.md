# Auto Stock-Link for Single-Product Items — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Single-product menu items (beverages/dimsum/momos — no recipe) auto-deduct from a same-named stock ingredient on every order, variant-aware (4pc→4, 6pc→6, beverage→1), linked via an auto-suggesting "Link to stock" screen.

**Architecture:** Reuse the existing `MenuItem.stockLink`. Two pure helpers carry the logic: `stockLinkMatch` (suggest an ingredient by name) and `resolveStockLinkPieces` (how many to deduct, with size-safe piece-parsing). A new inventory screen writes the links; the existing `deductRecipeStock` stockLink branch consumes them. Recipe-BOM items are excluded everywhere.

**Tech Stack:** Node ESM + Express + Mongoose (server); React + Vite + Tailwind (client). Spec: `docs/superpowers/specs/2026-06-30-auto-stock-link-design.md`.

## Global Constraints
- **Recipe-BOM items are untouched end-to-end** — a menu item with a `Recipe` doc that has ≥1 ingredient line is NEVER a link candidate, NEVER auto-parsed, NEVER altered. (The empty-recipe-shell guard that suppressed stockLink was already fixed.)
- **Piece auto-parse must be size-safe**: only fire on a piece-unit ingredient AND a label matching `^\s*(\d+)\s*(pc|pcs|piece|pieces)?\s*$` — must reject `500ml`, `Large`, `AC`, `Half`.
- `currentStock` mutations only via `stockMutator`. NO emoji (inline SVG). No data migration (existing `stockLink`s keep working).
- Server tests: in-memory Mongo. Some server test files use **vitest** (`npx vitest run …`), others **node:test** (`MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test …`) — match the runner the touched file/dir already uses. Client: `npx vitest run` under **node 22 x64** (`nvm use 22`); each client task ends `npm run build`. Don't commit `.superpowers/`.
- Inventory endpoints mount in `server/src/routes/inventory.routes.js` with `requireOwnerOrManager, requireActivePlan, requireInventory`. Inventory client routes live in `client/src/App.jsx` (`inventory/<slug>`).

## File Structure
**Create:** `server/src/utils/resolveStockLinkPieces.js`, `server/src/utils/stockLinkMatch.js`, `client/src/pages/owner/inventory/StockLinkPage.jsx`. **Modify:** `server/src/services/inventory.service.js` (deduct + restore stockLink branch), `server/src/controllers/inventory.controller.js` (suggester + link/unlink handlers), `server/src/routes/inventory.routes.js` (3 routes), `client/src/App.jsx` (route), `client/src/pages/owner/inventory/InventoryHome.jsx` (a tile), `client/src/pages/owner/inventory/RecipesMixes.jsx` (remove "Draws from stock" + per-variant), `client/src/api/inventory.js` (api helpers).

---

### Task 1: `resolveStockLinkPieces` helper + wire into deduction/restore

**Files:** Create `server/src/utils/resolveStockLinkPieces.js`, test `server/src/utils/resolveStockLinkPieces.test.js`; Modify `server/src/services/inventory.service.js` (the stockLink branch ~84-99 in `deductRecipeStock` and the symmetric branch in `restoreRecipeStock`).
**Interfaces — Consumes:** `toBaseQuantity`, `normalizeUnit` (`server/src/utils/unitConvert.js`), `resolveLineQuantity` (`server/src/utils/resolveLineQuantity.js`). **Produces:** `resolveStockLinkPieces(stockLink, ingredientUnit, orderVariant) → Number` (per-sale quantity in the ingredient's base unit).

- [ ] **Step 1: Write the failing test** (`resolveStockLinkPieces.test.js`, node:test):
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveStockLinkPieces } from './resolveStockLinkPieces.js';

const link = { quantityPerSale: 1 };
test('piece-unit + Npc label → parsed pieces', () => {
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '4pc' }), 4);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '6pc' }), 6);
  assert.equal(resolveStockLinkPieces(link, 'pcs', { variantLabel: '12 pieces' }), 12);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '4' }), 4);
});
test('size/zone labels do NOT parse → quantityPerSale', () => {
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: '500ml' }), 1);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: 'Large' }), 1);
  assert.equal(resolveStockLinkPieces(link, 'piece', { variantLabel: 'Half' }), 1);
});
test('no variant → quantityPerSale (default 1)', () => {
  assert.equal(resolveStockLinkPieces(link, 'piece', {}), 1);
  assert.equal(resolveStockLinkPieces({ quantityPerSale: 2 }, 'piece', {}), 2);
});
test('non-piece ingredient never auto-parses; converts quantityPerSale', () => {
  // 22 g link on a kg ingredient → 0.022 kg
  assert.equal(resolveStockLinkPieces({ quantityPerSale: 22, unit: 'g' }, 'kg', { variantLabel: '4pc' }), 0.022);
});
test('explicit variantQuantities override wins', () => {
  const l = { quantityPerSale: 1, variantQuantities: [{ variantKey: '4pc', quantity: 5 }] };
  assert.equal(resolveStockLinkPieces(l, 'piece', { variantKey: '4pc' }), 5);
});
```
- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/resolveStockLinkPieces.test.js` → FAIL.
- [ ] **Step 3: Implement** `resolveStockLinkPieces.js`:
```js
import { toBaseQuantity, normalizeUnit } from './unitConvert.js';
import { resolveLineQuantity } from './resolveLineQuantity.js';

const PIECE_LABEL = /^\s*(\d+)\s*(pc|pcs|piece|pieces)?\s*$/i;

/**
 * Per-sale quantity (in the ingredient's base unit) to deduct for a stockLink item.
 * Priority: explicit variantQuantities override → size-safe piece auto-parse → quantityPerSale.
 */
export function resolveStockLinkPieces(stockLink, ingredientUnit, orderVariant = {}) {
  if (!stockLink) return 0;
  // 1. Manual per-variant override (if the owner set it).
  if (Array.isArray(stockLink.variantQuantities) && stockLink.variantQuantities.length) {
    const base = { ingredientId: null, quantity: stockLink.quantityPerSale ?? 1, unit: stockLink.unit, variantQuantities: stockLink.variantQuantities };
    const resolved = resolveLineQuantity(base, orderVariant);
    // only treat as override when it actually matched a variant (differs from base) OR variant present
    if (resolved !== (stockLink.quantityPerSale ?? 1) || orderVariant?.variantKey || orderVariant?.variantLabel) {
      return toBaseQuantity(resolved, stockLink.unit, ingredientUnit);
    }
  }
  // 2. Size-safe piece auto-parse: piece-unit ingredient + piece-style label.
  if (normalizeUnit(ingredientUnit) === 'piece') {
    const m = PIECE_LABEL.exec(orderVariant?.variantLabel || '');
    if (m) return Number(m[1]);
  }
  // 3. Fallback: configured per-sale qty, converted to base.
  return toBaseQuantity(stockLink.quantityPerSale ?? 1, stockLink.unit, ingredientUnit);
}
```
- [ ] **Step 4: Wire into `inventory.service.js`.** In the stockLink branch of `deductRecipeStock` (~84-99), replace the `slLine`/`resolveLineQuantity`/`toBaseQuantity` lines with:
```js
const perSale = resolveStockLinkPieces(sl, ingUnit, orderVariant);
const deduction = perSale * qty;
if (deduction > 0) recipeInc.set(slIngId, (recipeInc.get(slIngId) || 0) + deduction);
```
Apply the identical change to the symmetric stockLink branch in `restoreRecipeStock`. Import `resolveStockLinkPieces`.
- [ ] **Step 5: Test deduction** — extend `server/src/services/recipeDeduction.test.js`: a piece-unit ingredient + a stockLink item ordered with `variantLabel:'4pc'` deducts 4 (×qty); `'6pc'` deducts 6; no variant deducts `quantityPerSale`; a `500ml` label deducts `quantityPerSale` (not 500). Run `… node --test src/services/recipeDeduction.test.js src/utils/resolveStockLinkPieces.test.js` → PASS. Existing tests stay green.
- [ ] **Step 6: Commit** — `feat(inventory): variant-aware piece auto-parse for stockLink deduction`

---

### Task 2: `stockLinkMatch` helper + suggester endpoint

**Files:** Create `server/src/utils/stockLinkMatch.js`, test `server/src/utils/stockLinkMatch.test.js`; Modify `server/src/controllers/inventory.controller.js` (add `stockLinkSuggestions`), `server/src/routes/inventory.routes.js`.
**Interfaces — Produces:** `stockLinkMatch(menuName, ingredients) → { ingredientId, confidence } | null` (`ingredients` = `[{ _id, name }]`; confidence `'exact' | 'partial'`). Endpoint `GET /restaurants/:restaurantId/inventory/stock-link-suggestions`.

- [ ] **Step 1: Write the failing test** (`stockLinkMatch.test.js`):
```js
const ings = [
  { _id: 'a', name: 'Wild Mushroom Dim-sum' },
  { _id: 'b', name: 'Watermelon Drink' },
  { _id: 'c', name: 'Veggie Momo' },
];
assert.deepEqual(stockLinkMatch('Watermelon Drink', ings), { ingredientId: 'b', confidence: 'exact' });
assert.deepEqual(stockLinkMatch('Wild Mushroom', ings), { ingredientId: 'a', confidence: 'partial' }); // token subset
assert.deepEqual(stockLinkMatch('Veggie Momo', ings), { ingredientId: 'c', confidence: 'exact' });
assert.equal(stockLinkMatch('Totally Unrelated', ings), null);
// ambiguous: two equally-good partials → null (owner picks)
assert.equal(stockLinkMatch('Momo', [{ _id: 'x', name: 'Veggie Momo' }, { _id: 'y', name: 'Paneer Momo' }]), null);
```
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `stockLinkMatch.js`:
```js
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s) => new Set(norm(s).split(' ').filter(Boolean));
const subset = (a, b) => [...a].every((t) => b.has(t)); // a ⊆ b

export function stockLinkMatch(menuName, ingredients = []) {
  const mn = norm(menuName);
  const mt = tokens(menuName);
  if (!mn) return null;
  const exact = ingredients.filter((i) => norm(i.name) === mn);
  if (exact.length === 1) return { ingredientId: exact[0]._id, confidence: 'exact' };
  if (exact.length > 1) return null; // ambiguous
  // partial: menu tokens ⊆ ingredient tokens, or vice-versa, or substring
  const partial = ingredients.filter((i) => {
    const it = tokens(i.name);
    return subset(mt, it) || subset(it, mt) || norm(i.name).includes(mn) || mn.includes(norm(i.name));
  });
  if (partial.length === 1) return { ingredientId: partial[0]._id, confidence: 'partial' };
  return null; // none or ambiguous → owner picks
}
```
- [ ] **Step 4: Add `stockLinkSuggestions`** to `inventory.controller.js`:
```js
export async function stockLinkSuggestions(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const [items, ingredients, recipes] = await Promise.all([
      MenuItem.find({ restaurantId }).select('_id name priceVariants stockLink').lean(),
      Ingredient.find({ restaurantId, isActive: { $ne: false } }).select('_id name unit').lean(),
      Recipe.find({ restaurantId }).select('menuItemId ingredients').lean(),
    ]);
    // Menu items that HAVE a recipe with ≥1 ingredient line are excluded (BOM items untouched).
    const withRecipe = new Set(
      recipes.filter((r) => (r.ingredients || []).length > 0).map((r) => String(r.menuItemId)),
    );
    const candidates = items.filter((m) => !withRecipe.has(String(m._id)));
    const ingById = Object.fromEntries(ingredients.map((i) => [String(i._id), i]));
    const rows = candidates.map((m) => {
      const linkedId = m.stockLink?.ingredientId ? String(m.stockLink.ingredientId) : null;
      const suggestion = linkedId ? null : stockLinkMatch(m.name, ingredients);
      return {
        menuItemId: String(m._id),
        name: m.name,
        hasVariants: (m.priceVariants || []).length > 0,
        linkedIngredientId: linkedId,
        linkedIngredientName: linkedId ? ingById[linkedId]?.name ?? null : null,
        suggestedIngredientId: suggestion?.ingredientId ?? null,
        suggestedIngredientName: suggestion ? ingById[String(suggestion.ingredientId)]?.name ?? null : null,
        suggestionConfidence: suggestion?.confidence ?? 'none',
      };
    });
    res.json({ items: rows, ingredients });
  } catch (e) { next(e); }
}
```
(Confirm `MenuItem`, `Ingredient`, `Recipe` are imported at the top of the controller; add any missing.)
- [ ] **Step 5: Route** in `inventory.routes.js`: `router.get('/:restaurantId/inventory/stock-link-suggestions', requireOwnerOrManager, requireActivePlan, requireInventory, inv.stockLinkSuggestions);`
- [ ] **Step 6: Test** — `stockLinkMatch.test.js` passes; a controller test (in-memory Mongo, match the inventory test runner) seeds 1 recipe item + 1 beverage + matching ingredients → suggestions excludes the recipe item and suggests the beverage's ingredient. Run + PASS.
- [ ] **Step 7: Commit** — `feat(inventory): stock-link suggester endpoint + name matcher`

---

### Task 3: Link / unlink API

**Files:** Modify `server/src/controllers/inventory.controller.js` (`saveStockLinks`, `removeStockLink`), `server/src/routes/inventory.routes.js`.
**Interfaces — Produces:** `POST /restaurants/:restaurantId/inventory/stock-links` body `{ links: [{ menuItemId, ingredientId, quantityPerSale? }] }`; `DELETE /restaurants/:restaurantId/inventory/stock-links/:menuItemId`.

- [ ] **Step 1: Write the failing test** (controller test, in-memory Mongo): POST two links → each MenuItem.stockLink is set `{ ingredientId, quantityPerSale: 1 }` (scoped to restaurantId). DELETE one → that MenuItem.stockLink is unset. A link referencing a menuItem of ANOTHER restaurant is ignored (ownership scope).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** in `inventory.controller.js`:
```js
export async function saveStockLinks(req, res, next) {
  try {
    const { restaurantId } = req.params;
    const links = Array.isArray(req.body?.links) ? req.body.links : [];
    const ops = links
      .filter((l) => l.menuItemId && l.ingredientId)
      .map((l) => ({
        updateOne: {
          filter: { _id: l.menuItemId, restaurantId },
          update: { $set: { stockLink: { ingredientId: l.ingredientId, quantityPerSale: Number(l.quantityPerSale) || 1 } } },
        },
      }));
    if (ops.length) await MenuItem.bulkWrite(ops);
    res.json({ updated: ops.length });
  } catch (e) { next(e); }
}
export async function removeStockLink(req, res, next) {
  try {
    const { restaurantId, menuItemId } = req.params;
    await MenuItem.updateOne({ _id: menuItemId, restaurantId }, { $unset: { stockLink: 1 } });
    res.json({ ok: true });
  } catch (e) { next(e); }
}
```
- [ ] **Step 4: Routes:** `router.post('/:restaurantId/inventory/stock-links', requireOwnerOrManager, requireActivePlan, requireInventory, inv.saveStockLinks);` and `router.delete('/:restaurantId/inventory/stock-links/:menuItemId', requireOwnerOrManager, requireActivePlan, requireInventory, inv.removeStockLink);`
- [ ] **Step 5: Run** the controller test → PASS.
- [ ] **Step 6: Commit** — `feat(inventory): bulk link + unlink stock-link API`

---

### Task 4: `StockLinkPage` (client) + route + tile

**Files:** Create `client/src/pages/owner/inventory/StockLinkPage.jsx`, test `client/src/pages/owner/inventory/__tests__/stockLinkPage.test.jsx`; Modify `client/src/App.jsx` (route), `client/src/pages/owner/inventory/InventoryHome.jsx` (tile), `client/src/api/inventory.js` (helpers).
**Interfaces — Consumes:** `GET …/inventory/stock-link-suggestions`, `POST …/inventory/stock-links`, `DELETE …/inventory/stock-links/:menuItemId`.

- [ ] **Step 1: FIRST invoke the ui-ux-pro-max skill**, then write the failing test (`stockLinkPage.test.jsx`, vitest): mock axios so suggestions returns one suggested row (`Wild Mushroom`→`Wild Mushroom Dim-sum`, confidence partial) and one linked row. Assert: the suggested ingredient is pre-selected in its `<select>`; "Link all suggested" posts `{ links: [...] }` containing the suggested pair; a piece-variant row shows "auto from choice" (not a qty input); clicking Unlink on the linked row calls DELETE.
- [ ] **Step 2: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/stockLinkPage.test.jsx` → FAIL.
- [ ] **Step 3: Implement** `StockLinkPage.jsx` + api helpers `getStockLinkSuggestions(rid)`, `saveStockLinks(rid, links)`, `removeStockLink(rid, menuItemId)` in `client/src/api/inventory.js`. The page: header + "Link all suggested" button; two groups — **Needs linking** (rows with a suggestion or no link) then **Linked**. Each row: item name · an ingredient `<select>` (default = linked or suggested id) · per-sale ("auto from choice" when `hasVariants`, else a number input default 1) · a Link/Linked✓/Unlink button. "Link all suggested" posts every row whose `suggestionConfidence !== 'none'` with its suggested id. NO emoji; orange/slate Tailwind; focus-visible; tabular-nums on numbers.
- [ ] **Step 4: Route** in `App.jsx` (next to the other inventory slugs): `<Route path="inventory/stock-links" element={<div className="inv-fade"><StockLinkPage /></div>} />` (import StockLinkPage). **Tile** in `InventoryHome.jsx`: a "Link to stock" tile `onClick={() => navigate('/inventory/stock-links')}` in the Manage group (inline-SVG icon).
- [ ] **Step 5: Run** the test → PASS; `npm run build` clean.
- [ ] **Step 6: Commit** — `feat(inventory): Link-to-stock screen with auto-suggested matches`

---

### Task 5: Remove "Draws from stock" + per-variant from the recipe editor

**Files:** Modify `client/src/pages/owner/inventory/RecipesMixes.jsx`; update `client/src/pages/owner/inventory/__tests__/recipeUnitsEditor.test.jsx` (drop the now-removed per-variant/stock-link assertions).
- [ ] **Step 1: Write/adjust the failing test:** assert the recipe editor no longer renders a "Draws from stock" control nor a "Per-variant amounts" expander (`queryByText(/draws from stock/i)` is null; the per-variant inputs are gone). The unit toggle on ingredient lines STAYS.
- [ ] **Step 2: Run** → FAIL (controls still present).
- [ ] **Step 3: Implement:** remove the "Draws from stock" CollapsibleRow and the per-variant `variantQuantities` UI + their state/handlers from `RecipesMixes.jsx`. Keep the ingredient line + qty + **unit toggle** (entry unit) intact. Don't send `stockLink`/`variantQuantities` from this editor anymore (stock-linking now lives on the new page). Leave the recipe BOM save path otherwise unchanged.
- [ ] **Step 4: Run** the recipe editor tests → PASS; `npm run build` clean.
- [ ] **Step 5: Commit** — `refactor(inventory): recipe editor is BOM-only; stock-link moves to its own screen`

---

### Task 6: Add-on `ingredientLink` model + deduction/restore

**Files:** Modify `server/src/models/MenuItem.js` (modifier option subschema), `server/src/services/inventory.service.js` (modifier branch in `deductRecipeStock` ~139-158 + the symmetric branch in `restoreRecipeStock`).
**Interfaces — Consumes:** `toBaseQuantity` (unitConvert). **Produces:** `MenuItem.modifierGroups[].options[].ingredientLink = { ingredientId, quantity, unit }`.

- [ ] **Step 1: Write the failing test** (extend `server/src/services/recipeDeduction.test.js`): a MenuItem whose recipe does NOT contain cheese, with a modifier group whose option "Extra Cheese" has `ingredientLink: { ingredientId: cheeseId, quantity: 30, unit: 'g' }`, cheese ingredient unit `kg` stock 5. Order it ×2 with that modifier selected → cheese deducts `30g × 2 = 60g = 0.06 kg` → 4.94. An option with NO ingredientLink and no preparationId deducts nothing. An option with BOTH a preparationId and an ingredientLink deducts both (additive).
- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/recipeDeduction.test.js` → FAIL.
- [ ] **Step 3: Implement.**
  - `MenuItem.js`: in the modifier option subschema, add `ingredientLink: { type: { ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' }, quantity: Number, unit: String }, default: undefined }`.
  - `inventory.service.js` modifier branch: alongside collecting `preparationId`s, collect the `ingredientLink.ingredientId`s of selected options; fetch their units (extend the existing ingredient-unit lookup or add one: `Ingredient.find({_id:{$in:[...]}}).select('_id unit')`). In the per-option deduction loop, after the preparation handling, add: `if (opt.ingredientLink?.ingredientId) { const id = String(opt.ingredientLink.ingredientId); const baseQty = toBaseQuantity(opt.ingredientLink.quantity, opt.ingredientLink.unit, addonIngUnitById[id]); const d = baseQty * qty; if (d > 0) prepInc.set(id, (prepInc.get(id) || 0) + d); }`. Apply the identical addition to `restoreRecipeStock`'s modifier branch.
- [ ] **Step 4: Run** → PASS (incl. the additive both-paths case). Existing tests green.
- [ ] **Step 5: Commit** — `feat(inventory): add-on options can draw directly from a stock ingredient`

---

### Task 7: Add-on suggester + addon-link API

**Files:** Modify `server/src/controllers/inventory.controller.js` (`addonLinkSuggestions`, `saveAddonLinks`, `removeAddonLink`), `server/src/routes/inventory.routes.js`.
**Interfaces — Consumes:** `stockLinkMatch` (Task 2). **Produces:** `GET …/inventory/addon-link-suggestions`; `POST …/inventory/addon-links` `{ links: [{ optionLabel, ingredientId, quantity, unit }] }`; `DELETE …/inventory/addon-links/:label`.

- [ ] **Step 1: Write the failing test** (controller test, in-memory Mongo): seed menu items with modifier options "Extra Cheese" (on 2 items) + "Ketchup", and ingredients `Cheese`, `Ketchup`. `GET addon-link-suggestions` returns **distinct** option labels (Extra Cheese once, Ketchup once) each with a suggested ingredient + current link. `POST addon-links` with `{ optionLabel:'Extra Cheese', ingredientId: cheeseId, quantity:30, unit:'g' }` sets `ingredientLink` on **all** options labelled "Extra Cheese" across the menu. `DELETE addon-links/Extra%20Cheese` clears them.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** in `inventory.controller.js`:
  - `addonLinkSuggestions`: load all MenuItems' `modifierGroups`; collect DISTINCT option labels with any existing `ingredientLink`; for each label, `stockLinkMatch(label, ingredients)`; return `[{ label, count, linkedIngredientId|null, linkedQuantity, linkedUnit, suggestedIngredientId|null, suggestionConfidence }]` + the ingredient list.
  - `saveAddonLinks`: for each `{ optionLabel, ingredientId, quantity, unit }`, update every matching option: `MenuItem.updateMany({ restaurantId, 'modifierGroups.options.label': optionLabel }, { $set: { 'modifierGroups.$[].options.$[o].ingredientLink': { ingredientId, quantity: Number(quantity)||0, unit } } }, { arrayFilters: [{ 'o.label': optionLabel }] })`. (Verify the arrayFilters path against the actual option subdoc field name — adjust if options use `name` instead of `label`.)
  - `removeAddonLink`: `$unset` the ingredientLink on all options with that label (same matcher + arrayFilters).
- [ ] **Step 4: Routes** in `inventory.routes.js` (all `requireOwnerOrManager, requireActivePlan, requireInventory`): GET `…/inventory/addon-link-suggestions`, POST `…/inventory/addon-links`, DELETE `…/inventory/addon-links/:label`.
- [ ] **Step 5: Run** → PASS. **Step 6: Commit** — `feat(inventory): add-on link suggester + label-scoped addon-link API`

---

### Task 8: Add-ons section on `StockLinkPage`

**Files:** Modify `client/src/pages/owner/inventory/StockLinkPage.jsx`, `client/src/api/inventory.js`; Test `client/src/pages/owner/inventory/__tests__/stockLinkPage.test.jsx`.
- [ ] **Step 1: FIRST invoke ui-ux-pro-max**, then extend the test: mock `addon-link-suggestions` to return "Extra Cheese" (suggested → Cheese) + "Ketchup". Assert an **Add-ons** section renders below Menu items; the Extra Cheese row pre-selects `Cheese` and has an **amount input + unit select** (not "auto"); saving posts `{ links:[{ optionLabel:'Extra Cheese', ingredientId, quantity, unit }] }`; Unlink calls DELETE `addon-links/Extra Cheese`.
- [ ] **Step 2: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/stockLinkPage.test.jsx` → FAIL.
- [ ] **Step 3: Implement:** add api helpers `getAddonLinkSuggestions`, `saveAddonLinks`, `removeAddonLink`; add an **Add-ons** section to `StockLinkPage` — rows = option label · suggested-ingredient `<select>` · **amount number + unit `<select>` (g/ml/piece)** · Link/Linked/Unlink. (Unlike base items, add-ons always show the amount input — no auto-parse.) NO emoji; same orange/slate styling; tabular-nums.
- [ ] **Step 4: Run** → PASS; `npm run build` clean. **Step 5: Commit** — `feat(inventory): add-ons section on the Link-to-stock screen`

---

### Task 9: Verify & no-regression
- [ ] **Step 1:** Server: run the new + neighbouring tests — `resolveStockLinkPieces`, `stockLinkMatch`, the inventory controller test(s), `recipeDeduction.test.js`, `stockMutator.service.test.js` (correct runner per file). All pass.
- [ ] **Step 2:** Client: `cd client && npx vitest run src/pages/owner/inventory/` + `npm run build` clean.
- [ ] **Step 3:** Spec-coverage spot check (read-only): a recipe item with a same-named ingredient deducts via the recipe only (stockLink ignored); a beverage link deducts 1; dimsum 4pc→4 / 6pc→6; `500ml`→quantityPerSale not 500; the suggester excludes recipe items; "Link all" links the suggested set; recipe editor shows no "Draws from stock"; an add-on "Extra Cheese" (cheese NOT in the recipe) deducts its linked grams; linking by label applies to all matching options.
- [ ] **Step 4: Commit** — `test(inventory): verify auto stock-link + add-on links end to end`

---

## Self-Review (author)
- **Spec coverage:** A storage (reuse stockLink, T1/T3) · B suggester (T2) · C link screen (T4) · D deduction piece-parse (T1) · E recipe-editor cleanup (T5) · **F add-on ingredient links** (model+deduction T6 · suggester+API T7 · UI T8) · G availability (already built, noted) · verify (T9). All mapped.
- **Add-on calc:** measured amount (owner-set grams/ml) × order qty, unit-converted, into the modifier delta map — independent of the dish recipe (cheese-not-in-recipe works). Ingredient auto-suggested by option label; linking is label-scoped (applies to every option with that label).
- **Recipe-exclusion constraint:** enforced in the deduction guard (already fixed), the suggester candidate filter (T2 `withRecipe`), and verified in T6. No path lets a BOM item be auto-parsed or auto-linked.
- **Size-safety:** `resolveStockLinkPieces` only parses on piece-unit + `PIECE_LABEL`; `500ml`/`Large`/`Half` tested to fall back. 
- **Placeholder scan:** none. **Type consistency:** `resolveStockLinkPieces(stockLink, ingredientUnit, orderVariant)`, `stockLinkMatch(menuName, ingredients)→{ingredientId,confidence}|null`, suggestions row shape, link API body all consistent T1→T6.
- **Risk:** the `variantQuantities`-override branch in `resolveStockLinkPieces` is a rarely-used escape hatch — kept minimal; the common path is parse-or-quantityPerSale.
