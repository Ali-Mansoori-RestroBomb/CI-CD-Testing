import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import Recipe from '../../models/v2/Recipe.js';
import { coverageFor } from '../../services/v2/recipeCoverage.js';

/**
 * Same shape as stock.controller.js's. Deliberately duplicated rather than
 * shared: it throws a 403 for THIS router's tenancy rule, and a shared helper
 * is how one router's rule silently becomes another's.
 */
function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const ORDER_TYPE_LABEL = { dine_in: 'Dine-in', delivery: 'Delivery', counter: 'Takeaway' };

/** `when` is absent on any line written before Slice 4.5 — .lean() skips defaults. */
const normaliseWhen = (when) => ({
  orderType: when?.orderType ?? null,
  variantKey: when?.variantKey ?? null,
});

async function matchNames(restaurantId, rules) {
  // Only `item` needs a lookup. A category rule's `match` IS the category name —
  // MenuItem.category is a plain String and there is no category model in this
  // codebase (see orderScopes.js:102-110). An option rule's match is its label.
  const itemIds = rules
    .filter((r) => r.scope === 'item' && mongoose.isValidObjectId(r.match))
    .map((r) => new mongoose.Types.ObjectId(r.match));

  const items = itemIds.length
    ? await MenuItem.find({ restaurantId, _id: { $in: itemIds } }).select('name').lean()
    : [];
  const itemById = new Map(items.map((i) => [String(i._id), i.name]));

  return (rule) => {
    if (rule.scope === 'item') return itemById.get(String(rule.match)) || 'Deleted dish';
    if (rule.scope === 'bill') return 'Every bill';
    if (rule.scope === 'order_type') return ORDER_TYPE_LABEL[rule.match] || rule.match;
    return rule.match; // category name, or option label
  };
}

export async function listRecipes(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [coverage, rules] = await Promise.all([
      coverageFor(restaurantId),
      // `production` is excluded on purpose, not merely unhandled by matchNames:
      // nothing in v2 writes a production rule outside the one-off migration
      // script — ingredient.controller.js's deleteIngredient (~line 167) and
      // stockActions.controller.js's resolveProduction (~line 252) only ever
      // read scope: 'production'. And this editor's three tabs (Ingredients,
      // Served with, Packaging) all save a `when` condition, which
      // RecipeSchema's pre('validate') hook refuses outright on a production
      // rule. So listing one would offer a door into an editor whose save the
      // schema is guaranteed to reject — worse than not showing the door.
      Recipe.find({ restaurantId, scope: { $ne: 'production' } }).select('scope match lines yield').lean(),
    ]);
    const nameOf = await matchNames(restaurantId, rules);
    res.json({
      coverage,
      rules: rules.map((r) => ({
        _id: String(r._id),
        scope: r.scope,
        match: r.match,
        matchName: nameOf(r),
        lineCount: (r.lines || []).length,
        yield: r.yield ?? 1,
      })),
    });
  } catch (err) { next(err); }
}

export async function getRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { scope, match } = req.params;
    const rule = await Recipe.findOne({ restaurantId, scope, match: match === '-' ? '' : match }).lean();

    const lines = rule?.lines || [];
    const ids = lines.map((l) => l.ingredientId).filter(Boolean);
    const ings = ids.length
      ? await IngredientV2.find({ restaurantId, _id: { $in: ids } }).select('name unit').lean()
      : [];
    const ingById = new Map(ings.map((i) => [String(i._id), i]));

    // The sizes this dish actually sells. `when.variantKey` is compared against
    // these at deduction time (services/v2/orderScopes.js:16 builds `variantKey:
    // v.key` on the order side, :53 compares it verbatim), so the editor must
    // offer exactly what the engine will match — a hand-typed or slugged key is
    // a rule that never fires.
    let variantOptions = [];
    if (scope === 'item' && mongoose.isValidObjectId(match)) {
      const dish = await MenuItem.findOne({ restaurantId, _id: match }).select('priceVariants').lean();
      variantOptions = (dish?.priceVariants || [])
        .filter((v) => v?.key)
        .map((v) => ({ key: v.key, label: v.label || v.key }));
    }

    res.json({
      exists: !!rule,
      scope,
      match: match === '-' ? '' : match,
      yield: rule?.yield ?? 1,
      variantOptions,
      lines: lines.map((l) => ({
        ingredientId: String(l.ingredientId),
        name: ingById.get(String(l.ingredientId))?.name || 'Deleted ingredient',
        qty: l.qty,
        unit: l.unit || ingById.get(String(l.ingredientId))?.unit || '',
        variants: l.variants || null,
        when: normaliseWhen(l.when),
      })),
    });
  } catch (err) { next(err); }
}

const bad = (res, error) => res.status(400).json({ error });

/**
 * The write path for every scope.
 *
 * `.save()` on a real document, never updateOne/findOneAndUpdate: the
 * pre('validate') hook in models/v2/Recipe.js is what refuses a condition that
 * could never fire (a variantKey on a bill rule) or one that would be ignored
 * rather than honoured (any `when` on production). Update operators skip that
 * hook entirely — which is why migrate-inventory-v2.js has to carry duplicate
 * guards — and a rule the owner believes is active but which silently does
 * nothing is the worst outcome this editor can produce.
 */
