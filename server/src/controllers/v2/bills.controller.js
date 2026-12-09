import crypto from 'node:crypto';
import mongoose from 'mongoose';
import SupplierInvoice, { EDITABLE_STATUSES, MAX_BILL_FILES, normaliseInvoiceNumber } from '../../models/v2/SupplierInvoice.js';
import Supplier from '../../models/Supplier.js';
import Ingredient from '../../models/v2/Ingredient.js';
import Restaurant from '../../models/Restaurant.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { buildBill } from '../../services/v2/billCompute.js';
import { postInvoice, voidInvoice } from '../../services/v2/invoicePost.js';
import { taxModeFor } from '../../services/v2/billTax.js';
import { billPayments } from '../../services/v2/supplierBooks.js';
import { billDeps } from '../../services/v2/billDeps.js';
import { packSizeFor } from '../../services/v2/normaliseExtraction.js';
import { runExtraction, MAX_ATTEMPTS } from '../../services/v2/billExtraction.service.js';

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

const UNBILLED_RECEIPT_DAYS = 14;
const MAX_UNBILLED_WARNINGS = 3;

/**
 * A delivery received on a PO without a bill already added stock. Posting the
 * same goods as a separate bill would add them again, so say so (F2).
 */
async function unbilledReceiptWarnings(restaurantId, supplierId, source) {
  if (!supplierId || source === 'po_receive') return [];
  const cutoff = new Date(Date.now() - UNBILLED_RECEIPT_DAYS * 24 * 3600 * 1000);
  const pos = await PurchaseOrderV2.find({
    restaurantId, supplierId, receipts: { $elemMatch: { at: { $gte: cutoff }, invoiceId: null } },
  }).select('poNumber receipts.at receipts.invoiceId').lean();
  return pos
    .map((po) => ({
      poNumber: po.poNumber,
      at: new Date(Math.max(...po.receipts.filter((r) => !r.invoiceId && new Date(r.at) >= cutoff).map((r) => new Date(r.at).getTime()))),
    }))
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_UNBILLED_WARNINGS)
    .map(({ poNumber, at }) => `${poNumber} from this supplier was received on ${at.toISOString().slice(0, 10)} without a bill — that delivery already added stock. Open the order and attach this bill there instead of posting it here.`);
}

