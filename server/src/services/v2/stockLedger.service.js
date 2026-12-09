import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import { recomputeAvailabilityV2 } from './recomputeAvailability.js';
import { WASTE_REASONS } from './wasteReason.js';
import { loadCostBook } from './ingredientCost.js';

const LEDGER_TYPES = ['purchase', 'consumption', 'waste', 'adjustment', 'production'];

/** Rounding guard — stock quantities are meaningful to 3 decimal places. */
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
/** Rounding guard — unit costs are meaningful to 6 decimal places (D3, global-constraints). */
const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
/** A usable price: finite, non-negative, and not merely absent. */
const validPrice = (v) => (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0);

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (mongoose.Types.ObjectId.isValid(String(id))) return new mongoose.Types.ObjectId(String(id));
  return null;
}

/**
 * The ONLY function permitted to change Ingredient.stock.
 *
 * Every change is expressed as a signed delta and applied with $inc, while a
 * matching ledger row is inserted in the same call. `set` (used by counts) is
 * resolved to `target - prior` first, so the invariant
 *
 *     Ingredient.stock === sum(StockLog.quantity)
 *
 * holds by construction rather than by convention.
 *
 * @param {string|ObjectId} restaurantId
 * @param {Array<{ ingredientId: string|ObjectId, delta?: number, set?: number, unitCost?: number }>} changes
 * @param {{ type: string, referenceType?: string, referenceId?: any,
 *           performedBy?: string|ObjectId, note?: string, reason?: string }} meta
 * @returns {Promise<{ applied: number, entries: Array<{ ingredientId: string, delta: number }> }>}
 */
export async function applyStockChange(restaurantId, changes, meta = {}) {
  if (!LEDGER_TYPES.includes(meta.type)) {
    throw new Error(`applyStockChange: type must be one of ${LEDGER_TYPES.join(', ')}`);
  }
  // `reason` is only meaningful on a waste row — refuse before anything moves
  // rather than silently accept a value that will be dropped downstream.
  if (meta.type === 'waste' && meta.reason !== undefined && !WASTE_REASONS.includes(meta.reason)) {
    throw new Error(`applyStockChange: reason must be one of ${WASTE_REASONS.join(', ')}`);
  }
  const rid = toObjectId(restaurantId);
  if (!rid || !Array.isArray(changes) || changes.length === 0) {
    return { applied: 0, entries: [] };
  }

  // Only ingredients that belong to this restaurant may be touched.
  const requestedIds = changes.map((c) => toObjectId(c.ingredientId)).filter(Boolean);
  const owned = await Ingredient.find({ _id: { $in: requestedIds }, restaurantId: rid })
    .select('_id stock cost kind')
    .lean();
  const priorById = new Map(owned.map((i) => [String(i._id), Number(i.stock) || 0]));
  const costById = new Map(owned.map((i) => [String(i._id), Number(i.cost) || 0]));

  // S2 (Slice 8a): a mix is costed from its recipe (D6), so its stamp is the
  // recipe's raw cost at the moment of the move — which also dates the price
  // for reports (I1). Loaded only when a mix without a caller price is in
  // this change set; the order path rarely moves mixes, so it stays one read.
  const needsBook = changes.some((c) => !validPrice(c.unitCost)
    && owned.some((i) => i.kind === 'made' && String(i._id) === String(toObjectId(c.ingredientId))));
  if (needsBook) {
    const book = await loadCostBook(rid);
    for (const i of owned) {
      if (i.kind !== 'made') continue;
      const recipeRaw = Number(book.rawCost(String(i._id))) || 0;
      if (recipeRaw > 0) costById.set(String(i._id), recipeRaw);
    }
  }

  // Resolve every change to a signed delta, and its price (D3): the caller's
  // price when it gave one, else the ingredient's current cost — stamped now
  // so a later report never has to chase a price through a 50-row cap.
  const entries = [];
  for (const c of changes) {
    const id = toObjectId(c.ingredientId);
    if (!id || !priorById.has(String(id))) continue;
    let delta;
    if (c.set !== undefined) {
      const target = Number(c.set);
      if (!Number.isFinite(target)) continue;
      delta = round3(target - priorById.get(String(id)));
    } else {
      delta = round3(c.delta);
    }
    if (!Number.isFinite(delta) || delta === 0) continue;
    const unitCost = round6(validPrice(c.unitCost) ? Number(c.unitCost) : costById.get(String(id)));
    entries.push({ ingredientId: String(id), delta, unitCost });
  }
  if (entries.length === 0) return { applied: 0, entries: [] };

  const performedBy = toObjectId(meta.performedBy) || undefined;
  const rows = entries.map((e) => ({
    restaurantId: rid,
    ingredientId: new mongoose.Types.ObjectId(e.ingredientId),
    type: meta.type,
    quantity: e.delta,
    referenceType: meta.referenceType,
    referenceId: toObjectId(meta.referenceId) || undefined,
    performedBy,
    note: meta.note,
    unitCost: e.unitCost,
    ...(meta.type === 'waste' && meta.reason ? { reason: meta.reason } : {}),
  }));

  // Validate every ledger row BEFORE either collection is touched. bulkWrite's
  // $inc runs no validators while insertMany does, so without this a bad
  // referenceType or an overlong note would move stock and then fail to record
  // it — breaking the one invariant this module exists to hold.
  for (const row of rows) {
    const err = new StockLog(row).validateSync();
    if (err) throw err;
  }

  // Ledger first, stock second. `stock` is a cache of the ledger, so if the pair
  // is interrupted the ledger must be the survivor: a stale cache is detectable
  // by verifyLedgerInvariant and repairable by recomputation, whereas stock with
  // no ledger row is neither.
  await StockLog.insertMany(rows, { ordered: true });

  await Ingredient.bulkWrite(
    entries.map((e) => ({
      updateOne: {
        filter: { _id: new mongoose.Types.ObjectId(e.ingredientId), restaurantId: rid },
        update: { $inc: { stock: e.delta } },
      },
    })),
    { ordered: false },
  );

  // Sold-out is derived from the ledger, so it is recomputed here — after both
  // writes have committed, never before: a deduction that failed must not darken
  // a menu. Hanging it off applyStockChange rather than off the order engine is
  // deliberate. Stock also moves on a delivery, a count and a waste entry, and a
  // dish that came back when the beans arrived is the half of this that operators
  // notice. Every writer goes through here, so every writer publishes.
  //
  // And it is derived, so a failure is logged rather than propagated. The ledger
  // is the source of truth and the flag can be recomputed from it; failing the
  // punch because a menu write blew up would trade a stale flag for a lost sale.
  try {
    await recomputeAvailabilityV2(rid, entries.map((e) => e.ingredientId));
  } catch (err) {
    console.error('[stockLedger] availability recompute failed:', err.message);
  }

  // `entries` keeps its documented shape — callers (countStock, expenses
  // void's expectedCount check) rely on exactly { ingredientId, delta }, so
  // the unitCost carried internally above is not leaked onto the return value.
  return { applied: entries.length, entries: entries.map(({ ingredientId, delta }) => ({ ingredientId, delta })) };
}

