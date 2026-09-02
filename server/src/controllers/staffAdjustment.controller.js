import Staff from '../models/Staff.js';
import StaffAdjustment, { ADJUSTMENT_KINDS, PAYMENT_MODES } from '../models/StaffAdjustment.js';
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
    if (!PAYMENT_MODES.includes(b.paymentMode)) {
      return res.status(400).json({ error: `paymentMode must be one of ${PAYMENT_MODES.join(', ')}` });
    }
    if (!Number.isFinite(b.amount) || b.amount <= 0) {
      return res.status(400).json({ error: 'amount must be greater than 0' });
    }

    // Scoped lookup — a staffId from another restaurant must not resolve.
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
      recordedBy: { userId: req.user?.id ?? null, name: req.user?.name || '', role: req.user?.role || '' },
    });

    return res.json(doc.toObject());
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    return next(err);
  }
}

export async function listAdjustments(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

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
      if (b.advanceOutstanding > 0 || b.incentiveOwed > 0) {
        balances.push({ staffId: key, name: nameById.get(key) || '', ...b });
      }
    }

    return res.json({ rows, balances });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
