import mongoose from 'mongoose';
import Expense from '../../models/Expense.js';
import SupplierPayment from '../../models/SupplierPayment.js';
import ChainSupplier from '../../models/ChainSupplier.js';
import ShiftReport from '../../models/ShiftReport.js';
import { planAllocation, toPaise, toRupees, billStatus, AllocationError } from './pure.js';

/**
 * The ONLY writer of SupplierPayment and of Expense.credit. A credit bill is an
 * Expense { type:'expense', paymentMode:'credit' }. Spec:
 * docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md
 */
export class ServiceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const MODES = ['cash', 'upi', 'bank', 'card'];
const OPEN_BILL = { type: 'expense', paymentMode: 'credit', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' } };

export async function resolveChainScope({ groupId, chainSupplierId }) {
  const cs = await ChainSupplier.findOne({ _id: chainSupplierId, groupId, isActive: true }).lean();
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
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError(400, 'Amount must be greater than 0');
  if (amount > 10_000_000) throw new ServiceError(400, 'Amount is too large');
  if (!MODES.includes(input.mode)) throw new ServiceError(400, 'Pick how it was paid');
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) throw new ServiceError(400, 'Invalid payment date');
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw new ServiceError(400, 'Payment date cannot be in the future');
  return { amount, paidAt };
}

function plan(input, bills, amount) {
  try {
    const explicit = Array.isArray(input.allocations) && input.allocations.length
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

async function setStatuses(expenseIds) {
  const rows = await Expense.find({ _id: { $in: expenseIds.map(oid) } }).select('amount credit').lean();
  await Promise.all(rows.map((e) => {
    const paid = toRupees(toPaise(e.credit?.paidAmount || 0));
    return Expense.updateOne({ _id: e._id }, { $set: { 'credit.paidAmount': paid, 'credit.status': billStatus(e.amount, paid) } });
  }));
}

/** Authoritative: rebuild paidAmount/status of these bills from live payment allocations. */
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
  const bills = await Expense.find({ _id: { $in: ids.map(oid) } }).select('amount').lean();
  await Promise.all(bills.map((e) => {
    const paid = toRupees(toPaise(paidById.get(String(e._id)) || 0));
    return Expense.updateOne({ _id: e._id }, { $set: { 'credit.paidAmount': paid, 'credit.status': billStatus(e.amount, paid) } });
  }));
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
      await setStatuses(done.map((d) => d.expenseId));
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
    await setStatuses(done.map((d) => d.expenseId));
    throw err;
  }
  await setStatuses(done.map((d) => d.expenseId));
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
    { $set: { voided: { isVoided: true, by: actor?.userId || null, byName: actor?.name || '', at: new Date(), reason: String(reason || '').slice(0, 500) } } },
    { new: true },
  ).lean();
  if (!doc) throw new ServiceError(404, 'Payment not found or already voided');
  await recomputeBills(doc.allocations.map((a) => a.expenseId));
  return doc;
}

export async function applyAdvance({ paymentId, scope }) {
  const pay = await SupplierPayment.findOne({ _id: oid(paymentId), ...scopeFilter(scope), 'voided.isVoided': { $ne: true } }).lean();
  if (!pay) throw new ServiceError(404, 'Payment not found');
  if (!(pay.unallocated > 0)) throw new ServiceError(400, 'Nothing left to apply');
  const input = pay.restaurantId
    ? { scope: { restaurantId: String(pay.restaurantId) }, supplierId: String(pay.supplierId) }
    : { scope: { groupId: String(pay.groupId), chainSupplierId: String(pay.chainSupplierId) } };
  const bills = await scopeBills(input);
  const p = planAllocation({ amountPaise: toPaise(pay.unallocated), bills });
  const done = [];
  for (const a of p.allocations) {
    if (!(await bump(a.expenseId, toRupees(a.amountPaise)))) break;
    done.push(a);
  }
  const used = done.reduce((s, a) => s + a.amountPaise, 0);
  const updated = await SupplierPayment.findOneAndUpdate(
    { _id: pay._id, unallocated: pay.unallocated },
    {
      $push: { allocations: { $each: done.map((a) => ({ restaurantId: oid(a.restaurantId), expenseId: oid(a.expenseId), amount: toRupees(a.amountPaise) })) } },
      $set: { unallocated: toRupees(toPaise(pay.unallocated) - used) },
    },
    { new: true },
  ).lean();
  if (!updated) {
    await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
    await setStatuses(done.map((d) => d.expenseId));
    throw new ServiceError(409, 'This payment changed — please try again');
  }
  await setStatuses(done.map((d) => d.expenseId));
  return updated;
}

