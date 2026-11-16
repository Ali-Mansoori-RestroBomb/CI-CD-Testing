import mongoose from 'mongoose';

const { Schema } = mongoose;

const UpsellEventSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    type: { type: String, enum: ['shown', 'accepted', 'dismissed'], required: true },
    triggerItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
    suggestedItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
    source: { type: String, enum: ['pairing', 'checkout_upsell', 'size_nudge', 'waiter', 'sling_coach'], default: 'pairing' },
  },
  { timestamps: true }
);

UpsellEventSchema.index({ restaurantId: 1, createdAt: -1 });
UpsellEventSchema.index({ restaurantId: 1, type: 1, createdAt: -1 });

export default mongoose.model('UpsellEvent', UpsellEventSchema);
