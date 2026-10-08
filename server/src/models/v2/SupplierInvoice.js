import mongoose from 'mongoose';
import { GST_RATES } from '../../data/hsnPurchaseRates.js';

const { Schema } = mongoose;

/**
 * A supplier bill (spec 2026-10-05 §5.4). The only document that turns a bill
 * into stock, and only through services/v2/invoicePost.js.
 */
export const BILL_STATUSES = ['draft', 'extracting', 'review', 'failed', 'posted', 'voided'];
export const EDITABLE_STATUSES = ['draft', 'review', 'failed'];
export const POSTABLE_STATUSES = ['draft', 'review'];
export const MAX_BILL_FILES = 5;

/** Duplicate key for a printed bill number: upper-case, separators dropped. */
export function normaliseInvoiceNumber(s) {
  return String(s ?? '').toUpperCase().replace(/[\s\-/._#]/g, '');
}

const rate = {
  type: Number,
  default: null,
  validate: { validator: (v) => v === null || GST_RATES.includes(v), message: 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40' },
};

const FileSchema = new Schema({
  url: { type: String, required: true },
  key: { type: String, required: true },
  name: { type: String, maxlength: 255 },
  contentType: { type: String, required: true },
  bytes: { type: Number, min: 0 },
  sha256: { type: String },
  uploadedAt: { type: Date, default: Date.now },
}, { _id: false });

const LineSchema = new Schema({
  ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', default: null },
  supplierItemId: { type: Schema.Types.ObjectId, ref: 'SupplierItem', default: null },
  description: { type: String, trim: true, maxlength: 300 },
  hsnCode: { type: String, trim: true, default: null, match: [/^\d{4,8}$/, 'HSN code must be 4 to 8 digits'] },
  billedQty: { type: Number, min: 0, default: 0 },
  billedUnit: { type: String, trim: true, default: null },
  packSize: { type: Number, min: 0, default: null },   // stock units in ONE billed unit
  stockQty: { type: Number, min: 0, default: 0 },       // in the ingredient's unit
  mrp: { type: Number, min: 0, default: null },
  unitPrice: { type: Number, min: 0, default: 0 },      // per billed unit, pre-tax
  discount: { type: Number, min: 0, default: 0 },
  taxableValue: { type: Number, default: 0 },
  gstRatePercent: rate,
  cgst: { type: Number, default: 0 },
  sgst: { type: Number, default: 0 },
  igst: { type: Number, default: 0 },
  cess: { type: Number, default: 0 },
  lineTotal: { type: Number, default: 0 },
  billedLineTotal: { type: Number, default: null },     // as printed, for the totals check
  match: {
    status: { type: String, enum: ['matched', 'suggested', 'unmatched', 'ignored'], default: 'matched' },
    confidence: { type: Number, default: null },
    by: { type: String, enum: ['alias', 'name', 'user', null], default: 'user' },
  },
}, { _id: true });

const SupplierInvoiceSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
  supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
  supplierNameRaw: { type: String, trim: true, maxlength: 200, default: null },
  supplierGstinRaw: { type: String, trim: true, maxlength: 20, default: null },
  invoiceNumber: { type: String, trim: true, maxlength: 60, default: '' },
  invoiceNumberNorm: { type: String, default: '' },
  invoiceDate: { type: Date, default: null },
  dueDate: { type: Date, default: null },
  poId: { type: Schema.Types.ObjectId, ref: 'PurchaseOrderV2', default: null },
  receiptSeq: { type: Number, default: null },
  source: { type: String, enum: ['manual', 'upload', 'po_receive'], default: 'manual' },
  status: { type: String, enum: BILL_STATUSES, default: 'draft' },
  files: { type: [FileSchema], default: [] },
  vendorPreset: { type: String, enum: ['hyperpure', 'blinkit', 'zepto', 'generic', null], default: null },
  taxMode: { type: String, enum: ['intra', 'inter', 'unregistered'], default: 'intra' },
  gstInCost: { type: Boolean, default: null },          // snapshot at post time
  lines: { type: [LineSchema], default: [] },
  totals: {
    taxable: { type: Number, default: 0 },
    cgst: { type: Number, default: 0 },
    sgst: { type: Number, default: 0 },
    igst: { type: Number, default: 0 },
    cess: { type: Number, default: 0 },
    subtotal: { type: Number, default: 0 },
    roundOff: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    billedGrandTotal: { type: Number, default: null },
  },
  checks: { type: [String], default: [] },               // totals/tax warnings from the last compute
  stockPosted: { type: Boolean, default: true },         // false when a PO receive already moved the stock
  // Bumped by every edit (PATCH, file add/remove, extraction result). Posting claims
  // on the editSeq it validated, so an edit landing mid-post cannot post stale lines.
  editSeq: { type: Number, default: 0 },
  extraction: {
    model: String,
    at: Date,
    startedAt: Date,
    durationMs: Number,
    attempts: { type: Number, default: 0 },
    warnings: { type: [String], default: [] },
    error: { type: String, default: null },
    usage: { inputTokens: Number, outputTokens: Number },
  },
  payment: {
    status: { type: String, enum: ['unpaid', 'partial', 'paid'], default: 'unpaid' },
    paidAmount: { type: Number, default: 0 },
  },
  notes: { type: String, maxlength: 1000 },
  postedAt: { type: Date, default: null },
  postedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  voidedAt: { type: Date, default: null },
  voidedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  voidReason: { type: String, maxlength: 500, default: null },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

SupplierInvoiceSchema.pre('validate', function setNorm(next) {
  this.invoiceNumberNorm = normaliseInvoiceNumber(this.invoiceNumber);
  next();
});

// A printed number can be posted once per supplier. Blank numbers (handwritten
// bills) are exempt; drafts and voids never collide.
SupplierInvoiceSchema.index(
  { restaurantId: 1, supplierId: 1, invoiceNumberNorm: 1 },
  { unique: true, partialFilterExpression: { status: 'posted', invoiceNumberNorm: { $gt: '' } } },
);
SupplierInvoiceSchema.index({ restaurantId: 1, supplierId: 1, invoiceDate: -1 });
SupplierInvoiceSchema.index({ restaurantId: 1, poId: 1 });
SupplierInvoiceSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
SupplierInvoiceSchema.index({ restaurantId: 1, 'files.sha256': 1 });

export default mongoose.models.SupplierInvoice
  || mongoose.model('SupplierInvoice', SupplierInvoiceSchema, 'supplierinvoices_v2');
