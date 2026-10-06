import mongoose from 'mongoose';
import crypto from 'crypto';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import Restaurant from '../models/Restaurant.js';
import Supplier from '../models/Supplier.js';
import Ingredient from '../models/Ingredient.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { updateIngredientStock } from '../services/stockMutator.service.js';
import { applyStockChange } from '../services/v2/stockLedger.service.js';
import { markAutoSatisfied } from '../services/opsAutoSatisfy.service.js';
import { putPublicObject } from '../services/storage.service.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';
import { COST_HISTORY_LIMIT, COST_EPSILON } from './v2/purchaseReceive.controller.js';
import { isSupplierCredit } from '../services/supplierCredit/flag.js';
import { releaseBill, trimBill, refreshStatuses, applyOutletAdvances } from '../services/supplierCredit/supplierCredit.service.js';

const VALID_TYPES = ['expense', 'withdrawal', 'deposit'];
const VALID_MODES = ['cash', 'upi', 'card', 'bank', 'credit'];
const VALID_APPROVAL_STATUSES = ['approved', 'pending', 'rejected'];

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * Resolve every stock-purchase item's ingredientId to a v2 ingredient this
 * restaurant owns, BEFORE any void write lands. Handles the pre-cutover
 * expense: it was created while the outlet was legacy, so its inventoryItems
 * carry a LEGACY Ingredient id that was never a v2 id. That id's migration
 * twin — `IngredientV2` with `{ legacyId, legacySource: 'ingredient' }` —
 * was seeded with an opening balance that already includes this purchase, so
 * reversing on the twin is correct.
 *
 * Returns `{ ok: true, resolved }` (a Map of original id string -> v2 id
 * string) when every item resolves, or `{ ok: false, item }` naming the
 * first item that resolves to neither a v2 id nor a twin — the caller must
 * refuse the whole void rather than reverse some lines and not others.
 */
async function resolveV2IngredientIds(restaurantId, items) {
  const ids = [...new Set(items.map((i) => String(i.ingredientId)))];
  const owned = await IngredientV2.find({ _id: { $in: ids }, restaurantId }).select('_id').lean();
  const resolved = new Map(owned.map((o) => [String(o._id), String(o._id)]));
  const remaining = ids.filter((id) => !resolved.has(id));
  if (remaining.length) {
    const twins = await IngredientV2.find({ restaurantId, legacyId: { $in: remaining }, legacySource: 'ingredient' })
      .select('_id legacyId').lean();
    for (const t of twins) resolved.set(String(t.legacyId), String(t._id));
  }
  const missing = items.find((i) => !resolved.has(String(i.ingredientId)));
  if (missing) return { ok: false, item: missing };
  return { ok: true, resolved };
}

/** Safely coerce a value to ObjectId or null (avoids Mongoose cast errors for test-injected string ids). */
function toObjectIdOrNull(val) {
  if (!val) return null;
  return mongoose.Types.ObjectId.isValid(String(val)) ? new mongoose.Types.ObjectId(String(val)) : null;
}

/** Keep supplier payments honest after a credit bill changes. Best-effort logged, never throws. */
async function settleCreditAfterChange(before, after) {
  try {
    const wasCredit = before?.type === 'expense' && before?.paymentMode === 'credit';
    const isCredit = after && !after.voided?.isVoided && after.approval?.status !== 'rejected'
      && after.type === 'expense' && after.paymentMode === 'credit';
    if (wasCredit && !isCredit) {
      await releaseBill(String(before._id));
      if (after && after.paymentMode !== 'credit') await Expense.updateOne({ _id: before._id }, { $unset: { credit: '' } });
      return;
    }
    if (!wasCredit && isCredit) {
      await Expense.updateOne({ _id: after._id }, { $set: { credit: { paidAmount: 0, status: 'unpaid' } } });
      return;
    }
    if (wasCredit && isCredit && String(before.supplierId || '') !== String(after.supplierId || '')) {
      // Moved to another supplier: what the old supplier's payments put on it goes
      // back to them as advance; it starts afresh as the new supplier's bill.
      await releaseBill(String(after._id));
      return;
    }
    if (wasCredit && isCredit && Number(after.amount) !== Number(before.amount)) {
      if (Number(after.amount) < Number(before.credit?.paidAmount || 0)) await trimBill(String(after._id), Number(after.amount));
      else await refreshStatuses([String(after._id)]);
    }
  } catch (err) {
    console.error('[supplierCredit] settle after bill change failed:', err.message);
  }
}

