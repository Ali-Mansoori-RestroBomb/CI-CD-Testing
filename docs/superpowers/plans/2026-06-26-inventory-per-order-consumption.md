# Inventory Engine — Items, Made-batches, Pack-sizes & Per-order Consumption — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add an Items model (`bought`/`made`), pack-size purchasing, made-item batch production, dips/blend-notes on recipes, and a per-order packaging engine — reusing the existing `stockMutator`/`Recipe`/deduction spine.

**Architecture:** A "Made" item is just an `Ingredient` (rides all stock rails). All stock math threads through `stockMutator.updateIngredientStock`. New consumption (packaging) hooks at order-create next to `deductRecipeStock`; production (`/produce`) and pack-size receiving are new thin services on top of the mutator. UI extends the shipped Direction-D screens.

**Tech Stack:** Node ESM + Express + Mongoose; React + Vite + Tailwind + Vitest. Server tests: `node --test` with `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`. Client tests: `npx vitest run` (node 22 x64).

**Spec:** `docs/superpowers/specs/2026-06-26-inventory-per-order-consumption-design.md`.

## Global Constraints
- **One write path:** ALL `Ingredient.currentStock` mutations go through `updateIngredientStock` (writes `StockLog` + `recomputeAvailability`). NO direct `$set`/`$inc` on `currentStock`. Non-negotiable.
- ES modules. NO emoji (inline SVG). Orange design system + shared `client/src/components/ui/`. Plan-gated under the existing `inventory` plan feature + `requireOwnerOrManager`. Don't touch the legacy `client/src/pages/owner/InventoryPage.jsx`.
- New fields default to today's behaviour (absent `purchase`/`productionRecipe`/`packaging` → identical to current). Backward-compatible.
- Each client task ends with `npm run build`. Don't commit `sdd/` files.

---

## File Structure
- Modify: `server/src/models/Ingredient.js` (+kind/isPackaging/purchase/productionRecipe), `server/src/models/Recipe.js` (+sauceBlendNote), `server/src/controllers/inventory.controller.js` (+produce, pack-size receive), `server/src/routes/inventory.routes.js` (+produce, +packaging-rules), `server/src/controllers/order.controller.js` (packaging hooks at 584/901/2381/2733).
- Create: `server/src/models/PackagingRule.js`, `server/src/controllers/packagingRule.controller.js`, `server/src/services/packaging.service.js`, `server/src/scripts/migrate-inventory-items.js`.
- Client: extend `client/src/pages/owner/inventory/AllStock.jsx` (Bought/Made + pack-size + production + Make-batch), `RecipesMixes.jsx` (picker + blend note), `OrderSupplies.jsx` (receive pack-unit), new `client/src/pages/owner/inventory/PackagingRules.jsx`, `client/src/api/inventory.js` (helpers).

---

### Task 1: Items model + migration

**Files:** Modify `server/src/models/Ingredient.js`; Create `server/src/scripts/migrate-inventory-items.js`; Test `server/src/models/inventoryItems.test.js`
**Interfaces — Produces:** `Ingredient` carries `kind`, `isPackaging`, `purchase`, `productionRecipe`; migration sets `kind:'bought'` on all + folds each `Preparation` → a Made `Ingredient` and records the id map.