/** Lines a person matched by hand during review have no pack size yet — work it out like the reader would. */
export async function fillPackSizes(restaurantId, lines) {
  const need = lines.filter((l) => l.ingredientId && (l.packSize === null || l.packSize === undefined) && l.match?.status !== 'ignored');
  if (!need.length) return [];
  const ings = await Ingredient.find({ _id: { $in: need.map((l) => l.ingredientId) }, restaurantId }).select('unit').lean();
  const unitOf = new Map(ings.map((i) => [String(i._id), i.unit]));
  const warnings = [];
  lines.forEach((l, i) => {
    if (!need.includes(l) || !unitOf.has(String(l.ingredientId))) return;
    const p = packSizeFor({ unit: l.billedUnit, description: l.description }, { unit: unitOf.get(String(l.ingredientId)) });
    l.packSize = p.packSize;
    if (p.warning) warnings.push(`Line ${i + 1}: ${p.warning}`);
  });
  return warnings;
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
    const postedSuppliers = [...new Set(rows.filter((r) => r.status === 'posted' && r.supplierId).map((r) => String(r.supplierId)))];
    const payments = await billPayments(restaurantId, postedSuppliers);
    res.json({
      bills: rows.map(({ lines, files, ...r }) => ({
        ...r, payment: r.status === 'posted' ? payments.get(String(r._id)) ?? null : null, supplierName: r.supplierId ? names.get(String(r.supplierId)) ?? null : null, lineCount: lines.length, fileCount: files.length,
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
    const payment = bill.status === 'posted' && bill.supplierId
      ? (await billPayments(restaurantId, [String(bill.supplierId)])).get(String(bill._id)) ?? null
      : null;
    res.json({ bill: { ...bill, payment }, supplierName: supplier?.name ?? null, ingredients });
  } catch (err) { sendError(res, err, next); }
}

export async function createBill(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const b = req.body || {};
    const supplierId = await checkSupplier(restaurantId, b.supplierId);
    const resolved = await taxModeFor(restaurantId, supplierId);
    const taxMode = TAX_MODES.has(b.taxMode) ? b.taxMode : resolved.taxMode;
    const lines = (b.lines || []).map(pickLine);
    const packWarnings = await fillPackSizes(restaurantId, lines);
    const built = buildBill({ lines, taxMode, billedGrandTotal: b.billedGrandTotal });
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
    const unbilled = await unbilledReceiptWarnings(restaurantId, supplierId, bill.source);
    res.status(201).json({ bill: bill.toObject(), warnings: [...resolved.warnings, ...packWarnings, ...(dup ? [dup] : []), ...unbilled] });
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
    const packWarnings = await fillPackSizes(restaurantId, lines);
    const billedGrandTotal = 'billedGrandTotal' in b ? b.billedGrandTotal : current.totals?.billedGrandTotal ?? null;
    const built = buildBill({ lines, taxMode, billedGrandTotal });
    Object.assign(set, { taxMode, lines: built.lines, totals: built.totals, checks: built.checks });
    // An empty failed bill stays failed, so "Try again" is still offered (M1).
    if (current.status === 'failed' && built.lines.length > 0) set.status = 'review';

    const bill = await SupplierInvoice.findOneAndUpdate(
      { _id: current._id, restaurantId, status: { $in: EDITABLE_STATUSES } },
      { $set: set, $inc: { editSeq: 1 } },
      { new: true, runValidators: true },
    ).lean();
    if (!bill) throw fail(409, 'This bill can no longer be edited');
    const dup = await duplicateWarning(restaurantId, supplierId, bill.invoiceNumber, bill._id);
    const unbilled = await unbilledReceiptWarnings(restaurantId, supplierId, bill.source);
    res.json({ bill, warnings: [...resolved.warnings, ...packWarnings, ...(dup ? [dup] : []), ...unbilled] });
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

const BY_EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };
const ALLOWED = new Set(Object.values(BY_EXT));
const EXT_FOR = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // Claude's per-image limit

/** Browsers send PDFs and photos as application/octet-stream often enough; fall back to the extension. */
export function resolveBillMime({ mimetype, originalname }) {
  if (ALLOWED.has(mimetype)) return mimetype;
  const ext = String(originalname || '').split('.').pop().toLowerCase();
  return BY_EXT[ext] || null;
}

export async function addBillFile(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    if (!EDITABLE_STATUSES.includes(bill.status)) throw fail(409, 'This bill can no longer be edited');
    const file = req.file;
    if (!file?.buffer?.length) throw fail(400, 'Add a photo or PDF of the bill first');
    const contentType = resolveBillMime(file);
    if (!contentType) throw fail(400, 'Upload a JPEG, PNG, WebP or PDF file');
    if (contentType !== 'application/pdf' && file.size > MAX_IMAGE_BYTES) throw fail(400, 'This photo is too large — retake it or upload a smaller one');
    if (bill.files.length >= MAX_BILL_FILES) throw fail(400, `A bill can have at most ${MAX_BILL_FILES} files`);

    const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const key = `supplier-bills/${restaurantId}/${crypto.randomUUID()}.${EXT_FOR[contentType]}`;
    let url;
    try {
      url = await billDeps.putObject({ key, body: file.buffer, contentType });
    } catch (e) {
      if (/storage/i.test(e.message || '')) return res.status(503).json({ error: 'Bill storage is not configured' });
      throw e;
    }
    const entry = { url, key, name: String(file.originalname || 'bill').slice(0, 255), contentType, bytes: file.size, sha256, uploadedAt: new Date() };
    // `files.<max-1>` must not exist: two uploads racing for the last slot cannot both win.
    const updated = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: EDITABLE_STATUSES }, [`files.${MAX_BILL_FILES - 1}`]: { $exists: false } },
      { $push: { files: entry }, $inc: { editSeq: 1 } },
      { new: true },
    ).lean();
    if (!updated) throw fail(400, `A bill can have at most ${MAX_BILL_FILES} files`);
    const dup = await SupplierInvoice.findOne({ restaurantId, _id: { $ne: bill._id }, status: { $ne: 'voided' }, 'files.sha256': sha256 })
      .select('invoiceNumber status').lean();
    res.status(201).json({ bill: updated, duplicateOf: dup ? { id: String(dup._id), invoiceNumber: dup.invoiceNumber, status: dup.status } : null });
  } catch (err) { sendError(res, err, next); }
}

