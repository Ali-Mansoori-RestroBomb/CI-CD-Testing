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
    if (key) byExternal.set(String(key), m._id);
  }

  const resolved = [];
  const unmapped = [];
  for (const line of source) {
    const menuItemId = line.externalItemId ? byExternal.get(String(line.externalItemId)) : null;
    if (!menuItemId) {
      unmapped.push({ externalItemId: line.externalItemId || null, name: line.name || null });
      continue;
    }
    resolved.push({ ...line, menuItemId, quantity: Number(line.quantity) || 1 });
  }

  return { items: resolved, unmapped };
}
