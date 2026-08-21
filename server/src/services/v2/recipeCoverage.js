import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/v2/Recipe.js';

/**
 * Which dishes consume nothing when they sell.
 *
 * Spec §3's third commitment: "say what is not covered". A dish with no `item`
 * rule and no `category` rule deducts nothing on every sale, and the only way to
 * discover that today is to notice the stock never moves. This is the recipe-side
 * twin of AggregatorAlert(type: 'unmapped_item').
 *
 * No active/listed filter here on purpose. `MenuItem` has no `isActive` or
 * `archived` field (checked: server/src/models/MenuItem.js has no such path)
 * — the only "can't sell right now" state is `isAvailable: false` (an 86'd
 * dish, e.g. via the mutator's `recomputeAvailability`), and that is a plain
 * field on a document that still exists, not a soft-delete. This query does
 * not filter on it, on purpose: a dish that's 86'd today still sells tomorrow
 * and still needs a recipe, so it stays counted whichever way `isAvailable`
 * reads. The only thing that actually removes a dish from consideration is
 * menu.controller.js's `deleteItem`, which hard-deletes via
 * `findOneAndDelete` — a truly deleted dish has no document left for this
 * query to see, so "a deleted dish can't leak into uncovered" holds by
 * construction and there is nothing left to filter for that case.
 *
 * `option`, `bill` and `order_type` scopes deliberately do NOT count. Options fire
 * on modifiers, and bill/order_type are collected once per ORDER with no dish in
 * context (see the "Once per ORDER" block in services/v2/orderScopes.js) — a dish
 * whose only associated rule is a carry bag still consumes nothing of itself.
 */
export async function coverageFor(restaurantId) {
  const [items, rules] = await Promise.all([
    MenuItem.find({ restaurantId })
      .select('_id name category')
      .lean(),
    Recipe.find({ restaurantId, scope: { $in: ['item', 'category'] } })
      .select('scope match')
      .lean(),
  ]);

  const byItem = new Set(rules.filter((r) => r.scope === 'item').map((r) => String(r.match)));
  const byCategory = new Set(rules.filter((r) => r.scope === 'category').map((r) => String(r.match)));

  const uncovered = [];
  let covered = 0;
  for (const it of items) {
    // `category` is a plain String on MenuItem — no ref, no populate. The engine
    // keys category rules on exactly this value (orderScopes.js:102-110), so
    // coverage must compare the same way or it will disagree with deduction.
    const isCovered = byItem.has(String(it._id)) || (it.category && byCategory.has(it.category));
    if (isCovered) { covered += 1; continue; }
    uncovered.push({ menuItemId: it._id, name: it.name, category: it.category || null });
  }
  return { covered, uncovered };
}