export async function createExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const b = req.body || {};

    const type = String(b.type || '');
    if (!VALID_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid type' });

    // Optional stock-purchase lines: each is also added to inventory. Amount = sum of lines.
    let inventoryItems = null;
    let onV2 = false;
    if (Array.isArray(b.inventoryItems) && b.inventoryItems.length) {
      onV2 = await isInventoryV2(restaurantId);
      if (type !== 'expense') return res.status(400).json({ error: 'Stock purchases must be type "expense"' });
      const cleaned = [];
      for (const it of b.inventoryItems) {
        const q = Number(it.quantity), amt = Number(it.amount);
        if (!it.ingredientId || !mongoose.Types.ObjectId.isValid(String(it.ingredientId)))
          return res.status(400).json({ error: 'Each stock line needs a valid ingredient' });
        if (!Number.isFinite(q) || q <= 0) return res.status(400).json({ error: 'Each stock line needs a quantity greater than 0' });
        if (!Number.isFinite(amt) || amt < 0) return res.status(400).json({ error: 'Each stock line needs a valid amount' });
        cleaned.push({ ingredientId: String(it.ingredientId), quantity: q, amount: amt });
      }
      const uniqIds = [...new Set(cleaned.map((c) => c.ingredientId))];
      const IngModel = onV2 ? IngredientV2 : Ingredient;
      const ings = await IngModel.find({ _id: { $in: uniqIds }, restaurantId, ...(onV2 ? { isActive: true } : {}) }).select('name unit').lean();
      if (ings.length !== uniqIds.length) return res.status(400).json({ error: 'One or more ingredients not found' });
      const ingMap = new Map(ings.map((i) => [String(i._id), i]));
      inventoryItems = cleaned.map((c) => ({
        ingredientId: c.ingredientId, name: ingMap.get(c.ingredientId)?.name || '',
        unit: ingMap.get(c.ingredientId)?.unit || '', quantity: c.quantity, amount: c.amount,
      }));
    }

    const amount = inventoryItems
      ? Math.round(inventoryItems.reduce((s, i) => s + i.amount, 0) * 100) / 100
      : Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be greater than 0' });
    if (amount > 10_000_000) return res.status(400).json({ error: 'amount exceeds the maximum of 10000000' });

    const paymentMode = String(b.paymentMode || '');
    if (!VALID_MODES.includes(paymentMode)) return res.status(400).json({ error: 'Invalid paymentMode' });

    if ((type === 'expense' || type === 'withdrawal') && !b.category) {
      return res.status(400).json({ error: 'category is required for an expense or withdrawal' });
    }

    if (b.category && !mongoose.Types.ObjectId.isValid(String(b.category))) {
      return res.status(400).json({ error: 'Invalid category id' });
    }
    if (b.supplierId && !mongoose.Types.ObjectId.isValid(String(b.supplierId))) {
      return res.status(400).json({ error: 'Invalid supplierId' });
    }
    if (b.spentBy?.staffId && !mongoose.Types.ObjectId.isValid(String(b.spentBy.staffId))) {
      return res.status(400).json({ error: 'Invalid spentBy.staffId' });
    }

    // Supplier credit (flags.supplierCredit): a credit purchase must name its supplier
    // (dues belong to someone), and any non-owner credit entry waits for approval.
    const isCreditBill = type === 'expense' && paymentMode === 'credit';
    const creditOn = isCreditBill ? await isSupplierCredit(restaurantId) : false;
    if (creditOn && !b.supplierId) {
      return res.status(400).json({ error: 'Pick the supplier for a credit purchase' });
    }
    // The dues belong to that supplier — it must be one of THIS outlet's.
    if (creditOn && !(await Supplier.exists({ _id: b.supplierId, restaurantId }))) {
      return res.status(400).json({ error: "That supplier is not one of this outlet's suppliers" });
    }

    let occurredAt = new Date();
    if (b.occurredAt) {
      occurredAt = new Date(b.occurredAt);
      if (Number.isNaN(occurredAt.getTime())) return res.status(400).json({ error: 'Invalid occurredAt date' });
    }

    const recorderName = req.user?.name || req.user?.email || '';
    const now = new Date();

    // M2: owner-entered = auto-approved; a non-owner entry >= the restaurant threshold needs approval.
    // Supplier credit: a non-owner CREDIT entry needs approval at any amount.
    const role = req.user?.role || '';
    let approval = { status: 'approved', by: toObjectIdOrNull(req.user?.id), byName: recorderName, at: now, note: '' };
    if (role !== 'owner') {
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
      recordedBy: { userId: toObjectIdOrNull(req.user?.id), name: recorderName, role: req.user?.role || '' },
      approval,
      notes: b.notes || '',
      receiptUrl: b.receiptUrl || '',
      ...(inventoryItems ? { inventoryItems } : {}),
      ...(creditOn ? { credit: { paidAmount: 0, status: 'unpaid' } } : {}),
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
            { type: 'purchase', referenceType: 'expense', referenceId: created._id, performedBy: req.user?.id, note: `Stock purchase (expense ${created._id})` },
          );
        } else {
          await updateIngredientStock(
            restaurantId,
            inventoryItems.map((i) => ({ ingredientId: i.ingredientId, delta: i.quantity })),
            { source: 'purchase_order', referenceType: 'expense', referenceId: created._id, performedBy: req.user?.id, note: `Stock purchase (expense ${created._id})` },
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
                  $push: { costHistory: { $each: [{ cost: newCost, at: costAt, source: 'add_stock', performedBy: req.user?.id }], $slice: -COST_HISTORY_LIMIT } },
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

    // .toObject() so a caller reading the response (over real HTTP, res.json() would
    // already call this through Document#toJSON) gets a plain object, not the live
    // Mongoose (sub)document — matters for `credit`, a single-nested subdoc whose own
    // enumerable keys otherwise leak Mongoose internals. Guarded: some unit tests mock
    // `Expense.create` to resolve a plain object with no `.toObject`.
    res.status(201).json(typeof created.toObject === 'function' ? created.toObject() : created);
  } catch (err) { next(err); }
}

