# Unified Inventory Architecture Design

**Date:** 2026-04-18
**Status:** Draft — awaiting review
**Scope:** Merge Ingredient / DailyStock / MenuItem stock into one reactive system with AI brain augmentation.

## Goal

Make `Ingredient.currentStock` the single source of truth for inventory. Everything downstream — menu availability, daily stock register expected values, par levels — becomes a reactive derivation. AI brain provides forecast values (expected stock, suggested par) to replace blind accounting deltas.

## Why

Today RestroBomb has three parallel stock systems that don't talk to each other:

1. `Ingredient.currentStock` — auto-updated by orders (via Recipe BOM), PO receive, DailyStock submit, manual stock-take. Read by brain orchestrators.
2. `DailyStock.entries[].closingStock` — owner-typed EOD count. Mirrors into `Ingredient.currentStock` only on Submit (and after the patch-autosave fix of 2026-04-18, also on blur).
3. `MenuItem.stockRemaining` / `isAvailable` — dish-level sellability. Decrements per order, resets at midnight via cron. Drives customer PWA "SOLD OUT" pill.

The user-visible break: owner fills closing stock in Daily Stock → `Ingredient.currentStock` updates → but `MenuItem.stockRemaining` stays at 0 until midnight, so customer menu keeps showing SOLD OUT. Proof: grep for `reset-stock` in `client/` returns zero hits — the client never calls the existing server endpoint that would bridge them.

Separately, AI brain quality is starved because:
- `Recipe.calculatedCost` goes stale (`recalcRecipeCost` defined but never called),
- `Ingredient.minimumStock` (par) defaults to 0 on every cafe → inventory alerts never fire,
- The rich `StockLog` event stream is invisible to the brain (zero references in `sling-agentic-module/`).

## Principles

1. **One source of truth.** `Ingredient.currentStock` is the only place raw stock lives. Menu availability is computed, not stored as a counter.
2. **One write path.** Every stock mutation goes through one central helper. No writer skips the ripple.
3. **Owner intent is sticky.** Manual overrides from the owner (e.g. "mark sold out" on a dish that has stock) are respected. Auto-logic never stomps on deliberate owner action.
4. **Brain augments, never replaces.** Expected values and suggested pars are shown alongside human-entered numbers, not substituted for them.
5. **Phased rollout.** Each phase ships independently and delivers visible user value. Later phases do not block earlier ones from shipping.

## High-level architecture

```
Writers  ─┐
Orders    │        ┌──────────────────────────────┐          ┌─────────────────────┐
PO recv   │        │                              │          │ recomputeAvailab... │
DailyPch ─┼──────▶ │  updateIngredientStock()     │─────────▶│ for linked Menu     │
DailySub  │        │   (central mutator)          │          │ (honors manual)     │
Manual    │        │                              │          └─────────┬───────────┘
Waste    ─┘        └──┬───────────────────────────┘                    │
                      │                                                │
                      │  writes StockLog event                         │ emits socket
                      ▼                                                ▼
              Ingredient.currentStock                       customer PWA refresh


Brain ──▶ expected_stock (per-ingredient forecast, on-demand)
Brain ──▶ par_suggester (nightly, fills minimumStock gaps)

UI ─── unified inventory page ── reads all of the above in one table
```

---

## Phase A — Ingredient → Menu bridge

**Ships:** immediate fix for the reported SOLD OUT bug, plus a clean foundation for later phases.

### Data model changes

**`MenuItem.js`** (new fields):

```js
availabilityMode: { type: String, enum: ['auto', 'manual'], default: 'auto' }
manualUnavailableUntil: { type: Date, default: null }  // optional expiry for manual sold-out
manualToggledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null }
manualToggledAt: { type: Date, default: null }
```

- `availabilityMode: 'auto'` — `isAvailable` is driven by recipe BOM + ingredient stock.
- `availabilityMode: 'manual'` — owner has explicitly toggled, auto-logic stops touching it until the mode resets (at midnight OR when owner clicks "Use auto").
- `manualUnavailableUntil` — optional "back at" time; when passed, auto-recompute resumes.
- `manualToggledBy` + `manualToggledAt` — audit trail for who flipped the manual override and when.
- `stockRemaining` and `dailyStock` remain writable for now (legacy), but become derived-only in Phase D.

**No `Ingredient` changes in this phase.**

**No Recipe schema changes.** Existing `Recipe.ingredients[]` is the BOM.

### Recipe unit convention (must validate before Phase A rollout)

