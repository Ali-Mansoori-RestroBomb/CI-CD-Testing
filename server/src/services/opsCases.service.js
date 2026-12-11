import OpsCase from '../models/OpsCase.js';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { withLedgerLock } from './ledgerLock.service.js';
import { resolveByRef } from './notification.service.js';
import { getIO } from '../sockets/io.js';

/**
 * Applying, deciding and reversing Ops cases — the only code that turns a case
 * into money (a `penalty` / `incentive` StaffAdjustment) or takes it back.
 *
 * Every transition is a conditional update on the case's current status, so
 * two people deciding at once cannot both win. The money row is written AFTER
 * the transition and keyed on `opsCaseId` (unique), so a retry or a race that
 * reaches the write twice lands on the same row, never a second charge.
 */

const httpError = (status, message, extra = {}) => Object.assign(new Error(message), { status }, extra);

const fmtDay = (ymd) => {
  const [, m, d] = String(ymd || '').split('-').map(Number);
  if (!m || !d) return ymd || '';
  return `${d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}`;
};

/** "Grill skipped — missed 3×: Clean the grill (20 Oct–22 Oct)". */
export function caseNote(c) {
  const ev = c.evidence || [];
  if (!ev.length) return c.ruleName || '';
  const labels = [...new Set(ev.map((e) => e.label).filter(Boolean))].join(', ');
  const outcomes = [...new Set(ev.map((e) => e.outcome).filter(Boolean))].join('/');
  const days = ev.map((e) => e.ymd).filter(Boolean).sort();
  const span = days.length ? (days[0] === days[days.length - 1] ? fmtDay(days[0]) : `${fmtDay(days[0])}–${fmtDay(days[days.length - 1])}`) : '';
  return `${c.ruleName} — ${outcomes} ${ev.length}×${labels ? `: ${labels}` : ''}${span ? ` (${span})` : ''}`;
}

/** Who may decide a case about a manager, or reverse an applied one. An allow-list:
 *  an actor with no kind is refused, not treated as outlet staff's opposite. */
const CAN_OVERRULE = ['group', 'owner'];

const byOf = (actor) => ({ kind: actor?.kind || 'staff', userId: actor?.userId || null, name: actor?.name || '' });

/**
 * Write (or find) the case's adjustment and link it. Idempotent: the upsert is
 * keyed on the unique `opsCaseId`, so calling this twice for one case — a
 * crash-and-retry, or two racing callers — yields one row.
 */
export async function ensureAdjustment(c) {
  const by = c.decision?.by;
  const insert = {
    restaurantId: c.restaurantId,
    staffId: c.staffId,
    kind: c.effect,
    amount: c.amount,
    occurredAt: new Date(),
    paymentMode: 'cash',
    note: caseNote(c),
    opsCaseId: c._id,
    approval: {
      status: 'approved',
      by: by?.userId || null,
      byName: by?.name || 'Ops rule (automatic)',
      at: c.decision?.at || new Date(),
      note: '',
    },
    recordedBy: { userId: by?.userId || null, name: by?.name || 'Ops rule', role: by?.kind || 'system' },
  };
  let adj;
  try {
    adj = await StaffAdjustment.findOneAndUpdate(
      { opsCaseId: c._id },
      { $setOnInsert: insert },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );
  } catch (err) {
    // Two upserts racing on one key: the loser's insert hits the unique index.
    if (err?.code !== 11000) throw err;
    adj = await StaffAdjustment.findOne({ opsCaseId: c._id });
  }
  const linked = await OpsCase.findOneAndUpdate(
    { _id: c._id },
    { $set: { adjustmentId: adj._id } },
    { new: true },
  );
  // A reverse that landed between the apply CAS and the write above found no
  // money to void and only flipped the status; the money written since must
  // not outlive the case.
  if (linked && linked.status !== 'applied' && !adj.voided?.isVoided) {
    await StaffAdjustment.updateOne(
      { _id: adj._id, 'voided.isVoided': false, payRunId: null, settledAt: null, paidAt: null },
      { $set: { voided: { isVoided: true, by: null, byName: 'Ops case', at: new Date(), reason: 'case reversed during apply' } } },
    );
  }
  return linked;
}

/**
 * Apply a case. A pending case is moved to `applied` (conditionally); an
 * already-applied case with no adjustment yet (a crash between the two writes)
 * just gets its adjustment — so this is safe to call again.
 */
export async function applyCase(caseId, { amount, actor, reason = '' } = {}) {
  const current = await OpsCase.findById(caseId).lean();
  if (!current) throw httpError(404, 'Case not found.');
  const finalAmount = amount == null ? current.proposedAmount : Number(amount);
  if (!(finalAmount > 0)) throw httpError(400, 'Amount must be greater than 0.');

  const moved = await OpsCase.findOneAndUpdate(
    { _id: caseId, status: 'pending' },
    { $set: { status: 'applied', amount: finalAmount, decision: { by: byOf(actor), at: new Date(), reason: String(reason || '').trim() } } },
    { new: true },
  );
  if (moved) return ensureAdjustment(moved);

  const now = await OpsCase.findById(caseId);
  if (now?.status === 'applied') return now.adjustmentId ? now : ensureAdjustment(now);
  throw httpError(409, 'This case has already been decided.', { decidedBy: now?.decision?.by || null, caseStatus: now?.status });
}

