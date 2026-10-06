import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import ShiftReport from '../../models/ShiftReport.js';
import EnvelopeDeposit from '../../models/EnvelopeDeposit.js';

/**
 * Cash envelope: cash moved out of the drawer at close (counted − float kept) waits
 * here until it is deposited at the bank. Additions are DERIVED from closed shifts;
 * deposits are EnvelopeDeposit rows. Spec: docs/superpowers/specs/2026-10-07-cash-envelope-design.md
 * Concurrency: every deposit/void bumps settings.cashEnvelope.rev with a conditional
 * update, so two deposits racing for the last rupees serialize (one gets 409).
 */
export class EnvelopeError extends Error { constructor(status, message) { super(message); this.status = status; } }
const P = (r) => Math.round((Number(r) || 0) * 100);
const R = (p) => Math.round(p) / 100;
const oid = (v) => {
  if (!mongoose.Types.ObjectId.isValid(String(v))) throw new EnvelopeError(400, 'Invalid id');
  return new mongoose.Types.ObjectId(String(v));
};

export function envelopeAddition(shift) {
  if (shift?.retainedFloat == null) return 0;
  const cash = shift.paymentSummary?.cash || {};
  const base = cash.actual != null ? Number(cash.actual) : Number(cash.expected) || 0;
  return R(Math.max(0, P(base) - P(shift.retainedFloat)));
}

async function loadSettings(restaurantId) {
  const r = await Restaurant.findById(oid(restaurantId)).select('flags.cashEnvelope settings.cashEnvelope').lean();
  if (!r) throw new EnvelopeError(404, 'Restaurant not found');
  return { enabled: r.flags?.cashEnvelope === true, s: r.settings?.cashEnvelope || {} };
}

async function balancePaise(restaurantId, s) {
  if (!s.startedAt) return 0;
  const rid = oid(restaurantId);
  const [closes, deps] = await Promise.all([
    ShiftReport.find({ restaurantId: rid, status: 'closed', closedAt: { $gte: s.startedAt }, retainedFloat: { $ne: null } })
      .select('retainedFloat paymentSummary.cash').lean(),
    EnvelopeDeposit.aggregate([
      { $match: { restaurantId: rid, 'voided.isVoided': { $ne: true }, depositedAt: { $gte: new Date(s.startedAt) } } },
      { $group: { _id: null, t: { $sum: '$amount' } } },
    ]),
  ]);
  const added = closes.reduce((sum, c) => sum + P(envelopeAddition(c)), 0);
  return P(s.openingBalance) + added - P(deps[0]?.t || 0);
}

export async function getEnvelope(restaurantId, { from, to } = {}) {
  const { enabled, s } = await loadSettings(restaurantId);
  const rid = oid(restaurantId);
  const lo = from || new Date(Date.now() - 30 * 86400e3);
  const hi = to || new Date(Date.now() + 60e3);
  const startLo = s.startedAt && new Date(s.startedAt) > lo ? new Date(s.startedAt) : lo;
  const [closes, deposits, bal] = await Promise.all([
    s.startedAt ? ShiftReport.find({ restaurantId: rid, status: 'closed', retainedFloat: { $ne: null }, closedAt: { $gte: startLo, $lt: hi } })
      .select('closedAt retainedFloat paymentSummary.cash').sort({ closedAt: -1 }).lean() : [],
    EnvelopeDeposit.find({ restaurantId: rid, depositedAt: { $gte: lo, $lt: hi } }).sort({ depositedAt: -1 }).lean(),
    balancePaise(restaurantId, s),
  ]);
  return {
    enabled,
    started: !!s.startedAt,
    startedAt: s.startedAt || null,
    openingBalance: s.openingBalance || 0,
    balance: R(bal),
    additions: closes.map((c) => ({ shiftId: String(c._id), closedAt: c.closedAt, amount: envelopeAddition(c) })).filter((a) => a.amount > 0),
    deposits: deposits.map((d) => ({
      id: String(d._id), amount: d.amount, depositedAt: d.depositedAt, note: d.note, receiptUrl: d.receiptUrl,
      recordedBy: d.recordedBy?.name || '', voided: !!d.voided?.isVoided,
    })),
  };
}

