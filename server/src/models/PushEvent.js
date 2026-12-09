import mongoose from 'mongoose';

const { Schema } = mongoose;

const PushEventSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant' },
    subscriptionType: { type: String, enum: ['order', 'marketing'] },
    event: { type: String, enum: ['sent', 'clicked', 'dismissed'], required: true },
    title: { type: String },
    notificationTag: { type: String },
  },
  { timestamps: true }
);

PushEventSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('PushEvent', PushEventSchema);
