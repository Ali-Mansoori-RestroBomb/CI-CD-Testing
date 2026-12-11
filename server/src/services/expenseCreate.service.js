import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import Supplier from '../models/Supplier.js';
import Ingredient from '../models/Ingredient.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { updateIngredientStock } from './stockMutator.service.js';
import { applyStockChange } from './v2/stockLedger.service.js';
import { markAutoSatisfied } from './opsAutoSatisfy.service.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { COST_HISTORY_LIMIT, COST_EPSILON } from '../controllers/v2/purchaseReceive.controller.js';
import { isSupplierCredit } from './supplierCredit/flag.js';
import { applyOutletAdvances } from './supplierCredit/supplierCredit.service.js';

const VALID_TYPES = ['expense', 'withdrawal', 'deposit'];
const VALID_MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

/** A validation refusal — `{ status: 400, message }`; callers map it to their own response. */
function invalid(message) {
  const err = new Error(message);
  err.status = 400;
  err.isExpenseValidation = true;
  return err;
}

/** Safely coerce a value to ObjectId or null (avoids Mongoose cast errors for test-injected string ids). */
function toObjectIdOrNull(val) {
  if (!val) return null;
  return mongoose.Types.ObjectId.isValid(String(val)) ? new mongoose.Types.ObjectId(String(val)) : null;
}

/**
 * The one way an Expense row is created — the Expenses page (via the controller)
 * and server callers (utility-bill mark-paid) go through the same rules:
 * validation, supplier credit, the approval threshold, advances, the ops
 * checklist tick, and stock-purchase inventory.
 *
 * `restaurantId` must already be resolved and access-checked by the caller.
 * `actor` is `{ id, name, role }` — whoever is recording the entry.
 * `approvalOverride: 'approved'` forces an approved row (approved by the actor),
 * for server callers that have already decided the entry needs no approval.
 * `body.billOccurrenceId` is copied onto the row; the HTTP controller strips it
 * from the request body, so only a server caller can set it.
 *
 * Throws `{ status: 400, message }` on validation failure. Returns the created
 * Expense document.
 */
