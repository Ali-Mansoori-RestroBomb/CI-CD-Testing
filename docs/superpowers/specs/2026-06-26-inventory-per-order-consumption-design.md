# Inventory Engine — Items, Made-batches, Pack-sizes & Per-order Consumption (Design Spec)

**Date:** 2026-06-26 · `[global]` owner feature. The first concrete **engine** phase on top of the shipped Direction-D inventory UI. Makes inventory match how a real cafe (grounded in the **K-Town** recipe/inventory sheet) actually runs: you **buy in packs**, **make** some items in batches, and every order **consumes** raw ingredients, dips, and packaging.

**Relationship to other specs.** Supersedes the relevant parts of the parked vision `2026-06-25-inventory-redesign-design.md` (units/mixes/packaging/costing) with a concrete, buildable design. Builds on the Direction-D UI (`2026-06-25-inventory-ui-redesign-design.md`, shipped). **Reuses the existing engine spine** — does not rebuild it.

---

## 0. The spine we reuse (unchanged)
- **`stockMutator.updateIngredientStock`** — the one write path for `Ingredient.currentStock` (writes `StockLog`, runs `recomputeAvailability`). **Non-negotiable: every new number threads through here.**
- **`Recipe` + `deductRecipeStock`** — fires at **order create** (`order.controller.js`); **`restoreRecipeStock`** on cancel/void.
- **Stock-take, low-stock alerts, availability auto-flip, PO receive, reports**, and the Direction-D screens (All stock, Recipes & mixes, Order supplies, Take-stock, Restock).

A **Made** item is just an `Ingredient`, so it rides all of the above for free (it gets counted, alerted, costed). That is the central simplification.

---

## 1. The four layers (grounded in K-Town)

| Layer | K-Town reality | How it's modelled |
|---|---|---|
| **Items + how you buy** | "Oil 800g = box of 12"; "Mozzarella 200g = box of 60pc"; "garlic-chilli 1kg = box of 12" | `Ingredient` + a **pack size** (`purchase`) |
| **Dish recipe (known amounts)** | Cheese Blast = cheddar 22g, sausage 1pc, lettuce 27g, bun 1, chaat 1g, jalapeno 5g | existing `Recipe` + `deductRecipeStock` (**no change**) |
| **Sauces & dips** | dips = schezwan 20g / mayo 20g / 3g butter (known) · on-dish blend = "3 in-house : 2 chilli-garlic : 1 bbq" (proportion only) | dips = ingredient lines (deduct) · blend = **display note** + sauces are counted stock · in-house sauce = **Made** item |
| **Packaging per order** | "Tray = 1 per item", "stick per corn dog", "tissues 5pc", "forks", "plates per momos", containers, bag | new **`PackagingRule`** + a hook at order-create |

**The unifying rule:** anything an order consumes is *item + amount*, deducted per order **when the amount is known** (ingredients, dips, packaging). A sauce applied on-dish with only a **ratio** (no grams) is **not** deducted — it's a counted stock item, with the ratio shown on the recipe as documentation.

---

## 2. Data model changes

