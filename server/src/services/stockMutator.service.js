import mongoose from 'mongoose';
import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';
import MenuItem from '../models/MenuItem.js';
import StockLog from '../models/StockLog.js';
import Restaurant from '../models/Restaurant.js';
import { getIO } from '../sockets/io.js';
import { toBaseQuantity } from '../utils/unitConvert.js';
import { resolveLineQuantity } from '../utils/resolveLineQuantity.js';
import { isMongoId } from '../utils/mongoId.js';
import { emitToBoards } from '../sockets/rooms.js';

/**
 * Single write path for Ingredient.currentStock.
 * Routes every mutation through a consistent pipeline:
 *   ingredient write → StockLog → availability recompute → socket emit (debounced) → aggregator sync.
 *
 * @param {string|ObjectId} restaurantId
 * @param {Array<{ ingredientId: string|ObjectId, delta?: number, set?: number }>} updates
 * @param {Object} meta
 * @param {('order'|'purchase_order'|'daily_stock'|'waste_log'|'stock_take'|'manual'|'preparation')} meta.source
 * @param {string|ObjectId} [meta.referenceId]
 * @param {string} [meta.referenceType]
 * @param {string|ObjectId} [meta.performedBy]
 * @param {string} [meta.note]
 * @returns {Promise<{ affectedMenuItemIds: string[], changes: Array<{ menuItemId: string, isAvailable: boolean, reason: string }> }>}
 */
