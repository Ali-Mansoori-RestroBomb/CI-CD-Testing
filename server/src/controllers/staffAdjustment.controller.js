import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffAdjustment, { RECORDABLE_KINDS, RECORDABLE_PAYMENT_MODES } from '../models/StaffAdjustment.js';
import { computeBalances } from '../services/adjustmentBalance.service.js';
import { withLedgerLock } from '../services/ledgerLock.service.js';
import { notifyDecision } from '../services/staffRequestNotify.service.js';

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * The one place an error in this file becomes a status code.
 *
 * All five handlers write through the same collection (via `findOneAndUpdate`),
 * so a malformed payload is the caller's fault in every one of them — not only
 * in `recordAdjustment`, where the catch happened to be written first. Five
 * copies of the block is how the fifth one gets forgotten.
 */
function respondToError(err, res, next) {
  if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
  // `CastError` joins it now that the writes below are `findOneAndUpdate`
  // rather than `doc.save()`: an unusable value in the payload (`note` sent as
  // an object, say) fails while the update is being CAST, before validators
  // run, and reaches here as a CastError. Same fault, same 400 — a 500 would
  // read as a server bug on an endpoint that moves money.
  if (err.name === 'ValidationError' || err.name === 'CastError') {
    return res.status(400).json({ error: err.message });
  }
  // `LedgerBusyError` from ledgerLock.service.js. A conflict, not a fault: the
  // caller asked for a write that is momentarily unsafe and may simply retry.
  if (err.status === 409) return res.status(409).json({ error: err.message });
  return next(err);
}

/** Every row for one person, so a balance can be derived from its own history. */
const rowsFor = (restaurantId, staffId) =>
  StaffAdjustment.find({ restaurantId, staffId }).lean();

/** A refusal `createAdjustment` wants shown to the caller as-is (400 / 404). */
export class AdjustmentInputError extends Error {
  constructor(status, message) { super(message); this.name = 'AdjustmentInputError'; this.status = status; }
}

/**
 * The one write path for a hand-recorded adjustment (`recordAdjustment` and the
 * staff app's advance approval). `actor` is `{ id, name, role }`: an owner's
 * row lands approved, anyone else's pending, and `recordedBy` is always the actor.
 */
export async function createAdjustment({ restaurantId, staffId, kind, amount, paymentMode, occurredAt, note, actor, advanceRequestId }) {
  const isOwner = actor?.role === 'owner'; // fails CLOSED on a missing role

  if (kind === 'penalty') {
    throw new AdjustmentInputError(400, 'A penalty is system-generated and cannot be recorded by hand');
  }
  if (!RECORDABLE_KINDS.includes(kind)) {
    throw new AdjustmentInputError(400, `kind must be one of ${RECORDABLE_KINDS.join(', ')}`);
  }
  if (!RECORDABLE_PAYMENT_MODES.includes(paymentMode)) {
    throw new AdjustmentInputError(400, `paymentMode must be one of ${RECORDABLE_PAYMENT_MODES.join(', ')}`);
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AdjustmentInputError(400, 'amount must be greater than 0');
  }

  // Checked before the lookup, not left to Mongoose: an unusable id reaches
  // the query as a CastError and surfaces as a 500 on a write endpoint that
  // moves money. Same shape project A uses for joinedOn/exitedOn — name the
  // field, refuse with 400.
  if (!mongoose.Types.ObjectId.isValid(String(staffId))) {
    throw new AdjustmentInputError(400, 'staffId must be a valid id');
  }

  // Scoped lookup — a staffId from another restaurant must not resolve. It
  // is a TENANCY check, not an input guard: the id it is handed is already
  // known to be well-formed (above), because on its own this lookup would
  // happily run an operator object like `{ $ne: null }` as a query and
  // match somebody arbitrary.
  const person = await Staff.findOne({ _id: staffId, restaurantId }).select('_id').lean();
  if (!person) throw new AdjustmentInputError(404, 'No such team member');

  const write = async () => {
    // A repayment bigger than the debt is a data-entry error. Refusing it
    // surfaces the mistake; clamping it silently would hide one.
    if (kind === 'repayment') {
      const { advanceOutstanding } = computeBalances(await rowsFor(restaurantId, staffId));
      if (amount > advanceOutstanding) {
        throw new AdjustmentInputError(400, `Repayment exceeds the outstanding advance of ${advanceOutstanding}`);
      }
    }

    const now = new Date();
    return StaffAdjustment.create({
      restaurantId,
      staffId,
      kind,
      amount,
      occurredAt: occurredAt ? new Date(occurredAt) : now,
      paymentMode,
      note: note ?? '',
      ...(advanceRequestId ? { advanceRequestId } : {}),
      // No sense queueing a request to the only person who can grant it.
      approval: isOwner
        ? { status: 'approved', by: actor?.id ?? null, byName: actor?.name || '', at: now, note: '' }
        : { status: 'pending' },
      // Attribution comes from the actor, so it is only ever a PERSON. When
      // C3's pay run writes repayment rows server-side there is no actor
      // and every one of them lands unattributed — the pay run has to pass a
      // synthetic actor of its own (and stamp `payRunId`) rather than reuse
      // this path as it stands.
      recordedBy: { userId: actor?.id ?? null, name: actor?.name || '', role: actor?.role || '' },
    });
  };

  /**
   * Only a repayment needs the lease.
   *
   * An OWNER's row is written `approved` on arrival, so the guard above and
   * the create below are the same read-verify-write the approval path
   * performs — two of them interleaved both pass and the person ends up
   * over-recovered, with no approval endpoint involved. An advance or an
   * incentive is valid on its own terms and is left to run unqueued.
   */
  return kind === 'repayment'
    ? withLedgerLock(restaurantId, staffId, write)
    : write();
}

