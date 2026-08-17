import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Staff phones are stored as the last 10 digits.
 *
 * "+91 98765 43210", "098765 43210" and "9876543210" are one person. Stored
 * differently they would become two accounts — the exact thing the unique index
 * below exists to prevent. The platform's generic `normalizePhoneForLookup`
 * only strips non-digits and would keep all three apart, so staff identity is
 * deliberately stricter than that.
 *
 * @returns {string} canonical digits, or '' when there is nothing usable
 */
export function normalizeStaffPhone(input) {
  const digits = String(input ?? '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

const StaffSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    /**
     * Sign-in identities. Either one alone is enough, which is the point: a
     * cashier or kitchen hand reliably has a phone and often has no email, and
     * requiring one pushed owners into inventing addresses like
     * kitchen@restaurant — which then collide between stores.
     *
     * `undefined` rather than empty string when absent, so the partial unique
     * indexes below skip the document entirely.
     */
    email: { type: String },
    phone: { type: String },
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

/** At least one way to sign in, or the account is unreachable by anyone. */
StaffSchema.pre('validate', function (next) {
  if (!this.email && !this.phone) {
    return next(new Error('A team member needs an email or a phone number to sign in with'));
  }
  next();
});

/**
 * One LIVE account per identity, across every restaurant.
 *
 * The old compound index — {restaurantId, email} — let the same person hold
 * accounts at two branches, which meant the identity no longer identified them:
 * sign-in could only ever reach one of the two. Moving branches is a transfer
 * now (staff.controller.js), not a second account. That compound index is also
 * actively wrong once email is optional, because two phone-only members at one
 * restaurant both index as (rid, null) and the second is rejected. The
 * migration drops it.
 *
 * Both indexes are PARTIAL on two counts:
 *   • active only — a deactivated account is a record, not a login, and must
 *     not block its address being reused; otherwise "deactivate the old one"
 *     could never free it up.
 *   • field present — a member with only a phone must not collide with every
 *     other member who also has no email.
 *
 * NOTE: neither can build while duplicates exist, and rows predating `isActive`
 * fall outside the filter. `migrate-staff-identity.js` handles both.
 */
StaffSchema.index(
  { email: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true, email: { $type: 'string' } },
    name: 'email_unique_active',
  }
);
StaffSchema.index(
  { phone: 1 },
  {
    unique: true,
    partialFilterExpression: { isActive: true, phone: { $type: 'string' } },
    name: 'phone_unique_active',
  }
);

export default mongoose.model('Staff', StaffSchema);