/**
 * A manager's or COO's decision on a pending case. First decision wins; the
 * loser gets 409 naming who decided. A case about an outlet manager
 * (`cooOnly`) can only be decided from the chain side.
 */
export async function decideCase(caseId, { action, amount, reason, actor } = {}) {
  if (action !== 'apply' && action !== 'waive') throw httpError(400, "Action must be 'apply' or 'waive'.");
  const why = String(reason || '').trim();
  if (action === 'waive' && !why) throw httpError(400, 'A reason is required to waive.');

  const c = await OpsCase.findById(caseId).lean();
  if (!c) throw httpError(404, 'Case not found.');
  // Whatever their power, nobody judges their own pay.
  if (actor?.userId && c.staffId && String(actor.userId) === String(c.staffId)) {
    throw httpError(403, 'You cannot decide a case about yourself.');
  }
  if (c.cooOnly && !CAN_OVERRULE.includes(actor?.kind)) {
    throw httpError(403, 'This case is about an outlet manager; only the owner or the chain can decide it.');
  }

  if (action === 'apply') {
    const finalAmount = amount == null || amount === '' ? c.proposedAmount : Number(amount);
    if (!Number.isFinite(finalAmount) || !(finalAmount > 0)) throw httpError(400, 'Amount must be greater than 0.');
    // Reduce-only: a decider may soften the rule's amount, never raise it.
    if (finalAmount > c.proposedAmount) throw httpError(400, `Amount cannot be more than the proposed ${c.proposedAmount}.`);
    const moved = await OpsCase.findOneAndUpdate(
      { _id: caseId, status: 'pending' },
      { $set: { status: 'applied', amount: finalAmount, decision: { by: byOf(actor), at: new Date(), reason: why } } },
      { new: true },
    );
    if (!moved) throw await alreadyDecided(caseId);
    const done = await ensureAdjustment(moved);
    await resolveCaseNotifications(moved);
    return done;
  }

  const moved = await OpsCase.findOneAndUpdate(
    { _id: caseId, status: 'pending' },
    { $set: { status: 'waived', decision: { by: byOf(actor), at: new Date(), reason: why } } },
    { new: true },
  );
  if (!moved) throw await alreadyDecided(caseId);
  await resolveCaseNotifications(moved);
  return moved;
}

/** A decided case no longer needs deciding: clear both bell variants. Best-effort —
 *  the decision is already made, and a stale bell is not worth failing it. */
async function resolveCaseNotifications(c) {
  for (const type of ['ops_case_pending', 'ops_case_pending_owner']) {
    await resolveByRef(getIO(), { restaurantId: c.restaurantId, type, refId: c._id })
      .catch((err) => console.error('[ops-cases] resolve notification failed', String(c._id), err.message));
  }
}

async function alreadyDecided(caseId) {
  const now = await OpsCase.findById(caseId).lean();
  const who = now?.decision?.by?.name;
  return httpError(409, who ? `Already decided by ${who}.` : 'This case has already been decided.', {
    decidedBy: now?.decision?.by || null,
    caseStatus: now?.status,
  });
}

/**
 * Undo an applied case: void its adjustment, mark the case `reversed`. Refused
 * once the money has been settled (claimed by a pay run, or marked settled by
 * hand) — that money has physically moved. Only the owner or the chain may
 * reverse.
 */
export async function reverseCase(caseId, { actor, reason } = {}) {
  const why = String(reason || '').trim();
  if (!why) throw httpError(400, 'A reason is required to reverse.');
  if (!CAN_OVERRULE.includes(actor?.kind)) throw httpError(403, 'Only the owner or the chain can reverse a case.');

  const c = await OpsCase.findById(caseId).lean();
  if (!c) throw httpError(404, 'Case not found.');
  if (c.status !== 'applied') throw httpError(409, 'Only an applied case can be reversed.', { caseStatus: c.status });

  const run = async () => {
    const adj = c.adjustmentId
      ? await StaffAdjustment.findById(c.adjustmentId)
      : await StaffAdjustment.findOne({ opsCaseId: c._id });
    if (adj) {
      if (adj.payRunId || adj.settledAt || adj.paidAt) {
        throw httpError(409, 'This has already been settled and can no longer be reversed.');
      }
      if (!adj.voided?.isVoided) {
        // Same CAS shape as staffAdjustment.controller's voidAdjustment, plus
        // the settlement fields: a pay run claiming the row in between wins.
        const voided = await StaffAdjustment.findOneAndUpdate(
          { _id: adj._id, 'voided.isVoided': false, payRunId: null, settledAt: null, paidAt: null },
          { $set: { voided: { isVoided: true, by: actor?.userId || null, byName: actor?.name || '', at: new Date(), reason: why } } },
          { new: true },
        );
        if (!voided) {
          const fresh = await StaffAdjustment.findById(adj._id).lean();
          if (!fresh?.voided?.isVoided) throw httpError(409, 'This has already been settled and can no longer be reversed.');
        }
      }
    }
    const moved = await OpsCase.findOneAndUpdate(
      { _id: caseId, status: 'applied' },
      { $set: { status: 'reversed', reversal: { by: byOf(actor), at: new Date(), reason: why } } },
      { new: true },
    );
    if (!moved) throw httpError(409, 'This case was already reversed.');
    return moved;
  };

  // A penalty is a wage deduction: serialise with the pay run's ledger work.
  return c.effect === 'penalty' ? withLedgerLock(String(c.restaurantId), String(c.staffId), run) : run();
}
