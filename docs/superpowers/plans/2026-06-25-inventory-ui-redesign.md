# Inventory UI/UX Redesign (Direction D) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the 12-tab, ~1,700-line inventory page with a task-tile home + focused job screens ("Direction D"), in the dashboard's orange design system — **UI only, reusing every existing endpoint/behaviour**, flag-gated with the legacy page left intact.

**Architecture:** A new `InventoryHome` (task tiles) under `client/src/pages/owner/inventory/`, with one focused screen per job (StockTakeToday, AllStock, Restock, OrderSupplies, RecipesMixes, InventoryReports, LogWaste) reached by **nested routes** under `/inventory`. Each screen **lifts the data-fetch/submit logic from the matching section of the legacy `InventoryPage.jsx`** (READ it; reuse the endpoints) and restyles with the shared `ui/` components. A `flags.inventoryHome` gate (default off) routes to the new home; legacy + the existing UnifiedInventoryPage stay untouched.

**Tech Stack:** React + Vite + react-router-dom + Tailwind + Vitest (node 22 x64). Server: **no changes** (all endpoints already exist).

## Global Constraints

- **UI ONLY** — no server / model / `stockMutator` changes. Reuse every existing endpoint, field, and behaviour. Engine ideas (units, packaging, etc.) are parked — out of scope. "Mixes" = existing **Preparations**; variance = existing register/stock-take.
- **Design system:** orange primary `#ea580c` (primary-600) for primary actions + active; orange-tint accents (`primary-50`/`primary-700`/`primary-200`); gray neutrals (text gray-900, hints gray-500, borders gray-200, dividers gray-100, page bg surface-50); amber (warning) = LOW, red (danger) = OUT. Reuse `client/src/components/ui/` (`Button` primary/secondary/ghost, `Input`, `Card`, `Badge`, `StatCard`, `PageHeader`, `Alert`, `EmptyState`, `Skeleton`). Icons = inline SVG (extend `components/icons`). **NO emoji.** Inter, rounded-xl cards, rounded-lg controls. Responsive (tiles 2-up→1-up; tables/lists single-column on narrow).
- **Gate:** new `Restaurant.flags.inventoryHome` (client-read only — NO server change needed; the field is read off the restaurant object) + `?home=true` override; default → existing `InventoryRouteGate` behaviour. **Legacy `InventoryPage.jsx` is NOT modified.**
- **Nested routes** under `/inventory` (`/inventory/take`, `/take`→`stock-take` etc.); back returns to home.
- Client tests: `cd client && npx vitest run <file>` (node 22 x64). Each task ends with `npm run build`. Do NOT commit `sdd/` files.

---

## File Structure (all NEW, under `client/src/pages/owner/inventory/`)
- `InventoryHome.jsx` — task-tile home + the in-area router (Task 1).
- `InventoryTile.jsx` — the reusable tile (Task 1).
- `StockTakeToday.jsx` (Task 2) · `AllStock.jsx` (Task 3) · `Restock.jsx` (Task 4) · `OrderSupplies.jsx` (Task 5) · `RecipesMixes.jsx` (Task 6) · `InventoryReports.jsx` (Task 7) · `LogWaste.jsx` (Task 8).
- `client/src/api/inventory.js` — NEW shared helpers (Task 1; extended per task) wrapping the existing endpoints.
- Modify: `client/src/pages/owner/InventoryRouteGate.jsx` (add the `home` slot + flag), `client/src/App.jsx` (pass the new home + nested routes). Legacy `InventoryPage.jsx` = **read-only reference**.

---

### Task 1: Gate + shell + Home (tiles) + shared api

**Files:**
- Create: `client/src/pages/owner/inventory/InventoryHome.jsx`, `client/src/pages/owner/inventory/InventoryTile.jsx`, `client/src/api/inventory.js`
- Modify: `client/src/pages/owner/InventoryRouteGate.jsx`, `client/src/App.jsx`
- Test: `client/src/pages/owner/inventory/__tests__/inventoryHome.test.jsx`

**Interfaces:**
- Produces: `InventoryHome` renders task tiles + nested-routes the job screens; `flags.inventoryHome`/`?home=true` gates it; `api/inventory.js` exports `getDashboard(rid)` → `axios.get('/restaurants/${rid}/inventory/dashboard')` and re-exports the `unifiedInventory.js` helpers for screens to consume.

