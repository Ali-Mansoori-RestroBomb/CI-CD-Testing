import mongoose from 'mongoose';

const { Schema } = mongoose;

const PushSubscriptionSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    subscription: {
      endpoint: { type: String, required: true },
      keys: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true },
      },
    },
    sentCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

PushSubscriptionSchema.index({ orderId: 1 });

export default mongoose.model('PushSubscription', PushSubscriptionSchema);