export async function updateIngredientStock(restaurantId, updates, meta = {}) {
  if (!Array.isArray(updates) || updates.length === 0) {
    return { affectedMenuItemIds: [], changes: [] };
  }
  const rid = toObjectId(restaurantId);
  if (!rid) return { affectedMenuItemIds: [], changes: [] };

  // 1. Resolve prior values for `set` operations so StockLog can record signed deltas.
  const setIds = updates.filter((u) => u.set !== undefined && u.ingredientId).map((u) => u.ingredientId);
  const priorMap = new Map();
  if (setIds.length) {
    const prior = await Ingredient.find({ _id: { $in: setIds }, restaurantId: rid })
      .select('_id currentStock')
      .lean();
    for (const p of prior) priorMap.set(String(p._id), Number(p.currentStock) || 0);
  }

  // 2. Build Ingredient bulkWrite ops.
  const bulkOps = [];
  for (const u of updates) {
    if (!u.ingredientId) continue;
    if (u.set !== undefined) {
      const val = Number(u.set);
      if (!Number.isFinite(val)) continue;
      bulkOps.push({
        updateOne: {
          filter: { _id: u.ingredientId, restaurantId: rid },
          update: { $set: { currentStock: val } },
        },
      });
    } else if (u.delta !== undefined) {
      const d = Number(u.delta);
      if (!Number.isFinite(d) || d === 0) continue;
      bulkOps.push({
        updateOne: {
          filter: { _id: u.ingredientId, restaurantId: rid },
          update: { $inc: { currentStock: d } },
        },
      });
    }
  }
  if (bulkOps.length === 0) return { affectedMenuItemIds: [], changes: [] };
  await Ingredient.bulkWrite(bulkOps, { ordered: false });

  // Physical stock cannot be negative (BUG-015: the dashboard accepted a negative
  // manual quantity; the same $inc can also drive it below zero when consumption
  // outruns what was on hand, e.g. two orders racing the last unit). A SEPARATE
  // bulkWrite, awaited strictly after the one above — not folded into it — on
  // purpose: that one runs `{ ordered: false }` so one bad op can't block another
  // ingredient's write, but unordered also means Mongo may run two ops touching
  // the SAME document in either order, and a clamp that ran BEFORE the $set/$inc
  // above would check a stale, still-positive value and no-op right before the
  // real write drove it negative anyway. Awaiting a second call removes any
  // ambiguity: this one only ever sees what the first one just committed.
  // `currentStock: { $lt: 0 }` in the filter makes it a no-op on every document
  // that isn't negative, and being a filtered, atomic per-document check (not a
  // value read earlier in JS) it can never race a concurrent write that
  // legitimately restocked the same ingredient a moment later.
  const clampOps = [];
  for (const u of updates) {
    if (!u.ingredientId) continue;
    clampOps.push({
      updateOne: {
        filter: { _id: u.ingredientId, restaurantId: rid, currentStock: { $lt: 0 } },
        update: { $set: { currentStock: 0 } },
      },
    });
  }
  if (clampOps.length) await Ingredient.bulkWrite(clampOps, { ordered: false });

  // 3. Build StockLog rows (signed quantity — negative for consumption/waste, positive for purchase/production).
  const logs = [];
  const type = sourceToLogType(meta.source);
  const referenceType = meta.referenceType || sourceToReferenceType(meta.source);
  // Not every principal is a user: a paired kitchen screen rejects a ticket as
  // `kds:<deviceId>`. `ObjectId.isValid` would let a 12-character one through to
  // a constructor that throws under bson 6 — and that throw escapes all the way
  // out through routeOrderRestore to a caller that swallows it, so the visible
  // failure would not be a missing name on a ledger row, it would be stock
  // silently never given back. isMongoId is the exact 24-hex test.
  const performedBy = isMongoId(meta.performedBy)
    ? new mongoose.Types.ObjectId(String(meta.performedBy))
    : undefined;
  for (const u of updates) {
    if (!u.ingredientId) continue;
    let signedQty;
    if (u.set !== undefined) {
      const prior = priorMap.get(String(u.ingredientId)) ?? 0;
      signedQty = Number(u.set) - prior;
    } else {
      signedQty = Number(u.delta);
    }
    if (!Number.isFinite(signedQty) || signedQty === 0) continue;
    logs.push({
      restaurantId: rid,
      ingredientId: new mongoose.Types.ObjectId(String(u.ingredientId)),
      type,
      quantity: signedQty,
      referenceType,
      referenceId: meta.referenceId,
      performedBy,
      note: meta.note,
      // Offline replay: preserve the original movement time + a dedup key so replayed
      // deductions log correctly (StockLog.timestamp/externalRefId built for this).
      ...(meta.timestamp ? { timestamp: meta.timestamp } : {}),
      ...(meta.externalRefId ? { externalRefId: meta.externalRefId } : {}),
      ...(meta.dataOrigin ? { dataOrigin: meta.dataOrigin } : {}),
    });
  }
  if (logs.length) {
    try {
      await StockLog.insertMany(logs, { ordered: false });
    } catch (e) {
      console.error('[stockMutator] StockLog insert failed:', e.message);
    }
  }

  // 4. Recompute MenuItem.isAvailable for every affected recipe.
  // Skip for imported orders — historical data must not flip current availability.
  if (meta?.dataOrigin?.kind && meta.dataOrigin.kind !== 'native') {
    return { affectedMenuItemIds: [], changes: [] };
  }
  const changedIngIds = updates.map((u) => String(u.ingredientId));
  const { affectedMenuItemIds, changes } = await recomputeAvailability(rid, changedIngIds);

  // 5. Emit socket (debounced) to staff + customer rooms if anything flipped.
  if (affectedMenuItemIds.length) {
    emitAvailabilityChange(String(rid), affectedMenuItemIds, 'stock');
  }

  // 6. Outbound aggregator sync (no-op until Dyno service ships).
  if (affectedMenuItemIds.length) {
    try {
      await enqueueAggregatorAvailabilitySync(rid, affectedMenuItemIds);
    } catch (e) {
      console.error('[stockMutator] aggregator sync failed:', e.message);
    }
  }

  return { affectedMenuItemIds, changes };
}

/**
 * Recompute MenuItem.isAvailable for every dish whose recipe references any of `ingredientIds`.
 * Honors availabilityMode === 'manual' (skipped while manualUnavailableUntil is null or in future).
 * Resolves combos one level deep.
 *
 * @returns {Promise<{ affectedMenuItemIds: string[], changes: Array<{ menuItemId: string, isAvailable: boolean, reason: string }> }>}
 */
