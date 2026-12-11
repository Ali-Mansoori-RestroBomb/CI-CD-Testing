import Ingredient from '../../models/v2/Ingredient.js';
import Recipe from '../../models/v2/Recipe.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { toBaseQuantity, canConvertUnit } from '../../utils/unitConvert.js';
import { WASTE_REASONS } from '../../services/v2/wasteReason.js';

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

    // A count from the All stock screen IS a count — the register must not ask
    // for this ingredient again until its cadence comes round. Slice 4 reads
    // this field in services/v2/countDue.js. Stamped unconditionally, even when
    // the count merely confirmed the shelf and applyStockChange wrote no row:
    // "matches what's on the shelf" is still a count.
    await Ingredient.updateOne(
      { _id: ing._id, restaurantId },
      { $set: { lastCountedAt: new Date() } },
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

    // Checked before anything moves — the ledger write below cannot be undone,
    // so a negative cost must be refused here rather than after the stock has
    // already landed. A negative cost is invalid input, not a value to silently
    // ignore: it would corrupt the `value = stock × cost` figure the stock list
    // computes. Same rule enforced in ingredient.controller.js's
    // createIngredientHandler and updateIngredient.
    let parsedCost;
    const costSupplied = req.body?.cost !== undefined;
    if (costSupplied) {
      parsedCost = Number(req.body.cost);
      if (Number.isFinite(parsedCost) && parsedCost < 0) return bad(res, 'Cost cannot be negative');
    }

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    // An operator holding a 500 g pack should be able to type 500 g against a kg
    // ingredient. Missing units are exactly the legacy stockLink bug that
    // deducted 1 kg per sale, so an absent unit means "the stock unit", never
    // "whatever number you typed".
    // A unit the converter cannot map onto the stock unit would be counted at
    // factor 1 — 2 kg typed against a g ingredient would add 2 g.
    if (!canConvertUnit(req.body?.unit, ing.unit)) return bad(res, `"${req.body.unit}" does not convert to ${ing.unit}`);
    const delta = round3(toBaseQuantity(entered, req.body?.unit || ing.unit, ing.unit));
    if (!Number.isFinite(delta) || delta <= 0) return bad(res, 'That quantity does not convert to ' + ing.unit);

    const validCostSupplied = costSupplied && Number.isFinite(parsedCost) && parsedCost >= 0;
    await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, delta, ...(validCostSupplied ? { unitCost: parsedCost } : {}) }],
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
 * Sourced from services/v2/wasteReason.js — the same list StockLogV2.reason's
 * enum and applyStockChange's validation use, so this screen can never offer
 * a value the ledger would refuse.
 */
const WASTE_REASON_SET = new Set(WASTE_REASONS);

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
    if (!WASTE_REASON_SET.has(reason)) return bad(res, 'Pick a reason from the list');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    // Same "absent unit means the stock unit" rule as addStock — see its comment.
    if (!canConvertUnit(req.body?.unit, ing.unit)) return bad(res, `"${req.body.unit}" does not convert to ${ing.unit}`);
    const amount = round3(toBaseQuantity(entered, req.body?.unit || ing.unit, ing.unit));
    if (!Number.isFinite(amount) || amount <= 0) return bad(res, 'That quantity does not convert to ' + ing.unit);

    const note = req.body?.note ? `${reason} — ${String(req.body.note).slice(0, 400)}` : reason;
    const delta = round3(-amount);

    await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, delta }],
      { type: 'waste', referenceType: 'waste_log', reason, performedBy: req.user?.id, note },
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

/**
 * Resolve a mix's production recipe into per-batch requirements against live
 * stock. Shared by the preview and the write so the two can never disagree
 * about what a batch costs.
 *
 * @returns {Promise<{ error?: string, recipe?: object, target?: object,
 *   lines?: Array<{ ingredientId, name, unit, perBatch, available }> }>}
 */