/** Bill voided / rejected / no longer credit: every allocation to it becomes advance. */
export async function releaseBill(expenseId) {
  const id = oid(expenseId);
  const pays = await SupplierPayment.find({ 'voided.isVoided': { $ne: true }, 'allocations.expenseId': id }).lean();
  for (const p of pays) {
    const freed = p.allocations.filter((a) => String(a.expenseId) === String(id)).reduce((s, a) => s + toPaise(a.amount), 0);
    await SupplierPayment.updateOne(
      { _id: p._id },
      { $pull: { allocations: { expenseId: id } }, $set: { unallocated: toRupees(toPaise(p.unallocated) + freed) } },
    );
  }
  await recomputeBills([String(id)]);
}

/** Bill amount edited down: release the excess, newest payment first. */
export async function trimBill(expenseId, newAmountRupees) {
  const id = oid(expenseId);
  const pays = await SupplierPayment.find({ 'voided.isVoided': { $ne: true }, 'allocations.expenseId': id }).sort({ paidAt: -1, _id: -1 }).lean();
  let paid = pays.reduce((s, p) => s + p.allocations.filter((a) => String(a.expenseId) === String(id)).reduce((t, a) => t + toPaise(a.amount), 0), 0);
  let excess = paid - toPaise(newAmountRupees);
  for (const p of pays) {
    if (excess <= 0) break;
    const allocs = p.allocations.map((a) => ({ ...a }));
    let freed = 0;
    for (const a of allocs) {
      if (excess <= 0 || String(a.expenseId) !== String(id)) continue;
      const cut = Math.min(toPaise(a.amount), excess);
      a.amount = toRupees(toPaise(a.amount) - cut);
      freed += cut; excess -= cut;
    }
    await SupplierPayment.updateOne({ _id: p._id }, {
      $set: { allocations: allocs.filter((a) => a.amount > 0), unallocated: toRupees(toPaise(p.unallocated) + freed) },
    });
  }
  await recomputeBills([String(id)]);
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

export async function supplierStatement({ restaurantIds, supplierIds, from, to, chainSupplierId }) {
  const rids = restaurantIds.map(oid); const sids = supplierIds.map(oid);
  const billMatch = { type: 'expense', paymentMode: 'credit', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' }, restaurantId: { $in: rids }, supplierId: { $in: sids } };
  const payMatch = { 'voided.isVoided': { $ne: true }, $or: [{ restaurantId: { $in: rids }, supplierId: { $in: sids } }, ...(chainSupplierId ? [{ chainSupplierId: oid(chainSupplierId) }] : [])] };
  const [bills, pays] = await Promise.all([
    Expense.find(billMatch).select('restaurantId amount occurredAt credit approval paidTo').lean(),
    SupplierPayment.find(payMatch).select('restaurantId groupId amount paidAt mode unallocated note').lean(),
  ]);
  const events = [
    ...bills.map((b) => ({ kind: 'bill', id: String(b._id), at: b.occurredAt, restaurantId: String(b.restaurantId), amount: b.amount, status: b.credit?.status || 'unpaid', pending: b.approval?.status === 'pending' })),
    ...pays.map((p) => ({ kind: 'payment', id: String(p._id), at: p.paidAt, restaurantId: p.restaurantId ? String(p.restaurantId) : null, amount: p.amount, mode: p.mode, note: p.note || '', headOffice: !!p.groupId })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at) || (a.kind === 'bill' ? -1 : 1));
  let bal = 0; let opening = 0; const rows = [];
  for (const e of events) {
    bal += e.kind === 'bill' ? toPaise(e.amount) : -toPaise(e.amount);
    if (from && new Date(e.at) < from) { opening = bal; continue; }
    if (to && new Date(e.at) >= to) continue;
    rows.push({ ...e, balance: toRupees(bal) });
  }
  const advance = toRupees(pays.reduce((s, p) => s + toPaise(p.unallocated), 0));
  return { opening: toRupees(opening), rows, closing: rows.length ? rows[rows.length - 1].balance : toRupees(opening), advance };
}