export async function recomputeAvailability(restaurantId, ingredientIds) {
  const rid = toObjectId(restaurantId);
  if (!rid || !Array.isArray(ingredientIds) || ingredientIds.length === 0) {
    return { affectedMenuItemIds: [], changes: [] };
  }

  // 1. Pull recipes touching any changed ingredient.
  const ingOids = ingredientIds.map((id) => new mongoose.Types.ObjectId(String(id)));
  const recipes = await Recipe.find({
    restaurantId: rid,
    'ingredients.ingredientId': { $in: ingOids },
  }).lean();

  // 1b. Pull stockLink items whose linked ingredient changed — queried BEFORE early returns
  //     so stockLink-only items (no recipe) are not skipped by the guards below.
  const stockLinkMIs = await MenuItem.find({
    restaurantId: rid,
    'stockLink.ingredientId': { $in: ingOids },
  })
    .select('_id isAvailable availabilityMode manualUnavailableUntil stockLink')
    .lean();

  // Combined short-circuit: bail only when BOTH recipe path and stockLink path have nothing to do.
  if (!recipes.length && !stockLinkMIs.length) return { affectedMenuItemIds: [], changes: [] };

  // 2. Load MenuItems referenced by those recipes (drop orphans).
  const menuItemIds = [...new Set(recipes.map((r) => String(r.menuItemId)))];
  const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId: rid })
    .select('_id isAvailable availabilityMode manualUnavailableUntil')
    .lean();
  const miMap = new Map(menuItems.map((m) => [String(m._id), m]));
  const liveRecipes = recipes.filter((r) => miMap.has(String(r.menuItemId)));

  // Shared state for both recipe and stockLink paths — declared BEFORE the second guard so
  // the stockLink path can use them even when liveRecipes is empty.
  const now = new Date();
  const menuUpdates = [];
  const changes = [];
  const computedMaxServable = new Map(); // menuItemId -> number (for combo resolution)

  // Combined guard for the live-recipe/live-stockLink check.
  if (!liveRecipes.length && !stockLinkMIs.length) return { affectedMenuItemIds: [], changes: [] };

  // 3. Load every ingredient referenced by these recipes (fresh values post-bulkWrite).
  const allIngIds = [...new Set(liveRecipes.flatMap((r) => r.ingredients.map((i) => String(i.ingredientId))))];
  const ingredients = await Ingredient.find({ _id: { $in: allIngIds }, restaurantId: rid })
    .select('_id currentStock isActive unit')
    .lean();
  const ingMap = new Map(ingredients.map((i) => [String(i._id), i]));

  // 4. Compute maxServable per leaf MenuItem, honoring manual mode.
  for (const r of liveRecipes) {
    const mi = miMap.get(String(r.menuItemId));
    if (!mi) continue;

    // An empty recipe shell (no ingredient lines) deducts nothing and must not
    // drive availability — skip it so a stockLink on the same item governs instead
    // (and the dish isn't wrongly flagged unavailable).
    if (!r.ingredients?.length) continue;

    if (mi.availabilityMode === 'manual') {
      const until = mi.manualUnavailableUntil;
      if (!until || new Date(until) > now) continue;
    }

    // If any ingredient line has variantQuantities, compute availability per variant
    // and treat the dish available if ANY variant is servable.
    const hasVariants = r.ingredients.some(
      (ri) => Array.isArray(ri.variantQuantities) && ri.variantQuantities.length > 0,
    );
    let maxServable;
    if (hasVariants) {
      // Collect unique variant descriptors (key OR label) across all recipe lines.
      // The old code only collected variantKey and dropped label-only entries, causing
      // dishes whose variants have only variantLabel (no variantKey) to be permanently
      // unavailable. Build full descriptors so resolveLineQuantity can match by key OR label.
      const seen = new Set();
      const variants = [];
      for (const ri of r.ingredients) {
        for (const vq of (ri.variantQuantities || [])) {
          const id = `${vq.variantKey || ''}|${(vq.variantLabel || '').toLowerCase()}`;
          if (seen.has(id)) continue;
          seen.add(id);
          variants.push({ variantKey: vq.variantKey, variantLabel: vq.variantLabel });
        }
      }
      if (variants.length === 0) {
        // No resolvable descriptors → treat as a non-variant recipe (fallback).
        maxServable = computeMaxServable(r.ingredients, ingMap);
      } else {
        maxServable = variants.some((v) => computeMaxServable(r.ingredients, ingMap, v) > 0) ? 1 : 0;
      }
    } else {
      maxServable = computeMaxServable(r.ingredients, ingMap);
    }
    computedMaxServable.set(String(mi._id), maxServable);

    const newIsAvailable = maxServable > 0;
    if (newIsAvailable !== mi.isAvailable) {
      menuUpdates.push({
        updateOne: {
          filter: { _id: mi._id, restaurantId: rid },
          update: { $set: { isAvailable: newIsAvailable } },
        },
      });
      changes.push({ menuItemId: String(mi._id), isAvailable: newIsAvailable, reason: 'stock' });
    }
  }

  // 4b. Recompute stockLink items whose linked ingredient changed.
  // These are MenuItems with a stockLink (not recipe-driven) — beverages, per-piece items.
  // (stockLinkMIs was queried above, before the early-return guards, so stockLink-only items
  //  whose ingredient depleted are never silently skipped.)
  if (stockLinkMIs.length) {
    // Load linked ingredients (fresh values post-bulkWrite).
    // Filter defensively: the query guarantees stockLink.ingredientId exists, but guard
    // against mock/malformed data to avoid crashing before the per-item `if (!sl?.ingredientId) continue`.
    const slIngIds = [...new Set(
      stockLinkMIs
        .filter((m) => m.stockLink?.ingredientId)
        .map((m) => String(m.stockLink.ingredientId)),
    )];
    const slIngs = await Ingredient.find({ _id: { $in: slIngIds }, restaurantId: rid })
      .select('_id currentStock isActive unit')
      .lean();
    const slIngMap = new Map(slIngs.map((i) => [String(i._id), i]));

    for (const mi of stockLinkMIs) {
      // Skip if this item was already handled by recipe-based recompute above.
      if (computedMaxServable.has(String(mi._id))) continue;

      if (mi.availabilityMode === 'manual') {
        const until = mi.manualUnavailableUntil;
        if (!until || new Date(until) > now) continue;
      }

      const sl = mi.stockLink;
      if (!sl?.ingredientId) continue;
      const ing = slIngMap.get(String(sl.ingredientId));
      if (!ing || ing.isActive === false) {
        // Ingredient inactive or missing → force unavailable.
        if (mi.isAvailable) {
          menuUpdates.push({
            updateOne: {
              filter: { _id: mi._id, restaurantId: rid },
              update: { $set: { isAvailable: false } },
            },
          });
          changes.push({ menuItemId: String(mi._id), isAvailable: false, reason: 'stock' });
        }
        continue;
      }

      // Compute maxServable treating stockLink as a 1-line recipe.
      // If variantQuantities exist, the item is available if ANY variant is servable.
      let maxServable;
      if (Array.isArray(sl.variantQuantities) && sl.variantQuantities.length > 0) {
        maxServable = sl.variantQuantities.some((vq) => {
          const perUnit = toBaseQuantity(Number(vq.quantity) || 0, sl.unit, ing.unit);
          return perUnit > 0 && Math.floor((Number(ing.currentStock) || 0) / perUnit) > 0;
        }) ? 1 : 0;
      } else {
        const perUnit = toBaseQuantity(sl.quantityPerSale ?? 1, sl.unit, ing.unit);
        maxServable = perUnit > 0 ? Math.floor((Number(ing.currentStock) || 0) / perUnit) : 0;
      }
      computedMaxServable.set(String(mi._id), maxServable);

      const newIsAvailable = maxServable > 0;
      if (newIsAvailable !== mi.isAvailable) {
        menuUpdates.push({
          updateOne: {
            filter: { _id: mi._id, restaurantId: rid },
            update: { $set: { isAvailable: newIsAvailable } },
          },
        });
        changes.push({ menuItemId: String(mi._id), isAvailable: newIsAvailable, reason: 'stock' });
      }
    }
  }

  // 5. Combo resolution (one level deep) — any combo whose components changed.
  const changedMenuIds = new Set(changes.map((c) => c.menuItemId));
  if (changedMenuIds.size) {
    const combos = await MenuItem.find({
      restaurantId: rid,
      isCombo: true,
      'comboItems.menuItemId': { $in: [...changedMenuIds].map((id) => new mongoose.Types.ObjectId(id)) },
    })
      .select('_id isAvailable availabilityMode manualUnavailableUntil comboItems')
      .lean();

    if (combos.length) {
      const componentIds = [...new Set(combos.flatMap((c) => (c.comboItems || []).map((ci) => String(ci.menuItemId))))];
      // Re-fetch current isAvailable for all components (includes ones we just flipped).
      const comps = await MenuItem.find({ _id: { $in: componentIds }, restaurantId: rid })
        .select('_id isAvailable')
        .lean();
      const compMap = new Map(comps.map((c) => [String(c._id), c]));

      for (const combo of combos) {
        if (combo.availabilityMode === 'manual') {
          const until = combo.manualUnavailableUntil;
          if (!until || new Date(until) > now) continue;
        }
        const allAvail = (combo.comboItems || []).every((ci) => compMap.get(String(ci.menuItemId))?.isAvailable);
        if (allAvail !== combo.isAvailable) {
          menuUpdates.push({
            updateOne: {
              filter: { _id: combo._id, restaurantId: rid },
              update: { $set: { isAvailable: allAvail } },
            },
          });
          changes.push({ menuItemId: String(combo._id), isAvailable: allAvail, reason: 'combo' });
        }
      }
    }
  }

  // 6. Gate: only persist availability flips when auto-disable is enabled — either the
  //    platform unifiedInventory flag OR the owner's Settings toggle
  //    (settings.inventory.autoDisableOnZeroStock, off by default). Otherwise run in
  //    shadow mode: compute what WOULD flip, log it, but leave availability untouched.
  if (menuUpdates.length) {
    const restaurant = await Restaurant.findById(rid)
      .select('flags.inventoryV2 flags.unifiedInventory settings.inventory.autoDisableOnZeroStock')
      .lean();

    // A cut-over outlet's menu belongs to services/v2/recomputeAvailability.js and to
    // nothing else. Task 6 stood the per-dish counter down on the punch path and Task 9
    // stood the midnight cron and "reset all stock" down, but THIS function — the other
    // legacy sold-out mechanism — was still reached by every legacy inbound write path
    // (PO receive, quick purchase, daily register, stock take, waste, expenses,
    // brain.internal), because the migration COPIES rather than deletes and a migrated
    // outlet still has its legacy Recipe and Ingredient rows. It sits behind the same
    // two auto-disable switches as the v2 writer, so on an outlet configured the way the
    // cutover CLI recommends (autoDisableOnZeroStock on) both writers were live on one
    // field: a legacy waste entry of one gram put a dish back on the menu that v2 has no
    // stock for, and a legacy stock take to zero darkened a dish v2 can still make.
    //
    // The gate sits at the WRITE rather than at the top of the function on purpose. The
    // restaurant document has to be read here anyway, so this costs no extra query and
    // adds no new failure mode to a function reached from ~15 call sites — and this is
    // the only line that can actually make the second writer visible. Everything above
    // is pure computation, and every caller keys off `affectedMenuItemIds`, which is
    // empty on this path, so no socket is emitted and no aggregator sync is enqueued.
    if (restaurant?.flags?.inventoryV2 === true) {
      console.log(
        '[stockMutator][v2] availability left to the rule engine for',
        String(rid),
        changes.map((c) => `${c.menuItemId}=${c.isAvailable}`).join(', '),
      );
      return { affectedMenuItemIds: [], changes: [] };
    }

    const enabled =
      restaurant?.flags?.unifiedInventory === true ||
      restaurant?.settings?.inventory?.autoDisableOnZeroStock === true;
    if (enabled) {
      await MenuItem.bulkWrite(menuUpdates, { ordered: false });
    } else {
      console.log(
        '[stockMutator][shadow] would-flip',
        String(rid),
        changes.map((c) => `${c.menuItemId}=${c.isAvailable}`).join(', '),
      );
      return { affectedMenuItemIds: [], changes: [] };
    }
  }

  return { affectedMenuItemIds: changes.map((c) => c.menuItemId), changes };
}