- [ ] **Step 1: Read** `models/Ingredient.js`, `models/Preparation.js`, and how `deductRecipeStock` resolves modifier `preparationId` in `services/inventory.service.js` (lines ~60-115).
- [ ] **Step 2: Write failing test** (`inventoryItems.test.js`, MongoMemoryServer): (a) a new Ingredient defaults `kind:'bought'`, `isPackaging:false`; (b) a Made ingredient stores `productionRecipe.components` + `batchYield`; (c) `purchase: { unit:'box', stockPerUnit:9.6 }` persists; (d) the migration fold: given a Preparation with ingredients+yield, running the fold creates an Ingredient `kind:'made'`, `unit` = prep yield unit (default 'unit'), `productionRecipe.components` = prep.ingredients, `batchYield` = prep.yield, `costPerUnit` = prep.calculatedCost; (e) migration is idempotent (second run creates nothing new).
- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/inventoryItems.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - Add to `IngredientSchema`:
    ```js
    kind: { type: String, enum: ['bought', 'made'], default: 'bought' },
    isPackaging: { type: Boolean, default: false },
    purchase: {
      unit: { type: String, trim: true },
      stockPerUnit: { type: Number },
      packLabel: { type: String, trim: true },
    },
    productionRecipe: {
      components: { type: [{ ingredientId: { type: Schema.Types.ObjectId, ref: 'Ingredient' }, quantity: Number }], default: undefined },
      batchYield: { type: Number },
    },
    ```
  - `migrate-inventory-items.js`: connect (dns workaround + `.env`), `updateMany({ kind: { $exists: false } }, { $set: { kind: 'bought' } })`; then for each `Preparation`, upsert a Made `Ingredient` keyed by `{ restaurantId, name }` (skip if a made ingredient with that name exists), set the fields above; build + log a `{ preparationId → ingredientId }` map; **idempotent**. Export a `runMigration(db)` fn the test can call directly.
- [ ] **Step 5: Run the test** — PASS.
- [ ] **Step 6: Commit** — `feat(inventory): Ingredient kind/pack-size/production fields + items migration`

---

### Task 2: PackagingRule model + CRUD

**Files:** Create `server/src/models/PackagingRule.js`, `server/src/controllers/packagingRule.controller.js`; Modify `server/src/routes/inventory.routes.js`; Test `server/src/controllers/packagingRule.test.js`
**Interfaces — Produces:** `GET/POST/PATCH/DELETE /restaurants/:rid/inventory/packaging-rules`; `PackagingRule { scope, match, items:[{ingredientId,quantity}], active }`.

- [ ] **Step 1: Read** `routes/inventory.routes.js` (the auth-gate pattern: `requireOwnerOrManager, requireActivePlan, requireInventory`) + `controllers/dailyStock.controller.js` `listCategories/createCategory` as a CRUD template.
- [ ] **Step 2: Write failing test** (MongoMemoryServer + the controller fns or supertest): create a rule `{ scope:'order_type', match:'delivery', items:[{ingredientId, quantity:2}] }` → persists; list returns it scoped to the restaurant; patch toggles `active`; delete removes it; missing scope/items → 400.
- [ ] **Step 3: Run** `… node --test src/controllers/packagingRule.test.js` — FAIL.
- [ ] **Step 4: Implement** the model (fields per spec §2c, indexed on `restaurantId`), the controller (list/create/update/delete, restaurant-scoped via `assertRestaurantMatch`), and the four routes (same gates as siblings).
- [ ] **Step 5: Run the test** — PASS.
- [ ] **Step 6: Commit** — `feat(inventory): PackagingRule model + CRUD`

---

### Task 3: Make-a-batch (production) endpoint

**Files:** Modify `server/src/controllers/inventory.controller.js`, `server/src/routes/inventory.routes.js`; Test `server/src/controllers/produce.test.js`
**Interfaces — Consumes:** `Ingredient.productionRecipe` (Task 1). **Produces:** `POST /restaurants/:rid/inventory/items/:id/produce { batches }`.

- [ ] **Step 1: Read** `services/stockMutator.service.js` `updateIngredientStock` signature + `sourceToLogType` (`'preparation'` → `'production'`), and `receivePurchaseOrder` as the controller style.
- [ ] **Step 2: Write failing test** (MongoMemoryServer): a made item with `productionRecipe = { components:[{A, qty:3},{B, qty:2}], batchYield:6 }`, components A=10/B=10 in stock; `produce({ batches:2 })` → A drops by 6, B by 4, the made item rises by 12; a `StockLog` exists for the made item with type `production`; the made item `costPerUnit` refreshes to `Σ(comp.qty×comp.cost)/batchYield`; `batches<=0` → 400; non-made item → 400.
- [ ] **Step 3: Run** `… node --test src/controllers/produce.test.js` — FAIL.
- [ ] **Step 4: Implement** `produce(req,res,next)`: validate item `kind:'made'` + `productionRecipe.components` present; `batches = Number > 0` else 400; build component deltas `-(batches×comp.quantity)` and the made delta `+(batches×batchYield)`; call `updateIngredientStock` so components log as **consumption** and the made item logs as **production** (use two calls if one source can't express both — components source `'order'`/`'stock_take'`-style consumption is wrong; use a dedicated approach: one call for component consumption with `source:'preparation'`-consumption semantics, one for the made item `source:'preparation'` production — pick the combination in Step 1 that yields component `type:'consumption'` + made `type:'production'`; if the mutator can't, set `referenceType` explicitly and accept its type, documenting the choice). Refresh `costPerUnit`. Add the route. Return the updated made item.
- [ ] **Step 5: Run the test** — PASS.
- [ ] **Step 6: Commit** — `feat(inventory): make-batch production endpoint`

