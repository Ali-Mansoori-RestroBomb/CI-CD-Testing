import mongoose from 'mongoose';

const { Schema } = mongoose;

const ExpenseSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    type: { type: String, enum: ['expense', 'withdrawal', 'deposit'], required: true },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    occurredAt: { type: Date, default: Date.now },

    category: { type: Schema.Types.ObjectId, ref: 'ExpenseCategory', default: null },
    subCategory: { type: String, trim: true, default: '' },

    paymentMode: { type: String, enum: ['cash', 'upi', 'card', 'bank', 'credit'], required: true },
    paidTo: { type: String, trim: true, default: '' },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },

    spentBy: {
      staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
      name: { type: String, default: '' },
    },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
    approval: {
      status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      note: { type: String, default: '' },
    },
    notes: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },

    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

ExpenseSchema.index({ restaurantId: 1, occurredAt: -1 });
ExpenseSchema.index({ restaurantId: 1, 'approval.status': 1 });
ExpenseSchema.index({ restaurantId: 1, type: 1, paymentMode: 1 });

export default mongoose.model('Expense', ExpenseSchema);
