import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';

/** Which MenuItem.externalIds field a vendor's ids live in. */
const VENDOR_FIELD = {
  swiggy: 'externalIds.swiggyItemId',
  zomato: 'externalIds.zomatoItemId',
};

/**
 * Turn aggregator order lines into lines the deduction engine can use.
 *
 * Aggregator lines carry name/quantity/price/externalItemId and NO menuItemId,
 * so every deduction path — legacy and v2 alike — keys off a field that is not
 * there and silently deducts nothing. Resolving through MenuItem.externalIds is
 * what makes Swiggy and Zomato sales visible to inventory at all.
 *
 * Vendor mappings are deliberately not interchangeable: a Swiggy id must not
 * match a Zomato mapping, or one aggregator's catalogue would deduct against
 * the other's. The lookup is also scoped to the outlet, so two outlets that
 * happen to share an aggregator item id never resolve into each other's menu.
 *
 * @param {Array<{ name?, quantity?, externalItemId? }>} items
 * @param {string|ObjectId} restaurantId
 * @param {string} vendor - 'swiggy' | 'zomato'
 * @returns {Promise<{ items: Array, unmapped: Array<{ externalItemId, name }> }>}
 */
export async function resolveAggregatorItems(items, restaurantId, vendor) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const field = VENDOR_FIELD[String(vendor || '').toLowerCase()];
  const source = Array.isArray(items) ? items : [];

  if (!field) {
    return {
      items: [],
      unmapped: source.map((i) => ({ externalItemId: i.externalItemId || null, name: i.name || null })),
    };
  }

  const ids = [...new Set(source.map((i) => i.externalItemId).filter(Boolean))];
  const matches = ids.length
    ? await MenuItem.find({ restaurantId: rid, [field]: { $in: ids } })
        .select(`_id ${field}`)
        .lean()
    : [];

  const byExternal = new Map();
  for (const m of matches) {
    const key = field === VENDOR_FIELD.swiggy
      ? m.externalIds?.swiggyItemId
      : m.externalIds?.zomatoItemId;
    if (!key) continue;
    const k = String(key);
    // Two menu items mapped to one aggregator id is a mapping mistake, and
    // whichever Mongo returned last would silently win — deducting the wrong
    // dish's recipe forever with nothing to show for it. Keep the first match
    // (stable) and say so, rather than letting document order decide.
    if (byExternal.has(k)) {
      console.warn(
        `[aggregatorItems] ${vendor} id "${k}" is mapped to more than one menu item ` +
        `(${byExternal.get(k)} and ${m._id}) for restaurant ${rid} — using ${byExternal.get(k)}`,
      );
      continue;
    }
    byExternal.set(k, m._id);
  }

  const resolved = [];
  const unmapped = [];
  for (const line of source) {
    const menuItemId = line.externalItemId ? byExternal.get(String(line.externalItemId)) : null;
    if (!menuItemId) {
      unmapped.push({ externalItemId: line.externalItemId || null, name: line.name || null });
      continue;
    }
    // `line` may be a hydrated Mongoose subdocument. Spreading one yields
    // `$__parent`/`$__`/`_doc`/`$isNew` and NONE of the real fields — the
    // deduction would lose name, price, variantKey and selectedModifiers, which
    // is exactly the context the v2 rule engine keys its option and variant
    // scopes off. This slice has hit that trap three times now.
    const plain = typeof line?.toObject === 'function' ? line.toObject() : line;
    // A 0-quantity line means zero, not one. `Number(x) || 1` turned it into a
    // deduction that never happened on the bill; the identical bug was fixed in
    // orderScopes.js (Task 3) and this must not disagree with it.
    const q = Number(plain.quantity);
    resolved.push({ ...plain, menuItemId, quantity: Number.isFinite(q) ? q : 1 });
  }

  return { items: resolved, unmapped };
}
