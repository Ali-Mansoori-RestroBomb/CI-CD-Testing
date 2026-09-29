import mongoose from 'mongoose';
import RecipeV2 from '../../models/v2/Recipe.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import MenuItem from '../../models/MenuItem.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;

/** Resolve one v2 rule line to a base-unit quantity for the given variant. */
function lineQuantity(line, ingredientUnit, variant) {
  const raw = resolveLineQuantity(
    {
      quantity: line.qty,
      variantQuantities: (line.variants || []).map((v) => ({
        variantKey: v.key, variantLabel: v.label, quantity: v.qty,
      })),
    },
    variant,
  );
  return toBaseQuantity(raw, line.unit, ingredientUnit);
}

/**
 * Does this line's condition hold for the order and the ordered line?
 *
 * A null condition means always, which is what every line written before the
 * field existed means — so an unconditioned line must behave exactly as it did
 * before this function existed. That property is the one to protect.
 *
 * `.lean()` (used below to load rules) does not apply Mongoose schema
 * defaults, so a line saved before `RecipeV2.lines[].when` existed comes back
 * with `when === undefined`, not `{ orderType: null, variantKey: null }` — the
 * `!when` check guards that case, not just its subfields.
 *
 * A size-conditioned line does not fire on an order line with no size: an
 * unsized order cannot satisfy a size-specific rule.
 *
 * This honours `when.orderType` on purpose, and is deliberately NOT symmetric
 * with `servableFromLines` in `services/v2/servable.js`, which ignores
 * `when.orderType` entirely (a channel-conditioned line never constrains
 * servability). This function asks "what did this order consume" — a
 * takeaway box really was used, so it must be deducted for a takeaway order.
 * `servableFromLines` asks "can the dish be sold at all" — running low on
 * takeaway boxes must not mark the dish sold out for a dine-in table. Same
 * field, two different questions, two different answers; do not "fix" one to
 * match the other.
 */
function conditionHolds(line, orderType, variant) {
  const when = line?.when;
  if (!when) return true;
  if (when.orderType && when.orderType !== orderType) return false;
  if (when.variantKey && when.variantKey !== variant?.variantKey) return false;
  return true;
}

/**
 * Everything one order consumes, across every rule scope it touches.
 *
 * An order can hit five scopes: `item` and `category` per line, `option` per
 * selected modifier, and `bill` and `order_type` once for the whole order.
 * The legacy engine only ever consulted two of them, and its round-add and
 * reconcile callers passed `{ menuItemId, quantity }` shortcuts that dropped
 * variant, modifier and combo context outright. This takes the whole order
 * and there is no shortcut signature to pass instead.
 *
 * @param {{ orderType?: string, items: Array }} order
 * @param {string|ObjectId} restaurantId
 * @param {{ includeOrderScopes?: boolean }} [opts]
 *   `includeOrderScopes: false` leaves the two once-per-order scopes — `bill` and
 *   `order_type` — out. Pass it whenever `order` is only PART of a bill: a Flash
 *   POS round, an Edit-panel qty change, a per-item void. "One bag per bill" means
 *   one bag per bill, so a token that runs to four rounds must buy one bag, not
 *   four, and dropping a line must not hand back a bag the still-open bill is
 *   using. Only a whole-order call — a punch, or a full cancel — owns them.
 * @returns {Promise<{ deltas: Map<string, number>, unresolved: Array }>}
 *   `deltas` is ingredientId -> positive quantity consumed, in the ingredient's own unit.
 *
 *   There was a third key, `scopesHit`, listing every rule that contributed. It was
 *   built on every punch and read by nothing — not by `applyOrderStock`, not by a
 *   test, not by a screen. Removed rather than kept "for debugging": the ledger row
 *   this produces already carries the reference, and a list nobody reads is a list
 *   nobody notices going wrong.
 */
