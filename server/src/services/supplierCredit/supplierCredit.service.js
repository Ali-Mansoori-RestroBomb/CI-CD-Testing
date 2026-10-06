import mongoose from 'mongoose';
import Expense from '../../models/Expense.js';
import SupplierPayment from '../../models/SupplierPayment.js';
import ChainSupplier from '../../models/ChainSupplier.js';
import ShiftReport from '../../models/ShiftReport.js';
import { planAllocation, toPaise, toRupees, AllocationError } from './pure.js';

/**
 * The ONLY writer of SupplierPayment and of Expense.credit. A credit bill is an
 * Expense { type:'expense', paymentMode:'credit' }. Spec:
 * docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md
 *
 * Concurrency rule: every hot-path write to a bill's credit.paidAmount is a DELTA
 * ($inc), never a $set computed from a value read earlier — see refreshStatuses()
 * and bump(). Every hot-path write to a SupplierPayment's allocations/unallocated
 * is either an atomic $pull/$push/$inc, or (when the exact amount being moved
 * depends on a prior read, i.e. release/trim/apply-advance) conditioned on the
 * monotonic `rev` counter last read (see revFilter()), retried from a fresh read
 * on conflict — never blindly resent, since a stale retry could re-apply money
 * that was already applied by the write that won the race.
 *
 * Crash windows: a crash between a bill-side bump and the write that records it
 * (SupplierPayment.create in createPayment; the payment-doc $push in
 * applyAdvance) leaves a bill bumped with no payment reflecting it. A crash
 * between the payment-doc edit and the bill-side $inc in voidPayment/
 * releaseBill/trimBill (the payment-doc write always happens first, the bill
 * $inc immediately after) leaves the bill one deduction behind its payments.
 * `recomputeBills()` is the repair tool for exactly this — it rebuilds a bill's
 * credit.paidAmount from every live SupplierPayment allocation — but it is a
 * repair tool, not a hot-path call: run it only when nothing is concurrently
 * writing against the same bills.
 */
export class ServiceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function oid(v) {
  try { return new mongoose.Types.ObjectId(String(v)); } catch { throw new ServiceError(400, 'Invalid id'); }
}
const MODES = ['cash', 'upi', 'bank', 'card'];
const OPEN_BILL = { type: 'expense', paymentMode: 'credit', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' } };
const MAX_RETRY = 5;
const RETRY_MSG = 'This payment changed — please try again';
/** A doc written before `rev` existed reads back as rev === undefined; treat that as 0. */
const revFilter = (r) => (r == null ? { $or: [{ rev: 0 }, { rev: { $exists: false } }] } : { rev: r });

export async function resolveChainScope({ groupId, chainSupplierId }) {
  const cs = await ChainSupplier.findOne({ _id: oid(chainSupplierId), groupId: oid(groupId), isActive: true }).lean();
  if (!cs) throw new ServiceError(404, 'Supplier not found');
  return { restaurantIds: cs.links.map((l) => String(l.restaurantId)), supplierIds: cs.links.map((l) => String(l.supplierId)), pairs: cs.links };
}

export async function openBills({ restaurantIds, supplierIds, pairs }) {
  const match = { ...OPEN_BILL, restaurantId: { $in: restaurantIds.map(oid) }, supplierId: { $in: supplierIds.map(oid) } };
  const rows = await Expense.find(match).select('restaurantId supplierId amount occurredAt credit approval').lean();
  const allowed = pairs ? new Set(pairs.map((p) => `${p.restaurantId}|${p.supplierId}`)) : null;
  return rows
    .filter((e) => !allowed || allowed.has(`${e.restaurantId}|${e.supplierId}`))
    .map((e) => {
      const paid = e.credit?.paidAmount || 0;
      return {
        expenseId: String(e._id), restaurantId: String(e.restaurantId), supplierId: String(e.supplierId),
        amount: e.amount, paidAmount: paid, duePaise: Math.max(0, toPaise(e.amount) - toPaise(paid)),
        occurredAt: e.occurredAt, pending: e.approval?.status === 'pending',
      };
    })
    .filter((b) => b.duePaise > 0);
}

async function scopeBills(input) {
  if (input.scope?.restaurantId) {
    if (!input.supplierId) throw new ServiceError(400, 'Pick the supplier');
    return openBills({ restaurantIds: [String(input.scope.restaurantId)], supplierIds: [String(input.supplierId)] });
  }
  if (input.scope?.groupId && input.scope?.chainSupplierId) {
    const s = await resolveChainScope(input.scope);
    return openBills(s);
  }
  throw new ServiceError(400, 'Payment needs an outlet or a chain supplier');
}

function validate(input) {
  let amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError(400, 'Amount must be greater than 0');
  // Round to the nearest paise up front so amount === sum(allocations) + unallocated exactly.
  amount = toRupees(toPaise(amount));
  if (amount <= 0) throw new ServiceError(400, 'Amount must be greater than 0');
  if (amount > 10_000_000) throw new ServiceError(400, 'Amount is too large');
  if (!MODES.includes(input.mode)) throw new ServiceError(400, 'Pick how it was paid');
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) throw new ServiceError(400, 'Invalid payment date');
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw new ServiceError(400, 'Payment date cannot be in the future');
  return { amount, paidAt };
}

