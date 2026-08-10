import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';
import Restaurant from '../../models/Restaurant.js';
import RecipeV2 from '../../models/v2/Recipe.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import { servableFromLines } from './servable.js';
import { emitAvailabilityChange } from '../stockMutator.service.js';
import { isInventoryV2 } from './inventoryFlag.js';

/**
 * The v2 side of `MenuItem.isAvailable` — the writer the cutover was waiting for.
 *
 * Task 9 stopped the midnight cron force-setting this field on v2 outlets on the
 * grounds that the rule engine owns it. Until this module existed the second half
 * of that sentence was not true: nothing under services/v2/ wrote the field at
 * all, so a cut-over outlet's flag simply froze wherever it stood.
 *
 * The contract is legacy's, deliberately, because the consumers already exist:
 * `recomputeAvailability` in stockMutator.service.js skips manual-mode dishes,
 * flips `isAvailable`, gates persistence behind the outlet's auto-disable
 * setting, and announces the result on `menu:availability_changed`. The PWA, the
 * dashboard and the KDS must not have to learn a second protocol, so this mirrors
 * all four and reuses the same debounced emitter rather than growing a parallel one.
 *
 * The maths is NOT re-implemented: `servableFromLines` from ./servable.js is the
 * one expression of "how many portions can this yield", shared with every read
 * model. A second copy is exactly the divergence — a read model that ignored unit
 * conversion while the engine applied it — that this redesign exists to end.
 */

const EMPTY = { affectedMenuItemIds: [], changes: [] };

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (mongoose.Types.ObjectId.isValid(String(id))) return new mongoose.Types.ObjectId(String(id));
  return null;
}

/**
 * Is this dish currently held by a human decision?
 *
 * Byte-for-byte the legacy rule: a `manual` dish is skipped while its hold is
 * open-ended (`manualUnavailableUntil` unset) or has not yet expired. Once the
 * hold lapses the dish is governed by stock again.
 */
function isManuallyHeld(menuItem, now) {
  if (menuItem.availabilityMode !== 'manual') return false;
  const until = menuItem.manualUnavailableUntil;
  return !until || new Date(until) > now;
}

/**
 * Recompute `MenuItem.isAvailable` for every dish gated by any of `ingredientIds`.
 *
 * Called by `applyStockChange` once the ledger and the stock cache have BOTH
 * committed — never before, because a write that failed must not darken a menu.
 *
 * @param {string|ObjectId} restaurantId
 * @param {Array<string|ObjectId>} ingredientIds - the ingredients that just moved
 * @returns {Promise<{ affectedMenuItemIds: string[],
 *   changes: Array<{ menuItemId: string, isAvailable: boolean, reason: string }> }>}
 */
export async function recomputeAvailabilityV2(restaurantId, ingredientIds) {
  const rid = toObjectId(restaurantId);
  if (!rid || !Array.isArray(ingredientIds) || ingredientIds.length === 0) return EMPTY;

  // Legacy still owns the menu of an outlet that has not cut over — and one such
  // outlet reaches this code today: migrate-inventory-v2.js writes opening
  // balances through applyStockChange, by design, since the migration refuses to
  // run once the flag IS set. Without this guard, migrating a trading outlet
  // would rewrite the menu it is currently selling from.
  if (!(await isInventoryV2(rid))) return EMPTY;

  const ingOids = [...new Set(ingredientIds.map((id) => String(id)))]
    .map(toObjectId)
    .filter(Boolean);
  if (!ingOids.length) return EMPTY;

  // Three queries, whatever the size of the blast radius. One servable() call per
  // affected dish would be one round-trip per dish, inside a punch.
  //
  // Only `item` scope gates a dish. The other scopes describe consumption that is
  // real but not dish-specific — `bill`/`order_type` are per-order packaging, and
  // `option` is a modifier the dish can be sold without — and, decisively,
  // `servable()` reads `item` alone. A writer that consulted more scopes than the
  // shared read model would put two different answers back on the same screen.
  const rules = await RecipeV2.find({
    restaurantId: rid,
    scope: 'item',
    'lines.ingredientId': { $in: ingOids },
  }).lean();
  if (!rules.length) return EMPTY;

  // Every ingredient those rules reference, not just the ones that moved: a dish
  // is sold out on its scarcest line, which may not be the line that just changed.
  const allIngIds = [
    ...new Set(rules.flatMap((r) => (r.lines || []).map((l) => String(l.ingredientId)))),
  ];
  const ings = await IngredientV2.find({ _id: { $in: allIngIds }, restaurantId: rid })
    .select('_id stock unit isActive')
    .lean();
  const ingredientById = new Map(ings.map((i) => [String(i._id), i]));

  // `match` on an item-scope rule is a stringified menuItemId.
  const menuItemIds = [...new Set(rules.map((r) => String(r.match || '')))]
    .map(toObjectId)
    .filter(Boolean);
  if (!menuItemIds.length) return EMPTY;
  const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId: rid })
    .select('_id isAvailable availabilityMode manualUnavailableUntil')
    .lean();
  const menuItemById = new Map(menuItems.map((m) => [String(m._id), m]));

  const now = new Date();
  const updates = [];
  const changes = [];

  for (const rule of rules) {
    const mi = menuItemById.get(String(rule.match || ''));
    if (!mi) continue;                       // rule orphaned by a deleted dish
    if (isManuallyHeld(mi, now)) continue;   // the owner's decision, not the counter's

    const nextIsAvailable = servableFromLines(rule.lines || [], ingredientById) > 0;
    if (nextIsAvailable === mi.isAvailable) continue;

    updates.push({
      updateOne: {
        filter: { _id: mi._id, restaurantId: rid },
        // Legacy leaves `unavailableReason` stale, which is how a dish ends up
        // dark with no explanation on the customer menu. Writing it keeps the
        // field truthful and keeps the cutover sweep — which keys on
        // `unavailableReason: 'sold_out'` — meaningful for v2 marks too.
        update: { $set: { isAvailable: nextIsAvailable, unavailableReason: nextIsAvailable ? null : 'sold_out' } },
      },
    });
    changes.push({ menuItemId: String(mi._id), isAvailable: nextIsAvailable, reason: 'stock' });
  }

  if (!updates.length) return EMPTY;

  // Spec §6, "Availability, stated once": persistence "stays behind the per-outlet
  // auto-disable setting, defaulting off on migration so no outlet's menu changes
  // the day it cuts over". Same two switches legacy honours, so an outlet keeps
  // whatever it had opted into across the cutover. Off means shadow: compute the
  // flip, log it, change nothing.
  const restaurant = await Restaurant.findById(rid)
    .select('flags.unifiedInventory settings.inventory.autoDisableOnZeroStock')
    .lean();
  const autoDisable =
    restaurant?.flags?.unifiedInventory === true ||
    restaurant?.settings?.inventory?.autoDisableOnZeroStock === true;
  if (!autoDisable) {
    console.log(
      '[v2/availability][shadow] would-flip',
      String(rid),
      changes.map((c) => `${c.menuItemId}=${c.isAvailable}`).join(', '),
    );
    return EMPTY;
  }

  await MenuItem.bulkWrite(updates, { ordered: false });

  const affectedMenuItemIds = changes.map((c) => c.menuItemId);
  emitAvailabilityChange(String(rid), affectedMenuItemIds, 'stock');

  return { affectedMenuItemIds, changes };
}

export default recomputeAvailabilityV2;
