import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';

/**
 * Which sizes a recipe rule can condition on.
 *
 * `when.variantKey` is compared verbatim against the order line's variantKey
 * (orderScopes.js `conditionHolds`), so the editor must offer exactly the keys
 * the menu sells — never slugs.
 *
 * By default EVERY real `priceVariants[].key` is offered, including channel
 * prices (dinein/takeaway) and AC zones (ac/non_ac): real order lines carry
 * those keys (OrderScreen, QsrPosPage, order.controller), so a rule keyed on
 * `ac` does fire. `NOT_SIZE_KEYS` only answers the narrower question "is this
 * dish sized?" (`{ sizesOnly: true }`) — a Thali priced AC/non-AC is not.
 */
export const NOT_SIZE_KEYS = ['dinein', 'takeaway', 'ac', 'non_ac', 'default'];

const sizesOf = (dish, sizesOnly) => (dish?.priceVariants || [])
  .filter((v) => v?.key && !(sizesOnly && NOT_SIZE_KEYS.includes(v.key)))
  .map((v) => ({ key: v.key, label: v.label || v.key }));

function optionOn(dish, label) {
  for (const g of dish?.modifierGroups || []) {
    for (const o of g.options || []) if (o?.label === label) return o;
  }
  return null;
}

/**
 * Pure. `dishes` = lean MenuItems (_id, category, priceVariants, modifierGroups).
 * `sizesOnly` drops channel/zone/placeholder keys (see NOT_SIZE_KEYS).
 */
export function sizesFromDishes(dishes, scope, match, { sizesOnly = false } = {}) {
  let pool;
  if (scope === 'item') {
    pool = dishes.filter((d) => String(d._id) === String(match)).map((d) => sizesOf(d, sizesOnly));
  } else if (scope === 'category') {
    pool = dishes.filter((d) => d.category === match).map((d) => sizesOf(d, sizesOnly));
  } else if (scope === 'option') {
    pool = [];
    for (const d of dishes) {
      const opt = optionOn(d, match);
      if (!opt) continue;
      const only = Array.isArray(opt.variantKeys) && opt.variantKeys.length ? new Set(opt.variantKeys) : null;
      pool.push(sizesOf(d, sizesOnly).filter((s) => !only || only.has(s.key)));
    }
  } else {
    return [];
  }

  const out = new Map();
  for (const sizes of pool) {
    for (const s of sizes) {
      const hit = out.get(s.key);
      if (hit) hit.dishCount += 1;
      else out.set(s.key, { key: s.key, label: s.label, dishCount: 1 });
    }
  }
  return [...out.values()];
}

const DISH_FIELDS = '_id category priceVariants modifierGroups';

export async function sizesForScope(restaurantId, scope, match) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  let filter;
  if (scope === 'item') {
    if (!mongoose.isValidObjectId(match)) return [];
    filter = { restaurantId: rid, _id: match };
  } else if (scope === 'category') {
    filter = { restaurantId: rid, category: match };
  } else if (scope === 'option') {
    filter = { restaurantId: rid, 'modifierGroups.options.label': match };
  } else {
    return [];
  }
  const dishes = await MenuItem.find(filter).select(DISH_FIELDS).lean();
  return sizesFromDishes(dishes, scope, match);
}

/**
 * What the owner can create a whole-category, add-on or single-dish rule for.
 *
 * `dishes` lists EVERY dish, covered or not. Without it a dish whose category
 * already has a rule drops out of `uncovered` and — until it has an item rule
 * of its own — appears nowhere on the screen, so the owner had no way to give
 * one bowl in a shared category an extra of its own.
 *
 * `dishCount` here counts every dish in the category / carrying the add-on —
 * unlike `sizesFromDishes`' `dishCount` above, which counts only the
 * size-bearing dishes for one particular size key. Two different meanings
 * sharing a field name (deferred minor from Task 1).
 */
export async function ruleTargets(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const dishes = await MenuItem.find({ restaurantId: rid }).select('name category modifierGroups').lean();
  const cats = new Map();
  const opts = new Map();
  for (const d of dishes) {
    if (d.category) cats.set(d.category, (cats.get(d.category) || 0) + 1);
    const seen = new Set();
    for (const g of d.modifierGroups || []) {
      for (const o of g.options || []) {
        if (!o?.label || seen.has(o.label)) continue;
        seen.add(o.label);
        opts.set(o.label, (opts.get(o.label) || 0) + 1);
      }
    }
  }
  const byName = (a, b) => a[0].localeCompare(b[0]);
  return {
    categories: [...cats].sort(byName).map(([name, dishCount]) => ({ name, dishCount })),
    options: [...opts].sort(byName).map(([label, dishCount]) => ({ label, dishCount })),
    dishes: dishes
      .map((d) => ({ menuItemId: String(d._id), name: d.name, category: d.category || null }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
  };
}
