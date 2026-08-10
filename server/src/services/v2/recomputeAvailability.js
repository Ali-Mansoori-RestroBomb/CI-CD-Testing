import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';
import Restaurant from '../../models/Restaurant.js';
import RecipeV2 from '../../models/v2/Recipe.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import { isServableAnyVariant, comboServable } from './servable.js';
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
 * The maths is NOT re-implemented: `isServableAnyVariant` from ./servable.js is
 * built on the one expression of "how many portions can this yield", shared with
 * every read model. A second copy is exactly the divergence — a read model that
 * ignored unit conversion while the engine applied it — that this redesign exists
 * to end.
 */

/**
 * A FUNCTION, not a shared constant. The returned object is handed to callers
 * from six paths; a single frozen-in-place literal would make `a === b` across
 * unrelated calls and let one caller's `result.changes.push(...)` leak into every
 * later return. Legacy returns fresh objects; so does this.
 */
const empty = () => ({ affectedMenuItemIds: [], changes: [] });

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
 * The two values of `unavailableReason` the platform writes for itself: the
 * counter's mark and the manual-hold mark. Both are markers with a fixed meaning
 * and both go stale the moment stock takes the dish back, so the engine may
 * rewrite either.
 */
const SYSTEM_REASONS = new Set(['sold_out', 'manual']);

/**
 * The `$set` for one flip: always `isAvailable`, and `unavailableReason` only
 * where the field is ours to speak for.
 *
 * `MenuItemDrawer.jsx` exposes `unavailableReason` as a free-text input that does
 * NOT set `availabilityMode`, so a dish can sit in `auto` mode carrying the
 * owner's own sentence ("Back on Monday"). Stamping `'sold_out'` over that, or
 * nulling it on a restock, deletes something a human wrote — and legacy, which
 * never touched the field at all, did not do that. Anything outside
 * SYSTEM_REASONS is therefore left exactly as found, in both directions.
 */
