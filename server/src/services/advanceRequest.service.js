import mongoose from 'mongoose';
import AdvanceRequest from '../models/AdvanceRequest.js';
import StaffAdjustment, { RECORDABLE_PAYMENT_MODES } from '../models/StaffAdjustment.js';
import Staff from '../models/Staff.js';
import { createAdjustment, AdjustmentInputError } from '../controllers/staffAdjustment.controller.js';
import { fail, oid, assertDecidable } from './staffRequestCommon.js';
import { notifyNewRequest, notifyDecision } from './staffRequestNotify.service.js';

export const MAX_ADVANCE = 100000;

/**
 * Where a request stands, from the request and the adjustment it produced.
 * The owner's decision lives on the adjustment, so it is read from there.
 */
export function stageOf(request, adjustment) {
  if (request.status === 'pending') return 'waiting_manager';
  if (request.status === 'rejected') return 'rejected';
  if (request.status === 'cancelled') return 'cancelled';
  if (!adjustment) return 'approving';   // approved, but the adjustment is not linked yet: the approval did not finish
  if (adjustment.voided?.isVoided) return 'cancelled';
  const a = adjustment.approval?.status;
  if (a === 'approved') return 'approved';
  if (a === 'rejected') return 'rejected';
  return 'waiting_owner';
}

async function withStages(restaurantId, rows) {
  const ids = rows.map((r) => r.adjustmentId).filter(Boolean);
  const adjs = ids.length
    ? await StaffAdjustment.find({ _id: { $in: ids }, restaurantId }).select('approval.status voided.isVoided').lean()
    : [];
  const byId = new Map(adjs.map((a) => [String(a._id), a]));
  return rows.map((r) => ({ ...r, stage: stageOf(r, r.adjustmentId ? byId.get(String(r.adjustmentId)) : null) }));
}

export async function createAdvanceRequest({ restaurantId, staffId, amount, reason }) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) throw fail(400, 'Enter an amount above zero');
  if (amount > MAX_ADVANCE) throw fail(400, `An advance can be at most ${MAX_ADVANCE}`);
  const text = String(reason ?? '').trim();
  if (text.length > 300) throw fail(400, 'Keep the reason under 300 characters');
  const waiting = fail(409, 'You already have an advance request waiting');
  if (await AdvanceRequest.exists({ restaurantId, staffId, status: 'pending' })) throw waiting;
  let created;
  try {
    created = await AdvanceRequest.create({ restaurantId, staffId, amount, reason: text });
  } catch (err) {
    if (err?.code === 11000) throw waiting;   // the unique index caught a simultaneous second tap
    throw err;
  }
  await notifyNewRequest({ restaurantId, staffId, kind: 'advance', requestId: created._id, summary: `advance of ${amount}` });
  return created;
}

export async function listMine(restaurantId, staffId) {
  const rows = await AdvanceRequest.find({ restaurantId, staffId }).sort({ createdAt: -1 }).limit(100).lean();
  return withStages(restaurantId, rows);
}

/** Pending only, and only the asker's own: anything else is a miss or a 409. */
export async function cancelMine({ restaurantId, staffId, requestId }) {
  if (!mongoose.isValidObjectId(requestId)) throw fail(404, 'Not found');
  const done = await AdvanceRequest.findOneAndUpdate(
    { _id: requestId, restaurantId, staffId, status: 'pending' },
    { $set: { status: 'cancelled' } }, { new: true },
  ).lean();
  if (done) return { ...done, stage: 'cancelled' };
  if (await AdvanceRequest.exists({ _id: requestId, restaurantId, staffId })) throw fail(409, 'Only a waiting request can be cancelled');
  throw fail(404, 'Not found');
}

export async function listForTeam(restaurantId, status = 'pending') {
  const filter = { restaurantId };
  if (status === 'pending') {
    // An approval that did not finish (approved, no adjustment linked) stays on the queue so it can be retried.
    filter.$or = [{ status: 'pending' }, { status: 'approved', adjustmentId: null }];
  } else if (status !== 'all') filter.status = status;
  const rows = await AdvanceRequest.find(filter).sort({ createdAt: 1 }).limit(200).lean();
  const staff = await Staff.find({ _id: { $in: rows.map((r) => r.staffId) }, restaurantId }).select('name').lean();
  const names = new Map(staff.map((s) => [String(s._id), s.name || '']));
  return (await withStages(restaurantId, rows)).map((r) => ({ ...r, name: names.get(String(r.staffId)) || '' }));
}

