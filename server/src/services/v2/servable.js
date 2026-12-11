import mongoose from 'mongoose';
import IngredientV2 from '../../models/v2/Ingredient.js';
import RecipeV2 from '../../models/v2/Recipe.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

/**
 * How many portions the given recipe lines can yield from current stock.
 *
 * Pure and I/O-free so the engine and every read model can share it. The
 * legacy read model computed this with the raw line quantity and no unit
 * conversion — off by 1000x on a gram line against a kg ingredient — while
 * the engine converted correctly. One function removes that whole class.
 *
 * The count excludes any channel-conditioned line (`when.orderType` set) —
 * correct for the sold-out boolean, but it makes the number an upper bound,
 * not a promise: an outlet with 4 dine-in plates and unlimited takeaway boxes
 * reads a count that assumes the boxes, not the plates, for any caller that
 * does not itself split by channel.
 *
 * @param {Array<{ ingredientId: any, qty: number, unit?: string, variants?: Array }>} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @param {{ variantKey?: string, variantLabel?: string }} [variant]
 * @returns {number} portions; 0 when blocked, Infinity when nothing constrains it
 */
export function servableFromLines(lines, ingredientById, variant = {}) {
  if (!Array.isArray(lines) || lines.length === 0) return 0;

  let min = Infinity;
  for (const line of lines) {
    // Sold-out is a property of the dish on the menu, not of one channel. A
    // line that only applies to one order type must NEVER constrain
    // availability: running out of takeaway boxes would otherwise mark the
    // dish sold out for someone sitting at a table. A size-conditioned line
    // constrains only the size being asked about.
    //
    // This is deliberately NOT symmetric with the deduction engine, which does
    // honour orderType — see conditionHolds in services/v2/orderScopes.js.
    // Deduction asks "what did this order consume"; this asks "can the dish be
    // sold at all", and those have different answers.
    const when = line.when;
    if (when?.orderType) continue;
    if (when?.variantKey && when.variantKey !== variant?.variantKey) continue;

    const ing = ingredientById.get(String(line.ingredientId));
    if (!ing || ing.isActive === false) return 0;

    // resolveLineQuantity expects `quantity`/`variantQuantities`; v2 lines use
    // `qty`/`variants`. Adapt rather than duplicating the resolution logic.
    const raw = resolveLineQuantity(
      {
        quantity: line.qty,
        variantQuantities: (line.variants || []).map((v) => ({
          variantKey: v.key, variantLabel: v.label, quantity: v.qty,
        })),
      },
      variant,
    );
    const perPortion = toBaseQuantity(raw, line.unit, ing.unit);
    // A zero/negative row is garbage config, not a sold-out signal.
    if (perPortion <= 0) continue;

    // Round the ratio before flooring: 0.3 / (100 * 0.001) is 2.9999999999999996
    // in IEEE754, not 3 — floor()ing the raw division would silently undercount.
    const ratio = (Number(ing.stock) || 0) / perPortion;
    const capacity = Math.floor(Math.round(ratio * 1e6) / 1e6);
    if (capacity < min) min = capacity;
  }
  return min;
}

/**
 * Every variant descriptor a rule's lines mention, de-duplicated.
 *
 * Two sources feed this, because a size can be named two different ways:
 *   1. A line's own `variants[]` — "here is how much THIS line takes per size".
 *   2. Another line's `when.variantKey` — "this line only applies to ONE size",
 *      with no `variants[]` of its own. A packaging line is the common case:
 *      "1 Small Bowl, but only when the order is Small" has no per-size
 *      quantity to vary, so it never gets a `variants[]` array, but it still
 *      names a size that must reach the fold in `servableAnyVariantDetail` —
 *      otherwise whether that size darkens the dish depends on whether some
 *      unrelated line in the same rule happens to declare `variants[]`, which
 *      is an accident of migrated data shape (migrate-inventory-v2.js maps
 *      legacy `variantQuantities` onto `variants[]` only for the lines that
 *      had them), not a decision about the size itself.
 *
 * A descriptor is `{ variantKey, variantLabel }` because `resolveLineQuantity`
 * matches on either — a v2 line's `variants[]` entry may carry a key, a label,
 * or both, and the legacy data this migrates from is full of label-only rows
 * (migrate-inventory-v2.js maps `variantQuantities` straight across). Keying the
 * dedup on `key|lowercased label` is legacy's own rule, verbatim; a
 * `when.variantKey`-sourced descriptor has no label, so it dedupes against a
 * `variants[]` entry only when that entry also has no label — a
 * `variants[]` entry that does carry a label is a distinct descriptor, and
 * that is fine: the fold below matches on `variantKey` alone, so two
 * descriptors sharing a key produce the same portions count either way.
 *
 * @param {Array<{ variants?: Array<{ key?: string, label?: string }>, when?: { variantKey?: string } }>} lines
 * @returns {Array<{ variantKey?: string, variantLabel?: string }>}
 */