`Recipe.ingredients[].quantity` is a raw number. Today `deductRecipeStock` does plain subtraction against `Ingredient.currentStock` — there is **no runtime unit conversion**. For the math to be correct, **every Recipe quantity must already be in the Ingredient's stored unit** (e.g. if paneer is tracked in `kg`, a Recipe that uses 200 g must store `0.2`, not `200`).

Before rolling out Phase A to any cafe:
1. Add a migration validator script: for each Recipe ingredient, compare `RecipeIngredient.unit` (if set) to `Ingredient.unit`; flag mismatches.
2. Reject Recipe save in `inventory.controller.js` (Recipe create/update) if units mismatch without an explicit conversion factor.
3. Surface unit field alongside quantity in the Recipe editor UI.

Variant-specific recipes (Half portion vs Full portion using different quantities) are **not supported in v1** — a MenuItem's single Recipe applies to all variants. Documented as a known limitation.

### Combos and modifiers

- **Combos** (`MenuItem.isCombo` with `comboItems[]`): no own Recipe. `maxServable` for a combo = `min` across its component MenuItems' `maxServable`. Recomputer resolves combos one level deep after resolving leaf dishes.
- **Modifier options linked to Preparations** (`MenuItem.modifierGroups[].options[].preparationId`): the **dish remains available** even if a modifier option's Preparation can't be fulfilled — only the specific option is marked unavailable. This requires a new per-option availability flag (deferred to Phase A.1 follow-up; v1 recomputer ignores modifier constraints and only uses the base Recipe).

### Central mutator

New file: `server/src/services/stockMutator.service.js`

```js
/**
 * Single write path for Ingredient.currentStock.
 * Every caller routes through this. No direct $set/$inc on Ingredient.currentStock elsewhere.
 *
 * @param {ObjectId} restaurantId
 * @param {Array<{ ingredientId, delta?, set? }>} updates  // pass either delta (add/subtract) OR set (absolute)
 * @param {Object} meta
 *   @param {'order'|'purchase_order'|'daily_stock'|'waste_log'|'stock_take'|'manual'|'preparation'} source
 *   @param {ObjectId} [referenceId]
 *   @param {ObjectId} [performedBy]
 *   @param {String}   [note]
 * @returns {Promise<{ affectedMenuItemIds: string[] }>}
 */
export async function updateIngredientStock(restaurantId, updates, meta) {
  // 1. Build bulkWrite ops on Ingredient.currentStock (delta = $inc, set = $set)
  // 2. Build StockLog rows (type matches source; quantity = signed delta — for 'set', compute delta from prior value)
  // 3. Execute ingredient bulkWrite
  // 4. Insert StockLog rows
  // 5. Call recomputeAvailability(restaurantId, changedIngredientIds) → returns affectedMenuItemIds
  // 6. If affected MenuItems exist, emit socket 'menu:availability_changed' to customer-pwa room for restaurantId
  // 7. Return { affectedMenuItemIds }
}
```

Idempotency: for `set` operations, we read the prior value, compute delta, and write both the new value and the delta StockLog. Concurrent writers are handled via `findOneAndUpdate` returning prior doc.

### Availability recomputer

New function: `recomputeAvailability(restaurantId, ingredientIds)` in `stockMutator.service.js`:

```
1. Find all Recipes where recipe.ingredients.ingredientId ∈ ingredientIds
2. Drop orphan recipes (MenuItem lookup returns null → skip; clean up in a separate job)
3. Deduplicate menuItemIds
4. For each MenuItem in batch:
     a. Skip if availabilityMode === 'manual' and (manualUnavailableUntil is null OR in the future)
     b. For each Recipe ingredient:
        - If linked Ingredient.isActive === false → maxServable = 0, stop
        - Else: compute floor(Ingredient.currentStock / recipe.ingredient.quantity)
     c. maxServable = min over all recipe ingredients
     d. newIsAvailable = (maxServable > 0)
     e. If newIsAvailable !== menuItem.isAvailable → $set isAvailable, record change
5. After leaf dishes resolved, resolve combos:
     a. Find combos (isCombo: true) whose components changed in step 4
     b. comboMaxServable = min across comboItems[].menuItemId's computed maxServable
     c. Apply step 4.d / 4.e semantics
6. Return list of MenuItem ids whose isAvailable actually changed
```

Manual mode expiry: a lightweight cron (every 5 min) resets `availabilityMode: 'manual' → 'auto'` for items whose `manualUnavailableUntil` has passed, and recomputes.

Dishes **without a Recipe** are never auto-toggled in either direction. Owner keeps full manual control.

