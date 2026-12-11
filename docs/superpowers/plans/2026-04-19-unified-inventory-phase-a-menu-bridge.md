# Unified Inventory — Phase A: Ingredient → Menu Bridge

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `Ingredient.currentStock` the single source of truth. Every stock write routes through one central mutator, which recomputes `MenuItem.isAvailable` via Recipe BOM and broadcasts the flip to customer PWA, dashboard, KDS, and aggregators. Fixes the "SOLD OUT never clears after owner fills closing stock" bug at the root.

**Architecture:** New `stockMutator.service.js` owns all writes to `Ingredient.currentStock`. Seven existing writers (orders, PO receive, daily stock patch, daily stock submit, daily stock reopen, waste, stock-take) are refactored to call it. The mutator writes StockLog, triggers `recomputeAvailability(restaurantId, changedIngredientIds)`, emits `menu:availability_changed` on Socket.IO, and fans out to aggregator sync. A new `availabilityMode` field on MenuItem (`'auto' | 'manual'`) keeps owner overrides sticky.

**Tech Stack:** Node 20 (ES modules), Express, Mongoose, Socket.IO | React 18 + Vite + Tailwind

**Spec:** `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md`

**Post-exploration corrections (2026-04-19):**
- Writer count is **8**, not 7. Added writer #8: `inventory.controller.js:93` (`updateIngredient` PATCH — `currentStock` is in the `allowed` list at line 64).
- Exact line numbers: inventory.service.js:115, inventory.controller.js:494 (PO), dailyStock.controller.js:274 (patch), :328 (submit), :365 (reopen), inventory.controller.js:586 (waste via `ingredient.save()`), :723 (stock-take via `ing.save()`), :93 (updateIngredient).
- Socket.IO uses two namespaces: default (staff/KDS/dashboard), `/customer` (PWA). We'll add a `sockets/io.js` singleton and emit on both.
- `StockLog.referenceType` enum already includes all 7 sources we need — no schema change required.
- `Ingredient.unit` is a strict enum: `kg, g, litre, ml, piece, dozen, bunch, pack`. Unit validator must match.
- No `Restaurant.flags` sub-doc exists — fresh addition.
- Test runner is `node --test` (not jest). Match pattern of `server/src/services/sessionBill.service.test.js`.

---

## File structure

### Server — new files

| Path | Responsibility |
|---|---|
| `server/src/services/stockMutator.service.js` | Central mutator + availability recomputer + socket emitter |
| `server/src/controllers/menuAvailability.controller.js` | Manual toggle + reset endpoints |
| `server/src/routes/menuAvailability.routes.js` | Routes for the above |
| `server/scripts/validateRecipeUnits.js` | Pre-rollout unit-mismatch validator |
| `server/tests/stockMutator.test.js` | Unit + integration tests |

### Server — modified

| Path | Change |
|---|---|
| `server/src/models/MenuItem.js` | Add `availabilityMode`, `manualUnavailableUntil`, `manualToggledBy`, `manualToggledAt` |
| `server/src/models/Restaurant.js` | Add `flags.unifiedInventory` |
| `server/src/services/inventory.service.js` | `deductRecipeStock` routes through mutator (batch) |
| `server/src/controllers/inventory.controller.js` | PO receive, waste, stock-take route through mutator |
| `server/src/controllers/dailyStock.controller.js` | patch/submit/reopen route through mutator |
| `server/src/controllers/menu.controller.js` | Stop direct writes to `isAvailable` from existing toggle endpoint; delegate to new controller |
| `server/src/services/cron.service.js` | Two crons: manual-expiry reset (5 min) + orphan recipe cleanup (nightly) |
| `server/src/sockets/order.socket.js` | New `menu:availability_changed` emit + room join helper |
| `server/src/app.js` | Mount `/menu/items/:itemId/availability` routes |
| `server/src/routes/index.js` (or equivalent) | Wire new routes |

### Client (Dashboard) — modified

| Path | Change |
|---|---|
| `client/src/pages/owner/MenuItems.jsx` (or wherever availability toggle lives) | Call new endpoints; show Auto/Manual pill |
| `client/src/api/menu.js` | Add `setAvailability` + `resetAvailability` helpers |
| `client/src/store/` (socket listener) | Join `restaurant:${rid}:menu` room, handle `menu:availability_changed` |
| `client/src/pages/kitchen/Kitchen.jsx` (or KDS equivalent) | Passive toast on availability change |

### Customer PWA — modified

