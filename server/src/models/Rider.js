import mongoose from 'mongoose';

const { Schema } = mongoose;

const RiderSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    passwordHash: { type: String },
    isActive: { type: Boolean, default: true },
    totalDeliveries: { type: Number, default: 0 },
    avgRating: { type: Number, default: 0 },
  },
  { timestamps: true }
);

RiderSchema.index({ restaurantId: 1 });

export default mongoose.model('Rider', RiderSchema);
