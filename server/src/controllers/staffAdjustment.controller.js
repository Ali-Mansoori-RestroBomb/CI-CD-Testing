import mongoose from 'mongoose';
import Staff from '../models/Staff.js';
import StaffAdjustment, { ADJUSTMENT_KINDS, RECORDABLE_PAYMENT_MODES } from '../models/StaffAdjustment.js';
import { computeBalances } from '../services/adjustmentBalance.service.js';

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
 * All five handlers reach the same collection through `doc.save()` or
 * `create()`, so a malformed payload is the caller's fault in every one of
 * them — not only in `recordAdjustment`, where the catch happened to be
 * written first. Five copies of the block is how the fifth one gets forgotten.
 */
function respondToError(err, res, next) {
  if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
  if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
  return next(err);
}

/** Every row for one person, so a balance can be derived from its own history. */
const rowsFor = (restaurantId, staffId) =>
  StaffAdjustment.find({ restaurantId, staffId }).lean();

export async function recordAdjustment(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const isOwner = req.user?.role === 'owner'; // fails CLOSED on a missing role
    const b = req.body || {};

    if (!ADJUSTMENT_KINDS.includes(b.kind)) {
      return res.status(400).json({ error: `kind must be one of ${ADJUSTMENT_KINDS.join(', ')}` });
    }
    if (!RECORDABLE_PAYMENT_MODES.includes(b.paymentMode)) {
      return res.status(400).json({ error: `paymentMode must be one of ${RECORDABLE_PAYMENT_MODES.join(', ')}` });
    }
    if (!Number.isFinite(b.amount) || b.amount <= 0) {
      return res.status(400).json({ error: 'amount must be greater than 0' });
    }

    // Checked before the lookup, not left to Mongoose: an unusable id reaches
    // the query as a CastError and surfaces as a 500 on a write endpoint that
    // moves money. Same shape project A uses for joinedOn/exitedOn — name the
    // field, refuse with 400.
    if (!mongoose.Types.ObjectId.isValid(String(b.staffId))) {
      return res.status(400).json({ error: 'staffId must be a valid id' });
    }

    // Scoped lookup — a staffId from another restaurant must not resolve. It
    // is a TENANCY check, not an input guard: the id it is handed is already
    // known to be well-formed (above), because on its own this lookup would
    // happily run an operator object like `{ $ne: null }` as a query and
    // match somebody arbitrary.
    const person = await Staff.findOne({ _id: b.staffId, restaurantId }).select('_id').lean();
    if (!person) return res.status(404).json({ error: 'No such team member' });

    // A repayment bigger than the debt is a data-entry error. Refusing it
    // surfaces the mistake; clamping it silently would hide one.
    if (b.kind === 'repayment') {
      const { advanceOutstanding } = computeBalances(await rowsFor(restaurantId, b.staffId));
      if (b.amount > advanceOutstanding) {
        return res.status(400).json({
          error: `Repayment exceeds the outstanding advance of ${advanceOutstanding}`,
        });
      }
    }

    const now = new Date();
    const doc = await StaffAdjustment.create({
      restaurantId,
      staffId: b.staffId,
      kind: b.kind,
      amount: b.amount,
      occurredAt: b.occurredAt ? new Date(b.occurredAt) : now,
      paymentMode: b.paymentMode,
      note: b.note ?? '',
      // No sense queueing a request to the only person who can grant it.
      approval: isOwner
        ? { status: 'approved', by: req.user?.id ?? null, byName: req.user?.name || '', at: now, note: '' }
        : { status: 'pending' },
      // Attribution comes from the request, so it is only ever a PERSON. When
      // C3's pay run writes repayment rows server-side there is no `req.user`
      // and every one of them lands unattributed — the pay run has to pass a
      // synthetic actor of its own (and stamp `payRunId`) rather than reuse
      // this path as it stands.
      recordedBy: { userId: req.user?.id ?? null, name: req.user?.name || '', role: req.user?.role || '' },
    });

    return res.json(doc.toObject());
  } catch (err) {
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
      if (b.advanceOutstanding > 0 || b.incentiveOwed > 0 || b.overRecovered > 0) {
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

export async function approveAdjustment(req, res, next) {
  try {
    const { restaurantId, doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    if (doc.approval.status !== 'pending') {
      return res.status(400).json({ error: `This adjustment is already ${doc.approval.status}` });
    }

    // Re-read rather than trust what the client last saw: two approvals racing
    // must not both land and drive a balance negative.
    if (doc.kind === 'repayment') {
      const { advanceOutstanding } = computeBalances(await rowsFor(restaurantId, doc.staffId));
      if (doc.amount > advanceOutstanding) {
        return res.status(400).json({
          error: `Approving this would exceed the outstanding advance of ${advanceOutstanding}`,
        });
      }
    }

    doc.approval = {
      status: 'approved',
      by: req.user?.id ?? null,
      byName: req.user?.name || '',
      at: new Date(),
      note: req.body?.note ?? '',
    };
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function rejectAdjustment(req, res, next) {
  try {
    const { doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    // Reject is for a request. An approved row is already a fact — void it.
    if (doc.approval.status !== 'pending') {
      return res.status(400).json({ error: 'Only a pending adjustment can be rejected' });
    }
    doc.approval = {
      status: 'rejected',
      by: req.user?.id ?? null,
      byName: req.user?.name || '',
      at: new Date(),
      note: req.body?.note ?? '',
    };
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function voidAdjustment(req, res, next) {
  try {
    const { doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    if (doc.approval.status !== 'approved') {
      return res.status(400).json({ error: 'Only an approved adjustment can be voided' });
    }
    if (doc.voided.isVoided) return res.status(400).json({ error: 'Already voided' });

    doc.voided = {
      isVoided: true,
      by: req.user?.id ?? null,
      byName: req.user?.name || '',
      at: new Date(),
      reason: req.body?.reason ?? '',
    };
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    return respondToError(err, res, next);
  }
}

export async function markIncentivePaid(req, res, next) {
  try {
    const { doc } = await findOwnRow(req);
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

    doc.paidAt = new Date();
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    return respondToError(err, res, next);
  }
}