| Path | Change |
|---|---|
| `customer-pwa/src/orderSocket.js` | Join `restaurant:${rid}:menu` + handler |
| `customer-pwa/src/context/CustomerSessionContext.jsx` (or menu hook) | On event, invalidate menu cache + refetch |

### Aggregator (if Dyno integration present) — modified

| Path | Change |
|---|---|
| `server/src/services/aggregatorSync.service.js` | New `enqueueAvailabilitySync(restaurantId, menuItemId, isAvailable)` consumer |
| `server/src/services/stockMutator.service.js` | Calls the above after emit |

---

## Prerequisites

- [ ] **Read the spec end-to-end.** `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md` — especially Phase A section and Cross-cutting concerns.
- [ ] **Run grep for direct `currentStock` writes** to confirm the 7-writer list is still exhaustive:
  ```bash
  rg "currentStock" server/src/ --glob '!*.test.js' -n
  ```
  Any write not in the table below is a newly-added writer that must be added to the refactor list.

---

## Task 1: Recipe Unit Validator (pre-rollout gate)

**Files:** `server/scripts/validateRecipeUnits.js`

- [ ] **Step 1: Create the script.** For every Recipe in a given restaurantId (or all restaurants if no arg), walk `recipe.ingredients[]`; for each, look up the Ingredient and compare `RecipeIngredient.unit` (if present) to `Ingredient.unit`. Emit a report: `{ restaurantId, recipeId, menuItemName, ingredientName, recipeUnit, ingredientUnit, mismatch: true }`.

- [ ] **Step 2: Add a `--fix` flag** that, given a mapping of conversion factors (e.g. `{ "g->kg": 0.001, "ml->L": 0.001 }`), rewrites recipe quantities into ingredient base unit. Dry-run by default; requires explicit `--write` to persist.

- [ ] **Step 3: Run against a dev/staging MongoDB** and capture the report. Any cafe with mismatches cannot be enrolled in the Phase A rollout until the owner fixes recipes or the operator runs `--fix`.

- [ ] **Step 4: Commit.** Message: `chore(scripts): recipe unit validator for unified inventory phase A`.

---

## Task 2: Data Model — MenuItem availability fields

**Files:** `server/src/models/MenuItem.js`

- [ ] **Step 1: Add fields to the schema** (after the existing `isAvailable` block):

```js
availabilityMode: {
  type: String,
  enum: ['auto', 'manual'],
  default: 'auto',
},
manualUnavailableUntil: { type: Date, default: null },
manualToggledBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
manualToggledAt: { type: Date, default: null },
```

- [ ] **Step 2: Add an index** to support the manual-expiry cron query:

```js
MenuItemSchema.index(
  { restaurantId: 1, availabilityMode: 1, manualUnavailableUntil: 1 },
  { partialFilterExpression: { availabilityMode: 'manual' } },
);
```

- [ ] **Step 3: Verify server starts.**
```bash
cd server && npm run dev 2>&1 | head -20
```

- [ ] **Step 4: Commit.** Message: `feat(inventory): add MenuItem availabilityMode fields for Phase A`.

---

## Task 3: Data Model — Restaurant.flags.unifiedInventory

**Files:** `server/src/models/Restaurant.js`

- [ ] **Step 1: Add to `flags` sub-doc** (create the sub-doc if absent):

```js
flags: {
  unifiedInventory: { type: Boolean, default: false },
  // ...other existing flags
}
```

- [ ] **Step 2: Confirm existing flag reads/writes still compile.** Grep `flags.` to eyeball callers.

- [ ] **Step 3: Commit.** Message: `feat(inventory): add unifiedInventory feature flag`.

---

## Task 4: Central Mutator — skeleton

**Files:** `server/src/services/stockMutator.service.js`

- [ ] **Step 1: Create the module** with exported signatures matching the spec (no logic yet):

```js
import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';
import MenuItem from '../models/MenuItem.js';
import StockLog from '../models/StockLog.js';
import { getIO } from '../sockets/order.socket.js';

/**
 * @param {string|ObjectId} restaurantId
 * @param {Array<{ ingredientId, delta?, set? }>} updates
 * @param {{ source, referenceId?, referenceType?, performedBy?, note? }} meta
 * @returns {Promise<{ affectedMenuItemIds: string[] }>}
 */
export async function updateIngredientStock(restaurantId, updates, meta) {
  throw new Error('NOT_IMPLEMENTED');
}

export async function recomputeAvailability(restaurantId, ingredientIds) {
  throw new Error('NOT_IMPLEMENTED');
}
```

