import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

const VALID_TYPES = ['expense', 'withdrawal', 'deposit'];
const VALID_MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function createExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const b = req.body || {};

    const type = String(b.type || '');
    if (!VALID_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid type' });

    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be greater than 0' });

    const paymentMode = String(b.paymentMode || '');
    if (!VALID_MODES.includes(paymentMode)) return res.status(400).json({ error: 'Invalid paymentMode' });

    if ((type === 'expense' || type === 'withdrawal') && !b.category) {
      return res.status(400).json({ error: 'category is required for an expense or withdrawal' });
    }

    const recorderName = req.user?.name || req.user?.email || '';
    const now = new Date();

    const doc = {
      restaurantId,
      type,
      amount,
      occurredAt: b.occurredAt ? new Date(b.occurredAt) : now,
      category: b.category || null,
      subCategory: b.subCategory || '',
      paymentMode,
      paidTo: b.paidTo || '',
      supplierId: b.supplierId || null,
      spentBy: {
        staffId: b.spentBy?.staffId || null,
        name: b.spentBy?.name || recorderName, // defaults to the recorder
      },
      recordedBy: { userId: req.user?.id || null, name: recorderName, role: req.user?.role || '' },
      // M1: every entry auto-approved. Threshold approval arrives in M2.
      approval: { status: 'approved', by: req.user?.id || null, byName: recorderName, at: now, note: '' },
      notes: b.notes || '',
      receiptUrl: b.receiptUrl || '',
    };

    const created = await Expense.create(doc);
    res.status(201).json(created);
  } catch (err) { next(err); }
}

export async function getExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const exp = await Expense.findOne({ _id: req.params.id, restaurantId }).lean();
    if (!exp) return res.status(404).json({ error: 'Expense not found' });
    res.json(exp);
  } catch (err) { next(err); }
}

export async function listExpenses(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    const match = { restaurantId: new mongoose.Types.ObjectId(restaurantId) };

    if (q.type && VALID_TYPES.includes(q.type)) match.type = q.type;
    if (q.paymentMode && VALID_MODES.includes(q.paymentMode)) match.paymentMode = q.paymentMode;
    if (q.category) match.category = new mongoose.Types.ObjectId(String(q.category));
    if (q.spentBy) match['spentBy.staffId'] = new mongoose.Types.ObjectId(String(q.spentBy));
    if (q.approvalStatus) match['approval.status'] = q.approvalStatus;
    if (q.includeVoided !== 'true') match['voided.isVoided'] = { $ne: true };

    if (q.from || q.to) {
      match.occurredAt = {};
      if (q.from) match.occurredAt.$gte = new Date(`${q.from}T00:00:00.000Z`);
      if (q.to) match.occurredAt.$lt = new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
    }

    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      Expense.find(match).sort({ occurredAt: -1, createdAt: -1 }).skip(skip).limit(limit)
        .populate('category', 'name kind').lean(),
      Expense.countDocuments(match),
    ]);

    res.json({ expenses: rows, total, page, pages: Math.ceil(total / limit) });
  } catch (err) { next(err); }
}

export async function voidExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const reason = String(req.body?.reason || '').trim();
    const updated = await Expense.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'voided.isVoided': { $ne: true } },
      { $set: { voided: { isVoided: true, by: req.user?.id || null, byName: req.user?.name || req.user?.email || '', at: new Date(), reason } } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Expense not found or already voided' });
    res.json(updated);
  } catch (err) { next(err); }
}
