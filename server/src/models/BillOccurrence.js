import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One due date of a UtilityBill. The unique (billId, periodKey) index is what
 *  makes generating occurrences idempotent. */
const BillOccurrenceSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    billId: { type: Schema.Types.ObjectId, ref: 'UtilityBill', required: true },
    /** 'YYYY-MM' */
    periodKey: { type: String, required: true },
    /** 'YYYY-MM-DD' in the outlet's timezone. */
    dueDate: { type: String, required: true },
    amount: { type: Number, default: null },
    editedDueDate: { type: Boolean, default: false },
    editedAmount: { type: Boolean, default: false },
    status: { type: String, enum: ['open', 'paid', 'skipped'], default: 'open' },
    paid: {
      type: {
        _id: false,
        at: Date,
        byName: String,
        byRole: String,
        amount: Number,
        mode: String,
        cashSource: String,
        expenseId: { type: Schema.Types.ObjectId, default: null },
        via: { type: String, enum: ['outlet', 'chain'] },
      },
      default: undefined,
    },
    skipped: {
      type: { _id: false, at: Date, byName: String },
      default: undefined,
    },
    history: {
      type: [{ _id: false, at: Date, byName: String, action: String, from: String, to: String }],
      default: undefined,
    },
  },
  { timestamps: true }
);

BillOccurrenceSchema.index({ billId: 1, periodKey: 1 }, { unique: true });
BillOccurrenceSchema.index({ restaurantId: 1, status: 1, dueDate: 1 });

export default mongoose.model('BillOccurrence', BillOccurrenceSchema);
