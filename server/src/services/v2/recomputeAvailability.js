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

  // A fixed number of queries, whatever the size of the blast radius: four here,
  // plus, when the outlet has combos in range, one for those combos, one for the
  // combos holding them, and one for their own rules, plus a conditional top-up.
  // Never one per dish and never one per combo — one servable() call per affected
  // dish would be a round-trip per dish, inside a punch.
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

  // The combo lookup is issued alongside the ingredient read rather than after it,
  // so it adds a query but no latency — both depend only on `rules`. It is
  // deliberately keyed on every dish about to be re-judged rather than on the ones
  // that end up flipping: the answer is composed in memory below, so it has to be
  // fetched before the leaf pass runs, and re-deciding an unchanged combo is
  // idempotent (nothing is written unless the answer differs) while also healing one
  // that drifted.
  //
  // BOTH arms of the `$or` are load-bearing, because a combo can be reached from
  // either end. `comboItems.menuItemId` catches a combo one of whose COMPONENTS was
  // re-judged; `_id` catches a combo whose OWN rule was, and without it that combo
  // is absent from `combos` entirely — the combo pass never runs for it and the leaf
  // pass revives it on its own rule alone while a component is still dark.
  const COMBO_FIELDS = '_id isAvailable availabilityMode manualUnavailableUntil unavailableReason comboItems';
  const [ings, ruledCombos] = await Promise.all([
    IngredientV2.find({ _id: { $in: allIngIds }, restaurantId: rid })
      .select('_id stock unit isActive')
      .lean(),
    MenuItem.find({
      restaurantId: rid,
      isCombo: true,
      $or: [
        { _id: { $in: menuItemIds } },
        { 'comboItems.menuItemId': { $in: menuItemIds } },
      ],
    })
      .select(COMBO_FIELDS)
      .lean(),
  ]);
  const ingredientById = new Map(ings.map((i) => [String(i._id), i]));
  const combos = ruledCombos;
  const comboIds = new Set(combos.map((c) => String(c._id)));

  // One more level UP: the combos that hold the combos found above.
  //
  // The query before this one reaches a combo from a dish whose rules moved — its
  // own, or a component's — which is exactly one step from the leaf. The two-round
  // feedback below then resolves one level of combo-inside-combo, and that machinery
  // was unreachable for the case it was built for: with a leaf inside an inner combo
  // inside an outer one, only the leaf and the inner were candidates, so the leaf
  // sold out, both darkened, and the outer stayed on sale with its only component
  // dark. The code half-supported nesting while the comment claimed it did not.
  //
  // Exactly one extra hop, matching exactly the one extra round of judgement. A combo
  // holding a combo holding a combo is still out of scope in both — the candidate set
  // stops here and round two would read the middle one's round-one verdict, which is
  // itself computed from a published flag. Keeping the two limits equal is what makes
  // "one level deep" a statement about the engine rather than about one of its halves.
  // Skipped entirely when this outlet has no combos in the blast radius, so the common
  // case pays nothing.
  if (comboIds.size) {
    const comboOids = [...comboIds].map(toObjectId).filter(Boolean);
    const holders = await MenuItem.find({
      restaurantId: rid,
      isCombo: true,
      'comboItems.menuItemId': { $in: comboOids },
      _id: { $nin: comboOids },
    })
      .select(COMBO_FIELDS)
      .lean();
    for (const h of holders) {
      combos.push(h);
      comboIds.add(String(h._id));
    }
  }

  // The components — of both levels of combo, since `combos` now holds both — come
  // back in the SAME find as the ruled dishes, their ids being known by now. So the
  // combo pass costs a fixed number of menu round-trips and never one per component.
  // The combos' own rules ride along in this one.
  const componentIds = [
    ...new Set(combos.flatMap((c) => (c.comboItems || []).map((ci) => String(ci.menuItemId)))),
  ];
  const menuIdsToLoad = [
    ...new Set([...menuItemIds.map(String), ...componentIds]),
  ].map(toObjectId).filter(Boolean);
  // A combo's own item-scope rule, fetched EXPLICITLY rather than inferred from the
  // leaf pass's answers. `rules` holds only rules touching an ingredient that moved,
  // so a missing leaf answer is ambiguous — it means "no rule" and "has a rule that
  // was not re-evaluated" equally, and reading it as the first is how a combo with
  // 0 g of cake gets switched back on the moment a component restocks. One query,
  // in the same round-trip as the menu read, and skipped entirely when this outlet
  // has no combos in the blast radius.
  const [menuItems, comboOwnRules] = await Promise.all([
    MenuItem.find({ _id: { $in: menuIdsToLoad }, restaurantId: rid })
      .select('_id isAvailable availabilityMode manualUnavailableUntil unavailableReason')
      .lean(),
    comboIds.size
      ? RecipeV2.find({ restaurantId: rid, scope: 'item', match: { $in: [...comboIds] } }).lean()
      : Promise.resolve([]),
  ]);
  const menuItemById = new Map(menuItems.map((m) => [String(m._id), m]));
  const ownRuleByCombo = new Map(comboOwnRules.map((r) => [String(r.match || ''), r]));

  // A combo's own rule may name ingredients that did NOT move — that is the whole
  // point of fetching it — so top those up. Conditional, and empty in the common
  // case: a combo with no rule of its own, or one whose ingredients are exactly the
  // ones that moved, adds no query at all.
  const missingIngIds = [
    ...new Set(comboOwnRules.flatMap((r) => (r.lines || []).map((l) => String(l.ingredientId)))),
  ].filter((id) => !ingredientById.has(id));
  if (missingIngIds.length) {
    const moreIngs = await IngredientV2.find({
      _id: { $in: missingIngIds.map(toObjectId).filter(Boolean) }, restaurantId: rid,
    })
      .select('_id stock unit isActive')
      .lean();
    for (const i of moreIngs) ingredientById.set(String(i._id), i);
  }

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
   *
   * Only dishes this pass actually re-judged land here. A manually held dish does
   * NOT: its answer is its published flag, which is exactly what the combo pass's
   * fallback reads off the same document, so recording it would be a second copy
   * of one number.
   */
  const leafAnswer = new Map();

  for (const rule of rules) {
    const mi = menuItemById.get(String(rule.match || ''));
    if (!mi) continue;                       // rule orphaned by a deleted dish
    if (isManuallyHeld(mi, now)) continue;   // the owner's decision, not the counter's

    // ANY variant, not the base quantity. A rule carrying Half 60 g / Full 100 g
    // against 80 g of rice is a Half the kitchen can still cook — see
    // isServableAnyVariant. Passing no variant here read the base `qty`, which
    // legacy Recipe marks `required` and the migration always carries across, so
    // every variant row on every migrated dish was silently ignored.
    const nextIsAvailable = isServableAnyVariant(rule.lines || [], ingredientById);
    leafAnswer.set(String(mi._id), nextIsAvailable ? Infinity : 0);

    // A combo that ALSO carries a rule of its own is finalised by the combo pass,
    // which folds its own-rule verdict together with its components'. Deciding it
    // here as well would queue two updates for one dish and put it into `changes`
    // and `affectedMenuItemIds` twice — both of which the debounced emitter and the
    // return payload carry straight through to the PWA, the dashboard and the KDS.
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
  // A LEAF component the leaf pass did not judge — its rule does not touch anything
  // that moved, or it has no rule at all — contributes its published flag, read from
  // the same find as the ruled dishes. Nothing in this pass can have changed it, so
  // it is still true, and it is what keeps a sibling that is STILL dark from being
  // ignored when the other half of the combo comes back. That reasoning does NOT
  // extend to a component that is itself a combo — this pass may be about to flip
  // it — so those are seeded from the flag and then overwritten by the feedback
  // round below. A component whose document is gone contributes 0: a combo cannot
  // be assembled from a dish that no longer exists.
  if (combos.length) {
    const componentServable = new Map();
    for (const cid of componentIds) {
      // A component that is itself a combo is settled by THIS pass, below. Its leaf
      // answer, if it has one, speaks only for its own rule and would over-state it,
      // so seed it from the published flag and let the feedback round overwrite that.
      if (!comboIds.has(cid)) {
        const known = leafAnswer.get(cid);
        if (known !== undefined) {
          componentServable.set(cid, known);
          continue;
        }
      }
      const doc = menuItemById.get(cid);
      componentServable.set(cid, doc && doc.isAvailable ? Infinity : 0);
    }

    // A combo may carry an item-scope rule of its own, and then it is gated by BOTH
    // that rule and its components. Read from `ownRuleByCombo`, never inferred from
    // a gap in `leafAnswer`: `rules` covers only rules touching an ingredient that
    // moved, so a gap means "no rule" and "has a rule nobody re-evaluated" equally.
    //
    // Gating on the minimum is the conservative reading of spec §236 ("combos
    // resolve from components"), NOT a claim about what a punch deducts — see
    // orderScopes: a fixed-combo line produces deltas for the combo's own rule only,
    // because component scopes come from `comboSelections`, which is the
    // build-your-combo path and carries no `menuItemId` for this pass to gate.
    const live = combos.filter((c) => !isManuallyHeld(c, now)); // a hold is the owner's
    const ownServable = new Map(live.map((c) => {
      const rule = ownRuleByCombo.get(String(c._id));
      if (!rule) return [String(c._id), Infinity];  // no rule of its own is no constraint
      return [String(c._id), isServableAnyVariant(rule.lines || [], ingredientById) ? Infinity : 0];
    }));
    const judge = (combo, parts) => Math.min(
      ownServable.get(String(combo._id)),
      comboServable(combo.comboItems, parts),
    ) > 0;

    // Two rounds, not a recursion. Round one judges every combo off leaf answers and
    // published flags; round two re-judges it with the round-one verdicts of any
    // components that are themselves combos, because a combo THIS pass just darkened
    // must not be read back at its pre-flip flag by the combo holding it. Exactly two
    // rounds is what keeps it one level deep and what makes a self-referential combo
    // or an A-holds-B-holds-A pair terminate instead of spinning. The candidate query
    // above reaches exactly one level up for the same reason — a third level is
    // outside both halves, and the two limits have to agree or the code supports a
    // depth its comments deny.
    const settled = new Map(componentServable);
    for (const combo of live) {
      settled.set(String(combo._id), judge(combo, componentServable) ? Infinity : 0);
    }

    for (const combo of live) {
      const nextIsAvailable = judge(combo, settled);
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