---

### Task 4: Per-order packaging deduction + order hooks

**Files:** Create `server/src/services/packaging.service.js`; Modify `server/src/controllers/order.controller.js` (lines 584, 901, 2381, 2733); Test `server/src/services/packaging.service.test.js`
**Interfaces — Consumes:** `PackagingRule` (Task 2). **Produces:** `deductPackaging(order, restaurantId, meta)` + `restorePackaging(order, restaurantId, meta)`.

- [ ] **Step 1: Read** `controllers/order.controller.js` around 584/901 (the order object shape: `order.orderType`, `order.items[].menuItemId`/`quantity`) and 2381/2733 (restore sites), and `services/inventory.service.js` deduct/restore for the `updateIngredientStock` call shape.
- [ ] **Step 2: Write failing test** (MongoMemoryServer): given rules — bill `[{bag,1}]`, order_type `delivery → [{box,1},{fork,1}]`, dish `cornDogId → [{stick,1}]` — and an order `{ orderType:'delivery', items:[{menuItemId:cornDogId, quantity:3},{other,1}] }`, `deductPackaging` deducts bag×1, box×1, fork×1, stick×3 (qty-scaled per dish) through `updateIngredientStock` (one combined call; `referenceType:'order'`); `restorePackaging` re-adds the same; an order matching no rules → no writes.
- [ ] **Step 3: Run** `… node --test src/services/packaging.service.test.js` — FAIL.
- [ ] **Step 4: Implement** `packaging.service.js`: load active rules for the restaurant; sum deltas (bill once; order_type where `match===order.orderType`; dish where `match===String(menuItemId)`, ×line.quantity); `deductPackaging` applies negative deltas via `updateIngredientStock({ source:'order', referenceType:'order', referenceId: order._id })`; `restorePackaging` applies positives. Both no-op on empty. Wrap in try/catch (non-fatal — never block an order). Then **wire**: after `deductRecipeStock` at 584 + 901 call `await deductPackaging(order, restaurantId, {...})`; in the cancel path (2381) and void path (2733) call `restorePackaging` alongside `restoreRecipeStock` (for void, restoring whole-order packaging only on full cancel — for single-item void, skip packaging restore unless a dish rule applies to that item; keep it simple: restore packaging on full-order cancel only).
- [ ] **Step 5: Run the test** + start the server clean (`node --check` the controller) — PASS.
- [ ] **Step 6: Commit** — `feat(inventory): per-order packaging deduction + order hooks`

---

### Task 5: Pack-size receiving

**Files:** Modify `server/src/controllers/inventory.controller.js` (`receivePurchaseOrder`); Test `server/src/controllers/packSizeReceive.test.js`
**Interfaces — Consumes:** `Ingredient.purchase.stockPerUnit` (Task 1).

