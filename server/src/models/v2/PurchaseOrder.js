import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PO_STATUSES = ['draft', 'sent', 'partial', 'received', 'cancelled'];
export const OPEN_STATUSES = ['draft', 'sent', 'partial'];

/**
 * One line of a v2 purchase order. Every quantity and `unitCost` is in the
 * ingredient's STOCK unit, the same unit as Ingredient.cost and the ledger.
 * Packs are a display concern; the client converts with `packSize`.
 * `name`/`unit`/`purchaseUnit`/`packSize` are snapshots taken when the line is
 * written, so the message a vendor received stays readable after a rename.
 */
const LineSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    name: { type: String, trim: true },
    unit: { type: String, trim: true },
    purchaseUnit: { type: String, trim: true },
    packSize: { type: Number, default: null },
    orderedQty: { type: Number, required: true, min: 0 },
    receivedQty: { type: Number, default: 0, min: 0 },
    damagedQty: { type: Number, default: 0, min: 0 },
    unitCost: { type: Number, default: 0, min: 0 },
    /** What the reorder engine proposed; null on a manual line. Spec §7: measures the edit rate. */
    suggestedQty: { type: Number, default: null },
  },
  { _id: true },
);

// One entry per receive call (spec §5.5), appended inside receiveOrder's claim.
const ReceiptSchema = new Schema({
  seq: { type: Number, required: true },               // the receiveSeq the receive claimed
  at: { type: Date, required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  lines: {
    type: [new Schema({
      lineId: { type: Schema.Types.ObjectId, required: true },
      arrived: { type: Number, default: 0, min: 0 },
      damaged: { type: Number, default: 0, min: 0 },
      unitCost: { type: Number, default: null, min: 0 },
    }, { _id: false })],
    default: [],
  },
  invoiceId: { type: Schema.Types.ObjectId, ref: 'SupplierInvoice', default: null },
}, { _id: false });

const PurchaseOrderSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    poNumber: { type: String, required: true },
    status: { type: String, enum: PO_STATUSES, default: 'draft' },
    lines: { type: [LineSchema], default: [] },
    totalAmount: { type: Number, default: 0 },
    source: { type: String, enum: ['manual', 'suggested'], default: 'manual' },
    sentVia: { type: String, enum: ['whatsapp', 'email', 'manual', null], default: null },
    sentAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    expectedDeliveryAt: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    /** Bumped by every receive. A receive must quote the value it read (D6). */
    receiveSeq: { type: Number, default: 0 },
    receipts: { type: [ReceiptSchema], default: [] },
    paymentStatus: { type: String, enum: ['unpaid', 'paid'], default: 'unpaid' },
    paidExpenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    notes: { type: String, maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    /** Legacy purchaseorders _id when migrated (D10). No default: see Ingredient.js on sparse/partial indexes. */
    legacyId: { type: Schema.Types.ObjectId },
  },
  { timestamps: true },
);

PurchaseOrderSchema.index({ restaurantId: 1, poNumber: 1 }, { unique: true });
PurchaseOrderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
PurchaseOrderSchema.index(
  { restaurantId: 1, legacyId: 1 },
  { unique: true, partialFilterExpression: { legacyId: { $exists: true } } },
);

const PurchaseOrderV2 = mongoose.model('PurchaseOrderV2', PurchaseOrderSchema, 'purchaseorders_v2');
export default PurchaseOrderV2;

const numberOf = (poNumber) => {
  const m = /^PO-(\d+)$/.exec(String(poNumber || ''));
  return m ? Number(m[1]) : 0;
};

/**
 * Create a PO with the next free number for its restaurant. The legacy model
 * used countDocuments()+1, which gives two concurrent creates the same number.
 * Here the unique index is the arbiter: on a duplicate key we re-read the max
 * and try again.
 */
export async function createWithNumber(fields, { attempts = 8 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    const rows = await PurchaseOrderV2.find({ restaurantId: fields.restaurantId }).select('poNumber').lean();
    const max = rows.reduce((m, r) => Math.max(m, numberOf(r.poNumber)), 0);
    // Re-read every attempt: whoever won the last round moved `max`, so each round one more creator succeeds.
    const poNumber = `PO-${String(max + 1).padStart(4, '0')}`;
    try {
      return await PurchaseOrderV2.create({ ...fields, poNumber });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  throw new Error('Could not allocate a purchase order number');
}
