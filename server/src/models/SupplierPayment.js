import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Money paid to a supplier, applied to credit bills (Expense, paymentMode 'credit').
 * Exactly one owner: an outlet (restaurantId + supplierId) or head office
 * (groupId + chainSupplierId). sum(allocations) + unallocated === amount;
 * unallocated is an advance held against the supplier. Void, never delete.
 * Only services/supplierCredit/supplierCredit.service.js writes this.
 */
const SupplierPaymentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
    chainSupplierId: { type: Schema.Types.ObjectId, ref: 'ChainSupplier', default: null },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    paidAt: { type: Date, required: true },
    mode: { type: String, enum: ['cash', 'upi', 'bank', 'card'], required: true },
    cashSource: { type: String, enum: ['drawer', 'reserve'], default: 'drawer' },
    allocations: {
      type: [{
        _id: false,
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
        expenseId: { type: Schema.Types.ObjectId, ref: 'Expense', required: true },
        amount: { type: Number, required: true, min: 0.01 },
      }],
      default: [],
    },
    unallocated: { type: Number, default: 0, min: 0 },
    // Optimistic-concurrency version for releaseBill/trimBill/applyAdvance: every
    // service write to this doc's allocations/unallocated does $inc: { rev: 1 }, and a
    // conditional edit filters on the rev it read. A doc written before this field
    // existed reads back with rev === undefined — services treat that the same as 0
    // (missing or 0 both match), so an old row is never stuck unrevisable.
    rev: { type: Number, default: 0 },
    note: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
      via: { type: String, enum: ['outlet', 'chain'], default: 'outlet' },
    },
    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true },
);

SupplierPaymentSchema.pre('validate', function scope(next) {
  const outlet = !!this.restaurantId;
  const chain = !!this.groupId;
  if (outlet === chain) return next(new Error('SupplierPayment needs exactly one scope: restaurantId or groupId'));
  next();
});

SupplierPaymentSchema.index({ restaurantId: 1, paidAt: -1 });
SupplierPaymentSchema.index({ groupId: 1, paidAt: -1 });
SupplierPaymentSchema.index({ 'allocations.expenseId': 1 });
SupplierPaymentSchema.index({ restaurantId: 1, supplierId: 1, 'voided.isVoided': 1 });

export default mongoose.models.SupplierPayment || mongoose.model('SupplierPayment', SupplierPaymentSchema);