// ---------- helpers ----------

/**
 * Pure helper: how many portions can this recipe yield given current ingredient stock?
 * Returns 0 when any ingredient is missing, inactive, or insufficient.
 * Ignores zero/negative perUnit entries (garbage recipe rows should not force sold-out).
 *
 * Supports variant-aware quantities via resolveLineQuantity and unit conversion via toBaseQuantity.
 * Back-compat: when orderVariant is omitted or a line has no variantQuantities/unit, falls back to
 * raw ri.quantity (identical behaviour to before this change).
 *
 * @param {Array<{ ingredientId: any, quantity: number, unit?: string, variantQuantities?: Array }>} recipeIngredients
 * @param {Map<string, { currentStock: number, isActive?: boolean, unit?: string }>} ingMap
 * @param {{ variantKey?: string, variantLabel?: string }} [orderVariant]
 * @returns {number}
 */
export function computeMaxServable(recipeIngredients, ingMap, orderVariant = {}) {
  let maxServable = Infinity;
  for (const ri of recipeIngredients || []) {
    const ing = ingMap.get(String(ri.ingredientId));
    if (!ing || ing.isActive === false) return 0;
    const rawQty = resolveLineQuantity(ri, orderVariant);
    const perUnit = toBaseQuantity(rawQty, ri.unit, ing.unit);
    if (perUnit <= 0) continue;
    const capacity = Math.floor((Number(ing.currentStock) || 0) / perUnit);
    if (capacity < maxServable) maxServable = capacity;
  }
  return Number.isFinite(maxServable) ? maxServable : 0;
}

