import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One owner-sent WhatsApp broadcast to a Marketing Kit audience segment. */
const MarketingBroadcastSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    audience: { type: String, enum: ['all', 'regulars', 'lapsed'], required: true },
    message: { type: String, required: true, maxlength: 1000 },
    status: { type: String, enum: ['sending', 'done', 'failed'], default: 'sending' },
    counts: {
      targeted: { type: Number, default: 0 },
      sent: { type: Number, default: 0 },
      blocked: { type: Number, default: 0 },
    },
    createdBy: {
      userId: { type: Schema.Types.ObjectId },
      name: { type: String },
    },
    finishedAt: { type: Date },
  },
  { timestamps: true }
);

MarketingBroadcastSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.models.MarketingBroadcast || mongoose.model('MarketingBroadcast', MarketingBroadcastSchema);