- [ ] **Step 1: Read** `receivePurchaseOrder` (the `receivedItems` → `stockUpdates` mapping + the `updateIngredientStock` call).
- [ ] **Step 2: Write failing test:** an ingredient with `purchase.stockPerUnit:9.6`; a receive line `{ ingredientId, receivedQty:2, receivedUnit:'purchase' }` → stock rises by `2×9.6=19.2`; a line with `receivedUnit:'stock'` (or absent) → rises by the raw `receivedQty` (today's behaviour); cost refresh unchanged.
- [ ] **Step 3: Run** `… node --test src/controllers/packSizeReceive.test.js` — FAIL.
- [ ] **Step 4: Implement:** in `receivePurchaseOrder`, when a received line carries `receivedUnit:'purchase'` AND the ingredient has `purchase.stockPerUnit`, convert `delta = receivedQty × stockPerUnit` before pushing to `stockUpdates`; else unchanged. Backward-compatible.
- [ ] **Step 5: Run the test** — PASS.
- [ ] **Step 6: Commit** — `feat(inventory): pack-size receiving (purchase-unit → stock-unit)`

---

### Task 6: AllStock — Bought/Made, pack-size, production recipe, Make-batch

**Files:** Modify `client/src/pages/owner/inventory/AllStock.jsx`, `client/src/api/inventory.js`; Test `…/__tests__/allStockItems.test.jsx`
**Interfaces — Consumes:** the model fields + `POST /items/:id/produce` (Tasks 1,3).

- [ ] **Step 1: Read** `AllStock.jsx` `IngredientDrawer` (the add/edit form) + `api/inventory.js`.
- [ ] **Step 2: Write failing test:** the item drawer shows a **Bought / Made** toggle; **Bought** reveals pack-size fields (purchase unit, stockPerUnit, packLabel) + an `isPackaging` checkbox, and submitting posts those on the ingredient; **Made** reveals a batch-recipe builder (component rows {ingredient, qty} + batchYield) and submitting posts `kind:'made'` + `productionRecipe`; a Made row shows a **Make batch** button that, on confirm of N batches, calls `produceBatch(rid, id, { batches:N })`.
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/allStockItems.test.jsx` — FAIL.
- [ ] **Step 4: Implement** (invoke ui-ux-pro-max): add the toggle + conditional fields to the drawer; `api/inventory.js` `produceBatch = (rid,id,body)=>axios.post(\`/restaurants/${rid}/inventory/items/${id}/produce\`, body)`; a Make-batch modal on Made rows (consume preview + confirm) → `produceBatch` → optimistic/refresh. Orange, ui/ components, inline SVG, no emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): AllStock bought/made + pack-size + make-batch`

---

### Task 7: Recipes & mixes — picker + sauce-blend note

**Files:** Modify `server/src/models/Recipe.js` (+`sauceBlendNote`), `client/src/pages/owner/inventory/RecipesMixes.jsx`; Test `…/__tests__/recipesBlend.test.jsx`
**Interfaces:** recipe lines can reference Made/packaging items (they're ingredients — no recipe-shape change); `Recipe.sauceBlendNote` saved.

- [ ] **Step 1: Read** `RecipesMixes.jsx` recipe builder (ingredient picker + the recipe POST shape) + `models/Recipe.js`.
- [ ] **Step 2: Write failing test:** add `sauceBlendNote: { type:String, trim:true }` to Recipe (server model — verify via a tiny model test OR assert the client posts it); client: the recipe builder's item picker lists **ingredients + Made items + packaging** (tagged); a **"Sauce blend (notes)"** text field saves into the recipe POST as `sauceBlendNote`.
- [ ] **Step 3: Run** the client test — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): Recipe model field; the picker sources all ingredients (Made tagged "MADE", packaging tagged); the blend-note field; include `sauceBlendNote` in the recipe save + show it on the recipe card. No emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): recipe picker (made/packaging) + sauce-blend note`

---

### Task 8: Order supplies — receive in purchase units

**Files:** Modify `client/src/pages/owner/inventory/OrderSupplies.jsx`; Test `…/__tests__/orderSupplies.test.jsx` (extend)
**Interfaces — Consumes:** Task 5's `receivedUnit:'purchase'`.

- [ ] **Step 1: Read** the `ReceiveModal` in `OrderSupplies.jsx`.
- [ ] **Step 2: Write failing test:** in the Receive modal, an item with a `purchase` pack size shows a unit toggle (e.g. "boxes" / "kg"); receiving in the purchase unit posts `{ ingredientId, receivedQty, receivedUnit:'purchase' }`; an item without a pack size posts as today (stock unit).
- [ ] **Step 3: Run** the test — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): per-row purchase-unit toggle (default to the purchase unit when present), pass `receivedUnit` through to the receive POST; a small "= N kg" preview. No emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): receive in purchase units (pack size)`

---

### Task 9: Packaging rules editor screen

**Files:** Create `client/src/pages/owner/inventory/PackagingRules.jsx`; Modify `client/src/App.jsx` (route), `client/src/pages/owner/inventory/InventoryHome.jsx` (a Manage tile), `client/src/api/inventory.js`; Test `…/__tests__/packagingRules.test.jsx`
**Interfaces — Consumes:** Task 2 CRUD.

- [ ] **Step 1: Read** `InventoryHome.jsx` (the Manage tile group + nav) + a Direction-D screen for the page shell pattern (header + back).
- [ ] **Step 2: Write failing test:** the screen lists rules; "Add rule" creates one with a scope select (Every order / By order type / By dish), a match (order-type dropdown or dish picker), and item rows {ingredient, qty}; submitting POSTs to `/inventory/packaging-rules`; toggling active PATCHes; delete removes. A home tile routes to `/inventory/packaging`.
- [ ] **Step 3: Run** `… npx vitest run src/pages/owner/inventory/__tests__/packagingRules.test.jsx` — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): the rules editor (full-width Direction-D shell, fixed back); `api/inventory.js` helpers (`listPackagingRules/createPackagingRule/updatePackagingRule/deletePackagingRule`); a Manage-group tile "Packaging" on the home → route `/inventory/packaging` (sibling route under the flag like the others). Orange, ui/ components, inline SVG, no emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): packaging rules editor`

