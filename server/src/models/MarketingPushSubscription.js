import mongoose from 'mongoose';

const { Schema } = mongoose;

const MarketingPushSubscriptionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    subscription: {
      endpoint: { type: String, required: true },
      keys: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true },
      },
    },
  },
  { timestamps: true }
);

MarketingPushSubscriptionSchema.index({ restaurantId: 1 });
MarketingPushSubscriptionSchema.index({ 'subscription.endpoint': 1, restaurantId: 1 }, { unique: true });

export default mongoose.model('MarketingPushSubscription', MarketingPushSubscriptionSchema);