export async function startEnvelope(restaurantId, { openingBalance, startedAt } = {}) {
  const amt = Number(openingBalance);
  if (!Number.isFinite(amt) || amt < 0 || amt > 10_000_000) throw new EnvelopeError(400, 'Enter how much is in the envelope now');
  const rid = oid(restaurantId);
  if (await EnvelopeDeposit.exists({ restaurantId: rid, 'voided.isVoided': { $ne: true } })) {
    throw new EnvelopeError(409, 'The envelope already has deposits — its starting amount can no longer change');
  }
  const at = startedAt ? new Date(startedAt) : new Date();
  if (Number.isNaN(at.getTime())) throw new EnvelopeError(400, 'Invalid start date');
  await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.cashEnvelope.startedAt': at, 'settings.cashEnvelope.openingBalance': R(P(amt)) }, $inc: { 'settings.cashEnvelope.rev': 1 } });
  return (await loadSettings(restaurantId)).s;
}

export async function createDeposit(restaurantId, { amount, depositedAt, note, receiptUrl, recordedBy } = {}) {
  const amt = R(P(amount));
  if (!(amt > 0)) throw new EnvelopeError(400, 'Amount must be greater than 0');
  const at = depositedAt ? new Date(depositedAt) : new Date();
  if (Number.isNaN(at.getTime())) throw new EnvelopeError(400, 'Invalid date');
  if (at.getTime() > Date.now() + 5 * 60e3) throw new EnvelopeError(400, 'Date cannot be in the future');
  const { s } = await loadSettings(restaurantId);
  if (!s.startedAt) throw new EnvelopeError(400, 'Start the envelope first');
  if (at < new Date(s.startedAt)) throw new EnvelopeError(400, 'Date is before the envelope was started');
  const bal = await balancePaise(restaurantId, s);
  if (P(amt) > bal) throw new EnvelopeError(400, `The envelope only has ₹${R(bal).toLocaleString('en-IN')}`);
  // Serialize: claim the rev we read; a concurrent deposit that bumped it first makes this 409.
  const claimed = await Restaurant.updateOne(
    { _id: oid(restaurantId), 'settings.cashEnvelope.rev': s.rev || 0 },
    { $inc: { 'settings.cashEnvelope.rev': 1 } },
  );
  if (claimed.modifiedCount !== 1) throw new EnvelopeError(409, 'Someone else just changed the envelope — please try again');
  const doc = await EnvelopeDeposit.create({
    restaurantId: oid(restaurantId), amount: amt, depositedAt: at,
    note: String(note || '').slice(0, 500), receiptUrl: String(receiptUrl || ''), recordedBy: recordedBy || {},
  });
  return doc.toObject();
}

export async function voidDeposit(restaurantId, id, { by, byName, reason } = {}) {
  const doc = await EnvelopeDeposit.findOneAndUpdate(
    { _id: oid(id), restaurantId: oid(restaurantId), 'voided.isVoided': { $ne: true } },
    { $set: { voided: { isVoided: true, by: by || null, byName: byName || '', at: new Date(), reason: String(reason || '').slice(0, 500) } } },
    { new: true },
  ).lean();
  if (!doc) throw new EnvelopeError(404, 'Deposit not found or already voided');
  await Restaurant.updateOne({ _id: oid(restaurantId) }, { $inc: { 'settings.cashEnvelope.rev': 1 } });
  return doc;
}

/** Live deposits in [from, to) — for cash position / daily report. Not flag-gated (money already moved). */
export async function envelopeDepositsTotal(restaurantId, { from, to, inclusiveEnd = false } = {}) {
  const match = { restaurantId: oid(restaurantId), 'voided.isVoided': { $ne: true } };
  if (from || to) { match.depositedAt = {}; if (from) match.depositedAt.$gte = from; if (to) match.depositedAt[inclusiveEnd ? '$lte' : '$lt'] = to; }
  const [a] = await EnvelopeDeposit.aggregate([{ $match: match }, { $group: { _id: null, t: { $sum: '$amount' } } }]);
  return R(P(a?.t || 0));
}
