# Unified Inventory — Phase D: Unified Inventory Page

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the three fragmented screens (Inventory ingredients list, Daily Stock register, Menu item stock toggles) with one page. One mental model, one API call, one render. Owner sees Current / Brain-expected / Par / Linked dishes in one table and toggles Register mode for EOD entry.

**Architecture:** New `GET /api/v1/restaurants/:rid/inventory/unified` endpoint returns the full picture per ingredient — current stock, par (+ suggested), brain-expected (if Growth+), daily register row, linked dishes with maxServable. Client renders a single table with a view-mode tab strip (All / Register / Alerts). Inline-edit calls the Phase A mutator; socket refreshes badges live. Legacy pages redirect.

**Depends on:** Phases A, B, C shipped and stable for ≥2 weeks.

**Tech Stack:** Node.js / Express / Mongoose | React 18 + Vite + Tailwind

**Spec:** `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md`

---

## File structure

### Server — new files

| Path | Responsibility |
|---|---|
| `server/src/controllers/unifiedInventory.controller.js` | `GET /inventory/unified` composing Ingredient + DailyStock + Recipe + brain |
| `server/src/routes/unifiedInventory.routes.js` | Routes |
| `server/tests/unifiedInventory.controller.test.js` | Integration tests |

### Server — modified

| Path | Change |
|---|---|
| `server/src/models/Restaurant.js` | Add `flags.unifiedInventoryPage` |
| `server/src/app.js` | Mount new routes, add redirect shims for legacy `/daily-stock` frontend callers |
| `server/src/models/MenuItem.js` | **Remove** `stockRemaining`, `dailyStock` (after shadow confirmed safe) |

### Client — new files

| Path | Responsibility |
|---|---|
| `client/src/pages/owner/UnifiedInventoryPage.jsx` | The new page |
| `client/src/components/inventory/InventoryTable.jsx` | Main table |
| `client/src/components/inventory/RegisterMode.jsx` | EOD variance review (preserves DailyStockTab logic) |
| `client/src/components/inventory/AlertsMode.jsx` | Low-stock + expiring list |
| `client/src/components/inventory/LinkedDishesCell.jsx` | Inline dish badges + drawer |
| `client/src/api/unifiedInventory.js` | API helpers |

### Client — modified / removed

| Path | Change |
|---|---|
| `client/src/App.jsx` | Route `/owner/inventory` → new page; redirect `/owner/daily-stock` → `/owner/inventory?view=register` |
| `client/src/pages/owner/InventoryPage.jsx` | **Delete after rollout** |
| `client/src/pages/owner/DailyStockTab.jsx` | **Delete after rollout** — logic migrated into `RegisterMode.jsx` |
| `client/src/pages/owner/MenuItems.jsx` | Remove stockRemaining badge (availability toggle stays) |

---

## Prerequisites

- [ ] Phase A live for ≥2 weeks, zero regressions.
- [ ] Phase B live for Growth+ (column works in Daily Stock today).
- [ ] Phase C live and populating suggestions.
- [ ] Analytics audit: any dashboard/export that reads `MenuItem.stockRemaining` has been identified and rewired. Run `rg "stockRemaining" server/ client/ sling-agentic-module/ -n` and enumerate callers.

---

## Task 1: Unified endpoint — skeleton + tests first

**Files:** `server/src/controllers/unifiedInventory.controller.js`, `server/tests/unifiedInventory.controller.test.js`

- [ ] **Step 1: Failing tests** for:
  - Response shape matches spec (date, ingredients[], summary).
  - Each ingredient includes `dailyRegister` (opening/systemExpected/closing/variance) when DailyStock exists for the date, or null when not.
  - `linkedDishes` populated from Recipe lookup.
  - `expectedStockNow` populated only for Growth+ cafes (feature-flag gate).
  - Missing `date` param → defaults to today.

- [ ] **Step 2: Stub controller:**

```js
export async function getUnifiedInventory(req, res) {
  throw new Error('NOT_IMPLEMENTED');
}
```

- [ ] **Step 3: Commit.** Message: `feat(inventory): unified inventory controller stub + failing tests`.

---

## Task 2: Unified endpoint — implementation