export { sourceToLogType, sourceToReferenceType };

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (mongoose.Types.ObjectId.isValid(id)) return new mongoose.Types.ObjectId(String(id));
  return null;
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

function sourceToReferenceType(source) {
  switch (source) {
    case 'order': return 'order';
    case 'preparation': return 'preparation';
    case 'purchase_order': return 'purchase_order';
    case 'waste_log': return 'waste_log';
    case 'daily_stock': return 'daily_stock';
    case 'stock_take': return 'stock_take';
    case 'manual':
    default: return 'manual';
  }
}

// ---------- debounced socket emit ----------

const pendingByRestaurant = new Map(); // rid -> Map<menuItemId, reason>
const timersByRestaurant = new Map();
const DEBOUNCE_MS = 500;

export function emitAvailabilityChange(restaurantId, menuItemIds, reason = 'stock') {
  if (!restaurantId || !Array.isArray(menuItemIds) || menuItemIds.length === 0) return;
  let bucket = pendingByRestaurant.get(restaurantId);
  if (!bucket) {
    bucket = new Map();
    pendingByRestaurant.set(restaurantId, bucket);
  }
  for (const id of menuItemIds) bucket.set(String(id), reason);

  if (timersByRestaurant.has(restaurantId)) return;
  const timer = setTimeout(() => {
    const pending = pendingByRestaurant.get(restaurantId);
    pendingByRestaurant.delete(restaurantId);
    timersByRestaurant.delete(restaurantId);
    const io = getIO();
    if (!io || !pending || pending.size === 0) return;
    const payload = {
      restaurantId,
      ts: Date.now(),
      changes: [...pending.entries()].map(([menuItemId, r]) => ({ menuItemId, reason: r })),
    };
    emitToBoards(io, restaurantId, 'menu:availability_changed', payload);
    io.of('/customer').to(`menu:${restaurantId}`).emit('menu:availability_changed', payload);
  }, DEBOUNCE_MS);
  timersByRestaurant.set(restaurantId, timer);
}