**Orphan recipe cleanup:** a nightly job deletes Recipe docs whose `menuItemId` no longer resolves to a MenuItem. Not in Phase A's critical path — just a housekeeping cron added alongside.

### Refactor: the 7 existing writers

Every place that mutates `Ingredient.currentStock` moves to `updateIngredientStock`:

| # | Current location | Source tag |
|---|---|---|
| 1 | `server/src/services/inventory.service.js:109-115` (deductRecipeStock bulkWrite) | `order` (or `preparation` for modifier-linked) |
| 2 | `server/src/controllers/inventory.controller.js:496` (PO receive) | `purchase_order` |
| 3 | `server/src/controllers/dailyStock.controller.js:263` (patchDailyStock mirror, added 2026-04-18) | `daily_stock` |
| 4 | `server/src/controllers/dailyStock.controller.js:302-308` (submitDailyStock bulkWrite) | `daily_stock` |
| 5 | `server/src/controllers/dailyStock.controller.js:327` (reopen resets closing → need mutator replay or explicit skip) | `daily_stock` |
| 6 | `server/src/controllers/inventory.controller.js:585` (waste) | `waste_log` |
| 7 | `server/src/controllers/inventory.controller.js:722` (stock-take) | `stock_take` |

**Batch semantics for `deductRecipeStock`:** a single order produces one call to `updateIngredientStock` with the full array of ingredient deltas (recipe + preparation aggregated). That call writes one StockLog batch and triggers **one** availability recompute — not one per ingredient. This is critical to avoid N recompute storms per order.

After refactor, grep for `currentStock` outside `stockMutator.service.js` and `models/` should return only reads.

### Socket event

`server/src/sockets/order.socket.js` — add:

```js
// Emitted after availability flip
io.to(`restaurant:${restaurantId}:menu`).emit('menu:availability_changed', {
  restaurantId,
  changes: [{ menuItemId, isAvailable, reason }]
});
```

Listeners that must join `restaurant:${rid}:menu`:

- **Customer PWA** — `customer-pwa/src/orderSocket.js` joins on session start. On event, invalidate the cached menu payload and refetch the affected items (or the whole menu if >5 changes in 1 second — simple batching).
- **Dashboard** — `client/src/api/` socket handler. Owner's Menu page and Unified Inventory page listen for visual badge refresh.
- **KDS** — `client/src/pages/kitchen/`. Kitchen needs to know when a dish has auto-become unavailable so they can flag orders already in progress. Emits a passive toast, does not auto-cancel.
- **Fleet PWA** — rider app does **not** listen (availability is a dine-in / delivery-order-time concern, not rider-time).

### Outbound availability sync (aggregators)

When `menu:availability_changed` fires for a restaurant that has Dyno / Swiggy / Zomato integration enabled (`restaurant.integrations.aggregators[*].enabled`), the server also pushes availability updates to each aggregator's availability API:

- Enqueue into existing `aggregator.sync` queue (see `2026-04-XX Dyno aggregator integration` spec) with payload `{ menuItemId, isAvailable, source: 'stock' }`.
- Aggregator-specific adapters translate to their API shape (e.g. Swiggy item availability endpoint).
- Failure is non-fatal — logged and retried by the queue, does not block the dashboard/PWA emit.

This prevents the common failure mode where a dish is auto-sold-out in Restrobomb but still orderable on Swiggy → refund/cancellation.

### API changes

New endpoint:

```
POST /api/v1/restaurants/:restaurantId/menu/items/:itemId/availability
body: { available: boolean, reason?: string, until?: ISOString }
```

Sets `availabilityMode: 'manual'`, `isAvailable = available`, `unavailableReason = reason`, `manualUnavailableUntil = until`.

Also:

```
POST /api/v1/restaurants/:restaurantId/menu/items/:itemId/availability/reset
```

Flips `availabilityMode` back to `auto` and triggers recompute.

### UI changes (minimum for Phase A)

Existing Menu page already has an availability toggle. Wire it to the new endpoints so it sets manual mode. Small "Auto" pill on each row indicating current mode.

**No Daily Stock UI change in Phase A** — the 2026-04-18 autosave fix already covers live updates. Phase A just makes those updates ripple to menu availability.

### Testing

Integration tests to add (`server/tests/` or equivalent):

1. Place order depleting ingredient below recipe threshold → linked MenuItem.isAvailable flips to false, socket event fires.
2. PATCH DailyStock closingStock raising an ingredient back above threshold → linked MenuItem.isAvailable flips to true.
3. Owner POSTs manual availability: false → auto-recompute cannot flip it to true until reset.
4. `manualUnavailableUntil` in the past → background cron resets to auto.
5. MenuItem with no Recipe → auto-logic never touches it regardless of ingredient changes.