**Files:** `server/src/controllers/unifiedInventory.controller.js`

- [ ] **Step 1: Implement** — one request, parallel fetches:

```js
export async function getUnifiedInventory(req, res) {
  const { restaurantId } = req.params;
  const date = req.query.date ? new Date(req.query.date) : new Date();
  const dayStart = startOfDay(date);
  const dayEnd = endOfDay(date);

  const [ingredients, recipes, dailyStockDoc, restaurant] = await Promise.all([
    Ingredient.find({ restaurantId, isActive: { $ne: false } })
      .select('name unit category currentStock minimumStock suggestedMinimumStock suggestedMinimumStockBasis costPerUnit expiryDate')
      .lean(),
    Recipe.find({ restaurantId })
      .select('menuItemId ingredients')
      .lean(),
    DailyStock.findOne({ restaurantId, date: { $gte: dayStart, $lte: dayEnd } }).lean(),
    Restaurant.findById(restaurantId).select('plan flags').lean(),
  ]);

  // MenuItem lookup for linkedDishes (only those with recipes)
  const menuItemIds = [...new Set(recipes.map((r) => String(r.menuItemId)))];
  const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId })
    .select('name isAvailable availabilityMode')
    .lean();
  const miMap = Object.fromEntries(menuItems.map((m) => [String(m._id), m]));

  // Build ingredient -> recipes index
  const ingToRecipes = new Map();
  for (const r of recipes) {
    const mi = miMap[String(r.menuItemId)];
    if (!mi) continue;
    for (const ri of r.ingredients) {
      const key = String(ri.ingredientId);
      if (!ingToRecipes.has(key)) ingToRecipes.set(key, []);
      ingToRecipes.get(key).push({ recipe: r, menuItem: mi });
    }
  }

  // Optional brain expected stock (Growth+)
  let brainMap = {};
  const flagOn = hasPlanFeature(restaurant, 'brainExpectedStock');
  if (flagOn) {
    try {
      const b = await brainClient.get('/brain/expected-stock', {
        params: { restaurantId, ingredientIds: ingredients.map((i) => String(i._id)).join(',') },
      });
      brainMap = Object.fromEntries((b?.items || []).map((it) => [it.ingredient_id, it]));
    } catch (e) { /* non-fatal */ }
  }

  const dsMap = {};
  if (dailyStockDoc) {
    for (const e of dailyStockDoc.entries || []) {
      dsMap[String(e.ingredientId)] = e;
    }
  }

  const out = ingredients.map((i) => {
    const linked = (ingToRecipes.get(String(i._id)) || []).map(({ recipe, menuItem }) => {
      const perUnit = recipe.ingredients.find((x) => String(x.ingredientId) === String(i._id))?.quantity || 0;
      const maxServable = perUnit > 0 ? Math.floor((i.currentStock || 0) / perUnit) : 0;
      return {
        menuItemId: String(menuItem._id),
        name: menuItem.name,
        isAvailable: menuItem.isAvailable,
        availabilityMode: menuItem.availabilityMode,
        maxServable,
      };
    });
    const ds = dsMap[String(i._id)];
    const brain = brainMap[String(i._id)];
    return {
      _id: String(i._id),
      name: i.name,
      unit: i.unit,
      category: i.category,
      currentStock: i.currentStock || 0,
      minimumStock: i.minimumStock || 0,
      suggestedMinimumStock: i.suggestedMinimumStock,
      suggestedMinimumStockBasis: i.suggestedMinimumStockBasis,
      costPerUnit: i.costPerUnit,
      expiryDate: i.expiryDate,
      expectedStockNow: brain?.expected_stock_now ?? null,
      expectedConfidence: brain?.confidence ?? null,
      likelyVariance: brain?.likely_variance ?? null,
      dailyRegister: ds ? {
        openingStock: ds.openingStock,
        systemExpected: ds.systemExpected,
        closingStock: ds.closingStock,
        variance: ds.variance,
        varianceReason: ds.varianceReason,
        varianceNote: ds.varianceNote,
      } : null,
      linkedDishes: linked,
    };
  });

  const summary = {
    totalIngredients: out.length,
    belowPar: out.filter((o) => o.minimumStock > 0 && o.currentStock < o.minimumStock).length,
    expiring: out.filter((o) => o.expiryDate && daysUntil(o.expiryDate) <= 3).length,
    dishesAffected: [...new Set(out.flatMap((o) => o.linkedDishes.filter((d) => !d.isAvailable).map((d) => d.menuItemId)))].length,
  };

  res.json({ date: date.toISOString().slice(0, 10), ingredients: out, summary });
}
```