- [ ] **Step 2: Write failing tests first** in `server/tests/stockMutator.test.js` for the contract:
  - `updateIngredientStock` with `delta: -5` decrements `currentStock`.
  - With `set: 10`, sets currentStock and writes StockLog delta = 10 - prior.
  - Returns `affectedMenuItemIds` as array.
  - `recomputeAvailability` skips items with `availabilityMode: 'manual'` and future `manualUnavailableUntil`.

- [ ] **Step 3: Commit skeleton + failing tests.** Message: `feat(inventory): stock mutator service skeleton + failing tests`.

---

## Task 5: Central Mutator — implement `updateIngredientStock`

**Files:** `server/src/services/stockMutator.service.js`

- [ ] **Step 1: Implement the write path:**

```js
export async function updateIngredientStock(restaurantId, updates, meta) {
  if (!updates?.length) return { affectedMenuItemIds: [] };
  const rid = mongoose.Types.ObjectId.isValid(restaurantId)
    ? new mongoose.Types.ObjectId(restaurantId)
    : restaurantId;

  // 1. Resolve prior values for `set` ops so we can compute deltas for StockLog
  const setIds = updates.filter((u) => u.set !== undefined).map((u) => u.ingredientId);
  const prior = setIds.length
    ? await Ingredient.find({ _id: { $in: setIds }, restaurantId: rid })
        .select('_id currentStock').lean()
    : [];
  const priorMap = Object.fromEntries(prior.map((p) => [String(p._id), p.currentStock || 0]));

  // 2. Build bulkWrite ops
  const bulkOps = updates.map((u) => {
    if (u.set !== undefined) {
      return {
        updateOne: {
          filter: { _id: u.ingredientId, restaurantId: rid },
          update: { $set: { currentStock: Number(u.set) } },
        },
      };
    }
    return {
      updateOne: {
        filter: { _id: u.ingredientId, restaurantId: rid },
        update: { $inc: { currentStock: Number(u.delta) } },
      },
    };
  });
  await Ingredient.bulkWrite(bulkOps, { ordered: false });

  // 3. Build StockLog rows (one per ingredient)
  const logs = updates.map((u) => {
    const idStr = String(u.ingredientId);
    const signedDelta =
      u.set !== undefined
        ? Number(u.set) - (priorMap[idStr] || 0)
        : Number(u.delta);
    return {
      restaurantId: rid,
      ingredientId: new mongoose.Types.ObjectId(idStr),
      type: sourceToLogType(meta.source),
      quantity: signedDelta,
      referenceType: meta.referenceType || meta.source,
      referenceId: meta.referenceId,
      performedBy: meta.performedBy,
      note: meta.note,
    };
  }).filter((l) => Number.isFinite(l.quantity) && l.quantity !== 0);

  if (logs.length) {
    try { await StockLog.insertMany(logs, { ordered: false }); }
    catch (e) { console.error('[stockMutator] StockLog insert', e.message); }
  }

  // 4. Recompute availability for affected MenuItems
  const changedIds = updates.map((u) => String(u.ingredientId));
  const { affectedMenuItemIds } = await recomputeAvailability(rid, changedIds);

  // 5. Emit socket (batched by caller-level debouncer — see Task 7)
  if (affectedMenuItemIds.length) {
    emitAvailabilityChange(String(rid), affectedMenuItemIds);
  }

  // 6. Outbound aggregator sync (best-effort, non-blocking)
  if (affectedMenuItemIds.length) {
    try { await enqueueAggregatorAvailabilitySync(rid, affectedMenuItemIds); }
    catch (e) { console.error('[stockMutator] aggregator sync', e.message); }
  }

  return { affectedMenuItemIds };
}

function sourceToLogType(source) {
  switch (source) {
    case 'order': return 'consumption';
    case 'preparation': return 'production';
    case 'purchase_order': return 'purchase';
    case 'waste_log': return 'waste';
    case 'daily_stock':
    case 'stock_take':
    case 'manual':
    default: return 'adjustment';
  }
}
```

- [ ] **Step 2: Stub `enqueueAggregatorAvailabilitySync`** in a new helper that no-ops if `restaurant.integrations?.dyno?.enabled !== true`. Real implementation lands in Task 11.

- [ ] **Step 3: Run the mutator tests.**
```bash
cd server && node --test tests/stockMutator.test.js 2>&1 | tail -20
```

- [ ] **Step 4: Commit.** Message: `feat(inventory): implement updateIngredientStock`.

---

