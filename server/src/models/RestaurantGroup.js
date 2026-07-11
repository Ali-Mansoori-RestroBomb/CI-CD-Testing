import mongoose from 'mongoose';

const { Schema } = mongoose;

const BranchLinkSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    access: { type: String, enum: ['full', 'view'], default: 'full' },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const RestaurantGroupSchema = new Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, unique: true, sparse: true },
    logo: { type: String },
    owner: {
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      phone: { type: String, required: true },
      passwordHash: { type: String, required: true },
      otpCode: { type: String },
      otpExpiresAt: { type: Date },
      otpAttempts: { type: Number, default: 0 },
      otpLockedUntil: { type: Date },
    },
    branches: { type: [BranchLinkSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    isActive: { type: Boolean, default: true },
    ownerLastLoginAt: { type: Date },
  },
  { timestamps: true }
);

RestaurantGroupSchema.index({ 'branches.restaurantId': 1 });

export default mongoose.model('RestaurantGroup', RestaurantGroupSchema);