- [ ] **Step 2: Run tests until green.**

- [ ] **Step 3: Commit.** Message: `feat(inventory): implement unified inventory endpoint`.

---

## Task 3: Route + plan gate

**Files:** `server/src/routes/unifiedInventory.routes.js`, `server/src/app.js`

- [ ] **Step 1: Route** — does not itself require `brainSuggestedPar`/`brainExpectedStock`; those features just attach optional fields. Only requires owner/manager role and active plan.

```js
router.get('/:restaurantId/inventory/unified', requireOwnerOrManager, requireActivePlan, getUnifiedInventory);
```

- [ ] **Step 2: Mount in `app.js`** under `/api/v1/restaurants`.

- [ ] **Step 3: Commit.** Message: `feat(inventory): mount unified endpoint route`.

---

## Task 4: Feature flag + page shell

**Files:** `server/src/models/Restaurant.js`, `client/src/pages/owner/UnifiedInventoryPage.jsx`, `client/src/App.jsx`

- [ ] **Step 1: Add `flags.unifiedInventoryPage`** to Restaurant model.

- [ ] **Step 2: Route wiring in `App.jsx`:**

```jsx
// New
<Route path="inventory" element={<UnifiedInventoryPage />} />
// Redirect legacy (query-string preserves Register mode)
<Route path="daily-stock" element={<Navigate to="/owner/inventory?view=register" replace />} />
```

- [ ] **Step 3: Page shell** with three tabs: All ingredients / Register (EOD) / Alerts. Read `?view=` query param for initial mode; default `all`.

- [ ] **Step 4: Opt-in behind `?new=true`** initially — only render the new page if the query param is set OR `restaurant.flags.unifiedInventoryPage`. Otherwise fall back to legacy component.

- [ ] **Step 5: Commit.** Message: `feat(inventory): unified page shell with view tabs`.

---

## Task 5: All-ingredients table

**Files:** `client/src/components/inventory/InventoryTable.jsx`, `client/src/components/inventory/LinkedDishesCell.jsx`, `client/src/api/unifiedInventory.js`

- [ ] **Step 1: API helper:**

```js
export const getUnified = (rid, date) =>
  api.get(`/restaurants/${rid}/inventory/unified`, { params: date ? { date } : {} });
```

- [ ] **Step 2: Table columns:** Ingredient / Current (inline-edit) / Brain exp. / Par (+ suggestion accept) / Linked dishes / Actions.

- [ ] **Step 3: Inline-edit current:**
  - Input `type="number"` with blur → debounced save → call Phase A `updateIngredientStock` endpoint (via a `POST /inventory/ingredients/:id/adjust` route already exists for stock-take, or add a thin `PATCH` route that routes to mutator).
  - Optimistic update with rollback on error toast.

- [ ] **Step 4: LinkedDishesCell** — first 3 inline as badges, "+N more" opens a drawer listing all linked dishes with maxServable and isAvailable pill. ⏸ on dishes auto-sold-out; ⚠ on dishes below par that are still available.

- [ ] **Step 5: Socket integration** — listen on `restaurant:${rid}:menu` for `menu:availability_changed` → refresh the affected rows' linked dishes.

- [ ] **Step 6: Commit.** Message: `feat(inventory): unified inventory all-ingredients table`.

---

## Task 6: Register mode (migrate DailyStockTab logic)

**Files:** `client/src/components/inventory/RegisterMode.jsx`

- [ ] **Step 1: Lift logic** from `client/src/pages/owner/DailyStockTab.jsx` — preserve the entry model, autosave-on-blur, variance reason dropdown, submit button. Pull data from the unified endpoint (`dailyRegister` sub-object per ingredient) plus the `GET /daily-stock?date=...` endpoint if needed for additional fields.

- [ ] **Step 2: Add columns:** Opening / System expected / **Brain expected** / Closing / Variance / Reason.

