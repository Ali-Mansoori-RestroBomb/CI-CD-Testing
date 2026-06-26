import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const offerRedemptionSchema = new Schema(
  {
    restaurantId: {
      type: Schema.Types.ObjectId,
      ref: 'Restaurant',
      required: true,
      index: true,
    },
    offerId: {
      type: Schema.Types.ObjectId,
      ref: 'Offer',
      required: true,
    },
    orderId: {
      type: Schema.Types.ObjectId,
      ref: 'Order',
    },
    sessionId: {
      type: Schema.Types.ObjectId,
      ref: 'TableSession',
    },
    code: String,
    label: String,
    discountAmount: Number,
    source: {
      type: String,
      enum: ['counter', 'session', 'customer', 'delivery'],
    },
    customerPhone: String,
    redeemedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

offerRedemptionSchema.index({ restaurantId: 1, offerId: 1 });
offerRedemptionSchema.index({ restaurantId: 1, redeemedAt: -1 });

export default model('OfferRedemption', offerRedemptionSchema);