export async function saveRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const scope = req.params.scope;
    const match = req.params.match === '-' ? '' : req.params.match;

    // Mixes (production rules) are edited elsewhere, not through this endpoint.
    // listRecipes already excludes scope: 'production' from what it shows (see
    // its comment above) precisely because none of this editor's tabs can save
    // one back — but excluding it from the LIST alone left the WRITE wide open:
    // this endpoint could still create a production rule from scratch, or wipe
    // an existing one via the empty-line-list branch below. Refusing the scope
    // here, before any of that runs, closes the door the list-side exclusion
    // only appeared to close.
    if (scope === 'production') {
      return bad(res, 'Mixes are edited elsewhere, not through the recipe editor');
    }

    const incoming = Array.isArray(req.body?.lines) ? req.body.lines : null;
    if (!incoming) return bad(res, 'lines must be an array');

    // `yield` is a batch divisor that only means anything on a production rule —
    // orderScopes.js divides every deduction by it (see `add()`'s `/ yieldVal`).
    // Production is refused above, so no scope reachable through this endpoint
    // has a legitimate use for it. Silently ignoring a caller-supplied `yield`
    // would still let a stray value in a request body quietly change how much
    // every future sale of this line deducts — the same failure class this
    // whole task exists to close off, just aimed at a different field.
    if (req.body.yield !== undefined) {
      return bad(res, 'yield cannot be set through this endpoint');
    }

    // An empty rule counts as coverage while consuming nothing — the precise lie
    // this screen exists to remove. Saving nothing means deleting.
    if (incoming.length === 0) {
      await Recipe.deleteOne({ restaurantId, scope, match });
      return res.json({ exists: false, scope, match, yield: 1, lines: [] });
    }

    for (const l of incoming) {
      if (!mongoose.isValidObjectId(l?.ingredientId)) return bad(res, 'Each line needs an ingredient');
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0) return bad(res, 'Each line needs a quantity above zero');
      if (Array.isArray(l.variants)) {
        for (const v of l.variants) {
          const vQty = Number(v?.qty);
          // Unvalidated, a non-positive variant qty is stored with a 200 and then
          // silently skipped at deduction time (orderScopes.js's `if (per <= 0)
          // continue`) — a rule the owner believes is active that does nothing.
          // Exactly this task's failure class, just one level deeper than the
          // top-level `qty` check above.
          if (!Number.isFinite(vQty) || vQty <= 0) return bad(res, 'Each variant needs a quantity above zero');
        }
      }
    }

    const ids = incoming.map((l) => l.ingredientId);
    const owned = await IngredientV2.find({ restaurantId, _id: { $in: ids } }).select('_id unit').lean();
    if (owned.length !== new Set(ids.map(String)).size) {
      return bad(res, 'One of those ingredients does not belong to this outlet');
    }
    const unitById = new Map(owned.map((i) => [String(i._id), i.unit]));

    const lines = incoming.map((l) => ({
      ingredientId: new mongoose.Types.ObjectId(l.ingredientId),
      qty: Number(l.qty),
      unit: l.unit || unitById.get(String(l.ingredientId)),
      ...(Array.isArray(l.variants) && l.variants.length
        ? { variants: l.variants.map((v) => ({ key: v.key, label: v.label, qty: Number(v.qty) })) }
        : {}),
      when: {
        orderType: l.when?.orderType || null,
        variantKey: l.when?.variantKey || null,
      },
    }));

    let doc = await Recipe.findOne({ restaurantId, scope, match });
    if (!doc) doc = new Recipe({ restaurantId, scope, match });
    doc.lines = lines;
    // No `doc.yield` write here: `yield` is refused above for every scope this
    // endpoint can reach, so there is nothing left to assign.

    try {
      await doc.save();
    } catch (err) {
      // Two requests racing to save the SAME (restaurantId, scope, match) key:
      // either both saw "no existing doc" and both tried to insert, so the
      // unique index refuses the second one (E11000) — or one raced a save of
      // an already-loaded doc against another save that landed first, so
      // mongoose's own optimistic-concurrency check refuses the stale one
      // (VersionError). Either way someone else's write already won; that is a
      // conflict for the caller to resolve by reopening, not a crash.
      if (err?.code === 11000 || err?.name === 'VersionError') {
        return res.status(409).json({ error: 'Someone else changed this recipe — reopen it' });
      }
      // pre('validate') in models/v2/Recipe.js refuses an impossible condition
      // by calling `next(new Error(...))` — a plain Error, NOT a Mongoose
      // ValidationError (verified: Recipe.js:110-122; a hook error propagates
      // out of .save() exactly as constructed, unwrapped). So the branch below,
      // which only matches `err.name === 'ValidationError'` or `err.errors`,
      // never catches it — the regex branch further down does, matched against
      // the vocabulary its three refusal messages share ("never fire",
      // "redundant", "silently ignored"). This branch instead exists for
      // genuine schema-validation failures the hook has nothing to do with —
      // e.g. an out-of-enum `when.orderType` value, which Mongoose itself
      // rejects as a real ValidationError before the hook ever runs.
      if (err?.name === 'ValidationError' || err?.errors) {
        const first = Object.values(err.errors || {})[0];
        return bad(res, first?.message || err.message);
      }
      if (err?.message && /never fire|redundant|silently ignored/i.test(err.message)) {
        return bad(res, err.message);
      }
      throw err;
    }

    // Re-read through getRecipe so the response shape is identical to a plain
    // load — one shape for the editor to render, whether it just saved or just opened.
    return getRecipe(req, res, next);
  } catch (err) { next(err); }
}

export async function deleteRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const scope = req.params.scope;
    const match = req.params.match === '-' ? '' : req.params.match;

    // Same guard, same message, as saveRecipe's — the two endpoints must read as
    // one rule, not two. Without this, a production rule was deletable here even
    // though listRecipes excludes production from what it shows: the mix's bill
    // of materials would vanish with no rule left anywhere for the owner to
    // notice or undo, and the mix would silently stop consuming on every batch.
    if (scope === 'production') {
      return bad(res, 'Mixes are edited elsewhere, not through the recipe editor');
    }

    await Recipe.deleteOne({ restaurantId, scope, match });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