export async function getExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const exp = await Expense.findOne({ _id: req.params.id, restaurantId }).populate('category', 'name kind').lean();
    if (!exp) return res.status(404).json({ error: 'Expense not found' });
    res.json(exp);
  } catch (err) { next(err); }
}

export async function listExpenses(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    const match = { restaurantId: new mongoose.Types.ObjectId(restaurantId) };

    if (q.type && VALID_TYPES.includes(q.type)) match.type = q.type;
    if (q.paymentMode && VALID_MODES.includes(q.paymentMode)) match.paymentMode = q.paymentMode;
    if (q.category) {
      if (!mongoose.Types.ObjectId.isValid(String(q.category))) return res.status(400).json({ error: 'Invalid category id' });
      match.category = new mongoose.Types.ObjectId(String(q.category));
    }
    if (q.spentBy) {
      if (!mongoose.Types.ObjectId.isValid(String(q.spentBy))) return res.status(400).json({ error: 'Invalid spentBy id' });
      match['spentBy.staffId'] = new mongoose.Types.ObjectId(String(q.spentBy));
    }
    if (q.approvalStatus && VALID_APPROVAL_STATUSES.includes(String(q.approvalStatus))) match['approval.status'] = String(q.approvalStatus);
    if (q.includeVoided !== 'true') match['voided.isVoided'] = { $ne: true };

    if (q.from || q.to) {
      match.occurredAt = {};
      if (q.from) {
        const d = new Date(`${String(q.from)}T00:00:00.000Z`);
        if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Invalid from date' });
        match.occurredAt.$gte = d;
      }
      if (q.to) {
        const d = new Date(`${String(q.to)}T00:00:00.000Z`);
        if (Number.isNaN(d.getTime())) return res.status(400).json({ error: 'Invalid to date' });
        match.occurredAt.$lt = new Date(d.getTime() + 24 * 60 * 60 * 1000);
      }
    }

    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      Expense.find(match).sort({ occurredAt: -1, createdAt: -1 }).skip(skip).limit(limit)
        .populate('category', 'name kind').lean(),
      Expense.countDocuments(match),
    ]);

    res.json({ expenses: rows, total, page, pages: Math.ceil(total / limit) });
  } catch (err) { next(err); }
}

