import mongoose from 'mongoose';
import SupplierInvoice, { POSTABLE_STATUSES } from '../../models/v2/SupplierInvoice.js';
import Ingredient from '../../models/v2/Ingredient.js';
import SupplierItem, { normaliseAlias } from '../../models/v2/SupplierItem.js';
import Supplier from '../../models/Supplier.js';
import Restaurant from '../../models/Restaurant.js';
import { applyStockChange as defaultApplyStockChange } from './stockLedger.service.js';
import { landedCostPerStockUnit } from './purchaseTax.js';
import { COST_HISTORY_LIMIT, COST_EPSILON } from './costHistory.js';

/**
 * The only writer that turns a SupplierInvoice into stock (spec §5.4). Posting
 * claims the bill with a conditional update on status AND editSeq (same idea as
 * receiveOrder's receiveSeq) so a double tap moves stock once and an edit that
 * lands mid-post cannot post lines nobody validated; a stock failure after the
 * claim puts the bill back. Cost, GST-rate and SupplierItem memory updates run
 * after the stock has moved and never fail the post — they become warnings.
 */

let stockApplier = defaultApplyStockChange;
export function __setStockApplier(fn) { stockApplier = fn || defaultApplyStockChange; }
let preClaimHook = null;
export function __setPreClaimHook(fn) { preClaimHook = fn || null; }

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const r6 = (n) => Math.round((Number(n) + Number.EPSILON) * 1e6) / 1e6;
const VOID_ROLES = new Set(['owner', 'manager']);

async function loadBill(restaurantId, invoiceId) {
  if (!mongoose.isValidObjectId(invoiceId)) throw fail(404, 'Bill not found');
  const bill = await SupplierInvoice.findOne({ _id: invoiceId, restaurantId }).lean();
  if (!bill) throw fail(404, 'Bill not found');
  return bill;
}

const stockLines = (bill) => bill.lines.filter((l) => l.match?.status !== 'ignored');

async function postedTwin(restaurantId, bill) {
  return SupplierInvoice.findOne({
    restaurantId, supplierId: bill.supplierId, invoiceNumberNorm: bill.invoiceNumberNorm, status: 'posted', _id: { $ne: bill._id },
  }).select('_id').lean();
}