- [ ] **Step 1: Read** `InventoryRouteGate.jsx` (the flag logic), `App.jsx:131-132` (the inventory routes), `api/unifiedInventory.js` (existing helpers), and skim `InventoryPage.jsx` headers + `components/icons` for available SVGs.

- [ ] **Step 2: Write the failing test** — `inventoryHome.test.jsx` (vitest; mock `react-router-dom` nav + `api/inventory.js` `getDashboard` → `{ totalIngredients:86, lowStockCount:4, totalStockValue:48200 }`, mock restaurant context): assert the home renders a **"Take today's stock"** tile, a **Restock** tile showing "4", and **All stock / Order supplies / Recipes & mixes / Reports** tiles; clicking a tile navigates to its route (assert the router `navigate` called with `/inventory/take` etc.). No emoji in output.

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/inventoryHome.test.jsx` — FAIL.

- [ ] **Step 4: Implement.**
  - `api/inventory.js`: `import * as u from './unifiedInventory.js'`; `export const { getUnifiedInventory, adjustIngredientStock, acceptSuggestedPar, acceptAllSuggestedPars } = u;` + `export const getDashboard = (rid) => axios.get(\`/restaurants/${rid}/inventory/dashboard\`);`
  - `InventoryTile.jsx`: a `Card`-styled tile — props `{ title, subtitle, icon, badge, alert, onClick }`; alert → orange-tint (`bg-primary-50 border-primary-200`), badge → orange pill. Touch target ≥56px. Inline SVG icon prop.
  - `InventoryHome.jsx`: `PageHeader` "Inventory" + status line; two tile groups (Every day: Take today's stock [hero, full-width], Restock [alert, low count], Log waste · Manage: All stock, Order supplies, Recipes & mixes, Reports). Fetch `getDashboard` for the counts. Each tile `navigate(\`/inventory/${slug}\`)`. Render an `<Outlet/>`-style nested view OR (simpler per the lean) use nested routes — see App.jsx wiring.
  - `InventoryRouteGate.jsx`: add `home` prop + `const homeOn = restaurant?.flags?.inventoryHome || params.get('home') === 'true'; if (homeOn) return home;` BEFORE the existing logic.
  - `App.jsx`: pass `home={<InventoryHome/>}` to the gate; add nested child routes for the job screens (`take`, `stock`, `restock`, `order`, `recipes`, `reports`, `waste`) rendering inside InventoryHome (or sibling routes that render the screen with a back-to-home header). (Implementer picks nested-route mechanism; keep `/inventory` = home.)

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): Direction-D home (task tiles) + gate + shared api`

---

### Task 2: Take today's stock (`StockTakeToday`)

**Files:** Create `client/src/pages/owner/inventory/StockTakeToday.jsx`; Test `…/__tests__/stockTakeToday.test.jsx`
**Interfaces:** Consumes `getUnifiedInventory(rid, date)` (Task 1). Reuses the legacy register/stock-take submit.

- [ ] **Step 1: Read** the legacy daily-stock/stock-take logic: `client/src/components/inventory/DailyStockTab.jsx` (the register fetch/submit + variance-reason flow + the `GET /inventory/daily-stock/:date` and submit endpoints) and `InventoryPage.jsx` StockTakeTab (~1333-1412, the `POST /inventory/stock-take` shape). **Pick the submit path** (register submit if it carries variance reasons; else stock-take) and reuse its exact request shape + validation.

- [ ] **Step 2: Write the failing test** — mock the unified/daily-stock fetch → 2 items in a category with `systemExpected`; render `StockTakeToday`. Assert: items grouped by category each show "should be ≈ <expected>" + a count input; typing a count ≠ expected shows a variance chip; a differing count surfaces a reason control; clicking Submit posts to the (chosen) endpoint with the counts + variance reasons; progress shows "1 of 2 counted". 

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/inventory/__tests__/stockTakeToday.test.jsx` — FAIL.

- [ ] **Step 4: Implement** (invoke ui-ux-pro-max): category-grouped list, faint expected, big count `Input`, amber variance chip + the existing reason picker on a gap, sticky footer "N of M counted · K variances" + a primary `Button` "Submit stock take". Tab/enter advances. Reuse DailyStockTab's fetch + submit logic (lift into this screen; do not modify the legacy file). Back-to-home affordance. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): daily Take-today's-stock screen`

---

### Task 3: All stock (`AllStock`)

**Files:** Create `client/src/pages/owner/inventory/AllStock.jsx`; Test `…/__tests__/allStock.test.jsx`
**Interfaces:** Consumes `getUnifiedInventory`, `adjustIngredientStock`. Reuses IngredientsTab CRUD.

- [ ] **Step 1: Read** `InventoryPage.jsx` IngredientsTab (~247-533) incl. the add/edit ingredient form (fields name/unit/category/supplier/currentStock/minimumStock/costPerUnit/expiryDate) + the `POST/PATCH/DELETE /inventory/ingredients` endpoints + the units/categories constants; and how preparations are listed (`GET /inventory/preparations`).

- [ ] **Step 2: Write the failing test** — mock the item fetch (ingredients + 1 preparation). Render `AllStock`. Assert: a searchable list with each item's name + stock + unit; a preparation shows a **MADE** tag; LOW items show a LOW tag and sort to top; the **All/Low/Out** filter narrows the list; the inline stepper / Update calls `adjustIngredientStock`; **+ Add item** opens the ingredient form and submitting posts the ingredient shape to `/inventory/ingredients`.

- [ ] **Step 3: Run** the test — FAIL.

- [ ] **Step 4: Implement** (ui-ux-pro-max): the simple list (`Card` rows), search + filter chips (orange-tint active), LOW/OUT `Badge`s, inline − / + stepper (or "Update") → `adjustIngredientStock`; MADE items inline (read-only stock + tag; edit routes to Recipes & mixes). **+ Add item** drawer reusing the ingredient form fields. Reuse IngredientsTab's CRUD calls. NO emoji.

- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): All-stock list + add/edit item`

---

### Task 4: Restock (`Restock`)

**Files:** Create `client/src/pages/owner/inventory/Restock.jsx`; Test `…/__tests__/restock.test.jsx`
**Interfaces:** Consumes `getUnifiedInventory`, `acceptSuggestedPar`, `acceptAllSuggestedPars`. Hands off to Order-supplies PO create (Task 5) via route/state.

- [ ] **Step 1: Read** the accept-par flow in `InventoryPage.jsx`/unified (`accept-suggested-par` single + `accept-all-suggested-pars` bulk) + how low/expiring items come from the unified payload (`belowPar`, `expiring`, `suggestedMinimumStock`).

- [ ] **Step 2: Write the failing test** — mock unified with 3 below-par items (one with a `suggestedMinimumStock`). Render `Restock`. Assert: the low list shows current vs par + deficit; **Accept suggested par** (single) calls `acceptSuggestedPar`; a bulk **Accept all** appears when ≥1 unset+suggested and calls `acceptAllSuggestedPars`; **Start order** navigates to the order screen with the low items (assert navigate called with the items in state/query).

- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): low/out + expiring sections, accept-par (single + bulk orange banner), **Start order** → `/inventory/order` with the low items prefilled. Reuse the existing endpoints. NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): Restock screen (accept-par + start order)`

---

### Task 5: Order supplies (`OrderSupplies`)

**Files:** Create `client/src/pages/owner/inventory/OrderSupplies.jsx`; Test `…/__tests__/orderSupplies.test.jsx`
**Interfaces:** Reuses SuppliersTab + PurchaseOrdersTab. Accepts prefilled low items (from Task 4) via route state/query.

- [ ] **Step 1: Read** `InventoryPage.jsx` SuppliersTab (~537-689) + PurchaseOrdersTab (~1416-1624): supplier CRUD fields + the PO create form (supplier + item rows {ingredient, qty, ₹/unit}), status transitions (draft/sent/partial/received/cancelled), and the **Receive** modal → `purchase-orders/${id}/status` (stock-up). 

- [ ] **Step 2: Write the failing test** — mock suppliers + POs. Render `OrderSupplies`. Assert: PO list with status badges; create-PO form adds item rows + posts to `/inventory/purchase-orders`; the Receive action posts the received quantities; Suppliers section CRUD posts to `/inventory/suppliers`; prefilled items (from a `start order` route state) appear as PO rows.

- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): two sections (Purchase orders + Suppliers) reusing the existing forms/endpoints, restyled; accept the prefilled low items. NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): Order supplies (POs + suppliers)`

