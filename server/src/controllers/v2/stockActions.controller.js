import Ingredient from '../../models/v2/Ingredient.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';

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

/** Cost rows past this are dropped oldest-first. A year of daily buying fits. */
const COST_HISTORY_LIMIT = 50;

/**
 * POST /stock/:ingredientId/add — "Add stock".
 *
 * The v2 successor to Restock and to quick purchase. Two things happen and they
 * are deliberately ordered: the ledger moves first, the cost second. A cost row
 * that lands without the stock behind it is a reporting oddity; stock that lands
 * without its cost is only a stale price. Ledger first, always.
 */
export async function addStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const entered = Number(req.body?.quantity);
    if (!Number.isFinite(entered)) return bad(res, 'Enter a number');
    if (entered <= 0) return bad(res, 'Enter how much arrived');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    // An operator holding a 500 g pack should be able to type 500 g against a kg
    // ingredient. Missing units are exactly the legacy stockLink bug that
    // deducted 1 kg per sale, so an absent unit means "the stock unit", never
    // "whatever number you typed".
    const delta = round3(toBaseQuantity(entered, req.body?.unit || ing.unit, ing.unit));
    if (!Number.isFinite(delta) || delta <= 0) return bad(res, 'That quantity does not convert to ' + ing.unit);

    await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, delta }],
      {
        type: 'purchase',
        referenceType: 'manual',
        performedBy: req.user?.id,
        note: req.body?.note || undefined,
      },
    );

    const newCost = Number(req.body?.cost);
    if (Number.isFinite(newCost) && newCost >= 0 && newCost !== (Number(ing.cost) || 0)) {
      await Ingredient.updateOne(
        { _id: ing._id, restaurantId },
        {
          $set: { cost: newCost },
          $push: {
            costHistory: {
              $each: [{ cost: newCost, at: new Date(), source: 'add_stock', performedBy: req.user?.id }],
              $slice: -COST_HISTORY_LIMIT,
            },
          },
        },
      );
    }

    // `applyStockChange` resolves this delta against the row it reads at write
    // time, not against the `ing` this handler loaded earlier — so under a
    // concurrent mutation on the same ingredient, this handler's own read can
    // already be stale by the time the write lands. Unlike countStock's `set`,
    // a signed delta gives no target to fall back on, so `now` must come from a
    // fresh, authoritative read taken after the write, and `was` is derived from
    // that — never from the pre-write snapshot — so the triple stays internally
    // consistent and describes what the database actually holds.
    const fresh = await loadOwned(restaurantId, ing._id);
    const now = round3(fresh?.stock ?? 0);
    const was = round3(now - delta);
    res.json({ was, now, delta, unit: ing.unit });
  } catch (err) {
    next(err);
  }
}

/**
 * The reasons the legacy Log waste screen offers, unchanged — spec §2 freezes
 * user-facing vocabulary, and these strings are already in operators' heads.
 * Matches `WasteLog` model's `reason` enum (server/src/models/WasteLog.js)
 * and the legacy UI's option list (client/src/pages/owner/inventory/LogWaste.jsx).
 */
const WASTE_REASONS = new Set(['spoilage', 'cooking_error', 'over_portion', 'breakage', 'expired', 'other']);

/**
 * POST /stock/:ingredientId/waste — "Log waste".
 *
 * No WasteLog document is written. The ledger row carries quantity, reason,
 * note, who and when, and it is what the Stock Report's Wasted column already
 * sums; a second collection repeating it is the duplication this redesign
 * exists to remove.
 *
 * Waste is permitted to drive stock below zero. Refusing would teach staff to
 * log less than they threw away, and a negative figure is a louder, truer signal
 * than a tidy one — Count it is how it gets settled.
 */
export async function wasteStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const entered = Number(req.body?.quantity);
    if (!Number.isFinite(entered)) return bad(res, 'Enter a number');
    if (entered <= 0) return bad(res, 'Enter how much was wasted');

    const reason = String(req.body?.reason || '').trim();
    if (!reason) return bad(res, 'Pick a reason');
    if (!WASTE_REASONS.has(reason)) return bad(res, 'Pick a reason from the list');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    // Same "absent unit means the stock unit" rule as addStock — see its comment.
    const amount = round3(toBaseQuantity(entered, req.body?.unit || ing.unit, ing.unit));
    if (!Number.isFinite(amount) || amount <= 0) return bad(res, 'That quantity does not convert to ' + ing.unit);

    const note = req.body?.note ? `${reason} — ${String(req.body.note).slice(0, 400)}` : reason;
    const delta = round3(-amount);

    await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, delta }],
      { type: 'waste', referenceType: 'waste_log', performedBy: req.user?.id, note },
    );

    // Same reasoning as addStock above: applyStockChange resolves this delta
    // against the row it reads at write time, not against the `ing` this
    // handler loaded earlier, so a concurrent mutation on the same ingredient
    // can leave that earlier read stale by the time the write lands. `now`
    // therefore comes from a fresh, authoritative read taken after the write,
    // and `was` is derived from that — never from the pre-write snapshot — so
    // the triple stays internally consistent and describes what the database
    // actually holds.
    const fresh = await loadOwned(restaurantId, ing._id);
    const now = round3(fresh?.stock ?? 0);
    const was = round3(now - delta);
    res.json({ was, now, delta, unit: ing.unit });
  } catch (err) {
    next(err);
  }
}