## Task 6: Central Mutator — implement `recomputeAvailability`

**Files:** `server/src/services/stockMutator.service.js`

- [ ] **Step 1: Implement** per the spec algorithm:

```js
export async function recomputeAvailability(restaurantId, ingredientIds) {
  if (!ingredientIds?.length) return { affectedMenuItemIds: [] };

  // 1. Find recipes whose ingredients intersect changed set
  const recipes = await Recipe.find({
    restaurantId,
    'ingredients.ingredientId': { $in: ingredientIds },
  }).lean();
  if (!recipes.length) return { affectedMenuItemIds: [] };

  const menuItemIds = [...new Set(recipes.map((r) => String(r.menuItemId)))];

  // 2. Load MenuItems (also needed to honor manual mode + for combo resolution later)
  const menuItems = await MenuItem.find({
    _id: { $in: menuItemIds }, restaurantId,
  }).lean();
  const miMap = Object.fromEntries(menuItems.map((m) => [String(m._id), m]));

  // 3. Drop orphan recipes (MenuItem missing)
  const liveRecipes = recipes.filter((r) => miMap[String(r.menuItemId)]);

  // 4. Load ALL ingredients referenced by live recipes to compute maxServable
  const allIngIds = [...new Set(liveRecipes.flatMap((r) => r.ingredients.map((i) => String(i.ingredientId))))];
  const ingredients = await Ingredient.find({
    _id: { $in: allIngIds }, restaurantId,
  }).select('_id currentStock isActive').lean();
  const ingMap = Object.fromEntries(ingredients.map((i) => [String(i._id), i]));

  // 5. For each live Recipe → compute maxServable for its MenuItem
  const now = new Date();
  const updates = [];
  const changes = [];
  for (const r of liveRecipes) {
    const mi = miMap[String(r.menuItemId)];
    // Honor manual mode
    if (mi.availabilityMode === 'manual') {
      const until = mi.manualUnavailableUntil;
      if (!until || new Date(until) > now) continue;
    }

    let maxServable = Infinity;
    for (const ri of r.ingredients) {
      const ing = ingMap[String(ri.ingredientId)];
      if (!ing || ing.isActive === false) { maxServable = 0; break; }
      const perUnit = Number(ri.quantity) || 0;
      if (perUnit <= 0) continue; // zero-qty ingredient doesn't constrain
      const capacity = Math.floor((Number(ing.currentStock) || 0) / perUnit);
      if (capacity < maxServable) maxServable = capacity;
    }
    if (maxServable === Infinity) maxServable = 0;

    const newIsAvailable = maxServable > 0;
    if (newIsAvailable !== mi.isAvailable) {
      updates.push({
        updateOne: {
          filter: { _id: mi._id, restaurantId },
          update: { $set: { isAvailable: newIsAvailable } },
        },
      });
      changes.push({ menuItemId: String(mi._id), isAvailable: newIsAvailable, reason: 'stock' });
    }
  }

  // 6. Resolve combos one level deep — combos whose components include changed items
  const changedMenuIds = new Set(changes.map((c) => c.menuItemId));
  if (changedMenuIds.size) {
    const combos = await MenuItem.find({
      restaurantId,
      isCombo: true,
      'comboItems.menuItemId': { $in: [...changedMenuIds] },
    }).lean();
    // Need post-update state for components; reload just the changed ones
    const componentIds = [...new Set(combos.flatMap((c) => c.comboItems.map((ci) => String(ci.menuItemId))))];
    const components = await MenuItem.find({
      _id: { $in: componentIds }, restaurantId,
    }).select('_id isAvailable availabilityMode').lean();
    const compMap = Object.fromEntries(components.map((c) => [String(c._id), c]));
    for (const combo of combos) {
      if (combo.availabilityMode === 'manual') {
        const until = combo.manualUnavailableUntil;
        if (!until || new Date(until) > now) continue;
      }
      const allAvail = combo.comboItems.every((ci) => compMap[String(ci.menuItemId)]?.isAvailable);
      if (allAvail !== combo.isAvailable) {
        updates.push({
          updateOne: {
            filter: { _id: combo._id, restaurantId },
            update: { $set: { isAvailable: allAvail } },
          },
        });
        changes.push({ menuItemId: String(combo._id), isAvailable: allAvail, reason: 'combo' });
      }
    }
  }

  if (updates.length) {
    await MenuItem.bulkWrite(updates, { ordered: false });
  }

  return { affectedMenuItemIds: changes.map((c) => c.menuItemId), changes };
}
```

