import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Expense from '../../models/Expense.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { totalOf } from './purchasing.controller.js';

const COST_HISTORY_LIMIT = 50;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (res, error) => res.status(400).json({ error });
const STALE = 'This order changed — reopen it';

/**
 * POST /purchasing/orders/:poId/receive — Part B spec §4.4.
 *
 * Order of operations, and why:
 *  1. Validate everything: numbers, lines, and that every ingredient is still
 *     live. Nothing has been written yet, so a refusal costs nothing.
 *  2. Claim the receipt by bumping receiveSeq, conditional on the value the
 *     client read and on an open status. Two taps, two tabs, or a stale sheet:
 *     exactly one wins, and the rest get 409 before touching stock (D6).
 *  3. Move stock: one applyStockChange call for all lines.
 *  4. Record the receipt on the PO (receivedQty += arrived).
 *  5. Record price changes in costHistory. Ledger before cost, as in addStock:
 *     a stale price is recoverable, and stock missing its row is not.
 *  6. Book a cash expense if asked.
 * If step 3 throws after step 2, the sequence has advanced and nothing moved.
 * The client refetches and retries with the new seq. Nothing is double-counted.
 */
export async function receiveOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.poId))) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOne({ _id: req.params.poId, restaurantId }).lean();
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (!['draft', 'sent', 'partial'].includes(po.status)) return res.status(409).json({ error: STALE });

    const seq = Number(req.body?.receiveSeq);
    if (!Number.isInteger(seq)) return bad(res, 'Reopen the order and try again');

    // 1. Validate.
    const input = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const lineById = new Map(po.lines.map((l) => [String(l._id), l]));
    const receipt = [];
    const seen = new Set();
    for (const r of input) {
      const line = lineById.get(String(r?.lineId));
      if (!line) return bad(res, 'An item on this receipt is not on the order');
      if (seen.has(String(r.lineId))) return bad(res, 'An item appears twice on this receipt');
      seen.add(String(r.lineId));
      const arrived = Number(r.arrived ?? 0);
      const damaged = Number(r.damaged ?? 0);
      if (!Number.isFinite(arrived) || arrived < 0) return bad(res, `Enter how much ${line.name} arrived`);
      if (!Number.isFinite(damaged) || damaged < 0) return bad(res, `Enter how much ${line.name} was damaged`);
      let unitCost = null;
      if (r.unitCost !== undefined && r.unitCost !== null && r.unitCost !== '') {
        unitCost = Number(r.unitCost);
        if (!Number.isFinite(unitCost) || unitCost < 0) return bad(res, `Price for ${line.name} cannot be negative`);
      }
      if (arrived === 0 && damaged === 0) continue;
      receipt.push({ line, arrived: round3(arrived), damaged: round3(damaged), unitCost });
    }
    if (receipt.length === 0) return bad(res, 'Nothing to receive. Enter what arrived.');

    const ids = receipt.filter((r) => r.arrived > 0).map((r) => r.line.ingredientId);
    const live = await Ingredient.find({ _id: { $in: ids }, restaurantId, isActive: true }).select('_id cost').lean();
    const liveById = new Map(live.map((i) => [String(i._id), i]));
    const gone = receipt.find((r) => r.arrived > 0 && !liveById.has(String(r.line.ingredientId)));
    if (gone) return bad(res, `${gone.line.name} has been deleted. Remove it from the order, or restore it, then receive.`);

    // 2. Claim.
    const claimed = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId, receiveSeq: seq, status: { $in: ['draft', 'sent', 'partial'] } },
      { $inc: { receiveSeq: 1 } },
      { new: true },
    );
    if (!claimed) return res.status(409).json({ error: STALE });

    // 3. Stock.
    const changes = receipt.filter((r) => r.arrived > 0).map((r) => ({ ingredientId: r.line.ingredientId, delta: r.arrived }));
    if (changes.length) {
      await applyStockChange(restaurantId, changes, {
        type: 'purchase',
        referenceType: 'purchase_order',
        referenceId: po._id,
        performedBy: req.user?.id,
        note: `Received on ${po.poNumber}`,
      });
    }

    // 4. The PO. Built from the claimed doc, so it reflects the receipt that won.
    const byLine = new Map(receipt.map((r) => [String(r.line._id), r]));
    const lines = claimed.lines.map((l) => {
      const r = byLine.get(String(l._id));
      if (!r) return l.toObject();
      return {
        ...l.toObject(),
        receivedQty: round3((l.receivedQty || 0) + r.arrived),
        damagedQty: round3((l.damagedQty || 0) + r.damaged),
        unitCost: r.unitCost ?? l.unitCost,
      };
    });
    const done = lines.every((l) => (l.receivedQty || 0) >= (l.orderedQty || 0));
    let updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId },
      { $set: { lines, status: done ? 'received' : 'partial', receivedAt: new Date(), totalAmount: totalOf(lines) } },
      { new: true },
    );

    // 5. Price. Only for lines where something arrived and the price moved.
    for (const r of receipt) {
      if (r.arrived <= 0 || r.unitCost === null) continue;
      const ing = liveById.get(String(r.line.ingredientId));
      if ((Number(ing?.cost) || 0) === r.unitCost) continue;
      await Ingredient.updateOne(
        { _id: r.line.ingredientId, restaurantId },
        {
          $set: { cost: r.unitCost },
          $push: { costHistory: { $each: [{ cost: r.unitCost, at: new Date(), source: 'purchase_order', performedBy: req.user?.id }], $slice: -COST_HISTORY_LIMIT } },
        },
      );
    }

    // 6. Cash. Mirrors legacy receivePurchaseOrder (inventory.controller.js). No inventoryItems:
    //    the PO already moved the stock, and an expense with inventoryItems would move it again.
    if (req.body?.paymentMode === 'cash' && updated.paymentStatus !== 'paid' && Number(updated.totalAmount) > 0) {
      const now = new Date();
      const name = req.user?.name || req.user?.email || '';
      const catId = mongoose.Types.ObjectId.isValid(String(req.body.expenseCategoryId || '')) ? req.body.expenseCategoryId : null;
      const exp = await Expense.create({
        restaurantId, type: 'expense', amount: Math.round(Number(updated.totalAmount) * 100) / 100,
        occurredAt: now, category: catId, paymentMode: 'cash', paidTo: '',
        supplierId: updated.supplierId || null, poId: updated._id,
        spentBy: { staffId: null, name },
        recordedBy: { userId: req.user?.id || null, name, role: req.user?.role || '' },
        approval: { status: 'approved', by: req.user?.id || null, byName: name, at: now, note: '' },
        notes: `Cash payment for ${updated.poNumber}`,
      });
      updated = await PurchaseOrderV2.findOneAndUpdate(
        { _id: po._id, restaurantId },
        { $set: { paymentStatus: 'paid', paidExpenseId: exp._id } },
        { new: true },
      );
    }

    res.json(updated);
  } catch (err) { next(err); }
}