/**
 * Create an ingredient such that the ledger invariant holds from the first
 * second. The document is always written with stock 0; any opening balance is
 * then applied through applyStockChange, which produces the matching row.
 *
 * Creating an ingredient with a stock figure and no ledger row is exactly the
 * defect that makes the legacy register reopen destructive. Do not bypass this.
 *
 * @param {string|ObjectId} restaurantId
 * @param {object} fields - IngredientV2 fields; `stock` is treated as the opening balance
 * @returns {Promise<import('mongoose').Document>}
 */
export async function createIngredient(restaurantId, fields = {}) {
  const rid = toObjectId(restaurantId);
  if (!rid) throw new Error('createIngredient: restaurantId is required');

  const opening = round3(fields.stock);
  const doc = await Ingredient.create({ ...fields, restaurantId: rid, stock: 0 });

  if (opening !== 0) {
    await applyStockChange(rid, [{ ingredientId: doc._id, delta: opening }], {
      type: 'purchase',
      referenceType: 'opening_balance',
      note: 'Opening balance',
    });
    doc.stock = opening;
  }
  return doc;
}

/** Anything smaller than this is float noise, not drift. */
const INVARIANT_TOLERANCE = 0.001;

/**
 * Audit: does Ingredient.stock still equal the sum of its ledger rows?
 *
 * This is the single check that would have caught the reopen-register
 * corruption, the missing opening balance, and the aggregator deduction leak.
 * Call it after every operation in tests, and as a migration abort gate.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ ok: boolean, checked: number,
 *   mismatches: Array<{ ingredientId: string, name: string, stock: number, ledgerSum: number }> }>}
 */
export async function verifyLedgerInvariant(restaurantId) {
  const rid = toObjectId(restaurantId);
  if (!rid) return { ok: false, checked: 0, mismatches: [] };

  const ingredients = await Ingredient.find({ restaurantId: rid }).select('_id name stock').lean();
  if (ingredients.length === 0) return { ok: true, checked: 0, mismatches: [] };

  const sums = await StockLog.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: '$ingredientId', total: { $sum: '$quantity' } } },
  ]);
  const sumById = new Map(sums.map((s) => [String(s._id), Number(s.total) || 0]));

  const mismatches = [];
  for (const ing of ingredients) {
    const stock = Number(ing.stock) || 0;
    const ledgerSum = sumById.get(String(ing._id)) || 0;
    if (Math.abs(stock - ledgerSum) > INVARIANT_TOLERANCE) {
      mismatches.push({
        ingredientId: String(ing._id),
        name: ing.name,
        stock: round3(stock),
        ledgerSum: round3(ledgerSum),
      });
    }
  }
  return { ok: mismatches.length === 0, checked: ingredients.length, mismatches };
}

export { LEDGER_TYPES };
