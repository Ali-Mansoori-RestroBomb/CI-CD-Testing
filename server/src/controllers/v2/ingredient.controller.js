import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import Recipe from '../../models/v2/Recipe.js';
import { sameUnit } from '../../utils/unitConvert.js';
import { createIngredient } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { suggestHsn, isValidGstRate, isValidHsn, gstDefaultsEnabled } from '../../services/v2/gstDefaults.js';

const CADENCES = new Set(['daily', 'weekly', 'monthly', 'never']);
const COST_HISTORY_LIMIT = 50;

function bad(res, message) {
  return res.status(400).json({ error: message });
}

const GST_RATE_MSG = 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40';
const HSN_MSG = 'HSN code must be 4 to 8 digits';

/**
 * GST fields from a request body (spec 2026-10-05 §5.2). Returns { error } or
 * { fields } where fields contains only what the body actually sent. A sent
 * rate is the owner's choice; `null` clears both rate and source.
 */
function gstFieldsFrom(b) {
  const fields = {};
  if (b.hsnCode !== undefined) {
    const h = b.hsnCode === null ? '' : String(b.hsnCode).trim();
    if (h && !isValidHsn(h)) return { error: HSN_MSG };
    fields.hsnCode = h || undefined;
  }
  if (b.gstRatePercent !== undefined) {
    if (b.gstRatePercent === null || b.gstRatePercent === '') {
      fields.gstRatePercent = null;
      fields.gstRateSource = null;
    } else {
      if (!isValidGstRate(b.gstRatePercent)) return { error: GST_RATE_MSG };
      fields.gstRatePercent = Number(b.gstRatePercent);
      fields.gstRateSource = 'owner';
    }
  }
  return { fields };
}

/**
 * POST /ingredients.
 *
 * Delegates to the ledger service rather than calling Ingredient.create: an
 * opening balance must arrive as a `purchase` row, because an ingredient with
 * stock and no ledger row is precisely the defect that made the legacy register
 * reopen destructive (spec §3.3).
 */
