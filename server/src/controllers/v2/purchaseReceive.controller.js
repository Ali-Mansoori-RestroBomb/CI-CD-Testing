import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Expense from '../../models/Expense.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import Restaurant from '../../models/Restaurant.js';
import { applyStockChange as defaultApplyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { totalOf } from './purchasing.controller.js';
import { COST_HISTORY_LIMIT, COST_EPSILON } from '../../services/v2/costHistory.js';
import { createReceiptBill } from '../../services/v2/poBills.js';
export { COST_HISTORY_LIMIT, COST_EPSILON };

const OPEN_STATUSES = ['draft', 'sent', 'partial'];
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (res, error) => res.status(400).json({ error });
const STALE = 'This order changed — reopen it';

// Test seam: force a ledger failure without mocking the whole ledger module,
// to prove the compensation path in step 4 below.
let stockApplier = defaultApplyStockChange;
export function __setStockApplier(fn) { stockApplier = fn || defaultApplyStockChange; }

// Test seam: run code after the initial read/validate but before the claim,
// to prove the claim's optimistic-concurrency guard actually catches a
// concurrent edit.
let preClaimHook = null;
export function __setPreClaimHook(fn) { preClaimHook = fn || null; }

/**
 * POST /purchasing/orders/:poId/receive — Part B spec §4.4.
 *
 * Order of operations, and why:
 *  1. Validate everything: numbers, lines, and that every ingredient that is
 *     actually receiving stock is still active. Nothing has been written
 *     yet, so a refusal here costs nothing and never touches receiveSeq.
 *  2. Compute the PO's next state (lines, status, totalAmount, receivedAt)
 *     from the pre-read `po` — before any write happens. This is what lets
 *     the claim be a single atomic write instead of read-claim-then-write-
 *     back: a gap between those two steps is exactly what let one receipt's
 *     write-back clobber a second receipt's receivedQty, or undo a cancel
 *     that landed in between.
 *  3. Claim AND record in one findOneAndUpdate, filtered on receiveSeq and an
 *     open status. receiveSeq catches a second receive AND a draft edit
 *     landing between this handler's read and its claim — updateOrder, the
 *     only other writer of `lines`, bumps it too. A cancel is caught by the
 *     status filter. The filter deliberately does not match on `lines`
 *     itself: a stored line missing a defaulted field, or with its keys in a
 *     different order, never equals the cast filter, and the PO could then
 *     never be received at all. `updatedAt` was rejected as a guard earlier:
 *     millisecond resolution lets back-to-back writes collide. A miss is 409
 *     before anything moves (D6).
 *  4. Move stock: one applyStockChange call for all lines. The claim has
 *     already committed by this point (receiveSeq bumped, lines/status
 *     written), so if this throws we compensate: restore the pre-read
 *     lines/status/totalAmount/receivedAt, filtered on the now-claimed
 *     receiveSeq (seq + 1) so the compensation itself cannot land on a
 *     receipt that has since moved on. receiveSeq is deliberately left
 *     bumped — the client refetches and retries with the new seq, and
 *     nothing is double-counted either way. If the compensation itself
 *     fails, it is logged and the ORIGINAL error still reaches `next`: a
 *     lost compensation is a data problem for an operator to chase, not a
 *     reason to hide the real failure from the caller.
 *  5. Record price changes in costHistory. Ledger before cost, as in
 *     addStock: a stale price is recoverable, and stock missing its row is
 *     not.
 *  6. Book a cash expense for what THIS receipt brought in, if asked. Every
 *     cash receipt on a PO books its own expense — a PO can arrive, and be
 *     paid for, in more than one cash drop.
 */
export async function receiveOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.poId))) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOne({ _id: req.params.poId, restaurantId }).lean();
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (!OPEN_STATUSES.includes(po.status)) return res.status(409).json({ error: STALE });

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
    if (gone) return bad(res, `${gone.line.name} is no longer active. Remove it from the order, or restore it, then receive.`);

    // 2. Compute the PO's next state from the pre-read `po`, before any write.
    const byLine = new Map(receipt.map((r) => [String(r.line._id), r]));
    const nextLines = po.lines.map((l) => {
      const r = byLine.get(String(l._id));
      if (!r) return l;
      return {
        ...l,
        receivedQty: round3((l.receivedQty || 0) + r.arrived),
        damagedQty: round3((l.damagedQty || 0) + r.damaged),
        unitCost: r.unitCost ?? l.unitCost,
      };
    });
    const nextStatus = nextLines.every((l) => (l.receivedQty || 0) >= (l.orderedQty || 0)) ? 'received' : 'partial';
    const nextTotalAmount = totalOf(nextLines);
    const nextReceivedAt = new Date();

    // Attaching a bill is refused before anything moves when bills are off.
    const billReq = req.body?.bill && typeof req.body.bill === 'object' ? req.body.bill : null;
    if (billReq) {
      const r = await Restaurant.findById(restaurantId).select('flags.supplierBillsV2').lean();
      if (r?.flags?.supplierBillsV2 !== true) return res.status(403).json({ error: 'Supplier bills are not switched on for this outlet' });
    }
    // This delivery as it arrived (spec §5.5) — pushed by the claim, pulled by
    // the compensation, so receipts never show stock that did not move. Each
    // line keeps the price the ledger used: a later receive reprices the PO line.
    const receiptEntry = {
      seq, at: nextReceivedAt, by: req.user?.id || null, invoiceId: null,
      lines: receipt.map((r) => ({ lineId: r.line._id, arrived: r.arrived, damaged: r.damaged, unitCost: r.unitCost ?? r.line.unitCost ?? null })),
    };

    if (preClaimHook) await preClaimHook(po);

    // 3. Claim AND record in one write.
    const claimed = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId, receiveSeq: seq, status: { $in: OPEN_STATUSES } },
      {
        $set: { lines: nextLines, status: nextStatus, totalAmount: nextTotalAmount, receivedAt: nextReceivedAt },
        $inc: { receiveSeq: 1 },
        $push: { receipts: receiptEntry },
      },
      { new: true },
    );
    if (!claimed) return res.status(409).json({ error: STALE });
    let updated = claimed;

    // 4. Stock. unitCost: the price the owner typed on this receipt when they
    // edited it, else the PO line's own price (D3) — never the ingredient's
    // current cost, which price 5 above may not even change (C1).
    const changes = receipt.filter((r) => r.arrived > 0).map((r) => ({ ingredientId: r.line.ingredientId, delta: r.arrived, unitCost: r.unitCost ?? r.line.unitCost }));
    if (changes.length) {
      try {
        await stockApplier(restaurantId, changes, {
          type: 'purchase',
          referenceType: 'purchase_order',
          referenceId: po._id,
          performedBy: req.user?.id,
          note: `Received on ${po.poNumber}`,
        });
      } catch (err) {
        try {
          const restored = await PurchaseOrderV2.findOneAndUpdate(
            { _id: po._id, restaurantId, receiveSeq: seq + 1 },
            { $set: { lines: po.lines, status: po.status, totalAmount: po.totalAmount, receivedAt: po.receivedAt }, $pull: { receipts: { seq } } },
          );
          if (!restored) console.error(`[purchaseReceive] compensation found nothing to restore for PO ${po._id}: it moved on after receiveSeq ${seq + 1}; its lines/status may show stock that never arrived`);
        } catch (compErr) {
          console.error(`[purchaseReceive] compensation failed for PO ${po._id}:`, compErr.message);
        }
        return next(err);
      }
    }

    // 5. Price. Only for lines where something arrived, a price was sent (an
    //    absent unitCost means the owner did not touch it — C1), and it moved.
    for (const r of receipt) {
      if (r.arrived <= 0 || r.unitCost === null) continue;
      const ing = liveById.get(String(r.line.ingredientId));
      // A tolerance, not ===: a per-unit price derived from a pack price
      // carries float noise, and noise is not a price change.
      if (Math.abs((Number(ing?.cost) || 0) - r.unitCost) < COST_EPSILON) continue;
      await Ingredient.updateOne(
        { _id: r.line.ingredientId, restaurantId },
        {
          $set: { cost: r.unitCost },
          $push: { costHistory: { $each: [{ cost: r.unitCost, at: new Date(), source: 'purchase_order', performedBy: req.user?.id }], $slice: -COST_HISTORY_LIMIT } },
        },
      );
    }

    // 6. Cash. Mirrors legacy receivePurchaseOrder (inventory.controller.js) in
    //    shape, but valued at THIS receipt, not the PO's cumulative total — a
    //    PO can be paid for in cash across more than one delivery. No
    //    inventoryItems: the ledger already moved the stock, and an expense
    //    with inventoryItems would move it again.
    const receiptTotal = round2(receipt.reduce(
      (s, r) => (r.arrived > 0 ? s + r.arrived * (r.unitCost ?? r.line.unitCost ?? 0) : s), 0,
    ));
    if (req.body?.paymentMode === 'cash' && receiptTotal > 0) {
      const now = new Date();
      const name = req.user?.name || req.user?.email || '';
      const catId = mongoose.Types.ObjectId.isValid(String(req.body.expenseCategoryId || '')) ? req.body.expenseCategoryId : null;
      const exp = await Expense.create({
        restaurantId, type: 'expense', amount: receiptTotal,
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

    // 7. Bill. Stock is already in, so a failed bill must not fail the receive.
    if (billReq) {
      try {
        const created = await createReceiptBill({ restaurantId, po: updated, receipt: receiptEntry, bill: billReq, userId: req.user?.id });
        updated = await PurchaseOrderV2.findOneAndUpdate(
          { _id: po._id, restaurantId },
          { $set: { 'receipts.$[r].invoiceId': created._id } },
          { new: true, arrayFilters: [{ 'r.seq': seq }] },
        );
      } catch (err) {
        console.error(`[purchaseReceive] bill attach failed for PO ${po._id}:`, err.message);
      }
    }

    res.json(updated);
  } catch (err) { next(err); }
}