- [ ] **Step 2: Add tests** covering: (a) fractional recipe qty, (b) inactive ingredient → 0, (c) combo resolution, (d) manual mode skip, (e) manualUnavailableUntil expired → recompute.

- [ ] **Step 3: Commit.** Message: `feat(inventory): implement recomputeAvailability algorithm`.

---

## Task 7: Socket event + room helper

**Files:** `server/src/sockets/order.socket.js`, `server/src/services/stockMutator.service.js`

- [ ] **Step 1: In `order.socket.js`,** add the menu room and emit helper:

```js
export function joinMenuRoom(socket, restaurantId) {
  socket.join(`restaurant:${restaurantId}:menu`);
}

export function emitAvailabilityChange(restaurantId, menuItemIds, reason = 'stock') {
  const io = getIO();
  if (!io) return;
  io.to(`restaurant:${restaurantId}:menu`).emit('menu:availability_changed', {
    restaurantId,
    ts: Date.now(),
    changes: menuItemIds.map((id) => ({ menuItemId: id, reason })),
  });
}
```

- [ ] **Step 2: Wire a 500 ms debouncer inside `emitAvailabilityChange`** (per Open Question 5):

```js
const pending = new Map(); // restaurantId -> Set<menuItemId>
const timers = new Map();
export function emitAvailabilityChange(restaurantId, menuItemIds, reason = 'stock') {
  if (!pending.has(restaurantId)) pending.set(restaurantId, new Set());
  menuItemIds.forEach((id) => pending.get(restaurantId).add(id));
  if (timers.has(restaurantId)) return;
  timers.set(restaurantId, setTimeout(() => {
    const ids = [...pending.get(restaurantId)];
    pending.delete(restaurantId); timers.delete(restaurantId);
    const io = getIO();
    if (io) io.to(`restaurant:${restaurantId}:menu`).emit('menu:availability_changed', {
      restaurantId, ts: Date.now(),
      changes: ids.map((id) => ({ menuItemId: id, reason })),
    });
  }, 500));
}
```

- [ ] **Step 3: Customer PWA listener** in `customer-pwa/src/orderSocket.js`:
  - Join `restaurant:${rid}:menu` on session init.
  - On event, call `invalidateMenuCache(changes)` → force refetch on next render or immediately if the cart has a now-unavailable item (show a toast).

- [ ] **Step 4: Dashboard listener** in `client/src/store/` (wherever sockets live):
  - Same room join.
  - Dispatch a store update so Menu page / Unified Inventory page show fresh state.

- [ ] **Step 5: KDS listener** in `client/src/pages/kitchen/Kitchen.jsx`:
  - Subscribe to `menu:availability_changed`.
  - Show a passive toast: "Paneer Tikka is now unavailable (stock)." Do not cancel in-progress orders.

- [ ] **Step 6: Commit.** Message: `feat(inventory): socket event + listeners for availability changes`.

---

## Task 8: Refactor writer 1 — deductRecipeStock (order consumption)

**Files:** `server/src/services/inventory.service.js`

- [ ] **Step 1: Replace the final bulkWrite block** (currently at lines 109-115) with a single `updateIngredientStock` call passing the full aggregated `incMap` as deltas. Preserve the StockLog split (consumption vs production) — but move those into mutator `meta.source` (`order` and `preparation`).

```js
// Before: await Ingredient.bulkWrite(bulkOps, { ordered: false });
// After:
const recipeDeltas = [...recipeInc.entries()].map(([id, v]) => ({ ingredientId: id, delta: -v }));
const prepDeltas = [...prepInc.entries()].map(([id, v]) => ({ ingredientId: id, delta: -v }));

if (recipeDeltas.length) {
  await updateIngredientStock(restaurantId, recipeDeltas, {
    source: 'order',
    referenceType: 'order',
    referenceId: orderId,
    performedBy,
  });
}
if (prepDeltas.length) {
  await updateIngredientStock(restaurantId, prepDeltas, {
    source: 'preparation',
    referenceType: 'order',
    referenceId: orderId,
    performedBy,
  });
}
```

- [ ] **Step 2: Delete the now-duplicate StockLog block** at lines 117-148 (mutator writes them).

- [ ] **Step 3: Integration test:** place an order → `Ingredient.currentStock` drops, StockLog has one row per ingredient, `MenuItem.isAvailable` flips to false if stock < recipe needs, socket fires once.

- [ ] **Step 4: Commit.** Message: `refactor(inventory): deductRecipeStock routes through mutator`.

---