---

### Task 6: Recipes & mixes (`RecipesMixes`)

**Files:** Create `client/src/pages/owner/inventory/RecipesMixes.jsx`; Test `…/__tests__/recipesMixes.test.jsx`
**Interfaces:** Reuses RecipesTab + PreparationsTab.

- [ ] **Step 1: Read** `InventoryPage.jsx` RecipesTab (~693-898; menu-item + yield + ingredient rows; cost/margin calc; `/inventory/recipes`) + PreparationsTab (~902-1097; name/category/price/yield/ingredient rows; deactivate; `/inventory/preparations`).

- [ ] **Step 2: Write the failing test** — mock recipes + preparations + menu items + ingredients. Render `RecipesMixes`. Assert: recipes show cost + **margin %** + yield; add/edit recipe posts the {menuItemId, yield, ingredients[]} shape; preparations ("Mixes") show calculated cost; add/edit prep posts; deactivate calls the prep deactivate.

- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): two sections (Recipes · Mixes) reusing the builders/endpoints, restyled (cards w/ cost/margin). NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): Recipes & mixes screen`

---

### Task 7: Reports (`InventoryReports`)

**Files:** Create `client/src/pages/owner/inventory/InventoryReports.jsx`; Test `…/__tests__/inventoryReports.test.jsx`
**Interfaces:** Reuses StockReportTab.

- [ ] **Step 1: Read** `InventoryPage.jsx` StockReportTab (~1144-1331): period (Daily/Monthly/Yearly) + date, the report endpoint, the movement table columns (opening/received/consumed/wasted/adjusted/closing/live/variance) + totals + **Export CSV**.

- [ ] **Step 2: Write the failing test** — mock the report endpoint. Render `InventoryReports`. Assert: period select + date drive the fetch; the table renders the columns + a totals row; Export CSV is present (and triggers the export fn). Stock-value summary shown.

- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): the report controls + table + CSV, restyled. Reuse the endpoint + CSV logic. NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): Reports screen`

