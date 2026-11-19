import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Cash taken from an outlet's envelope to the bank. Void, never delete. Only envelope.service writes it. */
const EnvelopeDepositSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    depositedAt: { type: Date, required: true },
    note: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },
    recordedBy: { userId: { type: Schema.Types.ObjectId, default: null }, name: { type: String, default: '' }, role: { type: String, default: '' } },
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
EnvelopeDepositSchema.index({ restaurantId: 1, depositedAt: -1 });

export default mongoose.models.EnvelopeDeposit || mongoose.model('EnvelopeDeposit', EnvelopeDepositSchema);
