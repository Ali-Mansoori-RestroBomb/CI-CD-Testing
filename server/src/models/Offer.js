import mongoose from 'mongoose';

const { Schema } = mongoose;

const OfferSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    label: { type: String, required: true },
    type: { type: String, enum: ['percentage', 'fixed'], required: true },
    value: { type: Number, required: true },
    minOrderAmount: { type: Number, default: undefined },
    code: { type: String, default: undefined },
    itemIds: { type: [Schema.Types.ObjectId], default: undefined },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

OfferSchema.index({ restaurantId: 1, isActive: 1, startAt: 1, endAt: 1 });

export default mongoose.model('Offer', OfferSchema);