- [ ] **Step 3: Autosave mirror through mutator.** Already wired in Phase A — confirm calling the same `PATCH /daily-stock/:id` endpoint is a no-op refactor (it now routes through mutator internally).

- [ ] **Step 4: Submit path unchanged.**

- [ ] **Step 5: Commit.** Message: `feat(inventory): Register mode inside unified page`.

---

## Task 7: Alerts mode

**Files:** `client/src/components/inventory/AlertsMode.jsx`

- [ ] **Step 1:** Render two sections — **Below par** (from `summary.belowPar` + ingredients array filter) and **Expiring within 3 days** (existing inventory-alerts endpoint or unified response).

- [ ] **Step 2:** Each row has a "Create PO" or "Run offer" action. Keep shallow — the existing `inventory-alerts` page deep-link stays for complex drill-down.

- [ ] **Step 3: Commit.** Message: `feat(inventory): Alerts mode inside unified page`.

---

## Task 8: MenuItem stockRemaining removal

**Files:** `server/src/models/MenuItem.js`, plus grep-driven callers

- [ ] **Step 1: Confirm all callers deleted or migrated to `isAvailable`.**
  ```bash
  rg "stockRemaining" server/ client/ customer-pwa/ fleet-pwa/ sling-agentic-module/ -n
  ```
  Expect zero hits outside the model. If anything remains, migrate to `isAvailable` first.

- [ ] **Step 2: Schema removal** — drop `stockRemaining` and `dailyStock` from MenuItem schema. Do **not** run a data-cleanup migration yet; MongoDB tolerates extra fields.

- [ ] **Step 3: Commit.** Message: `refactor(menu): remove stockRemaining field`.

- [ ] **Step 4: Follow-up PR (separate):** `db.menuitems.updateMany({}, { $unset: { stockRemaining: '', dailyStock: '' } })` as a one-off script in `server/scripts/`.

---

## Task 9: Legacy page retirement

- [ ] **Step 1: Delete** `client/src/pages/owner/DailyStockTab.jsx` and remove its route.
- [ ] **Step 2: Delete** `client/src/pages/owner/InventoryPage.jsx` if no remaining consumers.
- [ ] **Step 3: Remove** `stockRemaining` badge from `client/src/pages/owner/MenuItems.jsx`. Availability toggle stays.

- [ ] **Step 4: Commit.** Message: `chore(inventory): delete legacy inventory + daily-stock pages`.

---

## Task 10: Tests

- [ ] **Step 1: Controller test:** response shape snapshot for a cafe with recipes + daily stock + brain enabled.
- [ ] **Step 2: Controller test:** cafe without Growth+ → expectedStockNow is null, column hidden client-side.
- [ ] **Step 3: Playwright e2e (in `e2e/`):** owner edits a Current value → brain-expected column updates within 10 s (cache window), linked-dish badge flips if below threshold, socket event observed in dashboard tab.
- [ ] **Step 4: Commit.** Message: `test(inventory): unified page coverage`.

---

## Task 11: Rollout

- [ ] **Step 1: Ship behind `?new=true`** for 1 week. Internal testers only.
- [ ] **Step 2: Enable flag `flags.unifiedInventoryPage`** for 5 pilot cafes.
- [ ] **Step 3: Monitor analytics:** owner time-in-inventory baseline vs new page. Target: ≥30% drop.
- [ ] **Step 4: Redirect legacy routes** after 2 weeks clean.
- [ ] **Step 5: Remove opt-in flag + legacy components** after 4 weeks clean (Task 9 merge).

---

## Observability

- [ ] **Step 1: Page analytics** — time-in-page, view-tab transitions (all ↔ register ↔ alerts), inline-edit save counts.
- [ ] **Step 2: Endpoint latency** — `/inventory/unified` P95 < 500 ms for cafes with ≤200 ingredients.
- [ ] **Step 3: Brain call failure rate** — if >5% of unified responses fail to include brain data, alert on it.

---

## Out of scope

- Recipe editor (still a Menu concern, links out).
- Purchase Order creation (separate Orders flow).
- Waste log entry (stays on current screen).
- Multi-location inventory (out for all of v1).
