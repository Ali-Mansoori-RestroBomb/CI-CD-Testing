import mongoose from 'mongoose';

const { Schema } = mongoose;

const PaymentSplitLineSchema = new Schema(
  {
    method: { type: String, enum: ['cash', 'upi', 'card', 'online', 'manual'], required: true },
    amount: { type: Number, required: true },
  },
  { _id: false }
);

const ManualDiscountSchema = new Schema(
  {
    /** percentage | fixed (stored as discountType; API may send `type`) */
    discountType: { type: String, enum: ['percentage', 'fixed'] },
    value: { type: Number },
    amount: { type: Number },
    reason: {
      type: String,
      enum: ['complaint', 'regular_customer', 'staff_error', 'festival', 'manager_discretion', 'other'],
    },
    reasonNote: { type: String },
    appliedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    appliedAt: { type: Date },
    replacedOffer: { type: Boolean, default: false },
  },
  { _id: false }
);

const TableSessionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    startedAt: { type: Date, default: Date.now },
    /** Last customer-side activity (scan, ping, order); drives idle session auto-close */
    lastActivityAt: { type: Date },
    endedAt: { type: Date },
    closedBy: { type: String },
    billRequestedAt: { type: Date },
    /** bcrypt hash of ownerToken issued at creation; used to prove session ownership on resume */
    ownerTokenHash: { type: String },
    partySize: { type: Number },
    /** Bill / invoice: walk-in guest for this session (owner-entered). */
    customerName: { type: String, trim: true, maxlength: 120 },
    customerPhone: { type: String, trim: true, maxlength: 20 },
    payment: {
      status: { type: String, enum: ['unpaid', 'paid', 'partial'], default: 'unpaid' },
      gatewayOrderId: { type: String },
      gatewayPaymentId: { type: String },
      method: { type: String },
      paidAt: { type: Date },
      amount: { type: Number },
      /** One-close split tender: multiple methods summing to grand total. */
      split: { type: [PaymentSplitLineSchema], default: undefined },
    },
    manualDiscount: { type: ManualDiscountSchema, default: undefined },
  },
  { timestamps: true }
);

TableSessionSchema.index({ restaurantId: 1, tableId: 1, endedAt: 1 });
TableSessionSchema.index({ endedAt: 1, lastActivityAt: 1 });

export default mongoose.model('TableSession', TableSessionSchema);
