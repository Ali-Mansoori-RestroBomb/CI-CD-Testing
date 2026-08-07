import mongoose from 'mongoose';

const { Schema } = mongoose;

const StaffSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    email: { type: String, required: true },
    passwordHash: { type: String, required: true },
    name: { type: String },
    role: {
      type: String,
      // 'custom' = a from-scratch preset: no built-in role beneath it, access
      // comes entirely from the preset's tick list (#28).
      enum: ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'],
      required: true,
    },
    /**
     * Per-staff module ticks (#28). Empty/absent = the role's usual access, so
     * every existing staff member is untouched until an owner narrows them.
     * Permissions only ever RESTRICT — the role gate on each route still runs.
     * Keys come from src/config/modules.js.
     */
    permissions: { type: [String], default: undefined },
    /**
     * Linked owner-built role preset (#28). When set, its permissions apply
     * unless this member has their own `permissions` override. A LINK, not a
     * copy, so editing the preset moves everyone on it.
     */
    customRoleId: { type: Schema.Types.ObjectId, ref: 'CustomRole', default: null },
    createdBy: { type: Schema.Types.ObjectId, refPath: 'createdByModel' },
    createdByModel: { type: String, enum: ['Restaurant', 'Staff'] },
    isActive: { type: Boolean, default: true },
    deactivatedAt: { type: Date, default: null },
    /**
     * Self-service password reset, mirroring the owner's fields on Restaurant.
     * Until these existed a team member who forgot their password had no route
     * back at all — forgot-password only ever looked at the owner.
     */
    otpCode: { type: String },
    otpExpiresAt: { type: Date },
    otpAttempts: { type: Number },
    otpLockedUntil: { type: Date },
  },
  { timestamps: true }
);

StaffSchema.index({ restaurantId: 1, email: 1 }, { unique: true });
StaffSchema.index({ email: 1 });

export default mongoose.model('Staff', StaffSchema);
