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
    /**
     * DEPRECATED — TODO(multi-owner-cleanup). Owners are GroupMember rows with
     * isOwner: true (spec 2026-10-04). Kept only so a rollback to the previous
     * release can still sign in, and as the migration's source. Nothing reads
     * it after deploy; remove one release later together with ownerLastLoginAt.
     */
    owner: {
      name: { type: String },
      email: { type: String, lowercase: true, trim: true },
      phone: { type: String },
      passwordHash: { type: String },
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
