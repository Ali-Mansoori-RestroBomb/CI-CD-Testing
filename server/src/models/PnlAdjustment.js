import mongoose from 'mongoose';
const { Schema } = mongoose;

const PnlAdjustmentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    occurredAt: { type: Date, required: true },
    label: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0.01 },
    pnlGroup: { type: String, enum: ['cogs', 'labour', 'operating', 'other'], required: true },
    note: { type: String, default: '' },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId },
      name: { type: String },
      role: { type: String },
    },
  },
  { timestamps: true }
);

PnlAdjustmentSchema.index({ restaurantId: 1, occurredAt: 1 });

export default mongoose.models.PnlAdjustment || mongoose.model('PnlAdjustment', PnlAdjustmentSchema);
