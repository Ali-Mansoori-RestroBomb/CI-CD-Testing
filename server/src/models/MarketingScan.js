import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One row per Marketing Kit QR scan — drives stats, win-back timing, referral (later phases). */
const MarketingScanSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    phone: { type: String, default: '' },
    surface: { type: String, enum: ['review', 'menu'], required: true },
    /** Referral code of the sharer, when arriving via a share link (Phase 2). */
    ref: { type: String, default: '' },
  },
  { timestamps: true }
);

MarketingScanSchema.index({ restaurantId: 1, phone: 1, createdAt: -1 });

export default mongoose.models.MarketingScan || mongoose.model('MarketingScan', MarketingScanSchema);