## Task 9: Refactor writers 2–7

Do each in its own commit. For every writer: replace the direct `Ingredient` write with `updateIngredientStock`, drop duplicate StockLog blocks if any.

- [ ] **Writer 2 — PO receive** (`server/src/controllers/inventory.controller.js` ~line 496). `source: 'purchase_order'`, `delta: +qty`.
- [ ] **Writer 3 — patchDailyStock mirror** (`server/src/controllers/dailyStock.controller.js` ~line 263). `source: 'daily_stock'`, `set: closing`.
- [ ] **Writer 4 — submitDailyStock** (`server/src/controllers/dailyStock.controller.js` ~line 302-308). `source: 'daily_stock'`, `set: closing`.
- [ ] **Writer 5 — reopen daily stock** (`server/src/controllers/dailyStock.controller.js` ~line 327). If reopen resets closingStock, decide: do we revert `Ingredient.currentStock` to opening, or leave as-is? **Default: leave as-is** and only clear the DailyStock entries. No mutator call on reopen.
- [ ] **Writer 6 — waste** (`server/src/controllers/inventory.controller.js` ~line 585). `source: 'waste_log'`, `delta: -qty`.
- [ ] **Writer 7 — stock-take** (`server/src/controllers/inventory.controller.js` ~line 722). `source: 'stock_take'`, `set: counted`.

- [ ] **Verification:** `rg "Ingredient.(bulkWrite|updateOne|findOneAndUpdate|updateMany)" server/src/ -n` must return only reads OR hits inside `stockMutator.service.js`.

- [ ] **Commit per writer.** Message pattern: `refactor(inventory): route <source> through mutator`.

---

## Task 10: Manual availability API

**Files:** `server/src/controllers/menuAvailability.controller.js`, `server/src/routes/menuAvailability.routes.js`, `server/src/app.js`

- [ ] **Step 1: Controller:**

```js
export async function setAvailability(req, res) {
  const { restaurantId, itemId } = req.params;
  const { available, reason, until } = req.body;
  const mi = await MenuItem.findOneAndUpdate(
    { _id: itemId, restaurantId },
    {
      $set: {
        isAvailable: !!available,
        availabilityMode: 'manual',
        manualUnavailableUntil: until ? new Date(until) : null,
        unavailableReason: reason || null,
        manualToggledBy: req.user?.id || null,
        manualToggledAt: new Date(),
      },
    },
    { new: true },
  );
  if (!mi) return res.status(404).json({ error: 'not found' });
  emitAvailabilityChange(String(restaurantId), [String(itemId)], 'manual');
  res.json({ success: true, menuItem: mi });
}

export async function resetAvailability(req, res) {
  const { restaurantId, itemId } = req.params;
  await MenuItem.updateOne(
    { _id: itemId, restaurantId },
    {
      $set: {
        availabilityMode: 'auto',
        manualUnavailableUntil: null,
        manualToggledBy: null,
        manualToggledAt: null,
      },
    },
  );
  // Force recompute by treating all recipe ingredients as "changed"
  const recipe = await Recipe.findOne({ menuItemId: itemId, restaurantId }).select('ingredients').lean();
  const ids = recipe?.ingredients?.map((i) => String(i.ingredientId)) || [];
  if (ids.length) await recomputeAvailability(restaurantId, ids);
  res.json({ success: true });
}
```

- [ ] **Step 2: Routes** with `requireOwnerOrManager`:

```js
router.post('/restaurants/:restaurantId/menu/items/:itemId/availability', requireOwnerOrManager, setAvailability);
router.post('/restaurants/:restaurantId/menu/items/:itemId/availability/reset', requireOwnerOrManager, resetAvailability);
```

- [ ] **Step 3: Wire in `app.js`.**

- [ ] **Step 4: Remove/redirect the old toggle endpoint** in `menu.controller.js` to call this controller to avoid two code paths.

- [ ] **Step 5: Commit.** Message: `feat(inventory): manual availability toggle endpoints`.

---

## Task 11: Aggregator outbound sync hook

**Files:** `server/src/services/aggregatorSync.service.js`, `server/src/services/stockMutator.service.js`

- [ ] **Step 1: Add `enqueueAvailabilitySync`** to `aggregatorSync.service.js` — pushes `{ restaurantId, menuItemId, isAvailable, source: 'stock' }` onto the existing Dyno sync queue. No-op if Dyno integration is disabled for the restaurant.

