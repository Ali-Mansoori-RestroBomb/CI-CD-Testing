import SupplierInvoice, { normaliseInvoiceNumber } from '../../models/v2/SupplierInvoice.js';
import Supplier from '../../models/Supplier.js';
import Ingredient from '../../models/v2/Ingredient.js';
import SupplierItem from '../../models/v2/SupplierItem.js';
import Restaurant from '../../models/Restaurant.js';
import { billDeps } from './billDeps.js';
import { normaliseExtraction } from './normaliseExtraction.js';
import { buildBill } from './billCompute.js';

/**
 * In-process bill reading (spec §7 step 7), the menu-extraction pattern: the
 * controller claims the bill (status → extracting) and returns 202; this runs
 * after. Every write is conditional on status 'extracting', so a sweep or a
 * person who moved on is never overwritten by a late answer.
 */

export const STALE_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 3;

export const EXTRACTION_MESSAGES = {
  refused: 'This bill could not be read automatically. Enter it by hand.',
  incomplete: 'The bill was too long to read in one go — upload fewer pages.',
  unreadable: 'The photo is too blurry to read — retake it in good light.',
  bad_output: 'Reading the bill went wrong — try again.',
  timeout: 'Reading the bill took too long — try again.',
  rate_limited: 'Bill reading is busy right now — try again in a minute.',
  provider_unavailable: 'Bill reading is unavailable right now — try again in a minute.',
  provider_error: 'Reading the bill went wrong — try again.',
  bad_request: 'This file could not be read — upload a JPEG, PNG or PDF of the bill.',
  not_configured: 'Bill reading is not set up on this server. Enter the bill by hand.',
  fetch_failed: 'The uploaded file could not be opened — upload it again.',
  interrupted: 'Reading was interrupted — try again.',
};

async function fail(bill, code, startedAt, extra = {}) {
  await SupplierInvoice.updateOne(
    { _id: bill._id, status: 'extracting' },
    { $set: {
      status: 'failed',
      'extraction.error': EXTRACTION_MESSAGES[code] || EXTRACTION_MESSAGES.provider_error,
      'extraction.at': new Date(),
      'extraction.durationMs': Date.now() - startedAt,
      ...extra,
    } },
  );
}

export async function runExtraction(billId) {
  const bill = await SupplierInvoice.findById(billId).lean();
  if (!bill || bill.status !== 'extracting') return;
  const startedAt = Date.now();

  let files;
  try {
    files = await Promise.all(bill.files.map(async (f) => ({ contentType: f.contentType, data: await billDeps.fetchBytes(f.url) })));
  } catch {
    return fail(bill, 'fetch_failed', startedAt);
  }

  const res = await billDeps.extract(files);
  const meta = { 'extraction.model': res.model ?? null, 'extraction.usage': { inputTokens: res.usage?.inputTokens ?? null, outputTokens: res.usage?.outputTokens ?? null } };
  if (!res.ok) return fail(bill, res.error, startedAt, meta);

  const rid = bill.restaurantId;
  const [suppliers, supplierItems, ingredients, restaurant] = await Promise.all([
    Supplier.find({ restaurantId: rid, isActive: { $ne: false } }).select('name gstin stateCode').lean(),
    SupplierItem.find({ restaurantId: rid, isActive: true }).select('supplierId ingredientId aliases supplierItemName packSize').lean(),
    Ingredient.find({ restaurantId: rid, isActive: { $ne: false }, kind: { $ne: 'made' } }).select('name unit').lean(),
    Restaurant.findById(rid).select('gstin stateCode').lean(),
  ]);

  let norm; let built;
  try {
    norm = normaliseExtraction(res.bill, {
      suppliers, supplierItems, ingredients, restaurant: restaurant || {},
      currentSupplierId: bill.supplierId ? String(bill.supplierId) : null,
    });
    built = buildBill({ lines: norm.lines, taxMode: norm.taxMode, billedGrandTotal: norm.billedGrandTotal });
  } catch (err) {
    console.error(`[billExtraction] normalise failed for bill ${bill._id}:`, err.message);
    return fail(bill, 'bad_output', startedAt, meta);
  }

  const invoiceNumber = bill.invoiceNumber || norm.invoiceNumber;
  await SupplierInvoice.updateOne(
    { _id: bill._id, status: 'extracting' },
    { $set: {
      status: 'review',
      supplierId: bill.supplierId || norm.supplierId,
      supplierNameRaw: norm.supplierNameRaw,
      supplierGstinRaw: norm.supplierGstinRaw,
      vendorPreset: norm.vendorPreset,
      invoiceNumber,
      invoiceNumberNorm: normaliseInvoiceNumber(invoiceNumber),
      invoiceDate: bill.invoiceDate || norm.invoiceDate,
      taxMode: norm.taxMode,
      lines: built.lines,
      totals: built.totals,
      checks: built.checks,
      'extraction.at': new Date(),
      'extraction.durationMs': Date.now() - startedAt,
      'extraction.warnings': norm.warnings,
      'extraction.error': null,
      ...meta,
    }, $inc: { editSeq: 1 } },
  );
}

export async function sweepStaleExtractions(now = new Date()) {
  const r = await SupplierInvoice.updateMany(
    { status: 'extracting', 'extraction.startedAt': { $lt: new Date(now.getTime() - STALE_MS) } },
    { $set: { status: 'failed', 'extraction.error': EXTRACTION_MESSAGES.interrupted, 'extraction.at': now } },
  );
  return r.modifiedCount;
}