---

### Task 8: Log waste (`LogWaste`)

**Files:** Create `client/src/pages/owner/inventory/LogWaste.jsx`; Test `…/__tests__/logWaste.test.jsx`
**Interfaces:** Reuses WasteTab.

- [ ] **Step 1: Read** `InventoryPage.jsx` WasteTab (~1628-1743): the log list + the form (ingredient, quantity, reason [Spoilage/Cooking Error/Over Portion/Breakage/Expired/Other], notes) → `POST /inventory/waste`.

- [ ] **Step 2: Write the failing test** — mock the waste list + ingredients. Render `LogWaste`. Assert: the log list renders; the form submits {ingredientId, quantity, reason, notes} to `/inventory/waste`; reason defaults to Spoilage.

- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): a simple waste form + recent-waste list, restyled. Reuse the endpoint. NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(inventory): Log waste screen`

---

### Task 9: Wiring, nav & verification

- [ ] **Step 1:** Ensure the owner nav "Inventory" entry, under `flags.inventoryHome`, lands on the new home; back affordances on each screen return to home; `?home=true` works as the tester override; `?legacy=true` still forces legacy.
- [ ] **Step 2:** Add a small `inventoryHome` toggle where superadmin restaurant flags are managed (mirror how `spotMapOrdering`/`unifiedInventoryPage` are toggled), so it can be flipped per restaurant. (Client-only flag read; if the superadmin flag UI needs the key listed, add it there — no other server change.)
- [ ] **Step 3:** Full client run: `cd client && npx vitest run src/pages/owner/inventory/ && npm run build` — all pass + clean.
- [ ] **Step 4: No-regression:** confirm `InventoryPage.jsx` (legacy) is byte-unchanged (`git diff --stat` shows it untouched) and the gate defaults to legacy when `inventoryHome` is off + no `?home`.
- [ ] **Step 5: Commit** — `feat(inventory): wire Direction-D nav + verification`

---

## Self-Review notes (author)
- **Spec coverage:** home/tiles (T1), stock-take (T2), all-stock+add (T3), restock+accept-par (T4), order/suppliers+POs (T5), recipes+mixes (T6), reports+CSV (T7), waste (T8), gate+nav+no-regression (T1/T9). Every legacy tab maps to a task.
- **No engine change:** all tasks read+reuse existing endpoints; legacy `InventoryPage.jsx` is reference-only and asserted untouched (T9 Step 4).
- **Type consistency:** `api/inventory.js` re-exports the `unifiedInventory.js` helpers + `getDashboard`; screens consume those names; route slugs (`take`/`stock`/`restock`/`order`/`recipes`/`reports`/`waste`) consistent T1↔T9.
- **Risk:** the stock-take submit path overlaps (register vs stock-take) — T2 Step 1 forces picking one + reusing its exact shape; the no-regression net is the untouched legacy page (gate off = identical). Each screen lifts (not rewrites) logic, so behaviour matches.