/**
 * Turn-ON transition for settings.inventory.autoDisableOnZeroStock: apply current stock
 * levels to dish availability across the whole menu (disables anything already at zero).
 * Assumes the setting is already saved as true (recomputeAvailability re-reads it).
 *
 * On a cut-over outlet this sweeps the v2 rules instead. The switch being turned on is
 * the very switch `recomputeAvailabilityV2` gates its writes behind, so without this the
 * gate above would turn an owner-facing transition into a silent no-op on exactly the
 * outlets this slice creates: a dish with no stock left would sit on sale until some
 * ingredient happened to move. `recomputeWholeMenuV2` is the v2 counterpart of this
 * function and is what the cutover script already runs; it returns the same shape.
 *
 * Imported dynamically because services/v2/recomputeAvailability.js imports
 * `emitAvailabilityChange` from this module — a static import would close that cycle for
 * the sake of a transition that fires when an owner flips a settings toggle.
 *
 * The turn-OFF twin, `clearStockDisables`, needs no such split: it revives auto-mode
 * dishes that a stock mechanism darkened, which is the correct answer on both engines
 * once neither of them is persisting any more.
 */
export async function applyAutoAvailability(restaurantId) {
  const rid = toObjectId(restaurantId);
  if (!rid) return { affectedMenuItemIds: [] };

  const { isInventoryV2 } = await import('./v2/inventoryFlag.js');
  if (await isInventoryV2(rid)) {
    const { recomputeWholeMenuV2 } = await import('./v2/recomputeAvailability.js');
    const { affectedMenuItemIds } = await recomputeWholeMenuV2(rid);
    return { affectedMenuItemIds };
  }

  const ings = await Ingredient.find({ restaurantId: rid, isActive: true }).select('_id').lean();
  const ids = ings.map((i) => String(i._id));
  if (!ids.length) return { affectedMenuItemIds: [] };
  const { affectedMenuItemIds } = await recomputeAvailability(rid, ids);
  if (affectedMenuItemIds.length) emitAvailabilityChange(String(rid), affectedMenuItemIds, 'stock');
  return { affectedMenuItemIds };
}

/**
 * Turn-OFF transition: re-enable any auto-mode dish that this feature had disabled, so
 * nothing is left stuck unavailable. Manual disables use availabilityMode:'manual', so an
 * auto-mode item that's currently unavailable was only turned off by the stock feature.
 */
export async function clearStockDisables(restaurantId) {
  const rid = toObjectId(restaurantId);
  if (!rid) return { affectedMenuItemIds: [] };
  const stuck = await MenuItem.find({
    restaurantId: rid,
    isAvailable: false,
    availabilityMode: { $ne: 'manual' },
  }).select('_id').lean();
  const ids = stuck.map((m) => String(m._id));
  if (!ids.length) return { affectedMenuItemIds: [] };
  await MenuItem.updateMany({ _id: { $in: stuck.map((m) => m._id) } }, { $set: { isAvailable: true } });
  emitAvailabilityChange(String(rid), ids, 'stock');
  return { affectedMenuItemIds: ids };
}

// ---------- aggregator sync stub ----------
// Real implementation lands when the Dyno aggregator service ships; for now this is a no-op.
async function enqueueAggregatorAvailabilitySync(_restaurantId, _menuItemIds) {
  return null;
}
