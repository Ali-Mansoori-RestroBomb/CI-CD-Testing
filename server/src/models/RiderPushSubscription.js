import mongoose from 'mongoose';

const { Schema } = mongoose;

const RiderPushSubscriptionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    riderId: { type: Schema.Types.ObjectId, ref: 'Rider', required: true },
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

RiderPushSubscriptionSchema.index({ riderId: 1 });
RiderPushSubscriptionSchema.index({ 'subscription.endpoint': 1 }, { unique: true });

export default mongoose.model('RiderPushSubscription', RiderPushSubscriptionSchema);
