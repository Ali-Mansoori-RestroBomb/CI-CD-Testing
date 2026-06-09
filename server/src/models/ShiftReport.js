import mongoose from 'mongoose';

const { Schema } = mongoose;

const ShiftReportSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    shiftDate: { type: Date, required: true },
    openedAt: { type: Date },
    closedAt: { type: Date, default: Date.now },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedByName: { type: String },
    openingFloat: { type: Number, default: 0 },
    openedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    openedByName: { type: String },
    denominations: [{ note: { type: Number }, count: { type: Number } }],
    paymentSummary: {
      cash: {
        expected: { type: Number, default: 0 },
        actual: { type: Number, default: 0 },
        variance: { type: Number, default: 0 },
        payIns: { type: Number, default: 0 },
        expenses: { type: Number, default: 0 },
        withdrawals: { type: Number, default: 0 },
      },
      card: { total: { type: Number, default: 0 } },
      upi: { total: { type: Number, default: 0 } },
      online: { total: { type: Number, default: 0 } },
    },
    totalOrders: { type: Number, default: 0 },
    totalRevenue: { type: Number, default: 0 },
    cancelledOrders: { type: Number, default: 0 },
    cancelledAmount: { type: Number, default: 0 },
    notes: { type: String },
  },
  { timestamps: true }
);

ShiftReportSchema.index({ restaurantId: 1, shiftDate: -1 });

export default mongoose.model('ShiftReport', ShiftReportSchema);