async function resolveProduction(restaurantId, ingredientId) {
  const target = await loadOwned(restaurantId, ingredientId);
  if (!target) return { error: 'notfound' };

  const recipe = await Recipe.findOne({
    restaurantId, scope: 'production', match: String(ingredientId),
  }).lean();
  if (!recipe || !(recipe.lines || []).length) {
    return { error: 'This is not made in-house — it has no production recipe' };
  }

  const inputIds = recipe.lines.map((l) => l.ingredientId);
  const inputs = await Ingredient.find({ _id: { $in: inputIds }, restaurantId })
    .select('name unit stock')
    .lean();
  const byId = new Map(inputs.map((i) => [String(i._id), i]));

  const lines = [];
  for (const line of recipe.lines) {
    const ing = byId.get(String(line.ingredientId));
    // A recipe line pointing at a deleted ingredient must stop the batch rather
    // than quietly produce output from an input that no longer exists.
    if (!ing) return { error: 'This recipe refers to an ingredient that no longer exists' };
    const perBatch = round3(toBaseQuantity(Number(line.qty) || 0, line.unit || ing.unit, ing.unit));
    if (!Number.isFinite(perBatch) || perBatch <= 0) {
      return { error: `The recipe line for ${ing.name} has no usable quantity` };
    }
    lines.push({
      ingredientId: String(ing._id),
      name: ing.name,
      unit: ing.unit,
      perBatch,
      available: round3(ing.stock),
    });
  }

  return { recipe, target, lines };
}

/**
 * GET /stock/:ingredientId/produce — what one batch costs and whether it can be
 * made right now. Backs the sheet's preview so an operator sees the shortfall
 * before tapping, not after.
 */
export async function previewProduce(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const resolved = await resolveProduction(restaurantId, req.params.ingredientId);
    if (resolved.error === 'notfound') return res.status(404).json({ error: 'Ingredient not found' });
    if (resolved.error) return bad(res, resolved.error);

    res.json({
      yield: Number(resolved.recipe.yield) || 1,
      unit: resolved.target.unit,
      lines: resolved.lines.map((l) => ({ ...l, short: l.available < l.perBatch })),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /stock/:ingredientId/produce — make N batches of a mix.
 *
 * Two ledger calls, in this order and not the other: applyStockChange takes one
 * `type` per call, inputs are consumption and the output is production. Consume
 * first — a failure in THAT call leaves nothing produced and the operator
 * simply retries. That guarantee covers only the first call: if consumption
 * commits and the second call (production) then throws, the inputs are
 * already spent with no output on the shelf, and a naive retry would spend
 * them a second time — there is no compensating transaction here, so that
 * case has to be reconciled with Count it, not a retry. Produce-first would
 * leave a batch of sambar no dal was ever spent on, and the invariant would
 * hold while the kitchen's numbers lied.
 */
export async function produceStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const batches = Number(req.body?.batches);
    // Must be a whole number: applyStockChange drops any entry whose round3()
    // delta is 0, so a fractional batch count (e.g. 0.4) against a small
    // recipe line can round its consumption away to nothing while the output
    // still gets produced — batches with no matching input spent. The UI
    // already only offers whole numbers (step="1" min="1").
    if (!Number.isInteger(batches) || batches <= 0) return bad(res, 'Enter how many batches');

    const resolved = await resolveProduction(restaurantId, req.params.ingredientId);
    if (resolved.error === 'notfound') return res.status(404).json({ error: 'Ingredient not found' });
    if (resolved.error) return bad(res, resolved.error);

    const { recipe, target, lines } = resolved;

    // Unlike waste, a batch is a claim about something that happened. If the dal
    // is not on the shelf, it did not happen — so refuse before anything moves
    // rather than let production drive an input negative.
    //
    // This is a check-then-act, not a lock: it reads availability here and writes
    // below in a separate step, so two simultaneous produce calls against the
    // same inputs could both pass this check and both proceed. It is not atomic
    // and does not claim to be.
    const short = lines.filter((l) => l.available < round3(l.perBatch * batches));
    if (short.length) {
      return bad(res, `Not enough ${short.map((l) => l.name).join(', ')}`);
    }

    const note = req.body?.note || `Produced ${batches} batch${batches === 1 ? '' : 'es'} of ${target.name}`;

    await applyStockChange(
      restaurantId,
      lines.map((l) => ({ ingredientId: l.ingredientId, delta: -round3(l.perBatch * batches) })),
      { type: 'consumption', referenceType: 'preparation', performedBy: req.user?.id, note },
    );

    const produced = round3((Number(recipe.yield) || 1) * batches);
    await applyStockChange(
      restaurantId,
      [{ ingredientId: target._id, delta: produced }],
      { type: 'production', referenceType: 'preparation', performedBy: req.user?.id, note },
    );

    res.json({
      produced,
      unit: target.unit,
      consumed: lines.map((l) => ({
        ingredientId: l.ingredientId,
        name: l.name,
        quantity: round3(l.perBatch * batches),
        unit: l.unit,
      })),
    });
  } catch (err) {
    next(err);
  }
}
