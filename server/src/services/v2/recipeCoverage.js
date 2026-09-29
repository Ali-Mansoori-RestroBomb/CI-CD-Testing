import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/v2/Recipe.js';
import { sizesFromDishes } from './sizeOptions.js';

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
 *
 * Two more, purely informational, outputs ride along and never change
 * `covered`/`uncovered`:
 *
 * - `sizeBlind`: a dish selling 2+ real sizes whose covering item/category
 *   rule has no line that varies by size (no `when.variantKey`, no
 *   `variants[]`). Every size deducts the same qty — often fine for food,
 *   usually wrong for a cup. `sizes` are menu labels (`sizeKeys` the raw
 *   keys); `rule` is the `{ scope, match }` to open to fix it. `option` rules are irrelevant here (they don't
 *   cover a dish either, per the note above).
 * - `staleSizeKeys`: for each item/category/option rule, any price key its
 *   lines mention (`when.variantKey` or `variants[].key`) that the menu no
 *   longer sells for that scope/match (per `sizesFromDishes`, ALL keys — an
 *   `ac` line on an AC-priced dish is live). A `variants[]` entry whose label
 *   still matches a sold size is not stale (label fallback). That line can
 *   never fire (or silently falls back to the base qty). Deduped per
 *   `(scope, match, key)`.
 */
const norm = (label) => String(label || '').trim().toLowerCase();

export async function coverageFor(restaurantId) {
  const [items, rules] = await Promise.all([
    MenuItem.find({ restaurantId })
      .select('_id name category priceVariants modifierGroups')
      .lean(),
    Recipe.find({ restaurantId, scope: { $in: ['item', 'category', 'option'] } })
      .select('scope match lines')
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

  const variesBySize = (rule) => (rule?.lines || []).some((l) => l.when?.variantKey || (l.variants || []).length);
  const itemRule = new Map(rules.filter((r) => r.scope === 'item').map((r) => [String(r.match), r]));
  const catRule = new Map(rules.filter((r) => r.scope === 'category').map((r) => [String(r.match), r]));

  const sizeBlind = [];
  for (const it of items) {
    const sizes = sizesFromDishes([it], 'item', it._id, { sizesOnly: true });
    if (sizes.length < 2) continue;
    const ir = itemRule.get(String(it._id));
    const cr = it.category ? catRule.get(it.category) : null;
    if (!ir && !cr) continue; // already in `uncovered`
    if (variesBySize(ir) || variesBySize(cr)) continue;
    // `rule` is where to fix it: the dish's own rule when it has one, else the
    // category rule. Sending the owner to a fresh item rule when a category rule
    // already deducts would double the cups.
    const rule = ir ? { scope: 'item', match: String(ir.match) } : { scope: 'category', match: String(cr.match) };
    sizeBlind.push({
      menuItemId: it._id,
      name: it.name,
      sizes: sizes.map((s) => s.label),
      sizeKeys: sizes.map((s) => s.key),
      rule,
    });
  }

  const staleSizeKeys = [];
  for (const r of rules) {
    const soldSizes = sizesFromDishes(items, r.scope, r.match);
    const sold = new Set(soldSizes.map((s) => s.key));
    const soldLabels = new Set(soldSizes.map((s) => norm(s.label)));
    const seen = new Set();
    for (const l of r.lines || []) {
      // `when.variantKey` is matched verbatim (orderScopes `conditionHolds`),
      // but a `variants[]` entry also resolves by case-insensitive label
      // (resolveLineQuantity), so a renamed key whose label still sells is live.
      const keys = [
        l.when?.variantKey,
        ...(l.variants || []).filter((v) => !soldLabels.has(norm(v.label))).map((v) => v.key),
      ].filter(Boolean);
      for (const key of keys) {
        if (sold.has(key) || seen.has(key)) continue;
        seen.add(key);
        staleSizeKeys.push({ scope: r.scope, match: String(r.match), key });
      }
    }
  }

  return { covered, uncovered, sizeBlind, staleSizeKeys };
}