export function variantDescriptors(lines) {
  const seen = new Set();
  const out = [];
  for (const line of lines || []) {
    for (const v of line.variants || []) {
      const id = `${v.key || ''}|${(v.label || '').toLowerCase()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ variantKey: v.key, variantLabel: v.label });
    }
  }
  for (const line of lines || []) {
    const key = line.when?.variantKey;
    if (!key) continue;
    const id = `${key}|`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ variantKey: key, variantLabel: undefined });
  }
  return out;
}

/**
 * The most portions this rule can yield of ANY size it defines.
 *
 * `servableFromLines` prices one variant; a dish is one row on the menu and one
 * row on the inventory page, and both of those ask about the dish, not about a
 * size. The honest single number for a dish that comes in three sizes is the
 * best size still cookable — a Biryani with 80 g of rice left is one Half, not
 * zero Fulls. Any other fold puts a number on the page that disagrees with the
 * flag on the menu, and the owner cannot tell which of the two is lying.
 *
 * A rule whose lines declare no variants is just the base computation, floored at
 * zero. `servableFromLines` reports the raw ratio, and an over-deducted ingredient
 * really can hold negative stock — but "how many can I still serve" has no answer
 * below none, and the variant path already clamps (it folds with `best = 0`). One
 * of the two printing "-50" on the inventory page was the inconsistency, not the
 * clamp. `Infinity` survives the clamp unchanged.
 *
 * @param {Array} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @returns {number} portions; 0 when blocked, Infinity when nothing constrains it
 */
export function servableAnyVariant(lines, ingredientById) {
  return servableAnyVariantDetail(lines, ingredientById).portions;
}

/**
 * `servableAnyVariant`, plus WHICH size won the fold.
 *
 * The number alone changed meaning when the fold went in: it used to quote the base
 * quantity and so erred low, and it now quotes the best size still cookable and so
 * errs high. An operator whose Biryani sells mostly Full reads "3" and gets two.
 * The size is the missing half of the sentence, so any screen printing the number
 * can print what it is about — `variantDescriptors` already computes the fold, this
 * just stops throwing the winner away.
 *
 * `variant` is null for a rule that declares no sizes: there is nothing to qualify.
 *
 * @param {Array} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @returns {{ portions: number, variant: { variantKey?: string, variantLabel?: string }|null }}
 */
export function servableAnyVariantDetail(lines, ingredientById) {
  const variants = variantDescriptors(lines);
  if (!variants.length) {
    return { portions: Math.max(0, servableFromLines(lines, ingredientById)), variant: null };
  }
  let best = 0;
  let winner = null;
  for (const v of variants) {
    const n = servableFromLines(lines, ingredientById, v);
    if (n > best) { best = n; winner = v; }
  }
  // Nothing is cookable in any size: no size is "the one this count is about".
  return { portions: best, variant: best > 0 ? winner : null };
}

/**
 * Can this rule still yield a portion of SOMETHING it defines?
 *
 * The question a menu flag asks, which is not the question `servableFromLines`
 * answers. That one prices one variant; a dish is one row on the menu and stays
 * orderable while any of its sizes is makeable. A Biryani whose rule reads
 * base 100 g / Half 60 g / Full 100 g against 80 g of rice is a Half the kitchen
 * can still cook, so darkening it on the base quantity is a lost sale on a dish
 * that exists. Legacy folds exactly this way (stockMutator.service.js, "treat the
 * dish available if ANY variant is servable") and the deduction side already
 * resolves the ordered variant (orderScopes.js), so anything else here would take
 * a Half off the menu and then deduct 60 g for one.
 *
 * A rule whose lines declare no variants is just the base computation.
 *
 * @param {Array} lines
 * @param {Map<string, { stock: number, unit: string, isActive?: boolean }>} ingredientById
 * @returns {boolean}
 */
export function isServableAnyVariant(lines, ingredientById) {
  return servableAnyVariant(lines, ingredientById) > 0;
}

/**
 * How many of a combo the outlet can still assemble, from what its parts can serve.
 *
 * `servableByItem` maps menuItemId → portions, in `servable()`'s own convention:
 * Infinity means "nothing gates this". A component absent from the map is
 * therefore NOT a constraint — nobody gave it a recipe, so stock does not gate
 * it, and a combo must not go dark because one of its parts is untracked. One
 * convention, one answer; inventing a second sentinel here is exactly the
 * divergence this redesign exists to end.
 *
 * NOT RECURSIVE. A component that is itself a combo contributes whatever the caller
 * put in the map for it and is not expanded here — recursing would need a cycle
 * guard (combos can reference each other) and a resolution order, and this function
 * has neither. Depth is therefore the caller's to decide: `recomputeAvailabilityV2`
 * calls this twice, feeding the first round's combo verdicts back in, which is one
 * level of combo-inside-combo and terminates on a cycle. A caller that passes
 * published flags only gets zero levels.
 *
 * `quantity` divides a component's portions, so a combo taking two of a dish needs
 * two portions per combo — but only for a caller whose map holds real counts. The
 * production caller's holds `Infinity`/`0` alone (the leaf question is "makeable in
 * ANY size", which has no single portion count in it), and both are fixed points of
 * the division, so on that path the divisor is inert. It is honoured here so the
 * function stays correct for the counts a read model would pass it, not because the
 * engine currently varies with it.
 *
 * @param {Array<{ menuItemId: any, quantity?: number }>} comboItems
 * @param {Map<string, number>} servableByItem
 * @returns {number} combos servable; 0 when blocked, Infinity when nothing constrains it
 */
export function comboServable(comboItems, servableByItem) {
  // Min over an empty set is Infinity, and that is the right answer: a combo with
  // no components filled in is misconfigured, not sold out.
  let min = Infinity;
  for (const ci of comboItems || []) {
    const id = String(ci?.menuItemId || '');
    if (!id) continue;
    const portions = servableByItem.get(id);
    const available = portions === undefined ? Infinity : portions;
    // A combo taking two of a dish needs two portions per combo. Infinity divides
    // to Infinity, so an ungated component stays ungated whatever its quantity.
    const perCombo = Number(ci.quantity) > 0 ? Number(ci.quantity) : 1;
    const n = Math.floor(available / perCombo);
    if (n < min) min = n;
  }
  return min;
}

/**
 * Portions servable for one menu item, from its item-scope rule.
 *
 * Returns Infinity only when the item has no rule at all — an item nobody
 * has given a recipe is not gated by stock, and must not read as sold out.
 * A rule that exists but has zero lines is different: an empty rule cannot
 * serve anything, so it falls through to servableFromLines([], ...) → 0.
 *
 * KEPT DELIBERATELY, with no production caller today. A whole-slice review flagged
 * it as dead code, and it very nearly is: the engine reaches the same maths through
 * `isServableAnyVariant` with an ingredient map it has already batched, and the
 * inventory page through `servableAnyVariantDetail`. Both do so precisely to avoid
 * a round-trip per dish, so neither will ever call this one.
 *
 * What it holds is the distinction in the paragraph above — no rule is Infinity,
 * an empty rule is 0 — which is not expressed anywhere else in executable form, and
 * which `comboServable` depends on by name ("in `servable()`'s own convention:
 * Infinity means nothing gates this"). Deleting it would leave that convention
 * documented against a function that does not exist and pinned by no test. It is
 * the per-item entry point a read model with ONE dish in hand should use; Slices 3
 * and 6 are where such a screen appears. If they ship without reaching for it,
 * delete it then rather than keep it a slice longer on the same argument.
 *
 * @param {string|ObjectId} restaurantId
 * @param {string|ObjectId} menuItemId
 * @param {{ variantKey?: string, variantLabel?: string }} [variant]
 * @returns {Promise<number>}
 */
export async function servable(restaurantId, menuItemId, variant = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rule = await RecipeV2.findOne({
    restaurantId: rid, scope: 'item', match: String(menuItemId),
  }).lean();
  if (!rule) return Infinity;

  const lines = rule.lines || [];
  const ids = lines.map((l) => l.ingredientId);
  const ings = ids.length
    ? await IngredientV2.find({ _id: { $in: ids }, restaurantId: rid })
        .select('_id stock unit isActive')
        .lean()
    : [];
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  return servableFromLines(lines, byId, variant);
}