export async function createExpenseRecord({ restaurantId, actor = {}, body, approvalOverride = null }) {
  const b = body || {};

  const type = String(b.type || '');
  if (!VALID_TYPES.includes(type)) throw invalid('Invalid type');

  // Optional stock-purchase lines: each is also added to inventory. Amount = sum of lines.
  let inventoryItems = null;
  let onV2 = false;
  if (Array.isArray(b.inventoryItems) && b.inventoryItems.length) {
    onV2 = await isInventoryV2(restaurantId);
    if (type !== 'expense') throw invalid('Stock purchases must be type "expense"');
    const cleaned = [];
    for (const it of b.inventoryItems) {
      const q = Number(it.quantity), amt = Number(it.amount);
      if (!it.ingredientId || !mongoose.Types.ObjectId.isValid(String(it.ingredientId)))
        throw invalid('Each stock line needs a valid ingredient');
      if (!Number.isFinite(q) || q <= 0) throw invalid('Each stock line needs a quantity greater than 0');
      if (!Number.isFinite(amt) || amt < 0) throw invalid('Each stock line needs a valid amount');
      cleaned.push({ ingredientId: String(it.ingredientId), quantity: q, amount: amt });
    }
    const uniqIds = [...new Set(cleaned.map((c) => c.ingredientId))];
    const IngModel = onV2 ? IngredientV2 : Ingredient;
    const ings = await IngModel.find({ _id: { $in: uniqIds }, restaurantId, ...(onV2 ? { isActive: true } : {}) }).select('name unit').lean();
    if (ings.length !== uniqIds.length) throw invalid('One or more ingredients not found');
    const ingMap = new Map(ings.map((i) => [String(i._id), i]));
    inventoryItems = cleaned.map((c) => ({
      ingredientId: c.ingredientId, name: ingMap.get(c.ingredientId)?.name || '',
      unit: ingMap.get(c.ingredientId)?.unit || '', quantity: c.quantity, amount: c.amount,
    }));
  }

  const amount = inventoryItems
    ? Math.round(inventoryItems.reduce((s, i) => s + i.amount, 0) * 100) / 100
    : Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw invalid('amount must be greater than 0');
  if (amount > 10_000_000) throw invalid('amount exceeds the maximum of 10000000');

  const paymentMode = String(b.paymentMode || '');
  if (!VALID_MODES.includes(paymentMode)) throw invalid('Invalid paymentMode');

  if ((type === 'expense' || type === 'withdrawal') && !b.category) {
    throw invalid('category is required for an expense or withdrawal');
  }

  if (b.category && !mongoose.Types.ObjectId.isValid(String(b.category))) {
    throw invalid('Invalid category id');
  }
  if (b.supplierId && !mongoose.Types.ObjectId.isValid(String(b.supplierId))) {
    throw invalid('Invalid supplierId');
  }
  if (b.spentBy?.staffId && !mongoose.Types.ObjectId.isValid(String(b.spentBy.staffId))) {
    throw invalid('Invalid spentBy.staffId');
  }

  // Supplier credit (flags.supplierCredit): a credit purchase must name its supplier
  // (dues belong to someone), and any non-owner credit entry waits for approval.
  const isCreditBill = type === 'expense' && paymentMode === 'credit';
  const creditOn = isCreditBill ? await isSupplierCredit(restaurantId) : false;
  if (creditOn && !b.supplierId) {
    throw invalid('Pick the supplier for a credit purchase');
  }
  // The dues belong to that supplier — it must be one of THIS outlet's.
  if (creditOn && !(await Supplier.exists({ _id: b.supplierId, restaurantId }))) {
    throw invalid("That supplier is not one of this outlet's suppliers");
  }

  let occurredAt = new Date();
  if (b.occurredAt) {
    occurredAt = new Date(b.occurredAt);
    if (Number.isNaN(occurredAt.getTime())) throw invalid('Invalid occurredAt date');
  }

  const recorderName = actor.name || '';
  const now = new Date();

  // M2: owner-entered = auto-approved; a non-owner entry >= the restaurant threshold needs approval.
  // Supplier credit: a non-owner CREDIT entry needs approval at any amount.
  // approvalOverride 'approved': the server caller has already decided — approved by the actor.
  const role = actor.role || '';
  let approval = { status: 'approved', by: toObjectIdOrNull(actor.id), byName: recorderName, at: now, note: '' };
  if (role !== 'owner' && approvalOverride !== 'approved') {
    let needsApproval = creditOn;
    if (!needsApproval) {
      const rest = await Restaurant.findById(restaurantId).select('settings.expenses.approvalThreshold').lean();
      const threshold = rest?.settings?.expenses?.approvalThreshold ?? 2000;
      needsApproval = amount >= threshold;
    }
    if (needsApproval) approval = { status: 'pending', by: null, byName: '', at: null, note: '' };
  }

  const doc = {
    restaurantId,
    type,
    amount,
    occurredAt,
    category: b.category || null,
    subCategory: b.subCategory || '',
    paymentMode,
    cashSource: paymentMode === 'cash' && b.cashSource === 'reserve' ? 'reserve' : 'drawer',
    paidTo: b.paidTo || '',
    supplierId: b.supplierId || null,
    spentBy: {
      staffId: b.spentBy?.staffId || null,
      name: b.spentBy?.name || recorderName, // defaults to the recorder
    },
    recordedBy: { userId: toObjectIdOrNull(actor.id), name: recorderName, role: actor.role || '' },
    approval,
    notes: b.notes || '',
    receiptUrl: b.receiptUrl || '',
    ...(inventoryItems ? { inventoryItems } : {}),
    ...(creditOn ? { credit: { paidAmount: 0, status: 'unpaid' } } : {}),
    // Server callers only — the controller strips this from req.body.
    ...(b.billOccurrenceId ? { billOccurrenceId: b.billOccurrenceId } : {}),
  };

  let created = await Expense.create(doc);

  // Supplier credit: a bill that is payable now (approved at once) soaks up this
  // supplier's open advance, oldest payment first. Best-effort — never blocks the save.
  if (creditOn && approval.status === 'approved' && b.supplierId) {
    const moved = await applyOutletAdvances({ restaurantId, supplierId: String(b.supplierId) });
    if (moved > 0) created = (await Expense.findById(created._id)) || created;
  }

  // Tick the ops checklist's expense task — only for an actual, already-approved
  // expense: `type` here also covers 'withdrawal' and 'deposit' (neither is "an
  // expense"), and a still-pending entry (M2 approval gate above) might yet be
  // REJECTED. There is no un-tick for an autoSource task, so a signal that fires
  // on the wrong type or before approval would be a permanent false positive.
  // (fire-and-forget)
  if (type === 'expense' && approval.status === 'approved') {
    markAutoSatisfied(restaurantId, 'expense_recorded');
  }

  // Stock purchase → add each ingredient to inventory (traceable to this expense) and
  // refresh its cost. Best-effort: a stock failure must not undo the recorded cash.
  if (inventoryItems && inventoryItems.length) {
    try {
      if (onV2) {
        await applyStockChange(
          restaurantId,
          inventoryItems.map((i) => ({
            ingredientId: i.ingredientId,
            delta: i.quantity,
            unitCost: i.quantity > 0 ? i.amount / i.quantity : undefined,
          })),
          { type: 'purchase', referenceType: 'expense', referenceId: created._id, performedBy: actor.id, note: `Stock purchase (expense ${created._id})` },
        );
      } else {
        await updateIngredientStock(
          restaurantId,
          inventoryItems.map((i) => ({ ingredientId: i.ingredientId, delta: i.quantity })),
          { source: 'purchase_order', referenceType: 'expense', referenceId: created._id, performedBy: actor.id, note: `Stock purchase (expense ${created._id})` },
        );
      }
      if (onV2) {
        // Cost refresh, not a stock write — direct updateOne is fine here (stock itself
        // moved above, through the ledger). Same pattern as purchaseReceive.controller.js:
        // skip a line whose price didn't move (COST_EPSILON), cap history at COST_HISTORY_LIMIT.
        const ids = [...new Set(inventoryItems.filter((i) => i.quantity > 0).map((i) => i.ingredientId))];
        const live = await IngredientV2.find({ _id: { $in: ids }, restaurantId }).select('cost').lean();
        const costById = new Map(live.map((l) => [String(l._id), Number(l.cost) || 0]));
        const costAt = new Date();
        const ops = [];
        for (const i of inventoryItems) {
          if (i.quantity <= 0) continue;
          const newCost = Math.round((i.amount / i.quantity) * 100) / 100;
          // Compare against the RUNNING cost, not a snapshot taken before the loop — two
          // lines for the same ingredient in one expense (e.g. two deliveries priced
          // differently) must each be judged against what the previous line just set,
          // so the ingredient ends on the LAST line's price (last-price-wins,
          // models/v2/Ingredient.js) and every real change gets its own history row.
          if (Math.abs((costById.get(i.ingredientId) ?? 0) - newCost) < COST_EPSILON) continue;
          costById.set(i.ingredientId, newCost);
          ops.push({
            updateOne: {
              filter: { _id: i.ingredientId, restaurantId },
              update: {
                $set: { cost: newCost },
                $push: { costHistory: { $each: [{ cost: newCost, at: costAt, source: 'add_stock', performedBy: actor.id }], $slice: -COST_HISTORY_LIMIT } },
              },
            },
          });
        }
        if (ops.length) await IngredientV2.bulkWrite(ops);
      } else {
        await Ingredient.bulkWrite(inventoryItems.filter((i) => i.quantity > 0).map((i) => ({
          updateOne: { filter: { _id: i.ingredientId, restaurantId }, update: { $set: { costPerUnit: Math.round((i.amount / i.quantity) * 100) / 100 } } },
        })));
      }
    } catch (stockErr) {
      console.error('[createExpense] stock add failed (expense already saved):', stockErr.message);
    }
  }

  return created;
}