export async function voidExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const reason = String(req.body?.reason || '').trim();

    // A stock-purchase expense's void reverses the stock it added below. Read
    // the outlet's inventory version BEFORE the void write lands, so the same
    // flag value drives both "did this expense carry stock" and "which ledger
    // reverses it" — never re-checked mid-request.
    const target = await Expense.findOne(
      { _id: req.params.id, restaurantId, 'voided.isVoided': { $ne: true } },
      { inventoryItems: 1, type: 1, paymentMode: 1, credit: 1 },
    ).lean();
    if (!target) return res.status(404).json({ error: 'Expense not found or already voided' });
    const onV2 = await isInventoryV2(restaurantId);

    // Resolve every stock line to a v2 ingredient id BEFORE the void write
    // lands — same place `onV2` itself is read, for the same reason: nothing
    // about this decision may be made after the expense is already marked
    // voided. An item that resolves to neither a v2 id nor its migration
    // twin refuses the whole void (409), not a partial one.
    const targetItems = Array.isArray(target.inventoryItems) ? target.inventoryItems : [];
    let v2IdByOriginal = null;
    if (onV2 && targetItems.length) {
      const resolution = await resolveV2IngredientIds(restaurantId, targetItems);
      if (!resolution.ok) {
        const label = resolution.item.name || String(resolution.item.ingredientId);
        return res.status(409).json({
          error: `${label} is not in the new inventory, so its stock cannot be reversed. Fix the stock with Count it on All stock, then void.`,
        });
      }
      v2IdByOriginal = resolution.resolved;
    }

    const updated = await Expense.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'voided.isVoided': { $ne: true } },
      { $set: { voided: { isVoided: true, by: toObjectIdOrNull(req.user?.id), byName: req.user?.name || req.user?.email || '', at: new Date(), reason } } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Expense not found or already voided' });

    // Stock purchase → reverse the stock it added (the atomic guard above means this runs once).
    const invItems = Array.isArray(updated.inventoryItems) ? updated.inventoryItems : [];
    if (invItems.length) {
      try {
        if (onV2) {
          const resolvedRows = invItems.map((i) => ({
            ingredientId: v2IdByOriginal.get(String(i.ingredientId)),
            delta: -Math.abs(Number(i.quantity) || 0),
            unitCost: Number(i.quantity) > 0 ? Number(i.amount) / Number(i.quantity) : undefined,
          }));
          const expectedCount = new Set(resolvedRows.map((r) => r.ingredientId)).size;
          const result = await applyStockChange(
            restaurantId,
            resolvedRows,
            // D7: a negative PURCHASE, so the Purchased column nets to what was really bought.
            { type: 'purchase', referenceType: 'expense_void', referenceId: updated._id, performedBy: req.user?.id, note: `Reversed stock purchase (expense ${updated._id})` },
          );
          // Defence in depth: resolveV2IngredientIds already proved every id is
          // owned, so this should always match. The void write has already
          // committed by this point (same as the catch below), so a mismatch is
          // logged, not thrown — there is no undoing the void from here.
          if (result.applied !== expectedCount) {
            console.error(`[voidExpense] stock reversal incomplete (expense voided): expected ${expectedCount} ingredient(s) applied for expense ${updated._id}, got ${result.applied}`);
          }
        } else {
          await updateIngredientStock(
            restaurantId,
            invItems.filter((i) => Number(i.quantity) > 0).map((i) => ({ ingredientId: i.ingredientId, delta: -Number(i.quantity) })),
            { source: 'manual', referenceType: 'expense_void', referenceId: updated._id, performedBy: req.user?.id, note: `Reversed stock purchase (expense ${updated._id})` },
          );
        }
      } catch (stockErr) {
        console.error('[voidExpense] stock reversal failed (expense voided):', stockErr.message);
      }
    }
    await settleCreditAfterChange(target, updated);
    res.json(updated);
  } catch (err) { next(err); }
}

