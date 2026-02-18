import mongoose from 'mongoose';

const { Schema } = mongoose;

const DishRatingSchema = new Schema({
  menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
  menuItemName: { type: String },
  stars: { type: Number, min: 1, max: 5 },
  comment: { type: String, maxlength: 150 },
});

const ReviewSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    sessionId: { type: String },
    customerName: { type: String, default: 'Anonymous' },
    customerPhone: { type: String },
    dishRatings: [DishRatingSchema],
    deliveryRating: {
      speed: { type: Number, min: 1, max: 5 },
      packaging: { type: Number, min: 1, max: 5 },
      riderBehaviour: { type: Number, min: 1, max: 5 },
      comment: { type: String, maxlength: 200 },
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'hidden'],
      default: 'pending',
    },
    ownerReply: { type: String },
    ownerRepliedAt: { type: Date },
  },
  { timestamps: true }
);

ReviewSchema.index({ restaurantId: 1 });

export default mongoose.model('Review', ReviewSchema);