Unit tests:

1. `recomputeAvailability` maxServable math with fractional recipe quantities.
2. `updateIngredientStock` idempotency when same request replayed.

### Rollout

1. Land behind `Restaurant.flags.unifiedInventory: { type: Boolean, default: false }`.
2. Deploy with shadow mode first: mutator runs, logs would-be menu flips, does not write isAvailable.
3. Flip the flag for one pilot cafe, observe for 48 hours.
4. Expand to all Growth+ cafes, then all.
5. Remove the flag after 2 weeks of clean operation.

### Out of scope for Phase A

- Recipe coverage enforcement during onboarding (Phase A honors manual-only for dishes without Recipe).
- `MenuItem.stockRemaining` removal (kept as-is; still ticks down per order for backwards compat).
- Brain anything.

---

## Phase B — Brain expected value

**Ships:** a third column in Daily Stock (and later unified page) showing what AI says the owner "should" have in stock right now.

### New brain orchestrator

New file: `sling-agentic-module/src/orchestrator/expected_stock.py`

Contract:

```python
async def get_expected_stock(
    restaurant_id: str,
    ingredient_ids: list[str] | None = None,
    at_time: datetime | None = None,  # default: now
) -> dict:
    """
    Returns per-ingredient expected stock at `at_time`, based on:
      - Opening stock at start of day (from DailyStock or StockLog backfill)
      - Orders placed today so far (Ingredient consumption via Recipe BOM)
      - Historical hourly consumption pattern (last 4 weeks, same weekday)

    Response:
    {
      "as_of": "2026-04-18T14:30:00",
      "items": [
        {
          "ingredient_id": "...",
          "name": "Paneer",
          "unit": "kg",
          "opening_stock": 5.0,
          "consumed_so_far": 2.3,     # from StockLog today
          "expected_additional_consumption": 1.4,  # forecast for remainder of day through at_time
          "expected_stock_now": 1.3,
          "confidence": "high" | "medium" | "low" | "insufficient_data",
          "basis": "4 weeks × Thursday pattern + today's orders"
        }
      ]
    }
    """
```

Algorithm:

1. Pull today's opening from DailyStock (or StockLog sum before today-start).
2. Pull today's `StockLog` events (`type: 'consumption' | 'production' | 'waste'`) up to `at_time`.
3. Compute `consumed_so_far = -sum(signed_quantity)`.
4. Forecast `expected_consumption_by_now` from 4 weeks of same-weekday StockLog, scaled to today's order volume ratio (today's orders count so far / historical avg at same hour).
5. `expected_stock_now = opening - max(consumed_so_far, expected_consumption_by_now)`.
6. Confidence: `high` if 4+ weeks of data and ≥20 order-days for this ingredient, `medium` if 2-4 weeks, `low` if 1 week, `insufficient_data` otherwise.

Variance signal:

- If `abs(actual_currentStock - expected_stock_now) / expected_stock_now > 0.2` → flag in response as `likely_variance: true`. Owner reviews this as a candidate for theft/waste/spillage.

### Node endpoint

`server/src/routes/brain.routes.js`:

```
GET /api/v1/restaurants/:rid/brain/expected-stock?ingredientIds=a,b,c
```

Proxies to `brainClient.get('/brain/expected-stock', ...)`. Response cached 10 minutes in memory per restaurant.

Plan gate: `brainExpectedStock` feature (Growth+).

### UI integration

**Daily Stock tab** (`client/src/pages/owner/DailyStockTab.jsx`):

Add column between "System expected" and "Closing stock":

| Opening | System expected | **Brain expected** | Closing | Variance |

Hover tooltip: "Based on 4 weeks of usage patterns + today's orders so far. Confidence: high."

If `confidence: insufficient_data`, show "—" and tooltip "Still learning this ingredient."

### Testing

1. Mock brain response → UI renders expected column with tooltip.
2. `confidence: insufficient_data` renders "—" not a number.
3. Endpoint caches properly (repeat call within 10 min hits cache).
4. Python: algorithm unit tests with synthetic StockLog data — first-day cafe returns `insufficient_data`; 4-week cafe returns finite forecast.

### Rollout

- Ship behind plan gate (Growth+ only).
- Ship Node endpoint first (returning `{ items: [] }` if Python orchestrator not live).
- Deploy Python orchestrator second — UI starts showing values.

