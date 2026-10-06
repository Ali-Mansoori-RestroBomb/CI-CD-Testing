import mongoose from 'mongoose';
import Supplier from '../models/Supplier.js';
import Restaurant from '../models/Restaurant.js';
import SupplierPayment from '../models/SupplierPayment.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import {
  ServiceError, supplierDues, supplierStatement, previewPayment, createPayment, voidPayment, applyAdvance,
} from '../services/supplierCredit/supplierCredit.service.js';
import { purchaseLedger } from '../services/supplierCredit/purchaseLedger.service.js';

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden'); err.status = 403; throw err;
  }
  return restaurantId;
}
const fail = (res, next, err) => (err instanceof ServiceError ? res.status(err.status).json({ error: err.message }) : next(err));
const actor = (req) => ({ userId: req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id)) ? new mongoose.Types.ObjectId(String(req.user.id)) : null, name: req.user?.name || req.user?.email || '', role: req.user?.role || '', via: 'outlet' });

/** YYYY-MM-DD range → [start, end) on this outlet's business day. Null when not given. */
export async function businessRange(restaurantId, from, to) {
  if (!from && !to) return { from: null, to: null };
  const r = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart').lean();
  const tz = r?.settings?.timezone || 'Asia/Kolkata';
  const off = businessDayOffsetMinutes(r);
  const f = String(from || to); const t = String(to || from);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new ServiceError(400, 'Dates must be YYYY-MM-DD');
  return { from: dateRangeInTZ(f, tz, undefined, off).start, to: dateRangeInTZ(t, tz, undefined, off).end };
}

export async function getDues(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rows = await supplierDues({ restaurantIds: [restaurantId] });
    const ids = rows.map((r) => r.supplierId).filter(Boolean);
    const names = new Map((await Supplier.find({ _id: { $in: ids } }).select('name').lean()).map((s) => [String(s._id), s.name]));
    res.json({ suppliers: rows.map((r) => ({ ...r, name: r.supplierId ? (names.get(r.supplierId) || 'Supplier') : 'No supplier' })) });
  } catch (err) { fail(res, next, err); }
}

export async function getStatement(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { supplierId } = req.params;
    const { from, to } = await businessRange(restaurantId, req.query.from, req.query.to);
    const sup = await Supplier.findOne({ _id: supplierId, restaurantId }).select('name').lean();
    if (!sup) throw new ServiceError(404, 'Supplier not found');
    const st = await supplierStatement({ restaurantIds: [restaurantId], supplierIds: [supplierId], from, to });
    res.json({ supplier: { id: supplierId, name: sup.name }, ...st });
  } catch (err) { fail(res, next, err); }
}

const paymentInput = (req, restaurantId) => ({
  scope: { restaurantId }, supplierId: req.body?.supplierId, amount: req.body?.amount, paidAt: req.body?.paidAt,
  mode: req.body?.mode, cashSource: req.body?.cashSource, allocations: req.body?.allocations,
  note: req.body?.note, receiptUrl: req.body?.receiptUrl, recordedBy: actor(req),
});

export async function previewPaymentHandler(req, res, next) {
  try { const restaurantId = assertAccess(req); res.json(await previewPayment(paymentInput(req, restaurantId))); }
  catch (err) { fail(res, next, err); }
}

export async function createPaymentHandler(req, res, next) {
  try { const restaurantId = assertAccess(req); res.status(201).json(await createPayment(paymentInput(req, restaurantId))); }
  catch (err) { fail(res, next, err); }
}

export async function listPayments(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { from, to } = await businessRange(restaurantId, req.query.from, req.query.to);
    const match = { restaurantId: new mongoose.Types.ObjectId(restaurantId), 'voided.isVoided': { $ne: true } };
    if (from) match.paidAt = { $gte: from, $lt: to };
    const rows = await SupplierPayment.find(match).sort({ paidAt: -1 }).limit(500).populate('supplierId', 'name').lean();
    res.json({ payments: rows });
  } catch (err) { fail(res, next, err); }
}

export async function voidPaymentHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    res.json(await voidPayment({ paymentId: req.params.id, scope: { restaurantId }, actor: actor(req), reason: req.body?.reason }));
  } catch (err) { fail(res, next, err); }
}

export async function applyAdvanceHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    res.json(await applyAdvance({ paymentId: req.params.id, scope: { restaurantId } }));
  } catch (err) { fail(res, next, err); }
}

export async function getPurchases(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    if (!q.from || !q.to) throw new ServiceError(400, 'Pick a date range');
    const { from, to } = await businessRange(restaurantId, q.from, q.to);
    res.json(await purchaseLedger({ restaurantIds: [restaurantId], from, to, supplierId: q.supplierId, item: q.item, mode: q.mode, page: q.page, all: q.all === '1' }));
  } catch (err) { fail(res, next, err); }
}