export async function removeBillFile(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    if (!EDITABLE_STATUSES.includes(bill.status)) throw fail(409, 'This bill can no longer be edited');
    const target = bill.files[Number(req.params.index)];
    if (!target) throw fail(404, 'File not found');
    // The stored object is kept: bills are financial records, and the key is unguessable.
    const updated = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: EDITABLE_STATUSES } },
      { $pull: { files: { key: target.key } }, $inc: { editSeq: 1 } },
      { new: true },
    ).lean();
    if (!updated) throw fail(409, 'This bill can no longer be edited');
    res.json({ bill: updated });
  } catch (err) { sendError(res, err, next); }
}

const READABLE = ['draft', 'failed'];
const MAX_READ_BYTES = 20 * 1024 * 1024;

export async function startBillExtraction(req, res, next) {
  try {
    if (process.env.INVOICE_EXTRACTION_ENABLED !== 'true') return res.status(404).json({ error: 'Not found' });
    const restaurantId = assertRestaurantMatch(req);
    const bill = await loadBill(restaurantId, req.params.billId);
    if (!READABLE.includes(bill.status)) throw fail(409, 'This bill has already been read');
    if (!bill.files.length) throw fail(400, 'Add a photo or PDF of the bill first');
    if (bill.lines.length) throw fail(409, 'This bill already has lines — finish it by hand');
    if (bill.files.reduce((s, f) => s + (f.bytes || 0), 0) > MAX_READ_BYTES) throw fail(400, 'These files are too large to read together — upload fewer pages');
    if ((bill.extraction?.attempts || 0) >= MAX_ATTEMPTS) throw fail(409, `Tried ${MAX_ATTEMPTS} times — enter this bill by hand`);
    // Claim first, so a double tap or a lost race never spends the AI budget.
    const claimed = await SupplierInvoice.findOneAndUpdate(
      { _id: bill._id, restaurantId, status: { $in: READABLE }, lines: { $size: 0 }, 'extraction.attempts': { $not: { $gte: MAX_ATTEMPTS } } },
      { $set: { status: 'extracting', 'extraction.startedAt': new Date(), 'extraction.error': null }, $inc: { 'extraction.attempts': 1, editSeq: 1 } },
      { new: true },
    ).lean();
    if (!claimed) throw fail(409, 'This bill has already been read');
    const restaurant = await Restaurant.findById(restaurantId).select('plan.tier').lean();
    if (!(await billDeps.checkBudget(restaurantId, restaurant?.plan?.tier))) {
      await SupplierInvoice.updateOne(
        { _id: bill._id, status: 'extracting' },
        { $set: { status: bill.status, 'extraction.startedAt': bill.extraction?.startedAt ?? null }, $inc: { 'extraction.attempts': -1 } },
      );
      return res.status(429).json({ error: 'Daily AI limit reached. Try again tomorrow.', code: 'BRAIN_BUDGET' });
    }
    res.status(202).json({ id: String(claimed._id) });
    runExtraction(claimed._id).catch((err) => console.error('[billExtraction] run failed:', err.message));
  } catch (err) { sendError(res, err, next); }
}