---

### Task 10: Verification & no-regression

- [ ] **Step 1:** Full server inventory/order tests: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/inventoryItems.test.js src/controllers/packagingRule.test.js src/controllers/produce.test.js src/services/packaging.service.test.js src/controllers/packSizeReceive.test.js` — all pass. Plus the existing `src/services/stockMutator.service.test.js`, `src/services/restoreRecipeStock.test.js`, `src/controllers/unifiedInventory.controller.test.js` — still pass (no-regression).
- [ ] **Step 2:** Full client inventory suite `cd client && npx vitest run src/pages/owner/inventory/ && npm run build` — pass + clean.
- [ ] **Step 3:** Confirm `grep` for `currentStock` mutations shows only `stockMutator` + models (no new direct writes); legacy `InventoryPage.jsx` byte-unchanged (`git diff --stat` over the slice).
- [ ] **Step 4:** Confirm order create/cancel still succeed when there are NO packaging rules / no made items / no pack sizes (defaults = today's behaviour).
- [ ] **Step 5: Commit** — `test(inventory): verify engine phase + no-regression`

---

## Self-Review notes (author)
- **Spec coverage:** Items model + migration (T1) · PackagingRule (T2) · produce (T3) · packaging deduction+hooks (T4) · pack-size receive (T5) · AllStock UI (T6) · recipe picker+blend (T7) · receive UI (T8) · packaging screen (T9) · verify (T10). Every spec §2/§3/§4 item maps to a task.
- **One write path:** T3/T4/T5 all route through `updateIngredientStock`; T10 Step 3 asserts no new direct writes.
- **Backward-compat:** every new field optional/defaulted; T10 Step 4 asserts orders work with no new data.
- **Risk/Deferred (out of v1 scope):** The modifier-option `preparationId` remap (spec §2d step 3) is NOT implemented in v1. Folding Preparations without remapping modifier references creates a Made copy alongside the still-live Preparation, which risks two parallel sources of truth for one item. Therefore the Preparation→Made fold in `migrate-inventory-items.js` is **opt-in** (`--fold-preparations` flag / `{ foldPreparations: true }` option) and must NOT be enabled in production until the modifier remap is built and tested. The `kind:'bought'` backfill always runs (safe, additive). The `produce` StockLog typing (component consumption vs made production in one/two mutator calls) is the other open spot — T3 Step 1+4 resolve it against the real mutator.
- **Type consistency:** `produceBatch`/`receivedUnit:'purchase'`/`PackagingRule.scope` names consistent across server tasks (3/5/2/4) and client tasks (6/8/9).