/**
 * PATCH /:restaurantId/expenses/:id — fix a mistaken entry in place (wrong
 * date/amount/mode/vendor/note) instead of void + re-enter. Owner/manager only
 * (route-gated). Records every change in editHistory.
 *
 * Amount is locked on stock-purchase (inventoryItems) and PO-linked expenses:
 * their amount is derived from stock lines / the PO, and inventory already moved.
 */
export async function editExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const b = req.body || {};

    const expense = await Expense.findOne({ _id: req.params.id, restaurantId });
    if (!expense) return res.status(404).json({ error: 'Expense not found' });
    if (expense.voided?.isVoided) return res.status(409).json({ error: 'Cannot edit a voided entry — record a new one instead' });

    const changes = [];
    const set = {};

    if (b.amount != null) {
      if (Array.isArray(expense.inventoryItems) && expense.inventoryItems.length) {
        return res.status(400).json({ error: 'Amount of a stock purchase comes from its stock lines — void and re-enter to change it' });
      }
      if (expense.poId) {
        return res.status(400).json({ error: 'Amount of a purchase order payment comes from the PO — void and re-enter to change it' });
      }
      const amount = Number(b.amount);
      if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be greater than 0' });
      if (amount > 10_000_000) return res.status(400).json({ error: 'amount exceeds the maximum of 10000000' });
      if (amount !== expense.amount) {
        changes.push({ field: 'amount', from: String(expense.amount), to: String(amount) });
        set.amount = amount;
      }
    }

    if (b.occurredAt != null) {
      const occurredAt = new Date(b.occurredAt);
      if (Number.isNaN(occurredAt.getTime())) return res.status(400).json({ error: 'Invalid occurredAt date' });
      if (occurredAt.getTime() !== new Date(expense.occurredAt).getTime()) {
        changes.push({ field: 'occurredAt', from: new Date(expense.occurredAt).toISOString(), to: occurredAt.toISOString() });
        set.occurredAt = occurredAt;
      }
    }

    if (b.paymentMode != null) {
      const paymentMode = String(b.paymentMode);
      if (!VALID_MODES.includes(paymentMode)) return res.status(400).json({ error: 'Invalid paymentMode' });
      if (paymentMode !== expense.paymentMode) {
        changes.push({ field: 'paymentMode', from: expense.paymentMode, to: paymentMode });
        set.paymentMode = paymentMode;
      }
    }

    if (b.supplierId != null && b.supplierId !== '') {
      if (!mongoose.Types.ObjectId.isValid(String(b.supplierId))) return res.status(400).json({ error: 'Invalid supplierId' });
      if (String(b.supplierId) !== String(expense.supplierId || '')) {
        if (!(await Supplier.exists({ _id: b.supplierId, restaurantId }))) return res.status(400).json({ error: 'That supplier is not one of this outlet\'s suppliers' });
        changes.push({ field: 'supplierId', from: String(expense.supplierId || ''), to: String(b.supplierId) });
        set.supplierId = new mongoose.Types.ObjectId(String(b.supplierId));
      }
    }

    // Supplier credit: editing an entry INTO credit is the same as recording a
    // credit purchase — it must name its supplier, and a non-owner's goes back to
    // pending (otherwise edit-to-credit would skip the approval a new one needs).
    const becomesCredit = expense.type === 'expense' && expense.paymentMode !== 'credit' && set.paymentMode === 'credit';
    const creditOn = (becomesCredit || (expense.paymentMode === 'credit' && set.supplierId)) ? await isSupplierCredit(restaurantId) : false;
    if (becomesCredit && creditOn) {
      if (!(set.supplierId || expense.supplierId)) return res.status(400).json({ error: 'Pick the supplier for a credit purchase' });
      if ((req.user?.role || '') !== 'owner' && expense.approval?.status !== 'pending') {
        changes.push({ field: 'approval', from: expense.approval?.status || '', to: 'pending' });
        set.approval = { status: 'pending', by: null, byName: '', at: null, note: '' };
      }
    }

    for (const field of ['paidTo', 'notes', 'subCategory']) {
      if (b[field] != null && String(b[field]) !== (expense[field] || '')) {
        changes.push({ field, from: expense[field] || '', to: String(b[field]) });
        set[field] = String(b[field]);
      }
    }

    if (b.category != null) {
      if (!mongoose.Types.ObjectId.isValid(String(b.category))) return res.status(400).json({ error: 'Invalid category id' });
      if (String(b.category) !== String(expense.category || '')) {
        changes.push({ field: 'category', from: String(expense.category || ''), to: String(b.category) });
        set.category = b.category;
      }
    }

    if (!changes.length) return res.status(400).json({ error: 'Nothing to change' });

    const updated = await Expense.findOneAndUpdate(
      { _id: expense._id, restaurantId, 'voided.isVoided': { $ne: true } },
      {
        $set: set,
        $push: {
          editHistory: {
            at: new Date(),
            by: toObjectIdOrNull(req.user?.id),
            byName: req.user?.name || req.user?.email || '',
            changes,
          },
        },
      },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Expense not found or already voided' });
    await settleCreditAfterChange(expense.toObject(), updated);
    let out = updated;
    // A bill that just became a payable credit bill (or moved to another supplier)
    // soaks up that supplier's open advance, same as a newly recorded one.
    if (creditOn && updated.paymentMode === 'credit' && updated.type === 'expense' && updated.supplierId
      && updated.approval?.status === 'approved' && (becomesCredit || set.supplierId)) {
      const moved = await applyOutletAdvances({ restaurantId, supplierId: String(updated.supplierId) });
      if (moved > 0) out = (await Expense.findById(updated._id).lean()) || updated;
    }
    res.json(out);
  } catch (err) { next(err); }
}