export async function postInvoice({ restaurantId, invoiceId, userId }) {
  const bill = await loadBill(restaurantId, invoiceId);
  if (bill.status === 'posted') throw fail(409, 'This bill is already posted');
  if (!POSTABLE_STATUSES.includes(bill.status)) throw fail(409, `This bill cannot be posted while it is ${bill.status}`);
  if (!bill.supplierId) throw fail(400, 'Pick the supplier for this bill');
  if (!bill.lines.length) throw fail(400, 'This bill has no lines');
  bill.lines.forEach((l, i) => {
    if (l.match?.status === 'ignored') return;
    if (!l.ingredientId || l.match?.status === 'unmatched' || l.match?.status === 'suggested') {
      throw fail(400, `Line ${i + 1}: pick an ingredient or ignore the line`);
    }
    if (!(l.stockQty > 0)) throw fail(400, `Line ${i + 1}: quantity must be above 0`);
  });
  const lines = stockLines(bill);
  const ids = [...new Set(lines.map((l) => String(l.ingredientId)))];
  const ingredients = await Ingredient.find({ _id: { $in: ids }, restaurantId, isActive: { $ne: false } })
    .select('cost gstRatePercent gstRateSource hsnCode').lean();
  if (ingredients.length !== ids.length) throw fail(400, 'An ingredient on this bill no longer exists');

  const duplicateError = (twin) => fail(409, `Bill ${bill.invoiceNumber} from this supplier is already posted`, twin ? { existingId: String(twin._id) } : {});
  if (bill.invoiceNumberNorm) {
    const twin = await postedTwin(restaurantId, bill);
    if (twin) throw duplicateError(twin);
  }

  const [restaurant, supplier] = await Promise.all([
    Restaurant.findById(restaurantId).select('settings.inventory.purchaseGstInCost').lean(),
    Supplier.findById(bill.supplierId).select('name').lean(),
  ]);
  const gstInCost = restaurant?.settings?.inventory?.purchaseGstInCost !== false;
  const now = new Date();
  if (preClaimHook) await preClaimHook();

  let claimed;
  try {
    claimed = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: POSTABLE_STATUSES }, editSeq: bill.editSeq ?? 0 },
      { $set: { status: 'posted', postedAt: now, postedBy: userId || null, gstInCost } },
      { new: true },
    ).lean();
  } catch (err) {
    if (err?.code === 11000) throw duplicateError(await postedTwin(restaurantId, bill));
    throw err;
  }
  if (!claimed) {
    const nowBill = await SupplierInvoice.findById(bill._id).select('status').lean();
    if (nowBill?.status === 'posted') throw fail(409, 'This bill is already posted');
    throw fail(409, 'This bill changed — reopen it');
  }

  const landed = new Map(lines.map((l) => [String(l._id), landedCostPerStockUnit(l, { gstInCost })]));

  if (bill.stockPosted) {
    try {
      await stockApplier(restaurantId, lines.map((l) => ({
        ingredientId: l.ingredientId, delta: l.stockQty, unitCost: landed.get(String(l._id)),
      })), {
        type: 'purchase',
        referenceType: 'supplier_invoice',
        referenceId: bill._id,
        performedBy: userId,
        note: `Bill ${bill.invoiceNumber || '(no number)'}${supplier?.name ? ` from ${supplier.name}` : ''}`,
      });
    } catch (err) {
      await SupplierInvoice.updateOne(
        { _id: bill._id, restaurantId, status: 'posted', postedAt: now },
        { $set: { status: bill.status, postedAt: null, postedBy: null, gstInCost: bill.gstInCost ?? null } },
      ).catch((e) => console.error(`[invoicePost] compensation failed for bill ${bill._id}:`, e.message));
      throw err;
    }
  }

  const failed = await learnFromBill({ restaurantId, bill, lines, ingredients, landed, userId, at: bill.invoiceDate || now });
  const warnings = !failed.length ? [] : bill.stockPosted
    ? [`Stock was added, but prices could not be updated for ${failed.length} item(s). Edit those items to fix their cost.`]
    : [`Prices could not be updated for ${failed.length} item(s). Edit those items to fix their cost.`];
  return { bill: claimed, warnings };
}

