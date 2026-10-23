import mongoose from 'mongoose';

const { Schema } = mongoose;

export const BILL_KINDS = ['rent', 'electricity', 'water', 'gas', 'internet', 'phone', 'maintenance', 'other'];
export const BILL_CYCLES = ['monthly', 'quarterly', 'yearly'];

const actor = {
  type: { userId: { type: Schema.Types.ObjectId, default: null }, name: { type: String, default: '' }, role: { type: String, default: '' }, _id: false },
  default: undefined,
};

/** A recurring outlet bill (rent, electricity...). The schedule only; each due
 *  date is a BillOccurrence. */
const UtilityBillSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    kind: { type: String, enum: BILL_KINDS, required: true },
    cycle: { type: String, enum: BILL_CYCLES, default: 'monthly' },
    /** Month (1-12) the cycle starts in; needed to place quarterly/yearly dues. */
    startMonth: {
      type: Number, min: 1, max: 12, validate: Number.isInteger,
      required: [function () { return this.cycle !== 'monthly'; }, 'startMonth is required unless the cycle is monthly'],
    },
    /** 1-31; a shorter month uses its last day. */
    dueDay: { type: Number, required: true, min: 1, max: 31, validate: Number.isInteger },
    usualAmount: { type: Number, default: null, validate: { validator: (v) => v == null || v > 0, message: 'usualAmount must be greater than 0' } },
    expenseCategoryId: { type: Schema.Types.ObjectId, required: true },
    paidTo: { type: String, default: '', trim: true },
    accountRef: { type: String, default: '', trim: true },
    archived: { type: Boolean, default: false },
    createdBy: actor,
    updatedBy: actor,
  },
  { timestamps: true }
);

UtilityBillSchema.index({ restaurantId: 1, archived: 1 });

export default mongoose.model('UtilityBill', UtilityBillSchema);
