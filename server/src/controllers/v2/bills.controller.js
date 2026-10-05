import mongoose from 'mongoose';
import SupplierInvoice, { EDITABLE_STATUSES, MAX_BILL_FILES, normaliseInvoiceNumber } from '../../models/v2/SupplierInvoice.js';
import Supplier from '../../models/Supplier.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { buildBill } from '../../services/v2/billCompute.js';
import { postInvoice, voidInvoice } from '../../services/v2/invoicePost.js';
import { taxModeFor } from '../../services/v2/billTax.js';

/** Supplier bills on inventory v2 (spec 2026-10-05 §6.2). Routes: billGuards in stock.routes.js. */

const TAX_MODES = new Set(['intra', 'inter', 'unregistered']);
const MATCH_STATUSES = new Set(['matched', 'suggested', 'unmatched', 'ignored']);
const isId = (v) => mongoose.isValidObjectId(v);
const fail = (status, message) => Object.assign(new Error(message), { status });

export function sendError(res, err, next) {
  if (err?.status && err.status < 500) {
    return res.status(err.status).json({ error: err.message, ...(err.existingId ? { existingId: err.existingId } : {}) });
  }
  if (err?.name === 'ValidationError') {
    return res.status(400).json({ error: Object.values(err.errors)[0]?.message || 'Invalid bill' });
  }
  return next(err);
}

const numOrNull = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const dateOrNull = (v) => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw fail(400, 'That date is not valid');
  return d;
};

/** Whitelist one incoming line. Unknown keys are dropped. */
export function pickLine(l = {}) {
  const ingredientId = isId(l.ingredientId) ? String(l.ingredientId) : null;
  const status = MATCH_STATUSES.has(l.match?.status) ? l.match.status : (ingredientId ? 'matched' : 'unmatched');
  return {
    ingredientId,
    supplierItemId: isId(l.supplierItemId) ? String(l.supplierItemId) : null,
    description: l.description ? String(l.description).slice(0, 300) : '',
    // Printed HSNs come as 0401.10 / 0401 10; keep the digits, drop anything that is not 4–8 of them.
    hsnCode: /^\d{4,8}$/.test(String(l.hsnCode ?? '').replace(/\D/g, '')) ? String(l.hsnCode).replace(/\D/g, '') : null,
    billedQty: Number(l.billedQty) || 0,
    billedUnit: l.billedUnit ? String(l.billedUnit).slice(0, 30) : null,
    packSize: numOrNull(l.packSize),
    mrp: numOrNull(l.mrp),
    unitPrice: Number(l.unitPrice) || 0,
    discount: Number(l.discount) || 0,
    gstRatePercent: numOrNull(l.gstRatePercent),
    cess: Number(l.cess) || 0,
    billedLineTotal: numOrNull(l.billedLineTotal),
    match: {
      status,
      confidence: numOrNull(l.match?.confidence),
      by: ['alias', 'name', 'user'].includes(l.match?.by) ? l.match.by : 'user',
    },
  };
}

async function checkSupplier(restaurantId, supplierId) {
  if (supplierId === null || supplierId === undefined || supplierId === '') return null;
  if (!isId(supplierId)) throw fail(400, 'Supplier not found');
  const s = await Supplier.findOne({ _id: supplierId, restaurantId }).select('_id').lean();
  if (!s) throw fail(400, 'Supplier not found');
  return String(s._id);
}

async function duplicateWarning(restaurantId, supplierId, invoiceNumber, excludeId) {
  const norm = normaliseInvoiceNumber(invoiceNumber);
  if (!supplierId || !norm) return null;
  const hit = await SupplierInvoice.findOne({
    restaurantId, supplierId, invoiceNumberNorm: norm, status: 'posted', ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).select('_id').lean();
  return hit ? `Bill ${invoiceNumber} from this supplier is already posted` : null;
}

export async function billsConfig(req, res, next) {
  try {
    assertRestaurantMatch(req);
    res.json({ extractionEnabled: process.env.INVOICE_EXTRACTION_ENABLED === 'true', maxFiles: MAX_BILL_FILES });
  } catch (err) { sendError(res, err, next); }
}

export async function listBills(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const q = req.query || {};
    const filter = { restaurantId };
    if (q.supplierId) { if (!isId(q.supplierId)) throw fail(400, 'Supplier not found'); filter.supplierId = q.supplierId; }
    if (q.poId) { if (!isId(q.poId)) throw fail(400, 'Purchase order not found'); filter.poId = q.poId; }
    if (q.status) filter.status = { $in: String(q.status).split(',').map((s) => s.trim()).filter(Boolean) };
    if (q.from || q.to) {
      filter.invoiceDate = {};
      if (q.from) filter.invoiceDate.$gte = dateOrNull(q.from);
      if (q.to) { const to = dateOrNull(q.to); to.setUTCHours(23, 59, 59, 999); filter.invoiceDate.$lte = to; }
    }
    const rows = await SupplierInvoice.find(filter)
      .sort({ invoiceDate: -1, createdAt: -1, _id: -1 }).limit(200)
      .select('supplierId supplierNameRaw invoiceNumber invoiceDate status source poId totals lines._id files.url createdAt')
      .lean();
    const supplierIds = [...new Set(rows.map((r) => r.supplierId && String(r.supplierId)).filter(Boolean))];
    const names = new Map((await Supplier.find({ _id: { $in: supplierIds } }).select('name').lean()).map((s) => [String(s._id), s.name]));
    res.json({
      bills: rows.map(({ lines, files, ...r }) => ({
        ...r, supplierName: r.supplierId ? names.get(String(r.supplierId)) ?? null : null, lineCount: lines.length, fileCount: files.length,
      })),
    });
  } catch (err) { sendError(res, err, next); }
}

