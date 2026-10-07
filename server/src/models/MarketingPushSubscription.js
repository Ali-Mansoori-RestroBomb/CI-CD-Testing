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
    customerPhone: { type: String },
    lastOrderedAt: { type: Date },
    orderCount: { type: Number, default: 0 },
    dietaryPref: { type: String },
    subscribedAt: { type: Date, default: Date.now },
    /** Permanent-looking rejections (400/403) from the push service — see
     *  services/push.service.js handleSendFailure. Unset while healthy. */
    pushFailure: {
      count: { type: Number },
      firstAt: { type: Date },
      lastAt: { type: Date },
      lastStatus: { type: Number },
    },
  },
  { timestamps: true }
);

MarketingPushSubscriptionSchema.index({ restaurantId: 1 });
MarketingPushSubscriptionSchema.index({ restaurantId: 1, lastOrderedAt: 1 });
MarketingPushSubscriptionSchema.index({ 'subscription.endpoint': 1, restaurantId: 1 }, { unique: true });

export default mongoose.model('MarketingPushSubscription', MarketingPushSubscriptionSchema);