export async function collectOrderDeltas(order, restaurantId, opts = {}) {
  const includeOrderScopes = opts.includeOrderScopes !== false;
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const items = Array.isArray(order?.items) ? order.items : [];
  const deltas = new Map();
  const unresolved = [];

  // 1. Which menu items does this order reference, directly or via a combo?
  const menuItemIds = new Set();
  for (const line of items) {
    if (line.menuItemId) menuItemIds.add(String(line.menuItemId));
    else unresolved.push({ reason: 'no_menu_item', detail: `Order line "${line.name || '(unnamed)'}" has no menuItemId, so nothing could be deducted for it` });
    for (const sel of line.comboSelections || []) {
      if (sel.menuItemId) menuItemIds.add(String(sel.menuItemId));
    }
  }

  // 2. Categories, for category-scope rules. MenuItem.category is a required
  //    String — this codebase has no categoryId field and no MenuCategory
  //    model — so category rules key on that name.
  const menuItems = menuItemIds.size
    ? await MenuItem.find({ _id: { $in: [...menuItemIds] }, restaurantId: rid })
        .select('_id category priceVariants comboItems')
        .lean()
    : [];
  const categoryByItem = new Map(menuItems.map((m) => [String(m._id), m.category || null]));
  const sizesByItem = new Map(menuItems.map((m) => [String(m._id), m.priceVariants || []]));
  const comboDefByItem = new Map(menuItems.map((m) => [String(m._id), m.comboItems || []]));

  // A combo component's size: the selection's own, else the combo definition's,
  // else the parent line's (the behaviour before this existed). variantId is free
  // text on both schemas — translate it to the component's real priceVariants key
  // so `when.variantKey` (compared verbatim) can match.
  const componentVariant = (parentLine, sel, parentVariant) => {
    const def = (comboDefByItem.get(String(parentLine.menuItemId)) || [])
      .find((c) => String(c.menuItemId) === String(sel.menuItemId));
    const raw = sel.variantId || def?.variantId;
    if (!raw) return parentVariant;
    const sizes = sizesByItem.get(String(sel.menuItemId)) || [];
    const hit = sizes.find((v) => v.key === String(raw)) || sizes.find((v) => String(v._id) === String(raw));
    return hit ? { variantKey: hit.key, variantLabel: hit.label } : { variantKey: String(raw), variantLabel: undefined };
  };

  // 3. Option labels actually selected on this order.
  const optionLabels = new Set();
  for (const line of items) {
    for (const sm of line.selectedModifiers || []) {
      if (sm.label) optionLabels.add(sm.label);
    }
  }

  // 4. Load every rule this order could touch, in one query.
  const matchClauses = [
    { scope: 'item', match: { $in: [...menuItemIds] } },
    { scope: 'category', match: { $in: [...new Set([...categoryByItem.values()].filter(Boolean))] } },
    { scope: 'option', match: { $in: [...optionLabels] } },
  ];
  if (includeOrderScopes) {
    matchClauses.push({ scope: 'bill' });
    if (order?.orderType) matchClauses.push({ scope: 'order_type', match: String(order.orderType) });
  }

  const rules = await RecipeV2.find({ restaurantId: rid, $or: matchClauses }).lean();
  if (!rules.length) return { deltas, unresolved };

  // 5. Ingredient units, needed to convert every line into base quantities.
  const ingIds = [...new Set(rules.flatMap((r) => (r.lines || []).map((l) => String(l.ingredientId))))];
  const ings = await IngredientV2.find({ _id: { $in: ingIds }, restaurantId: rid })
    .select('_id unit')
    .lean();
  const unitById = new Map(ings.map((i) => [String(i._id), i.unit]));

  const ruleFor = (scope, match) =>
    rules.find((r) => r.scope === scope && String(r.match || '') === String(match || ''));

  const add = (rule, multiplier, variant) => {
    if (!rule || !(rule.lines || []).length || multiplier <= 0) return;
    const yieldVal = Number(rule.yield) || 1;
    for (const line of rule.lines) {
      if (!conditionHolds(line, order?.orderType, variant)) continue;
      const id = String(line.ingredientId);
      const per = lineQuantity(line, unitById.get(id), variant);
      if (per <= 0) continue;
      deltas.set(id, round6((deltas.get(id) || 0) + (per * multiplier) / yieldVal));
    }
  };

  // 6. Per line: item scope (plus combo components), category scope, option scope.
  for (const line of items) {
    const qty = Number.isFinite(line.quantity) ? line.quantity : 1;
    const variant = { variantKey: line.variantKey, variantLabel: line.variantLabel };

    if (line.menuItemId) {
      add(ruleFor('item', String(line.menuItemId)), qty, variant);
      const cat = categoryByItem.get(String(line.menuItemId));
      if (cat) add(ruleFor('category', cat), qty, variant);
    }

    for (const sel of line.comboSelections || []) {
      if (!sel.menuItemId) continue;
      const cv = componentVariant(line, sel, variant);
      add(ruleFor('item', String(sel.menuItemId)), qty, cv);
      const cat = categoryByItem.get(String(sel.menuItemId));
      if (cat) add(ruleFor('category', cat), qty, cv);
    }

    for (const sm of line.selectedModifiers || []) {
      if (!sm.label) continue;
      add(ruleFor('option', sm.label), qty, variant);
    }
  }

  // 7. Once per ORDER: bill and order_type. Skipped when this call covers only
  //    part of a bill — see `includeOrderScopes` above.
  if (includeOrderScopes) {
    add(ruleFor('bill', ''), 1, {});
    if (order?.orderType) add(ruleFor('order_type', String(order.orderType)), 1, {});
  }

  return { deltas, unresolved };
}