async function loadBill(restaurantId, billId) {
  if (!isId(billId)) throw fail(404, 'Bill not found');
  const bill = await SupplierInvoice.findOne({ _id: billId, restaurantId }).lean();
  if (!bill) throw fail(404, 'Bill not found');
  return bill;
}

export async function getBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    const ingIds = [...new Set(bill.lines.map((l) => l.ingredientId && String(l.ingredientId)).filter(Boolean))];
    const [supplier, ingredients] = await Promise.all([
      bill.supplierId ? Supplier.findById(bill.supplierId).select('name').lean() : null,
      ingIds.length ? Ingredient.find({ _id: { $in: ingIds }, restaurantId }).select('name unit').lean() : [],
    ]);
    res.json({ bill, supplierName: supplier?.name ?? null, ingredients });
  } catch (err) { sendError(res, err, next); }
}

export async function createBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const b = req.body || {};
    const supplierId = await checkSupplier(restaurantId, b.supplierId);
    const resolved = await taxModeFor(restaurantId, supplierId);
    const taxMode = TAX_MODES.has(b.taxMode) ? b.taxMode : resolved.taxMode;
    const built = buildBill({ lines: (b.lines || []).map(pickLine), taxMode, billedGrandTotal: b.billedGrandTotal });
    const bill = await SupplierInvoice.create({
      restaurantId, supplierId,
      invoiceNumber: b.invoiceNumber ? String(b.invoiceNumber).trim() : '',
      invoiceDate: dateOrNull(b.invoiceDate), dueDate: dateOrNull(b.dueDate),
      source: b.source === 'upload' ? 'upload' : 'manual',
      taxMode, lines: built.lines, totals: built.totals, checks: built.checks,
      notes: b.notes ? String(b.notes).slice(0, 1000) : undefined,
      createdBy: req.user?.id,
    });
    const dup = await duplicateWarning(restaurantId, supplierId, bill.invoiceNumber, bill._id);
    res.status(201).json({ bill: bill.toObject(), warnings: [...resolved.warnings, ...(dup ? [dup] : [])] });
  } catch (err) { sendError(res, err, next); }
}

export async function updateBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const current = await loadBill(restaurantId, req.params.billId);
    if (!EDITABLE_STATUSES.includes(current.status)) throw fail(409, 'This bill can no longer be edited');
    const b = req.body || {};
    const set = {};
    let supplierId = current.supplierId ? String(current.supplierId) : null;
    if ('supplierId' in b) { supplierId = await checkSupplier(restaurantId, b.supplierId); set.supplierId = supplierId; }
    if ('invoiceNumber' in b) {
      set.invoiceNumber = b.invoiceNumber ? String(b.invoiceNumber).trim() : '';
      set.invoiceNumberNorm = normaliseInvoiceNumber(set.invoiceNumber);
    }
    if ('invoiceDate' in b) set.invoiceDate = dateOrNull(b.invoiceDate);
    if ('dueDate' in b) set.dueDate = dateOrNull(b.dueDate);
    if ('notes' in b) set.notes = b.notes ? String(b.notes).slice(0, 1000) : '';

    const resolved = await taxModeFor(restaurantId, supplierId);
    let taxMode = current.taxMode;
    if (TAX_MODES.has(b.taxMode)) taxMode = b.taxMode;
    else if ('supplierId' in b) taxMode = resolved.taxMode;
    const lines = Array.isArray(b.lines) ? b.lines.map(pickLine) : current.lines.map(pickLine);
    const billedGrandTotal = 'billedGrandTotal' in b ? b.billedGrandTotal : current.totals?.billedGrandTotal ?? null;
    const built = buildBill({ lines, taxMode, billedGrandTotal });
    Object.assign(set, { taxMode, lines: built.lines, totals: built.totals, checks: built.checks });
    if (current.status === 'failed') set.status = 'review';

    const bill = await SupplierInvoice.findOneAndUpdate(
      { _id: current._id, restaurantId, status: { $in: EDITABLE_STATUSES } },
      { $set: set, $inc: { editSeq: 1 } },
      { new: true, runValidators: true },
    ).lean();
    if (!bill) throw fail(409, 'This bill can no longer be edited');
    const dup = await duplicateWarning(restaurantId, supplierId, bill.invoiceNumber, bill._id);
    res.json({ bill, warnings: [...resolved.warnings, ...(dup ? [dup] : [])] });
  } catch (err) { sendError(res, err, next); }
}

export async function postBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const out = await postInvoice({ restaurantId, invoiceId: req.params.billId, userId: req.user?.id });
    res.json(out);
  } catch (err) { sendError(res, err, next); }
}

export async function voidBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const out = await voidInvoice({ restaurantId, invoiceId: req.params.billId, userId: req.user?.id, role: req.user?.role, reason: req.body?.reason });
    res.json(out);
  } catch (err) { sendError(res, err, next); }
}