async function loadDecidable({ restaurantId, requestId, actor }) {
  if (!mongoose.isValidObjectId(requestId)) throw fail(404, 'Not found');
  const req = await AdvanceRequest.findOne({ _id: requestId, restaurantId }).lean();
  if (!req) throw fail(404, 'Not found');
  assertDecidable(req, actor);
  return req;
}

export async function rejectAdvance(requestId, actor, { restaurantId, note }) {
  const req = await loadDecidable({ restaurantId, requestId, actor });
  const done = await AdvanceRequest.findOneAndUpdate(
    { _id: requestId, restaurantId, status: 'pending' },
    { $set: { status: 'rejected', decidedBy: oid(actor.id), decidedAt: new Date(), decisionNote: String(note ?? '').trim().slice(0, 300) } },
    { new: true },
  ).lean();
  if (!done) throw fail(409, 'This request has already been decided');
  await notifyDecision({ restaurantId, staffId: req.staffId, kind: 'advance', requestId, title: 'Advance rejected' });
  return { ...done, stage: 'rejected' };
}

/**
 * Approve = the manager vouches for it; the owner still confirms the money.
 *
 * The request is claimed FIRST (conditional on pending) so two approvals cannot
 * both reach the ledger. The adjustment is then written as the manager (so it is
 * PENDING for the owner's existing approve/reject), stamped with the request id.
 * That stamp is unique, so the step is idempotent: if anything after the claim
 * fails or the process dies, the request stays approved-but-unlinked
 * (stage `approving`) and approving it again finds or writes the one adjustment
 * and links it. A retry is allowed only while `adjustmentId` is null.
 */
export async function approveAdvance(requestId, actor, { restaurantId, paymentMode = 'cash' }) {
  if (!RECORDABLE_PAYMENT_MODES.includes(paymentMode)) {
    throw fail(400, `paymentMode must be one of ${RECORDABLE_PAYMENT_MODES.join(', ')}`);
  }
  if (!mongoose.isValidObjectId(requestId)) throw fail(404, 'Not found');
  const req = await AdvanceRequest.findOne({ _id: requestId, restaurantId }).lean();
  if (!req) throw fail(404, 'Not found');
  if (String(req.staffId) === String(actor.id)) throw fail(403, 'Someone else has to decide your own request');

  const retry = req.status === 'approved' && !req.adjustmentId;
  if (!retry) {
    if (req.status !== 'pending') throw fail(409, 'This request has already been decided');
    const claimed = await AdvanceRequest.findOneAndUpdate(
      { _id: requestId, restaurantId, status: 'pending' },
      { $set: { status: 'approved', decidedBy: oid(actor.id), decidedAt: new Date() } },
    ).lean();
    if (!claimed) throw fail(409, 'This request has already been decided');
  }

  let adjustment = await StaffAdjustment.findOne({ restaurantId, advanceRequestId: requestId }).lean();
  if (!adjustment) {
    try {
      adjustment = await createAdjustment({
        restaurantId, staffId: req.staffId, kind: 'advance', amount: req.amount, paymentMode,
        note: req.reason ? `Advance request: ${req.reason}` : 'Advance request',
        actor: { id: actor.id, name: actor.name, role: actor.role === 'owner' ? 'owner' : 'manager' }, advanceRequestId: req._id,
      });
    } catch (err) {
      if (err?.code !== 11000) {
        if (err instanceof AdjustmentInputError) throw fail(err.status, err.message);
        throw err;
      }
      // A concurrent approval wrote it between our read and our insert.
      adjustment = await StaffAdjustment.findOne({ restaurantId, advanceRequestId: requestId }).lean();
    }
  }
  const linked = await AdvanceRequest.findOneAndUpdate(
    { _id: requestId, restaurantId, adjustmentId: null }, { $set: { adjustmentId: adjustment._id } }, { new: true },
  ).lean() || await AdvanceRequest.findById(requestId).lean();
  // An owner's approval is final (their adjustment lands approved); a manager's waits for the owner.
  const final = adjustment.approval?.status === 'approved';
  await notifyDecision({
    restaurantId, staffId: req.staffId, kind: 'advance', requestId,
    title: final ? 'Advance approved' : 'Advance approved by manager — waiting for owner',
  });
  return { ...linked, stage: final ? 'approved' : 'waiting_owner' };
}