- [ ] **Step 2: Call it from the mutator** after successful DB bulkWrite (already stubbed in Task 5). Pass `isAvailable` fresh from the MenuItem post-update — re-read if needed.

- [ ] **Step 3: Test:** with Dyno enabled, mutator call that flips an item → queue has one entry.

- [ ] **Step 4: Commit.** Message: `feat(inventory): sync availability changes to Dyno aggregators`.

*(Skip this task entirely if the Dyno integration spec has not shipped yet. Leave the stub returning `null`.)*

---

## Task 12: Crons — manual expiry + orphan recipe cleanup

**Files:** `server/src/services/cron.service.js`

- [ ] **Step 1: Manual expiry cron** (every 5 min):

```js
cron.schedule('*/5 * * * *', async () => {
  const now = new Date();
  const expired = await MenuItem.find({
    availabilityMode: 'manual',
    manualUnavailableUntil: { $ne: null, $lte: now },
  }).select('_id restaurantId').lean();
  const byRestaurant = new Map();
  for (const mi of expired) {
    if (!byRestaurant.has(String(mi.restaurantId))) byRestaurant.set(String(mi.restaurantId), []);
    byRestaurant.get(String(mi.restaurantId)).push(String(mi._id));
  }
  for (const [rid, ids] of byRestaurant) {
    await MenuItem.updateMany(
      { _id: { $in: ids }, restaurantId: rid },
      { $set: { availabilityMode: 'auto', manualUnavailableUntil: null } },
    );
    // Recompute per-item using their recipe's ingredients
    const recipes = await Recipe.find({ menuItemId: { $in: ids }, restaurantId: rid })
      .select('ingredients').lean();
    const ingIds = [...new Set(recipes.flatMap((r) => r.ingredients.map((i) => String(i.ingredientId))))];
    if (ingIds.length) await recomputeAvailability(rid, ingIds);
  }
});
```

- [ ] **Step 2: Orphan recipe cleanup cron** (daily, 03:00 IST):

```js
cron.schedule('0 3 * * *', async () => {
  const recipes = await Recipe.find({}).select('_id menuItemId restaurantId').lean();
  const mids = [...new Set(recipes.map((r) => String(r.menuItemId)))];
  const live = new Set((await MenuItem.find({ _id: { $in: mids } }).select('_id').lean()).map((m) => String(m._id)));
  const orphans = recipes.filter((r) => !live.has(String(r.menuItemId))).map((r) => r._id);
  if (orphans.length) await Recipe.deleteMany({ _id: { $in: orphans } });
  console.log(`[cron] orphan-recipe cleanup removed ${orphans.length}`);
}, { timezone: 'Asia/Kolkata' });
```

- [ ] **Step 3: Commit.** Message: `feat(inventory): crons for manual expiry + orphan recipe cleanup`.

---

## Task 13: Dashboard Menu page — Auto/Manual pill

**Files:** `client/src/pages/owner/MenuItems.jsx` (or wherever the availability toggle lives), `client/src/api/menu.js`

- [ ] **Step 1: API helpers** in `menu.js`:

```js
export const setAvailability = (rid, itemId, payload) =>
  api.post(`/restaurants/${rid}/menu/items/${itemId}/availability`, payload);

export const resetAvailability = (rid, itemId) =>
  api.post(`/restaurants/${rid}/menu/items/${itemId}/availability/reset`);
```

- [ ] **Step 2: UI:** replace the existing toggle wire with `setAvailability`. Add an "Auto" / "Manual" pill:
  - `availabilityMode === 'auto'` → greyish "Auto" pill, no action.
  - `availabilityMode === 'manual'` → amber "Manual" pill with "Use auto" link → calls `resetAvailability`.

- [ ] **Step 3: Socket handler** — on `menu:availability_changed`, refresh the visible rows.

- [ ] **Step 4: Commit.** Message: `feat(inventory): Auto/Manual availability pill on Menu page`.

---

## Task 14: Customer PWA menu refresh

**Files:** `customer-pwa/src/orderSocket.js`, `customer-pwa/src/context/CustomerSessionContext.jsx`

- [ ] **Step 1: In `orderSocket.js`,** on connect, emit a `menu:subscribe` with restaurantId or join the room via server-side handler on auth. Register listener:

```js
socket.on('menu:availability_changed', (payload) => {
  eventBus.emit('menu:availability_changed', payload);
});
```

- [ ] **Step 2: In session context** (or the menu hook), subscribe to the bus event and refetch the menu payload (or patch the affected items in-place). If a cart item became unavailable, show a toast: "Paneer Tikka just went out of stock. Remove from cart?"