function plan(input, bills, amount) {
  try {
    // An array — even [] (every bill unticked) — is an explicit choice; only a
    // missing list means "oldest first".
    const explicit = Array.isArray(input.allocations)
      ? input.allocations.map((a) => ({ expenseId: String(a.expenseId), amountPaise: toPaise(a.amount) }))
      : undefined;
    return planAllocation({ amountPaise: toPaise(amount), bills, explicit });
  } catch (e) {
    if (e instanceof AllocationError) throw new ServiceError(400, e.message);
    throw e;
  }
}

export async function previewPayment(input) {
  const { amount } = validate(input);
  const bills = await scopeBills(input);
  const p = plan(input, bills, amount);
  return {
    allocations: p.allocations.map((a) => ({ expenseId: a.expenseId, restaurantId: a.restaurantId, amount: toRupees(a.amountPaise) })),
    unallocated: toRupees(p.unallocatedPaise),
    bills: bills.map((b) => ({ ...b, due: toRupees(b.duePaise) })),
  };
}

async function refuseClosedDrawer(restaurantId, paidAt) {
  const closed = await ShiftReport.exists({
    restaurantId: oid(restaurantId), status: 'closed', closedAt: { $gte: paidAt },
    $or: [{ windowFrom: { $lte: paidAt } }, { windowFrom: null, openedAt: { $lte: paidAt } }, { windowFrom: { $exists: false }, openedAt: { $lte: paidAt } }],
  });
  if (closed) throw new ServiceError(409, "That day's drawer is closed — record it as Cash from reserve, UPI or bank");
}

/** Conditionally add `amountRupees` to one bill's paidAmount; false if it would overpay. */
async function bump(expenseId, amountRupees) {
  const r = await Expense.updateOne(
    {
      _id: oid(expenseId), ...OPEN_BILL,
      $expr: { $lte: [{ $add: [{ $ifNull: ['$credit.paidAmount', 0] }, amountRupees] }, { $add: ['$amount', 0.004] }] },
    },
    { $inc: { 'credit.paidAmount': amountRupees } },
  );
  return r.modifiedCount === 1;
}

/**
 * Derive each bill's own `credit.status` from ITS OWN current `amount` /
 * `credit.paidAmount` via a per-document aggregation-pipeline update — never
 * reads paidAmount into JS and $sets it back (that lost-update window is what
 * let a concurrent bump get silently erased). Does NOT touch paidAmount.
 */
export async function refreshStatuses(expenseIds) {
  const ids = [...new Set(expenseIds.map(String))].filter(Boolean).map(oid);
  if (!ids.length) return;
  await Expense.updateMany({ _id: { $in: ids } }, [
    {
      $set: {
        'credit.status': {
          $let: {
            vars: {
              paidP: { $round: [{ $multiply: [{ $ifNull: ['$credit.paidAmount', 0] }, 100] }, 0] },
              amtP: { $round: [{ $multiply: ['$amount', 100] }, 0] },
            },
            in: {
              $switch: {
                branches: [
                  { case: { $lte: ['$$paidP', 0] }, then: 'unpaid' },
                  { case: { $gte: ['$$paidP', '$$amtP'] }, then: 'paid' },
                ],
                default: 'part_paid',
              },
            },
          },
        },
      },
    },
  ]);
}