export async function expensesSummary(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    const match = {
      restaurantId: new mongoose.Types.ObjectId(restaurantId),
      'voided.isVoided': { $ne: true },
      'approval.status': 'approved',
    };

    // Load the restaurant for timezone + businessDayStart only when needed.
    let restaurant = null;
    if (q.from || q.to) {
      restaurant = await Restaurant.findById(restaurantId)
        .select('settings.timezone settings.businessDayStart')
        .lean();
    }

    if (q.from || q.to) {
      const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
      const offset = businessDayOffsetMinutes(restaurant);

      // Validate dates before constructing the range.
      if (q.from) {
        const probe = new Date(`${String(q.from)}T00:00:00.000Z`);
        if (Number.isNaN(probe.getTime())) return res.status(400).json({ error: 'Invalid from date' });
      }
      if (q.to) {
        const probe = new Date(`${String(q.to)}T00:00:00.000Z`);
        if (Number.isNaN(probe.getTime())) return res.status(400).json({ error: 'Invalid to date' });
      }

      const from = q.from || q.to;
      const to = q.to || q.from;

      const lo = dateRangeInTZ(String(from), tz, undefined, offset).start;
      const hi = dateRangeInTZ(String(to), tz, undefined, offset).end;
      match.occurredAt = { $gte: lo, $lt: hi };
    }
    if (q.type && VALID_TYPES.includes(q.type)) match.type = q.type;

    const [agg] = await Expense.aggregate([
      { $match: match },
      {
        $facet: {
          byType: [{ $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } }],
          byMode: [{ $group: { _id: '$paymentMode', total: { $sum: '$amount' }, count: { $sum: 1 } } }],
          byCategory: [
            { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
            { $lookup: { from: 'expensecategories', localField: '_id', foreignField: '_id', as: 'c' } },
            { $addFields: { name: { $ifNull: [{ $arrayElemAt: ['$c.name', 0] }, 'Uncategorised'] } } },
            { $project: { c: 0 } },
            { $sort: { total: -1 } },
          ],
          bySpentBy: [
            { $group: { _id: { staffId: '$spentBy.staffId', name: '$spentBy.name' }, total: { $sum: '$amount' }, count: { $sum: 1 } } },
            { $sort: { total: -1 } },
          ],
          grand: [{ $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }],
        },
      },
    ]);

    const toMap = (rows) => Object.fromEntries((rows || []).map((r) => [r._id || 'unknown', { total: r.total || 0, count: r.count || 0 }]));
    const grand = agg?.grand?.[0] || {};
    res.json({
      total: grand.total || 0,
      count: grand.count || 0,
      byType: toMap(agg?.byType),
      byMode: toMap(agg?.byMode),
      byCategory: (agg?.byCategory || []).map((r) => ({ categoryId: r._id ? String(r._id) : null, name: r.name, total: r.total || 0, count: r.count || 0 })),
      bySpentBy: (agg?.bySpentBy || []).map((r) => ({ staffId: r._id?.staffId ? String(r._id.staffId) : null, name: r._id?.name || 'Unknown', total: r.total || 0, count: r.count || 0 })),
    });
  } catch (err) { next(err); }
}

