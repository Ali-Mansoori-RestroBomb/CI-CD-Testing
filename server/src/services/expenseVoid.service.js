import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { updateIngredientStock } from './stockMutator.service.js';
import { applyStockChange } from './v2/stockLedger.service.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { releaseBill, trimBill, refreshStatuses } from './supplierCredit/supplierCredit.service.js';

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
export async function settleCreditAfterChange(before, after) {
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

/** A void refusal — `{ status, message }`; callers map it to their own response. */
function refused(status, message) {
  const err = new Error(message);
  err.status = status;
  err.isExpenseVoidRefusal = true;
  return err;
}

/**
 * The one way an Expense is voided — the Expenses page (via voidExpense) and
 * server callers (utility-bill "Mark unpaid") share it: the atomic void, the
 * stock reversal of a stock purchase, and the supplier-credit release.
 *
 * `restaurantId` must already be resolved and access-checked by the caller.
 * `actor` is `{ id, name }`. Throws `{ status: 404 | 409, message,
 * isExpenseVoidRefusal }` on refusal. Returns the voided Expense (lean).
 */
export async function voidExpenseRecord(restaurantId, expenseId, actor = {}, reason = '') {
  // A stock-purchase expense's void reverses the stock it added below. Read
  // the outlet's inventory version BEFORE the void write lands, so the same
  // flag value drives both "did this expense carry stock" and "which ledger
  // reverses it" — never re-checked mid-request.
  const target = await Expense.findOne(
    { _id: expenseId, restaurantId, 'voided.isVoided': { $ne: true } },
    { inventoryItems: 1, type: 1, paymentMode: 1, credit: 1 },
  ).lean();
  if (!target) throw refused(404, 'Expense not found or already voided');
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
      throw refused(409, `${label} is not in the new inventory, so its stock cannot be reversed. Fix the stock with Count it on All stock, then void.`);
    }
    v2IdByOriginal = resolution.resolved;
  }

  const updated = await Expense.findOneAndUpdate(
    { _id: expenseId, restaurantId, 'voided.isVoided': { $ne: true } },
    { $set: { voided: { isVoided: true, by: toObjectIdOrNull(actor.id), byName: actor.name || '', at: new Date(), reason } } },
    { new: true }
  ).lean();
  if (!updated) throw refused(404, 'Expense not found or already voided');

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
          { type: 'purchase', referenceType: 'expense_void', referenceId: updated._id, performedBy: actor.id, note: `Reversed stock purchase (expense ${updated._id})` },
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
          { source: 'manual', referenceType: 'expense_void', referenceId: updated._id, performedBy: actor.id, note: `Reversed stock purchase (expense ${updated._id})` },
        );
      }
    } catch (stockErr) {
      console.error('[voidExpense] stock reversal failed (expense voided):', stockErr.message);
    }
  }
  await settleCreditAfterChange(target, updated);
  return updated;
}