### 2a. `Ingredient` (server/src/models/Ingredient.js)
- `kind: { type: String, enum: ['bought', 'made'], default: 'bought' }` — migration sets all existing rows to `'bought'`.
- `isPackaging: { type: Boolean, default: false }` — convenience flag so packaging/consumables can be grouped + kept out of the food-ingredient picker. Not load-bearing.
- `purchase: { unit: String, stockPerUnit: Number, packLabel: String }` — optional pack size. `unit` = purchase-unit label ("box"), `stockPerUnit` = base stock units added by **one** purchase unit (oil: `9.6`, in **kg**), `packLabel` = display only ("12 × 800g"). Absent → item is bought directly in its stock unit (today's behaviour).
- `productionRecipe: { components: [{ ingredientId: ObjectId, quantity: Number }], batchYield: Number }` — **only for `kind: 'made'`**. `batchYield` is in the made item's own stock unit (in-house sauce: `6` kg). Cost-per-unit auto-derives from components ÷ yield.

### 2b. `Recipe` (server/src/models/Recipe.js)
- `sauceBlendNote: { type: String, trim: true }` — **display-only** documentation of the on-dish sauce proportion (e.g. "3 in-house : 2 chilli-garlic : 1 bbq"). Never deducted. `ingredients[]` is unchanged — a dip or a Made sauce is just an `ingredientId` line.

### 2c. New model `PackagingRule` (server/src/models/PackagingRule.js)
```js
{
  restaurantId: ObjectId,          // indexed
  name: String,                    // "Takeaway packaging"
  scope: 'order_type' | 'dish' | 'bill',
  match: String | null,            // order_type → 'dine_in'|'delivery'|'counter'; dish → menuItemId; bill → null
  items: [{ ingredientId: ObjectId, quantity: Number }],
  active: { type: Boolean, default: true },
}
```

### 2d. Migration (one-time, idempotent)
`server/src/scripts/migrate-inventory-items.js`:
1. Set `kind: 'bought'` on every ingredient lacking it.
2. **Fold Preparations → Made items**: for each `Preparation`, create/locate an `Ingredient(kind: 'made', name, unit: yield unit, currentStock: 0, costPerUnit: calculatedCost)` with `productionRecipe = { components: prep.ingredients, batchYield: prep.yield }`. Record a `Preparation→Ingredient` id map.
3. **Remap modifier-option `preparationId`**: where menu modifier options deduct via `preparationId`, point them at the new Made item id. This is a deliberate behaviour shift — the modifier now deducts the **Made item's own stock** (which the in-house sauce must be replenished into via §3a batches) rather than live-deducting raw components. Document it; low real-world impact (little existing prep/modifier data).

---

## 3. Behaviour / services

### 3a. Make a batch (production) — new
- `POST /restaurants/:rid/inventory/items/:id/produce { batches: Number }` (owner/manager, plan-gated `inventory`).
- For a `made` item: `consumed[c] = batches × component.quantity` for each component; `produced = batches × batchYield`.
- Threads through **`stockMutator`**: one call applying the negative component deltas + the positive made-item delta (source tags so `StockLog` records component **consumption** and made-item **production**). Refresh the made item's `costPerUnit = Σ(component.quantity × component.costPerUnit) ÷ batchYield`.
- Validation: item must be `kind:'made'` with a `productionRecipe`; `batches > 0`; components must exist.
- UI: a **"Make batch"** action on Made items (All stock + Recipes & mixes), prompting batch count, showing what it will consume + produce.

### 3b. Pack-size receiving — extend PO receive
- `receivePurchaseOrder` (and the receive modal) may accept received quantity **in the item's purchase unit**. When the item has `purchase.stockPerUnit`, the receive UI offers "received N {purchase.unit}" → converts `delta = N × stockPerUnit` (stock units) before the existing `updateIngredientStock` call. No `purchase` set → behaves exactly as today (enter stock units). Cost refresh unchanged.

### 3c. Per-order packaging deduction — new, one hook
- New `deductPackaging(order, restaurantId, meta)` in a small service (e.g. `packaging.service.js`). Called at order-create **right after** `deductRecipeStock` (both create paths in `order.controller.js`).
- Gathers active rules: all `bill` rules (once per order); the `order_type` rule whose `match === order.orderType`; for each order line, `dish` rules whose `match === menuItemId` (× line quantity → N corn-dogs = N sticks).
- Sums per-ingredient deltas → **one `stockMutator` call** (source `order`, `referenceType: 'order'`, `referenceId: order._id`).
- **Restore on cancel/void**: mirror in the `restoreRecipeStock` call sites (a `restorePackaging`), so a cancelled order returns the packaging.
- Idempotency: deduction happens once, at the same single create point as recipe deduction.

### 3d. Dips & sauces — no engine change
- A **dip** is an `Ingredient` line on the `Recipe` with a known amount (schezwan 20g) → `deductRecipeStock` already deducts it.
- A **Made sauce** is an `Ingredient`, so listing it on a recipe at a known amount deducts its **made stock** (replenished by §3a batches).
- The **on-dish blend** with only a ratio → recorded in `Recipe.sauceBlendNote` (shown, not deducted); the component sauces are counted at stock-take like any item.

---

## 4. UI (extends the Direction-D screens)
- **All stock** — the add/edit item form gains: **Bought / Made** toggle; for Bought → pack-size fields (`purchase.unit`, `stockPerUnit`, `packLabel`) + an `isPackaging` checkbox; for Made → a **batch recipe** builder (components + batchYield) + a **"Make batch"** button. Made items show a "MADE" tag (already present for the old preparations).
- **Recipes & mixes** — the recipe builder's item picker now lists **ingredients + Made items + packaging** (tagged); plus a **"Sauce blend (notes)"** field for the on-dish ratio.
- **Order supplies** — the **Receive** modal accepts purchase-unit quantities for items with a pack size.
- **Packaging** — a new small screen/section (reachable from the inventory home "Manage" group): list/create `PackagingRule`s ("Every takeaway → 1 tray + 5 tissues", "Corn Dog → 1 stick", "Every bill → 1 bag").

---

## 5. Build slices (each ships independently; the plan turns these into tasks)
1. **Items model** — `Ingredient.kind` + `purchase` + `isPackaging`; AllStock form (Bought/Made toggle, pack-size, packaging flag); the **migration** (kind + fold Preparations).
2. **Pack-size receiving** — PO receive accepts purchase units → converts via `stockPerUnit`.
3. **Made items + Make batch** — `productionRecipe` + the `/produce` endpoint + UI; cost auto-calc.
4. **Dips + recipe picker + blend note** — Made/packaging items selectable on recipes; `Recipe.sauceBlendNote` field.
5. **Packaging rules** — `PackagingRule` model + `deductPackaging`/`restorePackaging` hooks at order create/cancel + the rules editor screen.

---

## 6. Testing
- **Server:** `produce` consumes components + produces made stock through `stockMutator` (StockLog written, cost refreshed); PO receive in purchase units converts via `stockPerUnit`; `deductPackaging` deducts the right items for each scope (order_type/dish ×qty/bill) once per order and `restorePackaging` returns them on cancel; migration is idempotent and folds a Preparation into a Made item with the right `productionRecipe`; everything routes through `updateIngredientStock` (no direct `currentStock` writes).
- **Client:** AllStock Bought/Made toggle + pack-size + Make-batch flow; recipe picker lists Made/packaging + the blend-note saves; receive modal purchase-unit conversion; packaging rules CRUD.
- **No-regression:** existing recipe deduction, stock-take, alerts, and Direction-D screens unchanged when no `made`/pack-size/packaging data exists (all new fields default to today's behaviour).

---

## 7. Constraints & scope boundaries
- **One write path** (`stockMutator`) for all stock math — non-negotiable. ES modules. NO emoji (inline SVG). Orange design system + the shared `ui/` components. Plan-gated under the existing `inventory` feature. Mobile→desktop responsive. Reuse every existing endpoint/behaviour where possible.
- **v1 out of scope:** mix-of-mixes (a Made item is built from Bought items only — one level); cross-unit conversion beyond pack-size (mixes are ratio-based at batch time, packaging is count-based, dips are entered in the item's unit); aggregator/channel-specific packaging rules; theoretical-vs-actual food-cost % and variance reporting (separate later phase); auto-deducting the on-dish sauce blend (documentation only unless a per-plate amount is entered as a normal line).

---

## 8. Open decisions (resolve in planning)
- **Production `StockLog` typing:** one `stockMutator` call with mixed deltas vs two calls (components `consumption` + made `production`). Lean: whatever keeps the log honest (components logged as consumption, made as production) with the fewest writes.
- **Packaging items vs `isPackaging`:** flag on `Ingredient` (lean) vs a dedicated "Packaging" category. Flag chosen for clean filtering without enlarging the category list.
- **Receive purchase-unit UX:** a unit toggle in the receive row vs always converting. Lean: a per-row toggle defaulting to the purchase unit when `purchase` is set.
- **Cost method for Made items:** latest-batch cost vs weighted-average. Lean: recompute from current component costs at each batch (simple, always-current); revisit weighted-average if owners ask.