export async function listCategories(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rows = await ExpenseCategory.find({
      archived: { $ne: true },
      $or: [{ restaurantId: null }, { restaurantId }],
    }).sort({ kind: 1, name: 1 }).lean();
    res.json({ categories: rows });
  } catch (err) { next(err); }
}

export async function createCategory(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const name = String(req.body?.name || '').trim();
    const kind = String(req.body?.kind || '');
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!['expense', 'withdrawal'].includes(kind)) return res.status(400).json({ error: 'Invalid kind' });
    const clashesDefault = await ExpenseCategory.findOne({ restaurantId: null, archived: { $ne: true }, name });
    if (clashesDefault) return res.status(409).json({ error: 'A default category with that name already exists' });
    // Note: the unique index {restaurantId,name} is case-sensitive ('Rent' ≠ 'rent'); UI enforces canonical casing for M1.
    try {
      const created = await ExpenseCategory.create({ restaurantId, name, kind, isDefault: false, archived: false });
      res.status(201).json(created);
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'A category with that name already exists' });
      throw e;
    }
  } catch (err) { next(err); }
}

export async function archiveCategory(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    // Only a restaurant's own categories may be archived (global defaults are shared).
    const updated = await ExpenseCategory.findOneAndUpdate(
      { _id: req.params.id, restaurantId },
      { $set: { archived: true } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Category not found' });
    res.json(updated);
  } catch (err) { next(err); }
}

async function decide(req, res, next, status) {
  try {
    const restaurantId = assertAccess(req);
    // Owner decides anything; a manager decides CREDIT bills only, and only where
    // supplier credit is on — a flag-off outlet keeps the old owner-only rule.
    const role = req.user?.role || '';
    if (role !== 'owner') {
      const target = await Expense.findOne({ _id: req.params.id, restaurantId }).select('paymentMode type recordedBy').lean();
      const isCreditBill = target?.paymentMode === 'credit' && target?.type === 'expense';
      if (!(role === 'manager' && isCreditBill && await isSupplierCredit(restaurantId))) {
        return res.status(403).json({ error: 'Only the owner can decide this entry' });
      }
      // Four eyes: a manager never decides their own credit entry.
      if (target?.recordedBy?.userId && req.user?.id && String(target.recordedBy.userId) === String(req.user.id)) {
        return res.status(403).json({ error: "You can't approve your own entry" });
      }
    }
    const updated = await Expense.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'approval.status': 'pending', 'voided.isVoided': { $ne: true } },
      { $set: { approval: { status, by: toObjectIdOrNull(req.user?.id), byName: req.user?.name || req.user?.email || '', at: new Date(), note: String(req.body?.note || '').slice(0, 500) } } },
      { new: true, lean: true }
    );
    if (!updated) return res.status(404).json({ error: 'No pending expense found' });
    // Tick the ops checklist's expense task on the transition INTO approved.
    // createExpense only fires this signal for an expense already approved at
    // creation time (an owner entry, or a non-owner entry below threshold);
    // an above-threshold non-owner entry is created PENDING and skipped there
    // — this is the other half of that gate, firing once it actually clears
    // approval instead of never at all. Still type-gated (Minor 7, round 1):
    // a withdrawal/deposit can also sit pending here and must not tick it.
    if (status === 'approved' && updated.type === 'expense') {
      markAutoSatisfied(restaurantId, 'expense_recorded');
    }
    if (status === 'rejected') await settleCreditAfterChange({ ...updated, approval: { status: 'pending' } }, updated);
    let out = updated;
    if (status === 'approved' && updated.type === 'expense' && updated.paymentMode === 'credit' && updated.supplierId
      && await isSupplierCredit(restaurantId)) {
      // The bill just became payable — spend this supplier's open advance on it.
      const moved = await applyOutletAdvances({ restaurantId, supplierId: String(updated.supplierId) });
      if (moved > 0) out = (await Expense.findById(updated._id).lean()) || updated;
    }
    res.json(out);
  } catch (err) { next(err); }
}
export function approveExpense(req, res, next) { return decide(req, res, next, 'approved'); }
export function rejectExpense(req, res, next) { return decide(req, res, next, 'rejected'); }

