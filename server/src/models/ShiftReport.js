import mongoose from 'mongoose';

const { Schema } = mongoose;

const ShiftReportSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    shiftDate: { type: Date, required: true },
    openedAt: { type: Date },
    // Where the register window actually starts. On a late open this anchors BACK
    // to max(last drawer close, business-day start) so pre-open orders still count.
    // Old shifts lack it — consumers fall back to openedAt.
    windowFrom: { type: Date, default: null },
    closedAt: { type: Date, default: Date.now },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closedByName: { type: String },
    openingFloat: { type: Number, default: 0 },
    // Cash kept in the drawer as the next day's opening float (owner enters at close).
    // Drives the "Cash to bank" split on the extended (9 Teas-style) daily report.
    // null = not captured (feature off, or a legacy/auto close).
    retainedFloat: { type: Number, default: null },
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
        supplierPayments: { type: Number, default: 0 },
      },
      card: { total: { type: Number, default: 0 } },
      upi: { total: { type: Number, default: 0 } },
      online: { total: { type: Number, default: 0 } },
    },
    totalOrders: { type: Number, default: 0 },
    totalRevenue: { type: Number, default: 0 },
    cancelledOrders: { type: Number, default: 0 },
    cancelledAmount: { type: Number, default: 0 },
    /** Flash POS tokens still unpaid when this drawer closed — a warning, not a block. */
    openTokenTabs: {
      count: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    notes: { type: String },
    status: { type: String, enum: ['open', 'closed'], default: 'closed' },
    // Closed by the day-end cron (drawer left open past the business-day boundary).
    // Nobody counted the cash — actual mirrors expected, variance 0.
    autoClosed: { type: Boolean, default: false },
  },
  { timestamps: true }
);

ShiftReportSchema.index({ restaurantId: 1, shiftDate: -1 });

// At most one OPEN shift (drawer) per restaurant.
ShiftReportSchema.index(
  { restaurantId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } },
);

export default mongoose.model('ShiftReport', ShiftReportSchema);
