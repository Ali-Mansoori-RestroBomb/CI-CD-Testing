import Ingredient from '../../models/v2/Ingredient.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/** 400 helper — these are operator input errors, not exceptions. */
function bad(res, message) {
  return res.status(400).json({ error: message });
}

/**
 * Load an ingredient that belongs to this restaurant, or null.
 *
 * Scoping the query by restaurantId rather than checking after the fetch means a
 * guessed id from another outlet is indistinguishable from one that does not
 * exist, which is the correct amount to tell a caller.
 */
async function loadOwned(restaurantId, ingredientId) {
  return Ingredient.findOne({ _id: ingredientId, restaurantId })
    .select('name unit stock cost isActive kind')
    .lean()
    .catch(() => null);
}

/**
 * POST /stock/:ingredientId/count — "Count it".
 *
 * The counted figure is passed to applyStockChange as `set`, never as a delta
 * the client worked out. The service resolves it against the row it reads at
 * write time, so two people counting the same shelf a few seconds apart cannot
 * each apply their own idea of the difference.
 */
export async function countStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const counted = Number(req.body?.counted);
    if (!Number.isFinite(counted)) return bad(res, 'Enter a number');
    if (counted < 0) return bad(res, 'A count cannot be negative');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    const target = round3(counted);

    // A count that confirms the figure is the commonest outcome on a well-run
    // shelf and must read as success. applyStockChange declines a zero delta, so
    // no row is written and none should be.
    const { entries } = await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, set: target }],
      {
        type: 'adjustment',
        referenceType: 'stock_take',
        performedBy: req.user?.id,
        note: req.body?.note || undefined,
      },
    );

    // `applyStockChange` resolves `set` against the row it reads at write time,
    // not against the `ing` this handler loaded earlier — so under a concurrent
    // count on the same ingredient, this handler's own read of `ing.stock` can
    // already be stale by the time the write lands. `now` must therefore be the
    // counted target itself (a successful `set` makes stock equal `target` by
    // definition), `delta` must be the authoritative figure the ledger actually
    // applied, and `was` is derived from those two — never from the stale read —
    // so the triple stays internally consistent and describes what was recorded.
    const delta = round3(entries[0]?.delta ?? 0);
    const now = target;
    const was = round3(now - delta);
    res.json({ was, now, delta, unit: ing.unit });
  } catch (err) {
    next(err);
  }
}
