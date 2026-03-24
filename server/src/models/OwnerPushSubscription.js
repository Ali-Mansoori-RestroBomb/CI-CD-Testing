import mongoose from 'mongoose';

const { Schema } = mongoose;

const OwnerPushSubscriptionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** Staff role for targeted pushes (e.g. call waiter). Omitted/null = legacy owner subscription (receives all owner pushes). */
    role: { type: String, default: null },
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

OwnerPushSubscriptionSchema.index({ restaurantId: 1 });
OwnerPushSubscriptionSchema.index({ restaurantId: 1, role: 1 });
OwnerPushSubscriptionSchema.index({ 'subscription.endpoint': 1, restaurantId: 1 }, { unique: true });

export default mongoose.model('OwnerPushSubscription', OwnerPushSubscriptionSchema);