export async function listPending(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    // A manager reaches this route only for supplier credit; with the flag off the
    // queue is owner-only, exactly as it was before the feature.
    if (req.user?.role !== 'owner' && !(await isSupplierCredit(restaurantId))) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const managerOnlyCredit = req.user?.role !== 'owner' ? { paymentMode: 'credit', type: 'expense' } : {};
    const rows = await Expense.find({ restaurantId, 'approval.status': 'pending', 'voided.isVoided': { $ne: true }, ...managerOnlyCredit })
      .sort({ occurredAt: -1 }).limit(500) // pending queues are small; cap defensively
      .populate('category', 'name kind').lean();
    res.json({ expenses: rows });
  } catch (err) { next(err); }
}

export async function getExpenseSettings(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rest = await Restaurant.findById(restaurantId).select('settings.expenses.approvalThreshold').lean();
    res.json({ approvalThreshold: rest?.settings?.expenses?.approvalThreshold ?? 2000 });
  } catch (err) { next(err); }
}

export async function updateExpenseSettings(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const t = Number(req.body?.approvalThreshold);
    if (!Number.isFinite(t) || t < 0 || t > 10_000_000) return res.status(400).json({ error: 'approvalThreshold must be between 0 and 10000000' });
    const result = await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'settings.expenses.approvalThreshold': t } });
    if (result.matchedCount === 0) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ approvalThreshold: t });
  } catch (err) { next(err); }
}

const ALLOWED_RECEIPT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export async function uploadReceipt(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const ext = ALLOWED_RECEIPT_TYPES[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: 'Unsupported file type' });
    const key = `expense-receipts/${restaurantId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    let url;
    try {
      url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
    } catch (e) {
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Receipt storage is not configured' });
      throw e;
    }
    res.status(201).json({ url });
  } catch (err) { next(err); }
}