### Out of scope for Phase B

- Storing forecast history (snapshots) for accuracy tracking — Phase B is on-demand only.
- Using brain-expected as the variance source for `submitDailyStock` — still uses `systemExpected`.

---

## Phase C — Suggested par

**Ships:** every ingredient gets a brain-suggested `minimumStock` value, with a one-tap Accept in the UI. Fixes the "par = 0 so alerts never fire" problem across the fleet.

### Data model changes

**`Ingredient.js`**:

```js
suggestedMinimumStock: { type: Number, default: null },
suggestedMinimumStockAt: { type: Date, default: null },
suggestedMinimumStockBasis: { type: String, default: null }  // e.g. "4-week avg × 2-day lead × 1.2 safety"
```

Brain writes all three. User writes only `minimumStock` (copies from `suggestedMinimumStock` on Accept).

### New brain orchestrator

New file: `sling-agentic-module/src/orchestrator/par_suggester.py`

Contract:

```python
async def compute_and_store_par_suggestions(restaurant_id: str) -> dict:
    """
    For each active ingredient:
      1. Compute avg_daily_usage from last 4 weeks (sum of consumption/production StockLog / 28 days).
      2. Fetch lead_time_days from restaurant.integrations.suppliers[ingredient.supplierId].leadTimeDays (default 2).
      3. safety_buffer_pct = 0.2 (20%).
      4. suggested = ceil(avg_daily_usage × lead_time_days × (1 + safety_buffer_pct)).
      5. Write back to Ingredient.suggestedMinimumStock via MongoDB update.
      6. Record basis string.

    Returns: { updated: int, skipped_insufficient_data: int }
    """
```

Skip (leave null) ingredients with <2 weeks of history.

### Nightly cron

`sling-agentic-module/src/services/cron.py` (or new scheduled task) runs `par_suggester` at 02:00 IST for every restaurant with active Growth+ plan. Staggered by restaurantId hash to spread load.

On the Node side, we already have `cron.service.js` — but this runs inside the Python brain, scheduled via FastAPI's background task on app startup (or an APScheduler equivalent, depending on existing pattern). No new Node cron.

### Node endpoint

```
POST /api/v1/restaurants/:rid/inventory/ingredients/:ingredientId/accept-suggested-par
```

Copies `suggestedMinimumStock → minimumStock` and emits `inventory:par_accepted` socket for the owner's dashboard.

Optional bulk:

```
POST /api/v1/restaurants/:rid/inventory/accept-all-suggested-pars
body: { onlyUnset?: boolean }  // default true — only fills ingredients where minimumStock === 0
```

### UI integration

**Inventory page** — on each ingredient row, if `suggestedMinimumStock` is set and differs from `minimumStock`:

```
Par: 0   [Suggested: 5 kg · Accept]
            ↑ hover: "Based on 4-week avg 2 kg/day × 2-day lead × 20% buffer"
```

Bulk banner when many ingredients have unaccepted suggestions: "Brain suggests par levels for 23 ingredients. [Accept all] [Review]"

### Testing

1. `par_suggester` against synthetic StockLog → correct math.
2. Ingredient with <2 weeks of data → `suggestedMinimumStock` stays null.
3. Accept endpoint copies value and nothing else.
4. Bulk accept with `onlyUnset: true` skips ingredients where user already set a par.
5. Inventory alerts fire correctly post-accept.

### Rollout

- Ship data model migration (add fields, null defaults) — safe.
- Ship Python orchestrator + cron, let it populate fields for all Growth+ cafes over a few nights.
- Ship Node endpoint + UI last. Accept banner starts appearing once fields are populated.

### Out of scope for Phase C

- Auto-accepting par suggestions (always requires owner confirmation).
- Supplier lead-time editor UX (uses default 2 days until a supplier screen exists — tracked separately).

---

## Phase D — Unified inventory page

**Ships:** one screen replaces three tabs. Owner thinks "inventory" = one mental model.

### Removed/merged screens