/**
 * Authoritative REPAIR helper: rebuilds paidAmount/status of these bills from
 * every live payment allocation. NOT safe to run concurrently with a payment
 * mutation on the same bills (it $sets paidAmount from an aggregate snapshot,
 * so an in-flight bump/allocation it didn't see would be erased) — no hot path
 * calls this; it exists for ops/migration repair only.
 */
export async function recomputeBills(expenseIds) {
  const ids = [...new Set(expenseIds.map(String))];
  if (!ids.length) return;
  const agg = await SupplierPayment.aggregate([
    { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': { $in: ids.map(oid) } } },
    { $unwind: '$allocations' },
    { $match: { 'allocations.expenseId': { $in: ids.map(oid) } } },
    { $group: { _id: '$allocations.expenseId', paid: { $sum: '$allocations.amount' } } },
  ]);
  const paidById = new Map(agg.map((a) => [String(a._id), a.paid]));
  await Promise.all(ids.map((id) => Expense.updateOne({ _id: oid(id) }, { $set: { 'credit.paidAmount': toRupees(toPaise(paidById.get(id) || 0)) } })));
  await refreshStatuses(ids);
}

export async function createPayment(input) {
  const { amount, paidAt } = validate(input);
  const isOutlet = !!input.scope?.restaurantId;
  const cashSource = input.mode === 'cash' && input.cashSource === 'reserve' ? 'reserve' : 'drawer';
  if (isOutlet && input.mode === 'cash' && cashSource === 'drawer') await refuseClosedDrawer(input.scope.restaurantId, paidAt);

  const bills = await scopeBills(input);
  const p = plan(input, bills, amount);

  const done = [];
  for (const a of p.allocations) {
    const ok = await bump(a.expenseId, toRupees(a.amountPaise));
    if (!ok) {
      await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
      await refreshStatuses(done.map((d) => d.expenseId));
      throw new ServiceError(409, 'A bill changed while you were paying — please check and try again');
    }
    done.push(a);
  }

  let doc;
  try {
    doc = await SupplierPayment.create({
      ...(isOutlet
        ? { restaurantId: oid(input.scope.restaurantId), supplierId: oid(input.supplierId) }
        : { groupId: oid(input.scope.groupId), chainSupplierId: oid(input.scope.chainSupplierId) }),
      amount, paidAt, mode: input.mode, cashSource,
      allocations: p.allocations.map((a) => ({ restaurantId: oid(a.restaurantId), expenseId: oid(a.expenseId), amount: toRupees(a.amountPaise) })),
      unallocated: toRupees(p.unallocatedPaise),
      note: String(input.note || '').slice(0, 500), receiptUrl: String(input.receiptUrl || ''),
      recordedBy: input.recordedBy || {},
    });
  } catch (err) {
    await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
    await refreshStatuses(done.map((d) => d.expenseId));
    throw err;
  }
  await refreshStatuses(done.map((d) => d.expenseId));
  return doc.toObject();
}

function scopeFilter(scope) {
  if (scope?.restaurantId) return { restaurantId: oid(scope.restaurantId) };
  if (scope?.groupId) return { groupId: oid(scope.groupId) };
  throw new ServiceError(400, 'Missing scope');
}

export async function voidPayment({ paymentId, scope, actor, reason }) {
  const doc = await SupplierPayment.findOneAndUpdate(
    { _id: oid(paymentId), ...scopeFilter(scope), 'voided.isVoided': { $ne: true } },
    {
      $set: { voided: { isVoided: true, by: actor?.userId || null, byName: actor?.name || '', at: new Date(), reason: String(reason || '').slice(0, 500) } },
      $inc: { rev: 1 },
    },
    { new: true },
  ).lean();
  if (!doc) throw new ServiceError(404, 'Payment not found or already voided');
  // Decrement exactly what THIS doc's allocations were at the moment of voiding — the
  // findOneAndUpdate above is atomic, so this is never a stale read of the allocations.
  const byExpense = new Map();
  for (const a of doc.allocations) byExpense.set(String(a.expenseId), (byExpense.get(String(a.expenseId)) || 0) + toPaise(a.amount));
  await Promise.all([...byExpense.entries()].map(([expId, paise]) =>
    Expense.updateOne({ _id: oid(expId) }, { $inc: { 'credit.paidAmount': -toRupees(paise) } }),
  ));
  await refreshStatuses([...byExpense.keys()]);
  return doc;
}

/**
 * Apply a payment's unallocated advance to whatever bills are open now. A SINGLE
 * attempt, never a blind retry: the conditional write both re-checks `rev` (nothing
 * else touched this payment since we read it) AND requires `unallocated` still
 * covers what we are about to deduct. If either fails, two concurrent calls could
 * otherwise both pass the bill-side bump (the bill may have room for both) and then
 * both believe they consumed the same advance — so on failure we roll back OUR OWN
 * bumps and throw; we do not re-read and resend the same push.
 */
export async function applyAdvance({ paymentId, scope }) {
  const pay = await SupplierPayment.findOne({ _id: oid(paymentId), ...scopeFilter(scope), 'voided.isVoided': { $ne: true } }).lean();
  if (!pay) throw new ServiceError(404, 'Payment not found');
  if (!(pay.unallocated > 0)) throw new ServiceError(400, 'Nothing left to apply');
  const input = pay.restaurantId
    ? { scope: { restaurantId: String(pay.restaurantId) }, supplierId: String(pay.supplierId) }
    : { scope: { groupId: String(pay.groupId), chainSupplierId: String(pay.chainSupplierId) } };
  const bills = await scopeBills(input);
  const p = plan({}, bills, pay.unallocated); // wrap AllocationError like every other planning call
  const done = [];
  for (const a of p.allocations) {
    if (!(await bump(a.expenseId, toRupees(a.amountPaise)))) break;
    done.push(a);
  }
  if (!done.length) return pay;
  const usedRupees = toRupees(done.reduce((s, a) => s + a.amountPaise, 0));
  const pushDocs = done.map((a) => ({ restaurantId: oid(a.restaurantId), expenseId: oid(a.expenseId), amount: toRupees(a.amountPaise) }));

  const updated = await SupplierPayment.findOneAndUpdate(
    { _id: pay._id, ...revFilter(pay.rev), 'voided.isVoided': { $ne: true }, unallocated: { $gte: usedRupees - 0.004 } },
    { $push: { allocations: { $each: pushDocs } }, $inc: { unallocated: -usedRupees, rev: 1 } },
    { new: true },
  ).lean();

  if (!updated) {
    await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
    await refreshStatuses(done.map((d) => d.expenseId));
    throw new ServiceError(409, RETRY_MSG);
  }
  await refreshStatuses(done.map((d) => d.expenseId));
  return updated;
}

/** The bills this payment's advance WOULD go to right now (oldest first). Writes nothing. */
export async function previewAdvance({ paymentId, scope }) {
  const pay = await SupplierPayment.findOne({ _id: oid(paymentId), ...scopeFilter(scope), 'voided.isVoided': { $ne: true } }).lean();
  if (!pay) throw new ServiceError(404, 'Payment not found');
  if (!(pay.unallocated > 0)) return { payment: pay, allocations: [] };
  const input = pay.restaurantId
    ? { scope: { restaurantId: String(pay.restaurantId) }, supplierId: String(pay.supplierId) }
    : { scope: { groupId: String(pay.groupId), chainSupplierId: String(pay.chainSupplierId) } };
  const p = plan({}, await scopeBills(input), pay.unallocated);
  return { payment: pay, allocations: p.allocations.map((a) => ({ expenseId: a.expenseId, restaurantId: a.restaurantId, amount: toRupees(a.amountPaise) })) };
}

/**
 * Spec §4.2 "advance use", the automatic half: when a credit bill becomes payable
 * (created approved, or approved later) spend this outlet supplier's open OUTLET
 * advances on its open bills, oldest payment first, via applyAdvance (so every
 * rule — rev lock, conditional bump, rollback — is the same as the manual action).
 * Best-effort: never throws; a failure is logged and the money simply stays as
 * advance for the manual "Use advance" button. Returns how many payments moved.
 */
export async function applyOutletAdvances({ restaurantId, supplierId }) {
  if (!restaurantId || !supplierId) return 0;
  let moved = 0;
  try {
    const pays = await SupplierPayment.find({
      restaurantId: oid(restaurantId), supplierId: oid(supplierId), 'voided.isVoided': { $ne: true }, unallocated: { $gt: 0.004 },
    }).sort({ paidAt: 1, _id: 1 }).select('_id').lean();
    for (const p of pays) {
      const open = await openBills({ restaurantIds: [String(restaurantId)], supplierIds: [String(supplierId)] });
      if (!open.length) break;
      try {
        const before = await SupplierPayment.findById(p._id).select('unallocated').lean();
        const after = await applyAdvance({ paymentId: String(p._id), scope: { restaurantId: String(restaurantId) } });
        if (toPaise(after?.unallocated) !== toPaise(before?.unallocated)) moved += 1;
      } catch (err) {
        console.error('[supplierCredit] auto-apply advance failed:', err.message);
      }
    }
  } catch (err) {
    console.error('[supplierCredit] auto-apply advances failed:', err.message);
  }
  return moved;
}

/**
 * Bill voided / rejected / no longer credit: every allocation to it becomes advance.
 * Processed oldest-payment-first for a deterministic order. The bill-side $inc (and
 * status refresh) happens right after EACH payment's write succeeds — never batched
 * to the end of the loop — so a later payment's write exhausting its retries can
 * never leave an earlier, already-freed payment's money stuck on the bill.
 */
export async function releaseBill(expenseId) {
  const id = oid(expenseId);
  const paymentIds = (await SupplierPayment.find({ 'voided.isVoided': { $ne: true }, 'allocations.expenseId': id })
    .sort({ paidAt: 1, _id: 1 }).select('_id').lean()).map((p) => p._id);
  for (const pid of paymentIds) {
    let pay = await SupplierPayment.findById(pid).lean();
    let freedPaise = 0;
    let ok = false;
    for (let attempt = 0; pay && attempt < MAX_RETRY; attempt++) {
      if (pay.voided?.isVoided) { ok = true; break; } // voided meanwhile — its own decrement already covered this bill
      const matching = pay.allocations.filter((a) => String(a.expenseId) === String(id));
      if (!matching.length) { ok = true; break; } // already released on this payment by someone else
      const amt = matching.reduce((s, a) => s + toPaise(a.amount), 0);
      const updated = await SupplierPayment.findOneAndUpdate(
        { _id: pid, ...revFilter(pay.rev), 'voided.isVoided': { $ne: true } },
        { $pull: { allocations: { expenseId: id } }, $inc: { unallocated: toRupees(amt), rev: 1 } },
        { new: true },
      ).lean();
      if (updated) { freedPaise = amt; ok = true; break; }
      if (attempt === MAX_RETRY - 1) break; // exhausted — ok stays false, we throw below
      pay = await SupplierPayment.findById(pid).lean();
    }
    if (freedPaise > 0) {
      await Expense.updateOne({ _id: id }, { $inc: { 'credit.paidAmount': -toRupees(freedPaise) } });
      await refreshStatuses([String(id)]);
    }
    if (!ok) throw new ServiceError(409, RETRY_MSG);
  }
}

/**
 * Bill amount edited down: release the excess, newest payment first. A payment can
 * hold MULTIPLE allocation lines to the same bill (duplicate explicit lines, or a
 * later applyAdvance topping up an already part-paid bill) — every line for this
 * bill in a payment is read and rewritten together, under the same rev lock, so a
 * stale per-line edit can never clobber a concurrently-changed sibling line or undo
 * a concurrent $pull/$push to the array. Like releaseBill, the bill-side $inc (and
 * status refresh) happens right after EACH payment's write succeeds.
 */
export async function trimBill(expenseId, newAmountRupees) {
  const id = oid(expenseId);
  const bill = await Expense.findById(id).select('credit').lean();
  if (!bill) return;
  let excessPaise = toPaise(bill.credit?.paidAmount || 0) - toPaise(newAmountRupees);
  if (excessPaise <= 0) { await refreshStatuses([String(id)]); return; }

  const paymentIds = (await SupplierPayment.find({ 'voided.isVoided': { $ne: true }, 'allocations.expenseId': id })
    .sort({ paidAt: -1, _id: -1 }).select('_id').lean()).map((p) => p._id);

  for (const pid of paymentIds) {
    if (excessPaise <= 0) break;
    let pay = await SupplierPayment.findById(pid).lean();
    let cutPaise = 0;
    let ok = false;
    for (let attempt = 0; pay && excessPaise > 0 && attempt < MAX_RETRY; attempt++) {
      if (pay.voided?.isVoided) { ok = true; break; } // voided meanwhile — its own decrement already covered this bill
      const matchingIdx = [];
      pay.allocations.forEach((a, idx) => { if (String(a.expenseId) === String(id)) matchingIdx.push(idx); });
      if (!matchingIdx.length) { ok = true; break; } // nothing left here (already pulled/trimmed away by someone else)
      const availablePaise = matchingIdx.reduce((s, idx) => s + toPaise(pay.allocations[idx].amount), 0);
      const toCut = Math.min(availablePaise, excessPaise);
      if (toCut <= 0) { ok = true; break; }
      const newAllocations = pay.allocations.map((a) => ({ ...a }));
      let remaining = toCut;
      for (const idx of matchingIdx) {
        if (remaining <= 0) break;
        const linePaise = toPaise(newAllocations[idx].amount);
        const take = Math.min(linePaise, remaining);
        newAllocations[idx].amount = toRupees(linePaise - take);
        remaining -= take;
      }
      const updated = await SupplierPayment.findOneAndUpdate(
        { _id: pid, ...revFilter(pay.rev), 'voided.isVoided': { $ne: true } },
        { $set: { allocations: newAllocations.filter((a) => a.amount > 0), unallocated: toRupees(toPaise(pay.unallocated) + toCut) }, $inc: { rev: 1 } },
        { new: true },
      ).lean();
      if (updated) { cutPaise = toCut; excessPaise -= toCut; ok = true; break; }
      if (attempt === MAX_RETRY - 1) break; // exhausted — ok stays false, we throw below
      pay = await SupplierPayment.findById(pid).lean();
    }
    if (cutPaise > 0) {
      await Expense.updateOne({ _id: id }, { $inc: { 'credit.paidAmount': -toRupees(cutPaise) } });
      await refreshStatuses([String(id)]);
    }
    if (!ok) throw new ServiceError(409, RETRY_MSG);
  }
}

export async function supplierDues({ restaurantIds }) {
  const rids = restaurantIds.map(oid);
  const bills = await Expense.aggregate([
    { $match: { ...OPEN_BILL, restaurantId: { $in: rids } } },
    { $project: { restaurantId: 1, supplierId: 1, occurredAt: 1, pending: { $eq: ['$approval.status', 'pending'] },
      due: { $subtract: ['$amount', { $ifNull: ['$credit.paidAmount', 0] }] } } },
    { $match: { due: { $gt: 0.004 } } },
    { $group: { _id: { r: '$restaurantId', s: '$supplierId' }, due: { $sum: '$due' }, oldest: { $min: '$occurredAt' }, billCount: { $sum: 1 }, pendingCount: { $sum: { $cond: ['$pending', 1, 0] } } } },
  ]);
  const adv = await SupplierPayment.aggregate([
    { $match: { restaurantId: { $in: rids }, 'voided.isVoided': { $ne: true }, unallocated: { $gt: 0 } } },
    { $group: { _id: { r: '$restaurantId', s: '$supplierId' }, advance: { $sum: '$unallocated' } } },
  ]);
  const key = (r, s) => `${r}|${s ?? ''}`;
  const out = new Map();
  for (const b of bills) {
    out.set(key(b._id.r, b._id.s), { restaurantId: String(b._id.r), supplierId: b._id.s ? String(b._id.s) : null, due: toRupees(toPaise(b.due)), oldestUnpaidAt: b.oldest, advance: 0, pendingCount: b.pendingCount, billCount: b.billCount });
  }
  for (const a of adv) {
    const k = key(a._id.r, a._id.s);
    const row = out.get(k) || { restaurantId: String(a._id.r), supplierId: a._id.s ? String(a._id.s) : null, due: 0, oldestUnpaidAt: null, advance: 0, pendingCount: 0, billCount: 0 };
    row.advance = toRupees(toPaise(a.advance));
    out.set(k, row);
  }
  return [...out.values()].sort((x, y) => y.due - x.due);
}

/**
 * `from`/`to` bound which rows are returned (running balance still accrues
 * everything before `from` into `opening`). Head-office (chain) payments are
 * folded in two ways: an outlet-scoped statement (no `chainSupplierId`) shows
 * only the PORTION of a head-office payment that was actually allocated to
 * THIS outlet-supplier's bills (`headOffice: true`, `amount` = that portion —
 * the rest of that payment, and any of its advance, belongs to other outlets
 * or to head office, not to this statement's closing balance). A chain-wide
 * statement (`chainSupplierId` given) shows the FULL amount of every
 * head-office payment for that chain supplier, matching `resolveChainScope`.
 */
export async function supplierStatement({ restaurantIds, supplierIds, from, to, chainSupplierId }) {
  const rids = restaurantIds.map(oid); const sids = supplierIds.map(oid);
  const billMatch = { type: 'expense', paymentMode: 'credit', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' }, restaurantId: { $in: rids }, supplierId: { $in: sids } };
  const bills = await Expense.find(billMatch).select('restaurantId amount occurredAt credit approval').lean();
  const billIds = bills.map((b) => b._id);

  const outletPayMatch = { 'voided.isVoided': { $ne: true }, restaurantId: { $in: rids }, supplierId: { $in: sids } };
  const chainPayMatch = chainSupplierId
    ? { 'voided.isVoided': { $ne: true }, chainSupplierId: oid(chainSupplierId) }
    : { 'voided.isVoided': { $ne: true }, restaurantId: null, 'allocations.expenseId': { $in: billIds } };

  const [outletPays, chainPays] = await Promise.all([
    SupplierPayment.find(outletPayMatch).select('restaurantId amount paidAt mode unallocated note').lean(),
    SupplierPayment.find(chainPayMatch).select('restaurantId groupId amount paidAt mode unallocated note allocations').lean(),
  ]);

  const billIdSet = new Set(billIds.map(String));
  const payEvents = [
    ...outletPays.map((p) => ({ kind: 'payment', id: String(p._id), at: p.paidAt, restaurantId: String(p.restaurantId), amount: p.amount, mode: p.mode, note: p.note || '', headOffice: false })),
    ...chainPays.map((p) => ({
      kind: 'payment', id: String(p._id), at: p.paidAt, restaurantId: null, mode: p.mode, note: p.note || '', headOffice: true,
      amount: chainSupplierId ? p.amount : toRupees(p.allocations.filter((a) => billIdSet.has(String(a.expenseId))).reduce((s, a) => s + toPaise(a.amount), 0)),
    })),
  ];

  const events = [
    ...bills.map((b) => ({ kind: 'bill', id: String(b._id), at: b.occurredAt, restaurantId: String(b.restaurantId), amount: b.amount, status: b.credit?.status || 'unpaid', pending: b.approval?.status === 'pending' })),
    ...payEvents,
  ].sort((a, b) => new Date(a.at) - new Date(b.at) || (a.kind === 'bill' ? -1 : 1));
  let bal = 0; let opening = 0; const rows = [];
  for (const e of events) {
    bal += e.kind === 'bill' ? toPaise(e.amount) : -toPaise(e.amount);
    if (from && new Date(e.at) < from) { opening = bal; continue; }
    if (to && new Date(e.at) >= to) continue;
    rows.push({ ...e, balance: toRupees(bal) });
  }
  const advPays = chainSupplierId ? chainPays : outletPays;
  const advance = toRupees(advPays.reduce((s, p) => s + toPaise(p.unallocated), 0));
  // The payments still holding advance — what a "Use advance" action applies.
  const advancePayments = advPays.filter((p) => toPaise(p.unallocated) > 0)
    .sort((a, b) => new Date(a.paidAt) - new Date(b.paidAt) || String(a._id).localeCompare(String(b._id)))
    .map((p) => ({ id: String(p._id), unallocated: toRupees(toPaise(p.unallocated)) }));
  return { opening: toRupees(opening), rows, closing: rows.length ? rows[rows.length - 1].balance : toRupees(opening), advance, advancePayments };
}