- [ ] **Step 3: Manual QA:**
  1. Open PWA on a device, add Paneer Tikka to cart.
  2. In dashboard, mark Paneer Tikka unavailable.
  3. PWA toast appears within 1 second.

- [ ] **Step 4: Commit.** Message: `feat(pwa): live menu availability refresh`.

---

## Task 15: KDS passive toast

**Files:** `client/src/pages/kitchen/Kitchen.jsx`

- [ ] **Step 1: Subscribe** to `menu:availability_changed`. On event, show a non-blocking toast listing the items. Do not alter any in-progress order state.

- [ ] **Step 2: Commit.** Message: `feat(kitchen): availability change toast on KDS`.

---

## Task 16: Shadow mode rollout

**Files:** `server/src/services/stockMutator.service.js`

- [ ] **Step 1: Gate the writes** inside `recomputeAvailability` on `restaurant.flags.unifiedInventory`:

```js
// After computing `changes`, before bulkWrite:
const restaurant = await Restaurant.findById(restaurantId).select('flags').lean();
if (restaurant?.flags?.unifiedInventory) {
  if (updates.length) await MenuItem.bulkWrite(updates, { ordered: false });
  return { affectedMenuItemIds: changes.map((c) => c.menuItemId), changes };
}
// Shadow mode — log would-be flips, do not persist, do not emit
console.log('[shadow] would-flip', restaurantId, changes);
return { affectedMenuItemIds: [], changes: [] };
```

- [ ] **Step 2: Add a superadmin toggle** in `pages/superadmin/RestaurantDetail.jsx` (or equivalent) to flip `flags.unifiedInventory` per cafe.

- [ ] **Step 3: Deploy with all cafes in shadow.** Monitor logs for 24 hours to confirm would-flip log matches expectations.

- [ ] **Step 4: Flip the flag for one pilot cafe** for 48 hours. Watch KDS and customer PWA for regressions.

- [ ] **Step 5: Expand to Growth+ cafes, then all.**

- [ ] **Step 6: After 2 weeks of clean operation,** remove the flag gate (PR pruning Step 1). Leave the flag field on Restaurant model for future phases.

- [ ] **Step 7: Commit each step.**

---

## Task 17: Integration tests

**Files:** `server/tests/unifiedInventory.integration.test.js`

- [ ] **Step 1:** Test case — order depletion flips isAvailable.
- [ ] **Step 2:** Test case — PATCH DailyStock closingStock restoring stock flips isAvailable back.
- [ ] **Step 3:** Test case — manual POST availability=false sticks across recompute.
- [ ] **Step 4:** Test case — `manualUnavailableUntil` in past → cron resets to auto.
- [ ] **Step 5:** Test case — MenuItem without Recipe is never auto-toggled.
- [ ] **Step 6:** Test case — combo flips when component flips.
- [ ] **Step 7:** Test case — inactive Ingredient → maxServable 0.

- [ ] **Step 8: Run full suite.**
```bash
cd server && node --test tests/unifiedInventory.integration.test.js 2>&1 | tail -30
```

- [ ] **Step 9: Commit.** Message: `test(inventory): Phase A integration suite`.

---

## Task 18: Observability

**Files:** `server/src/services/stockMutator.service.js`, `server/src/middleware/metrics.middleware.js` (if present)

- [ ] **Step 1: Add counters** (use existing metrics infra or simple logger):
  - `updateIngredientStock.calls_per_source`
  - `recomputeAvailability.latency_ms` (P95 target <200ms)
  - `menu.availability_changed.emit_count`

- [ ] **Step 2: Commit.** Message: `observability(inventory): Phase A metrics`.

---

## Rollout checklist (pre-flip)

- [ ] Recipe unit validator passes for the target cafe.
- [ ] All 7 writers confirmed routed through mutator (grep check).
- [ ] Shadow mode ran for ≥24 h with no unexpected would-flips.
- [ ] Pilot cafe identified with >80% recipe coverage.
- [ ] Manual availability toggle UX sanity-tested end-to-end.
- [ ] Customer PWA live-refresh verified on real device.
- [ ] KDS toast doesn't spam (debouncer working).
- [ ] Aggregator sync queue is draining (if Dyno enabled).

---

## Out of scope (confirmed)

- Recipe editor overhaul, modifier-option per-option availability, stockRemaining removal — deferred to Phase A.1 or Phase D.
- Brain anything — Phase B.
- Par suggestion — Phase C.
- Unified UI page — Phase D.