- `client/src/pages/owner/InventoryPage.jsx` (ingredients list) — merged
- `client/src/pages/owner/DailyStockTab.jsx` — merged (now a mode within unified page)
- MenuItem stock toggles on the Menu page — availability controls remain on Menu page (that's a menu concern); but stock counters (`stockRemaining` badges) disappear

### Route

- New: `/owner/inventory` (redesigned)
- Redirect: `/owner/daily-stock` → `/owner/inventory?view=register`

### Data shape (new endpoint)

```
GET /api/v1/restaurants/:rid/inventory/unified?date=YYYY-MM-DD
```

Response:

```json
{
  "date": "2026-04-18",
  "ingredients": [
    {
      "_id": "...",
      "name": "Paneer",
      "unit": "kg",
      "category": "Dairy",
      "currentStock": 2.1,
      "minimumStock": 5,
      "suggestedMinimumStock": 5,
      "costPerUnit": 320,
      "expectedStockNow": 1.8,
      "expectedConfidence": "high",
      "dailyRegister": {
        "openingStock": 5.0,
        "systemExpected": 2.5,
        "closingStock": 2.1,
        "variance": -0.4,
        "varianceReason": null
      },
      "linkedDishes": [
        { "menuItemId": "...", "name": "Paneer Tikka", "maxServable": 5, "isAvailable": true },
        { "menuItemId": "...", "name": "Palak Paneer", "maxServable": 4, "isAvailable": true }
      ]
    }
  ],
  "summary": {
    "totalIngredients": 48,
    "belowPar": 6,
    "expiring": 2,
    "dishesAffected": 3
  }
}
```

One endpoint, one render.

### UI

Primary table:

| Ingredient | Current | Brain exp. | Par | Linked dishes | Actions |
|---|---|---|---|---|---|
| Paneer | **2.1** kg | 1.8 kg (high) | 5 kg | Paneer Tikka, Palak Paneer | — |
| Tomato | **8** kg | 7.5 kg | 10 kg — [Accept: 12] | — | — |
| Milk | **1** L ⚠ | 3 L (high) | 6 kg | Masala Chai ⏸️ | — |

- Inline-edit **Current**. Blur → `updateIngredientStock` → whole row refetches (or optimistic with rollback on error).
- "⏸" badge on a linked dish = currently sold out (auto) because this ingredient is low.
- "⚠" badge = below par.
- Top-of-page tab strip: `All ingredients · Register (EOD) · Alerts`.

`Register` mode surfaces the Daily Stock variance review UX inline, with columns: Opening / System expected / Brain expected / Closing / Variance / Reason. Existing DailyStockTab logic is preserved; only the chrome moves.

### Socket-driven updates

Same `menu:availability_changed` event from Phase A also refreshes the unified page's "Linked dishes" badges in real time.

### Testing

- Unified endpoint returns consistent data across ingredients + register + availability.
- Inline edit triggers full ripple (mutator → availability recompute → socket → linked-dish badge updates).
- Register mode feature parity with old DailyStockTab (all autosave behavior preserved).

### Rollout

- Ship as opt-in via `/owner/inventory?new=true` flag for one week.
- Default on for pilot cafes.
- Redirect old routes after 2 weeks of clean behavior.
- Remove legacy `InventoryPage.jsx` + `DailyStockTab.jsx` after 4 weeks.

### Out of scope for Phase D

- Recipe editor (separate Menu concern, links out).
- Purchase Order creation (separate flow).
- Waste log entry (separate flow).

---

## Cross-cutting concerns

### Recipe coverage — the silent dependency

Phases A, B, and D all assume MenuItems have Recipes. Phase C does not (it only needs StockLog history).

Today we have no data on Recipe coverage per cafe. Before Phase A rollout:

1. Add an admin dashboard panel: "Recipe coverage: X/Y menu items have recipes" per restaurant.
2. Add an owner nag banner in the Menu page when coverage < 80%: "Add recipes to unlock auto sold-out and margin insights."
3. Provide a bulk recipe entry wizard (future — not in this spec).

Dishes without recipes **do not block Phase A rollout** — they simply stay in manual mode. Auto-bridge only activates per-dish as recipes are added.

### Brain cost calculation kept fresh

This is a pre-requisite from the earlier audit, called out in the spec to ensure it lands alongside Phase B:

- Hook `recalcRecipeCost` into:
  - PO receive (`inventory.controller.js:496`) — after `costPerUnit` update, recalc all Recipes using this ingredient.
  - Ingredient edit that changes `costPerUnit` — same.
  - Nightly cron — full refresh for every Recipe with `lastCostCalculatedAt > 7 days ago`.
- Fix `pricing_suggestions.py:43,83` to read `Recipe.calculatedCost` (via `menuItemId` join) instead of the non-existent `MenuItem.cost`.

Without this, Menu Doctor quadrants drift and Pricing Suggestions returns garbage — neither has anything to do with the unified inventory UI but both share the same cost pipeline.

### Feature flags

```js
Restaurant.flags = {
  unifiedInventory: Boolean,      // Phase A (controls central mutator + menu bridge)
  brainExpectedStock: Boolean,    // Phase B (UI column gate, Growth+ only)
  brainSuggestedPar: Boolean,     // Phase C (Accept UX gate)
  unifiedInventoryPage: Boolean,  // Phase D (new page rollout)
}
```

All default false; flipped per cafe during pilot, then defaulted true.

### Observability

New metrics to track:

- `updateIngredientStock.calls_per_source` — sanity-check that all writers routed through it.
- `recomputeAvailability.latency_ms` — P95 should stay <200ms at peak.
- `menu.availability_changed.emit_count` — expect burst during POS hours.
- `brain.expected_stock.forecast_error` — absolute delta between forecast and actual measured at EOD; used to iterate the model.
- `par_suggestion.accept_rate` — cafes accepting defaults vs overriding.

### Risks and mitigations

| Risk | Mitigation |
|---|---|
| Owner marks dish "sold out" manually, auto-logic fights them | `availabilityMode: 'manual'` sticks until owner resets or midnight. |
| Cafe has no recipes → Phase A does nothing for them | Dishes without Recipes stay manual; Phase A adds no regression. Nag owner to add recipes. |
| Socket event flood during peak service (every order → availability check) | Debounce `menu:availability_changed` emits per-restaurant to max 1/sec with batched `changes[]` payload. |
| Brain forecast wildly wrong in first weeks | `confidence: insufficient_data` suppresses the UI column entirely until data accumulates. |
| Concurrent writers race on `currentStock` | Mutator uses `findOneAndUpdate` with $inc/$set atomically; StockLog write is idempotent via orderId+ingredientId referenceType composite. |
| Par suggestion acceptance is low → par gaps persist | Bulk-accept banner + onboarding step in Phase C. |
| `MenuItem.stockRemaining` legacy writes during Phase A cause divergence | Phase A keeps stockRemaining ticking as shadow data; Phase D removes it from schema. |

### Migration & data integrity

- Phase A adds two fields to MenuItem (`availabilityMode`, `manualUnavailableUntil`). Defaults = `'auto'` and `null` respectively — existing documents migrate by default, no backfill script needed.
- Phase C adds three fields to Ingredient. Same story.
- No destructive migrations. No existing data lost.

### Plan-tier gating

| Feature | Tier |
|---|---|
| Phase A (auto sold-out from stock) | All tiers (core correctness fix) |
| Phase B (brain expected stock) | Growth+ |
| Phase C (brain suggested par) | Growth+ |
| Phase D (unified page) | All tiers, but Growth+ sees brain columns enabled |

### Backwards compatibility

- All existing endpoints continue to work.
- Legacy Daily Stock route redirects to unified page in Phase D.
- Removal of `stockRemaining` from MenuItem happens only in Phase D — still populated as a shadow until then.

---

## Dependencies between phases

```
Phase A ──┬─▶ Phase B  (B UI needs A's Ingredient→Menu link to be meaningful)
          │
          ├─▶ Phase C  (C is independent data-wise but benefits from A's mutator for writes)
          │
          └─▶ Phase D  (D is the merged UI; needs A, B, C data contracts)
```

- Phase A must ship first; everything hangs off the mutator.
- Phase B and Phase C can ship in either order (or in parallel) after A.
- Phase D ships last.

---

## Success metrics (per phase)

| Phase | Shipped if… |
|---|---|
| A | Reported SOLD OUT bug is fixed: owner types closing stock → customer menu reflects within 5 seconds. Zero regression in manual sold-out override behavior. |
| B | Daily Stock shows a brain-expected column for Growth+ cafes with 4+ weeks of data; forecast absolute error < 25% of actual for 80% of ingredients. |
| C | ≥70% of active Growth+ cafes have non-zero par on ≥80% of ingredients within 14 days of C ship; inventory alert volume increases 3x. |
| D | Owner time-in-inventory (session duration on any of the three legacy tabs vs unified) drops ≥30% based on pre/post analytics. |

---

## Open questions (to resolve before plans are written)

1. Should `manualUnavailableUntil` default to end-of-day (EOD midnight) when owner toggles a dish sold-out without specifying "until", so auto-mode resumes next day automatically? Or always require explicit reset? **Recommendation:** EOD default with a "Keep indefinitely" option.
2. Should `par_suggester` include seasonality (same-weekday pattern) or use flat 28-day average? **Recommendation:** flat avg for v1; add weekday split in v1.1 once we see prediction error.
3. Should the unified page show **linked dishes** inline or on a drawer click? Inline is denser but noisy if a cafe has many dishes per ingredient. **Recommendation:** first 3 inline, "+N more" collapses rest into a drawer.
4. Should `MenuItem.stockRemaining` be fully removed in Phase D or kept as derived cache for PWA render speed? **Recommendation:** remove — PWA reads `isAvailable` only.
5. **Recompute debounce window.** Under peak POS load (several orders/sec), `recomputeAvailability` will fire repeatedly for the same MenuItems. Target debounce: 500 ms per `(restaurantId, menuItemId)` coalesced, with a hard flush every 2 s. Needs a decision on whether debouncing lives in the mutator service or a separate queue. **Recommendation:** in-process Map debouncer in the mutator for v1; upgrade to Redis-backed queue only if single-cafe-process scaling becomes a bottleneck.
6. **Access control matrix.** Which roles can write to `Ingredient.currentStock` via each writer? Today, the six writers are gated inconsistently (e.g. daily stock is `requireOwnerOrManager`, waste is `requireOwner`). Needs a per-source RBAC table. **Recommendation:** owner/manager may write all sources; supervisor may write `daily_stock` + `stock_take` only; cashier/kitchen may only write via `order` (implicit through POS).
7. **Manual toggle audit trail retention.** `manualToggledBy` + `manualToggledAt` capture the latest flip but overwrite on each toggle. Do we need full history (append to a `MenuItemAvailabilityLog` collection)? **Recommendation:** Phase A ships with overwrite only. If owners ask for audit history, add a dedicated log in a follow-up.
8. **Ask Your Restaurant write routing.** The LangGraph agent's owner write tools (`update_ingredient_stock`, `mark_item_unavailable`, etc.) must also route through `updateIngredientStock` — not call Mongo directly. This means `brainClient` needs a write-back path or the agent tools must POST to the new Node endpoints. **Recommendation:** agent tools POST to Node endpoints (HTTP round-trip) to inherit all guardrails — mutator, StockLog, socket, aggregator sync. Small latency cost vs. full consistency win.
9. **Brain expected-stock endpoint: batch vs single-ingredient.** If the unified page has 100+ ingredients, firing 100 individual requests is wasteful. Contract must be batch-only: `ingredientIds=a,b,c,...` with a sensible cap (e.g. 200). **Recommendation:** reject `ingredientIds` param if length > 200 with 400; require pagination if owner has more ingredients than cap.

---

## Known limitations of v1

Accepted constraints we are shipping with — each is documented so owners and future-us don't mistake them for bugs.

10. **KDS auto-sold-out visibility.** KDS receives a passive toast when a dish auto-flips to unavailable mid-service, but already-queued orders for that dish are **not** auto-cancelled. Kitchen decides whether to prep the last of stock, substitute, or call the customer. This is deliberate — we never want AI to cancel food that might already be cooking.
11. **Day-1 onboarding stock entry.** A brand-new cafe has no StockLog history, no Recipe coverage, and likely no Ingredient list. Phase A's auto-sold-out logic is a no-op until owner completes: (a) ingredient list entry, (b) recipe entry, (c) first stock-take. The unified page (Phase D) will show an onboarding checklist state for cafes in this bootstrap period.
12. **Historical reports still reference `stockRemaining`.** Analytics dashboards and legacy exports that read `MenuItem.stockRemaining` (sold-out counts, dish-run-out timings) continue to work during Phases A–C because we keep the field as shadow data. In Phase D when we remove it, any stale report queries will return empty — an explicit allowlist audit must run before the removal migration.
13. **Multi-cart race at same table.** Two customer devices at the same table can simultaneously add the last unit of a dish. The availability check fires on order placement, not cart add — so both customers may see "Add to cart" succeed, but the second order will fail at submit with "no longer available". This is acceptable for v1; Phase A does not introduce soft-reservations on cart add.
14. **Taxation on `costPerUnit`.** Brain cost math (`recalcRecipeCost`) treats `Ingredient.costPerUnit` as-is. It does not distinguish GST-inclusive vs GST-exclusive supplier invoices. Cafes that enter inclusive costs will see slightly overstated margins. Standardizing this requires a `costBasis: 'inclusive' | 'exclusive'` field on Ingredient or Supplier — scoped for v1.1.

---

## Non-goals

- Theoretical-vs-actual variance analytics (waste %, shrinkage, theft signal) — valuable but separate scope.
- Multi-location inventory (transfers, centralized commissary) — out.
- Supplier management UX (price history, comparison) — out.
- Recipe editor overhaul — out.
