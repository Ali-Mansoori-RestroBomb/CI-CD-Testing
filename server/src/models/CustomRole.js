import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A named, reusable access preset an owner builds themselves (#28).
 *
 * "Floor Captain", "Evening Cashier" — defined once, applied to any number of
 * team members, and edited in one place.
 *
 * ── Why a base role is required ────────────────────────────────────────────
 * Module permissions RESTRICT, they never grant: every route still runs its own
 * requireOwnerOrManager / requireKitchen / … gate. So a custom role cannot
 * conjure access out of nothing — it needs an existing role underneath to set
 * the ceiling, and then narrows it. Storing `baseRole` makes that explicit
 * rather than leaving an owner to wonder why their ticks did nothing.
 */
const CustomRoleSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    /** The built-in role this preset is built on; sets the ceiling it narrows. */
    baseRole: {
      type: String,
      // 'custom' = built from scratch: nothing is inherited, the permission
      // list below IS the whole grant and unlisted areas are refused.
      enum: ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'],
      required: true,
    },
    /** Module permission keys — see src/config/modules.js. */
    permissions: { type: [String], default: [] },
    createdBy: { type: Schema.Types.ObjectId },
  },
  { timestamps: true }
);

// One name per restaurant — two "Floor Captain" presets would be indistinguishable
// in the picker.
CustomRoleSchema.index({ restaurantId: 1, name: 1 }, { unique: true });

export default mongoose.model('CustomRole', CustomRoleSchema);