export async function createIngredientHandler(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const name = String(req.body?.name || '').trim();
    const unit = String(req.body?.unit || '').trim();
    if (!name) return bad(res, 'Name is required');
    if (!unit) return bad(res, 'Unit is required');

    const cadence = req.body?.countCadence;
    if (cadence !== undefined && !CADENCES.has(cadence)) return bad(res, 'Unknown count cadence');

    const yieldPercent = req.body?.yieldPercent;
    if (yieldPercent !== undefined && !(Number(yieldPercent) >= 1 && Number(yieldPercent) <= 100)) {
      return bad(res, 'Yield must be between 1 and 100');
    }

    // A negative cost is invalid input, not a value to silently coerce — it
    // would corrupt the `value = stock × cost` figure the stock list computes.
    // Same rule enforced in updateIngredient and addStock (stockActions.controller.js).
    if (req.body?.cost !== undefined) {
      const parsedCost = Number(req.body.cost);
      if (Number.isFinite(parsedCost) && parsedCost < 0) return bad(res, 'Cost cannot be negative');
    }

    const gst = gstFieldsFrom(req.body || {});
    if (gst.error) return bad(res, gst.error);
    // No rate sent → the HSN table's default for this name/category, marked as
    // such — only once defaults are enabled (gstDefaultsEnabled); otherwise none.
    if (gst.fields.gstRatePercent === undefined && gstDefaultsEnabled()) {
      const s = suggestHsn(name, req.body?.category);
      if (s) {
        gst.fields.gstRatePercent = s.ratePercent;
        gst.fields.gstRateSource = 'hsn_default';
        if (gst.fields.hsnCode === undefined) gst.fields.hsnCode = s.hsnCode;
      }
    }
    if (gst.fields.hsnCode === undefined) delete gst.fields.hsnCode;

    // Whitelisted, not spread: `restaurantId` from a request body must never be
    // able to redirect the write, and `stock` is an opening balance the service
    // turns into a ledger row, never a field written directly.
    const doc = await createIngredient(restaurantId, {
      name,
      unit,
      kind: req.body?.kind === 'made' ? 'made' : 'bought',
      purchaseUnit: req.body?.purchaseUnit,
      packSize: req.body?.packSize,
      packLabel: req.body?.packLabel,
      cost: Number(req.body?.cost) || 0,
      par: Number(req.body?.par) || 0,
      yieldPercent: yieldPercent === undefined ? 100 : Number(yieldPercent),
      location: req.body?.location || 'unassigned',
      countCadence: cadence || 'weekly',
      isPackaging: !!req.body?.isPackaging,
      category: req.body?.category || 'Other',
      categoryId: req.body?.categoryId || null,
      supplierId: req.body?.supplierId || undefined,
      ...gst.fields,
      stock: Number(req.body?.stock) || 0,
    });

    res.status(201).json({ _id: String(doc._id), name: doc.name, unit: doc.unit, stock: doc.stock });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /ingredients/:ingredientId — "Edit details".
 *
 * `stock` is deliberately absent from the whitelist. A details form that could
 * set a number would be a second write path around the ledger, which is the one
 * thing this redesign exists to prevent — Count it is how a figure is corrected.
 */
export async function updateIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const b = req.body || {};
    if (b.countCadence !== undefined && !CADENCES.has(b.countCadence)) {
      return bad(res, 'Unknown count cadence');
    }
    if (b.yieldPercent !== undefined && !(Number(b.yieldPercent) >= 1 && Number(b.yieldPercent) <= 100)) {
      return bad(res, 'Yield must be between 1 and 100');
    }
    if (b.name !== undefined && !String(b.name).trim()) return bad(res, 'Name is required');

    // Same rule as createIngredientHandler: a negative cost is invalid input
    // and must be refused, not silently ignored — see that handler's comment.
    if (b.cost !== undefined) {
      const parsedCost = Number(b.cost);
      if (Number.isFinite(parsedCost) && parsedCost < 0) return bad(res, 'Cost cannot be negative');
    }

    const gst = gstFieldsFrom(b);
    if (gst.error) return bad(res, gst.error);

    const existing = await Ingredient.findOne({ _id: req.params.ingredientId, restaurantId })
      .select('cost unit')
      .lean();
    if (!existing) return res.status(404).json({ error: 'Ingredient not found' });

    // Every recipe line on this ingredient is a number in its stock unit (or in a
    // unit converted into it). Changing kg → g or kg → piece re-reads all of them
    // in the new unit, silently — 0.2 kg per dish becomes 0.2 g. Only a spelling
    // change (kg → Kgs) is safe once a recipe uses the ingredient.
    if (b.unit !== undefined && !sameUnit(existing.unit, String(b.unit).trim())) {
      const usedBy = await Recipe.countDocuments({ restaurantId, 'lines.ingredientId': existing._id });
      if (usedBy > 0) {
        return bad(res, `This ingredient is used in ${usedBy} recipe${usedBy === 1 ? '' : 's'}, so its unit cannot change from ${existing.unit} — every recipe quantity would be misread. Create a new ingredient in the new unit instead.`);
      }
    }

    const set = {};
    for (const key of [
      'name', 'unit', 'purchaseUnit', 'packLabel', 'location',
      'countCadence', 'category', 'categoryId', 'supplierId',
    ]) {
      if (b[key] !== undefined) set[key] = b[key];
    }
    for (const key of ['packSize', 'par', 'yieldPercent']) {
      if (b[key] !== undefined) set[key] = Number(b[key]);
    }
    if (b.isPackaging !== undefined) set.isPackaging = !!b.isPackaging;

    const unset = {};
    for (const [k, v] of Object.entries(gst.fields)) {
      if (v === undefined) unset[k] = '';
      else set[k] = v;
    }

    const update = { $set: set };
    if (Object.keys(unset).length) update.$unset = unset;

    const newCost = Number(b.cost);
    if (b.cost !== undefined && Number.isFinite(newCost) && newCost >= 0
        && newCost !== (Number(existing.cost) || 0)) {
      set.cost = newCost;
      update.$push = {
        costHistory: {
          $each: [{ cost: newCost, at: new Date(), source: 'edit', performedBy: req.user?.id }],
          $slice: -COST_HISTORY_LIMIT,
        },
      };
    }

    await Ingredient.updateOne({ _id: req.params.ingredientId, restaurantId }, update);
    const doc = await Ingredient.findOne({ _id: req.params.ingredientId, restaurantId }).lean();
    res.json({ ok: true, ingredient: doc });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /ingredients/:ingredientId (spec §6).
 *
 * Referenced means one of three things: "a recipe line points at it", "it is
 * itself produced by a `scope: 'production'` recipe" (it's a mix), or "it has
 * ledger history". The middle condition is the one easiest to mistake for
 * redundant with the first and drop: a mix's production recipe names the mix
 * via `match` (see models/v2/Recipe.js), not via a `lines.ingredientId` entry
 * on that same recipe, so the "used as a line" check alone does not see it —
 * skipping this check would let deleting a mix hard-delete a row its own
 * recipe still points at. In any of the three cases the row has to survive, or
 * a recipe silently loses a component and the Stock Report grows rows
 * attributed to nothing. What is left for a hard delete is the genuinely
 * disposable case: created by mistake, never stocked, never used — where
 * keeping a tombstone would just be clutter.
 */
export async function deleteIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const ingredientId = req.params.ingredientId;

    const existing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('_id').lean();
    if (!existing) return res.status(404).json({ error: 'Ingredient not found' });

    const [usedAsLine, isMadeByRecipe, hasHistory] = await Promise.all([
      Recipe.exists({ restaurantId, 'lines.ingredientId': ingredientId }),
      Recipe.exists({ restaurantId, scope: 'production', match: String(ingredientId) }),
      StockLog.exists({ restaurantId, ingredientId }),
    ]);

    if (usedAsLine || isMadeByRecipe || hasHistory) {
      await Ingredient.updateOne({ _id: ingredientId, restaurantId }, { $set: { isActive: false } });
      return res.json({ ok: true, softDeleted: true });
    }

    await Ingredient.deleteOne({ _id: ingredientId, restaurantId });
    res.json({ ok: true, softDeleted: false });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /ingredients/:ingredientId/accept-suggested-par (S13).
 *
 * Copies the Brain's `suggestedPar` into `par` with an aggregation-pipeline
 * update, so the value written is whatever is in the document at that instant.
 * Nothing comes from the body: the nightly suggester may have rewritten the
 * suggestion since the screen loaded, and accepting a stale number the owner
 * can no longer see would be worse than accepting the current one.
 */
export async function acceptSuggestedPar(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { _id: req.params.ingredientId, restaurantId, isActive: true };

    const doc = await Ingredient.findOneAndUpdate(
      { ...filter, suggestedPar: { $ne: null } },
      [{ $set: { par: '$suggestedPar' } }],
      { new: true, projection: { par: 1 } },
    ).lean();

    if (!doc) {
      const exists = await Ingredient.exists(filter);
      if (!exists) return res.status(404).json({ error: 'Ingredient not found' });
      return bad(res, 'No suggestion available for this ingredient');
    }

    res.json({ ok: true, par: doc.par });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /ingredients/accept-suggested-pars — body { onlyUnset?: boolean }.
 *
 * Defaults to ingredients with no par (par 0 means "no par set", see
 * stockStatus): a bulk button must never overwrite a par the owner chose.
 */
export async function acceptAllSuggestedPars(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const onlyUnset = req.body?.onlyUnset !== false;

    const filter = { restaurantId, isActive: true, suggestedPar: { $ne: null } };
    if (onlyUnset) filter.$or = [{ par: { $lte: 0 } }, { par: null }];

    const result = await Ingredient.updateMany(filter, [{ $set: { par: '$suggestedPar' } }]);
    res.json({ accepted: result.modifiedCount });
  } catch (err) {
    next(err);
  }
}