export async function recordAdjustment(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const b = req.body || {};
    const doc = await createAdjustment({
      restaurantId,
      staffId: b.staffId,
      kind: b.kind,
      amount: b.amount,
      paymentMode: b.paymentMode,
      occurredAt: b.occurredAt,
      note: b.note,
      actor: { id: req.user?.id, name: req.user?.name, role: req.user?.role },
    });
    return res.json(doc.toObject());
  } catch (err) {
    if (err instanceof AdjustmentInputError) return res.status(err.status).json({ error: err.message });
    return respondToError(err, res, next);
  }
}

export async function listAdjustments(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    // Deliberately UNPAGINATED, unlike listExpenses.
    //
    // The balance is derived from the whole history, so a page of it is not a
    // balance — a `skip`/`limit` here would quietly compute what someone owes
    // from the most recent 25 rows. The volume justifies it: a restaurant
    // records a handful of advances a month, not a stream of orders.
    //
    // ONE query for every row, then group in memory — never a query per person.
    const [rows, staff] = await Promise.all([
      StaffAdjustment.find({ restaurantId }).sort({ occurredAt: -1 }).lean(),
      Staff.find({ restaurantId }).select('name role').lean(),
    ]);
    const nameById = new Map(staff.map((s) => [String(s._id), s.name || '']));

    const byStaff = new Map();
    for (const row of rows) {
      const key = String(row.staffId);
      if (!byStaff.has(key)) byStaff.set(key, []);
      byStaff.get(key).push(row);
    }

    const balances = [];
    for (const [key, personRows] of byStaff) {
      const b = computeBalances(personRows);
      // Only people who actually owe or are owed — not a page of zeroes.
      // `overRecovered` belongs in that test: it is money the business owes
      // back, so omitting it would file the person as settled while they are
      // still out of pocket.
      if (b.advanceOutstanding > 0 || b.incentiveOwed > 0 || b.overRecovered > 0 || b.penaltyOwed > 0) {
        balances.push({ staffId: key, name: nameById.get(key) || '', ...b });
      }
    }

    return res.json({ rows, balances });
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/** Scoped fetch — an id from another restaurant must not resolve. */
async function findOwnRow(req) {
  const restaurantId = assertRestaurantMatch(req);
  const doc = await StaffAdjustment.findOne({ _id: req.params.id, restaurantId });
  return { restaurantId, doc };
}

/**
 * Whose ledger a row belongs to, read WITHOUT the lease.
 *
 * Only ever used to build the lock key. Nothing a decision rests on may come
 * from here: by the time the lease is granted the row may have been approved,
 * voided or paid by whoever held it first, so the handler reads it again
 * inside its own turn.
 */
async function ownerOfRow(req) {
  const restaurantId = assertRestaurantMatch(req);
  const head = await StaffAdjustment.findOne({ _id: req.params.id, restaurantId })
    .select('staffId kind')
    .lean();
  return { restaurantId, head };
}

/** The owner's decision on an advance the staff app asked for goes back to the asker. Never throws. */
const notifyAdvanceOutcome = (adj, title) => (adj?.advanceRequestId
  ? notifyDecision({ restaurantId: adj.restaurantId, staffId: adj.staffId, kind: 'advance', requestId: adj.advanceRequestId, title })
  : undefined);

export async function approveAdjustment(req, res, next) {
  try {
    const { restaurantId, head } = await ownerOfRow(req);
    if (!head) return res.status(404).json({ error: 'No such adjustment' });

    /**
     * Serialised per person — see services/ledgerLock.service.js.
     *
     * Read-verify-write over a balance derived from the whole ledger. Without
     * the lease two approvals of the same person's repayments both pass the
     * check below before either writes, and both land; the C1 spec records
     * this as a precondition C3 must close before a pay run disburses against
     * these balances.
     *
     * Every kind takes the lease, not only `repayment`: approving an advance
     * RAISES the outstanding figure a concurrent repayment approval is
     * checking itself against, and an incentive shares the row's own
     * lifecycle. Contention is per person and vanishingly rare in practice —
     * one owner, one screen, one team member at a time.
     */
    // Notified AFTER the lease is released: a push is a network call, and
    // holding a person's ledger lease across it would stall every other
    // decision on their money for as long as FCM takes to answer.
    let approved = null;
    const out = await withLedgerLock(restaurantId, head.staffId, async () => {
      const doc = await StaffAdjustment.findOne({ _id: req.params.id, restaurantId });
      if (!doc) return res.status(404).json({ error: 'No such adjustment' });
      if (doc.approval.status !== 'pending') {
        return res.status(400).json({ error: `This adjustment is already ${doc.approval.status}` });
      }

      // Re-read rather than trust what the client last saw: a balance the
      // browser rendered a minute ago is not the one this decision is made on.
      if (doc.kind === 'repayment') {
        const { advanceOutstanding } = computeBalances(await rowsFor(restaurantId, doc.staffId));
        if (doc.amount > advanceOutstanding) {
          return res.status(400).json({
            error: `Approving this would exceed the outstanding advance of ${advanceOutstanding}`,
          });
        }
      }

      // Compare-and-set, not `doc.save()`. The lease is a lease, not a fenced
      // lock: if it ever lapsed mid-flight this still refuses to approve a row
      // somebody else has already moved, rather than overwriting their write.
      const updated = await StaffAdjustment.findOneAndUpdate(
        { _id: doc._id, restaurantId, 'approval.status': 'pending' },
        {
          $set: {
            approval: {
              status: 'approved',
              by: req.user?.id ?? null,
              byName: req.user?.name || '',
              at: new Date(),
              note: req.body?.note ?? '',
            },
          },
        },
        { new: true, runValidators: true }
      );
      if (!updated) return res.status(409).json({ error: 'This adjustment is no longer pending' });

      approved = updated;
      return res.json(updated.toObject());
    });
    if (approved) {
      Promise.resolve(notifyAdvanceOutcome(approved, 'Advance approved'))
        .catch((err) => console.error('[staff-adjustment] advance outcome notify failed', err?.message));
    }
    return out;
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function rejectAdjustment(req, res, next) {
  try {
    const { restaurantId, doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    // Reject is for a request. An approved row is already a fact — void it.
    if (doc.approval.status !== 'pending') {
      return res.status(400).json({ error: 'Only a pending adjustment can be rejected' });
    }
    // Compare-and-set, like the neighbouring handlers — not `doc.save()`.
    //
    // No lease is needed: a PENDING row moves no balance, so there is no
    // read-verify-write over the ledger here to serialise. What there is, is a
    // lost update: reject and approve are both owner-only on the same row and
    // both write `approval.status`, the field `countsTowardBalance` reads. Read
    // as pending, approved by the other call, then saved as rejected — and for
    // a repayment the owner is told the money was recorded while the row says
    // rejected, so the advance stays outstanding and the person is charged for
    // it twice.
    const updated = await StaffAdjustment.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'approval.status': 'pending' },
      {
        $set: {
          approval: {
            status: 'rejected',
            by: req.user?.id ?? null,
            byName: req.user?.name || '',
            at: new Date(),
            note: req.body?.note ?? '',
          },
        },
      },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(409).json({ error: 'This adjustment is no longer pending' });

    await notifyAdvanceOutcome(updated, 'Advance rejected');
    return res.json(updated.toObject());
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function voidAdjustment(req, res, next) {
  try {
    const { restaurantId, head } = await ownerOfRow(req);
    if (!head) return res.status(404).json({ error: 'No such adjustment' });

    const write = async () => {
      const doc = await StaffAdjustment.findOne({ _id: req.params.id, restaurantId });
      if (!doc) return res.status(404).json({ error: 'No such adjustment' });
      if (doc.approval.status !== 'approved') {
        return res.status(400).json({ error: 'Only an approved adjustment can be voided' });
      }
      // A row stamped with a payRunId was written by a pay run, describing
      // money already withheld from a wage that was paid. Void was designed
      // for hand-recorded rows, where "this was a mistake" is coherent — it
      // is not coherent about a withholding that physically happened, and
      // voiding it would re-arm the same recovery for next month's run.
      if (doc.payRunId) {
        return res.status(400).json({
          error: 'This row was written by a pay run and cannot be voided — correct it with an adjustment instead',
        });
      }
      if (doc.voided.isVoided) return res.status(400).json({ error: 'Already voided' });
      // Money an Ops case wrote is undone by reversing the case: voiding it here
      // would leave the case `applied` with no money behind it.
      if (doc.opsCaseId) {
        return res.status(409).json({ error: 'This came from an Ops case — reverse the case instead' });
      }

      const updated = await StaffAdjustment.findOneAndUpdate(
        { _id: doc._id, restaurantId, 'approval.status': 'approved', 'voided.isVoided': false, payRunId: null, opsCaseId: null },
        {
          $set: {
            voided: {
              isVoided: true,
              by: req.user?.id ?? null,
              byName: req.user?.name || '',
              at: new Date(),
              reason: req.body?.reason ?? '',
            },
          },
        },
        { new: true, runValidators: true }
      );
      if (!updated) return res.status(409).json({ error: 'Already voided' });

      return res.json(updated.toObject());
    };

    /**
     * Voiding moves the same figure the approval path guards against.
     *
     * Voiding an advance LOWERS the outstanding balance, and it is the one
     * operation that can strand an approved repayment above it — the ledger's
     * documented route to an `overRecovered`. Voiding a repayment raises the
     * balance back. Either one racing a repayment approval decides money, so
     * both take the lease. An incentive moves neither figure and is left to
     * run unqueued rather than made to wait behind them.
     */
    return head.kind === 'incentive'
      ? await write()
      : await withLedgerLock(restaurantId, head.staffId, write);
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function markIncentivePaid(req, res, next) {
  try {
    const { restaurantId, doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    if (doc.kind !== 'incentive') {
      return res.status(400).json({ error: 'Only an incentive can be marked paid' });
    }
    // A voided row is not a candidate for payment at all -- check this before
    // (and regardless of) approval.status, which a void deliberately leaves
    // at 'approved'. Without this, a voided-but-approved incentive could be
    // marked paid: simultaneously voided and paid, and this is the field a
    // future pay run reads to decide what actually gets disbursed.
    if (doc.voided.isVoided) {
      return res.status(400).json({ error: 'This incentive was voided and cannot be paid' });
    }
    if (doc.approval.status !== 'approved') {
      return res.status(400).json({ error: 'Only an approved incentive can be marked paid' });
    }
    if (doc.paidAt) return res.status(400).json({ error: 'Already paid' });

    // The four checks above are read-then-write, and `paidAt` is the field an
    // eventual pay run reads to decide what actually gets disbursed. A void
    // landing between the `voided` check and this write produced precisely the
    // state the comment above says must never happen: voided AND paid. The CAS
    // repeats every precondition atomically. It is the backstop, not a
    // replacement — the checks above stay so the ordinary refusals keep their
    // specific 400 messages instead of collapsing into one opaque conflict.
    const updated = await StaffAdjustment.findOneAndUpdate(
      {
        _id: req.params.id,
        restaurantId,
        kind: 'incentive',
        'approval.status': 'approved',
        'voided.isVoided': false,
        paidAt: null,
      },
      { $set: { paidAt: new Date() } },
      { new: true, runValidators: true }
    );
    if (!updated) {
      return res.status(409).json({ error: 'This incentive changed while it was being paid' });
    }

    return res.json(updated.toObject());
  } catch (err) {
    return respondToError(err, res, next);
  }
}

/** Owner marks a penalty as settled outside payroll. CAS on every precondition. */
export async function markPenaltySettled(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const updated = await StaffAdjustment.findOneAndUpdate(
      {
        _id: req.params.id,
        restaurantId,
        kind: 'penalty',
        settledAt: null,
        'voided.isVoided': { $ne: true },
      },
      { $set: { settledAt: new Date() } },
      { new: true, runValidators: true }
    );
    if (updated) return res.json(updated.toObject());
    const exists = await StaffAdjustment.exists({ _id: req.params.id, restaurantId });
    if (!exists) return res.status(404).json({ error: 'No such adjustment' });
    return res.status(409).json({ error: 'Only an unsettled, unvoided penalty can be marked settled' });
  } catch (err) {
    return respondToError(err, res, next);
  }
}