/** Returns the ingredient ids whose memory/cost update failed. Never throws. */
async function learnFromBill({ restaurantId, bill, lines, ingredients, landed, userId, at }) {
  const byId = new Map(ingredients.map((i) => [String(i._id), i]));
  const fromReceipt = bill.source === 'po_receive'; // PO-shaped lines: never teach pack/unit/price/cost
  const groups = new Map();
  for (const l of lines) {
    const k = String(l.ingredientId);
    groups.set(k, [...(groups.get(k) || []), l]);
  }
  const failed = [];
  for (const [ingId, group] of groups) {
    try {
      const ing = byId.get(ingId);
      const l = group.at(-1); // last line wins, like last-price-wins on receive
      const cost = landed.get(String(l._id));
      // A PO bill's cost was already written exactly by the receive; the bill
      // line's price is rounded to 2 decimals and must not overwrite it.
      if (!fromReceipt && Math.abs((ing.cost || 0) - cost) >= COST_EPSILON) {
        await Ingredient.updateOne({ _id: ingId, restaurantId }, {
          $set: { cost },
          $push: { costHistory: { $each: [{ cost, at: new Date(), source: 'invoice', performedBy: userId }], $slice: -COST_HISTORY_LIMIT } },
        });
      }
      if (l.gstRatePercent !== null && l.gstRatePercent !== undefined) {
        // Only an ingredient with no rate yet takes the bill's (spec §5.2).
        await Ingredient.updateOne(
          { _id: ingId, restaurantId, gstRateSource: null },
          { $set: { gstRatePercent: l.gstRatePercent, gstRateSource: 'invoice', ...(l.hsnCode && !ing.hsnCode ? { hsnCode: l.hsnCode } : {}) } },
          { runValidators: true },
        );
      }
      const existing = await SupplierItem.findOne({ restaurantId, supplierId: bill.supplierId, ingredientId: ingId }).select('aliases').lean();
      const learned = fromReceipt ? [] : group.map((g) => normaliseAlias(g.description)).filter(Boolean);
      const aliases = [...new Set([...learned.reverse(), ...(existing?.aliases || [])])];
      const set = {
        aliases,
        lastPricePerStockUnit: !fromReceipt && l.stockQty > 0 ? r6(l.taxableValue / l.stockQty) : undefined,
        lastBilledAt: at,
        lastInvoiceId: bill._id,
        isActive: true,
      };
      if (!fromReceipt) {
        set.lastPrice = l.unitPrice;
        if (l.description) set.supplierItemName = l.description;
        if (l.billedUnit) set.purchaseUnit = l.billedUnit;
        if (l.packSize > 0) set.packSize = l.packSize;
      }
      if (l.mrp !== null && l.mrp !== undefined) set.mrp = l.mrp;
      if (l.hsnCode) set.hsnCode = l.hsnCode;
      if (l.gstRatePercent !== null && l.gstRatePercent !== undefined) set.gstRatePercent = l.gstRatePercent;
      for (const k of Object.keys(set)) if (set[k] === undefined) delete set[k];
      await SupplierItem.updateOne(
        { restaurantId, supplierId: bill.supplierId, ingredientId: ingId },
        { $set: set, $setOnInsert: { isPreferred: false } },
        { upsert: true, runValidators: true },
      );
    } catch (err) {
      console.error(`[invoicePost] memory update failed for ingredient ${ingId} on bill ${bill._id}:`, err.message);
      failed.push(ingId);
    }
  }
  return failed;
}

export async function voidInvoice({ restaurantId, invoiceId, userId, role, reason }) {
  if (!VOID_ROLES.has(role)) throw fail(403, 'Only an owner or manager can void a bill');
  const why = String(reason ?? '').trim();
  if (!why) throw fail(400, 'Give a reason to void this bill');
  const bill = await loadBill(restaurantId, invoiceId);
  if (bill.status !== 'posted') throw fail(409, 'Only a posted bill can be voided');
  const now = new Date();
  const claimed = await SupplierInvoice.findOneAndUpdate(
    { _id: bill._id, restaurantId, status: 'posted' },
    { $set: { status: 'voided', voidedAt: now, voidedBy: userId || null, voidReason: why.slice(0, 500) } },
    { new: true },
  ).lean();
  if (!claimed) throw fail(409, 'Only a posted bill can be voided');

  if (bill.stockPosted) {
    const gstInCost = bill.gstInCost !== false;
    try {
      await stockApplier(restaurantId, stockLines(bill).map((l) => ({
        ingredientId: l.ingredientId, delta: -l.stockQty, unitCost: landedCostPerStockUnit(l, { gstInCost }),
      })), {
        type: 'purchase',
        referenceType: 'supplier_invoice_void',
        referenceId: bill._id,
        performedBy: userId,
        note: `Voided bill ${bill.invoiceNumber || '(no number)'}: ${why.slice(0, 200)}`,
      });
    } catch (err) {
      await SupplierInvoice.updateOne(
        { _id: bill._id, restaurantId, status: 'voided', voidedAt: now },
        { $set: { status: 'posted', voidedAt: null, voidedBy: null, voidReason: null } },
      ).catch((e) => console.error(`[invoicePost] void compensation failed for bill ${bill._id}:`, e.message));
      throw err;
    }
  }
  return { bill: claimed };
}
