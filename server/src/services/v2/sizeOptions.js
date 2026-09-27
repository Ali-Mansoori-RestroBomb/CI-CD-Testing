import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';

/**
 * Which sizes a recipe rule can condition on.
 *
 * `when.variantKey` is compared verbatim against the order line's variantKey
 * (orderScopes.js `conditionHolds`), so the editor must offer exactly the keys
 * the menu sells — never slugs. Channel prices (dinein/takeaway), AC zones
 * (ac/non_ac) and the drawer's `default` placeholder ride in priceVariants too
 * but are not sizes: a cup does not change with the table's aircon.
 */
export const NOT_SIZE_KEYS = ['dinein', 'takeaway', 'ac', 'non_ac', 'default'];

const sizesOf = (dish) => (dish?.priceVariants || [])
  .filter((v) => v?.key && !NOT_SIZE_KEYS.includes(v.key))
  .map((v) => ({ key: v.key, label: v.label || v.key }));

function optionOn(dish, label) {
  for (const g of dish?.modifierGroups || []) {
    for (const o of g.options || []) if (o?.label === label) return o;
  }
  return null;
}

/** Pure. `dishes` = lean MenuItems (_id, category, priceVariants, modifierGroups). */
export function sizesFromDishes(dishes, scope, match) {
  let pool;
  if (scope === 'item') {
    pool = dishes.filter((d) => String(d._id) === String(match)).map((d) => sizesOf(d));
  } else if (scope === 'category') {
    pool = dishes.filter((d) => d.category === match).map((d) => sizesOf(d));
  } else if (scope === 'option') {
    pool = [];
    for (const d of dishes) {
      const opt = optionOn(d, match);
      if (!opt) continue;
      const only = Array.isArray(opt.variantKeys) && opt.variantKeys.length ? new Set(opt.variantKeys) : null;
      pool.push(sizesOf(d).filter((s) => !only || only.has(s.key)));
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
 * What the owner can create a whole-category or add-on rule for.
 *
 * `dishCount` here counts every dish in the category / carrying the add-on —
 * unlike `sizesFromDishes`' `dishCount` above, which counts only the
 * size-bearing dishes for one particular size key. Two different meanings
 * sharing a field name (deferred minor from Task 1).
 */
export async function ruleTargets(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const dishes = await MenuItem.find({ restaurantId: rid }).select('category modifierGroups').lean();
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
  };
}