function reasonUpdate(menuItem, nextIsAvailable) {
  const current = menuItem.unavailableReason || null;
  const ours = current === null || SYSTEM_REASONS.has(current);
  if (!ours) return { isAvailable: nextIsAvailable };
  return nextIsAvailable
    ? { isAvailable: true, unavailableReason: null }
    : { isAvailable: false, unavailableReason: 'sold_out' };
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
  if (!rid || !Array.isArray(ingredientIds) || ingredientIds.length === 0) return empty();

  // Legacy still owns the menu of an outlet that has not cut over — and one such
  // outlet reaches this code today: migrate-inventory-v2.js writes opening
  // balances through applyStockChange, by design, since the migration refuses to
  // run once the flag IS set. Without this guard, migrating a trading outlet
  // would rewrite the menu it is currently selling from.
  if (!(await isInventoryV2(rid))) return empty();

  const ingOids = [...new Set(ingredientIds.map((id) => String(id)))]
    .map(toObjectId)
    .filter(Boolean);
  if (!ingOids.length) return empty();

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
  if (!rules.length) return empty();

  // Every ingredient those rules reference, not just the ones that moved: a dish
  // is sold out on its scarcest line, which may not be the line that just changed.
  const allIngIds = [
    ...new Set(rules.flatMap((r) => (r.lines || []).map((l) => String(l.ingredientId)))),
  ];

  // `match` on an item-scope rule is a stringified menuItemId.
  const menuItemIds = [...new Set(rules.map((r) => String(r.match || '')))]
    .map(toObjectId)
    .filter(Boolean);
  if (!menuItemIds.length) return empty();

  // The combo lookup is the ONE extra query this pass costs, and it is issued
  // alongside the ingredient read rather than after it, so it adds a query but no
  // latency — both depend only on `rules`. It is deliberately keyed on every dish
  // about to be re-judged rather than on the ones that end up flipping: the answer
  // is composed in memory below, so it has to be fetched before the leaf pass runs,
  // and re-deciding an unchanged combo is idempotent (nothing is written unless the
  // answer differs) while also healing one that drifted.
  const [ings, combos] = await Promise.all([
    IngredientV2.find({ _id: { $in: allIngIds }, restaurantId: rid })
      .select('_id stock unit isActive')
      .lean(),
    MenuItem.find({
      restaurantId: rid,
      isCombo: true,
      'comboItems.menuItemId': { $in: menuItemIds },
    })
      .select('_id isAvailable availabilityMode manualUnavailableUntil unavailableReason comboItems')
      .lean(),
  ]);
  const ingredientById = new Map(ings.map((i) => [String(i._id), i]));
  const comboIds = new Set(combos.map((c) => String(c._id)));

  // The components come back in the SAME find as the ruled dishes — their ids are
  // known by now — so the combo pass never costs a second menu round-trip, and
  // never one per component.
  const componentIds = [
    ...new Set(combos.flatMap((c) => (c.comboItems || []).map((ci) => String(ci.menuItemId)))),
  ];
  const menuIdsToLoad = [
    ...new Set([...menuItemIds.map(String), ...componentIds]),
  ].map(toObjectId).filter(Boolean);
  const menuItems = await MenuItem.find({ _id: { $in: menuIdsToLoad }, restaurantId: rid })
    .select('_id isAvailable availabilityMode manualUnavailableUntil unavailableReason')
    .lean();
  const menuItemById = new Map(menuItems.map((m) => [String(m._id), m]));

  const now = new Date();
  const updates = [];
  const changes = [];

  /**
   * What the leaf pass decided, per dish, in `comboServable`'s convention:
   * Infinity = makeable (not a constraint), 0 = blocked.
   *
   * A boolean, encoded as a number, on purpose. The leaf question is "can this
   * dish be made in ANY of its sizes" — a fold across variants that has no single
   * portion count in it — so promising the combo pass a count would be a promise
   * this side cannot keep.
   */
  const leafAnswer = new Map();

  for (const rule of rules) {
    const mi = menuItemById.get(String(rule.match || ''));
    if (!mi) continue;                       // rule orphaned by a deleted dish
    if (isManuallyHeld(mi, now)) {
      // The owner's decision, not the counter's — and it is also the answer a
      // combo containing this dish must read, so record the held flag rather than
      // the stock underneath it.
      leafAnswer.set(String(mi._id), mi.isAvailable ? Infinity : 0);
      continue;
    }

    // ANY variant, not the base quantity. A rule carrying Half 60 g / Full 100 g
    // against 80 g of rice is a Half the kitchen can still cook — see
    // isServableAnyVariant. Passing no variant here read the base `qty`, which
    // legacy Recipe marks `required` and the migration always carries across, so
    // every variant row on every migrated dish was silently ignored.
    const nextIsAvailable = isServableAnyVariant(rule.lines || [], ingredientById);
    leafAnswer.set(String(mi._id), nextIsAvailable ? Infinity : 0);

    // A combo that ALSO carries a rule of its own is finalised by the combo pass,
    // which folds this answer together with its components. orderScopes resolves a
    // combo line into the combo's own item scope PLUS each selected component's, so
    // a punch consumes both and both must gate it. Deciding it here as well would
    // queue two conflicting updates for one dish.
    if (comboIds.has(String(mi._id))) continue;

    if (nextIsAvailable === mi.isAvailable) continue;

    updates.push({
      updateOne: {
        filter: { _id: mi._id, restaurantId: rid },
        // v2 owns exactly one value of this field: `'sold_out'`. Legacy left it
        // stale, which is how a dish ends up dark with no explanation on the
        // customer menu; writing it also keeps the cutover sweep's own predicate
        // meaningful for marks v2 made. But the owner can type free text into it
        // from the menu drawer without leaving `auto` mode, and that sentence is
        // not ours to overwrite in either direction — so only stamp `'sold_out'`
        // over an empty field, and only clear a `'sold_out'` we recognise.
        update: { $set: reasonUpdate(mi, nextIsAvailable) },
      },
    });
    changes.push({ menuItemId: String(mi._id), isAvailable: nextIsAvailable, reason: 'stock' });
  }

  // ---- Combos, resolved from their components ----------------------------------
  //
  // AFTER the leaf pass and keyed off the answers it just produced IN MEMORY.
  // Legacy re-reads component `isAvailable` from the database at this point —
  // before its own bulkWrite — so it always sees pre-flip values, which is why it
  // never darkens a combo when a component flips and never revives one when the
  // component returns. Reading the database here would reproduce exactly that.
  //
  // A component the leaf pass did not judge — its rule does not touch anything that
  // moved, or it has no rule at all — contributes its published flag, read from the
  // same find as the ruled dishes. Nothing in this pass changed it, so it is still
  // true, and it is what keeps a sibling that is STILL dark from being ignored when
  // the other half of the combo comes back. A component whose document is gone
  // contributes 0: a combo cannot be assembled from a dish that no longer exists.
  if (combos.length) {
    const componentServable = new Map();
    for (const cid of componentIds) {
      const known = leafAnswer.get(cid);
      if (known !== undefined) {
        componentServable.set(cid, known);
        continue;
      }
      const doc = menuItemById.get(cid);
      componentServable.set(cid, doc && doc.isAvailable ? Infinity : 0);
    }

    for (const combo of combos) {
      if (isManuallyHeld(combo, now)) continue;  // the owner's, exactly as a leaf's is

      // A combo with a rule of its own is gated by BOTH, because a punch consumes
      // both. `undefined` here means it has no rule, and no rule is no constraint.
      const own = leafAnswer.get(String(combo._id));
      const fromParts = comboServable(combo.comboItems, componentServable);
      const nextIsAvailable = Math.min(own === undefined ? Infinity : own, fromParts) > 0;
      if (nextIsAvailable === combo.isAvailable) continue;

      updates.push({
        updateOne: {
          filter: { _id: combo._id, restaurantId: rid },
          update: { $set: reasonUpdate(combo, nextIsAvailable) },
        },
      });
      changes.push({ menuItemId: String(combo._id), isAvailable: nextIsAvailable, reason: 'combo' });
    }
  }

  if (!updates.length) return empty();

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
    return empty();
  }

  await MenuItem.bulkWrite(updates, { ordered: false });

  const affectedMenuItemIds = changes.map((c) => c.menuItemId);
  // Two calls, one payload: the emitter buckets per restaurant and debounces, so
  // these merge into a single `menu:availability_changed` carrying each dish's own
  // reason. A combo did not run out of stock — its parts did — and legacy already
  // labels that case 'combo' for consumers.
  emitAvailabilityChange(
    String(rid), changes.filter((c) => c.reason === 'stock').map((c) => c.menuItemId), 'stock',
  );
  emitAvailabilityChange(
    String(rid), changes.filter((c) => c.reason === 'combo').map((c) => c.menuItemId), 'combo',
  );

  return { affectedMenuItemIds, changes };
}

/**
 * Recompute the whole menu of one outlet in a single pass.
 *
 * The v2 counterpart of legacy `applyAutoAvailability` (stockMutator.service.js),
 * and it exists for the same reason: the incremental recompute only ever fires for
 * the ingredients a movement touched, so a transition that changes the *rules of
 * the game* rather than a stock level leaves every untouched dish stale. Cutover
 * is exactly such a transition — see `set-inventory-v2-flag.js`.
 *
 * Still three queries, not one per dish: it hands every active ingredient to the
 * one recompute rather than looping over the menu.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ affectedMenuItemIds: string[], changes: Array }>}
 */
export async function recomputeWholeMenuV2(restaurantId) {
  const rid = toObjectId(restaurantId);
  if (!rid) return empty();
  const ings = await IngredientV2.find({ restaurantId: rid, isActive: true })
    .select('_id')
    .lean();
  if (!ings.length) return empty();
  return recomputeAvailabilityV2(rid, ings.map((i) => String(i._id)));
}

export default recomputeAvailabilityV2;
