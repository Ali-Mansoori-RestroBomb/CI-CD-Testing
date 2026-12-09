import mongoose from 'mongoose';

import { normalizeStaffPhone } from './Staff.js';

const { Schema } = mongoose;

/**
 * A chain-level executive: CFO, CMO, COO, head of R&D.
 *
 * ── Why a collection and not `RestaurantGroup.members[]` ───────────────────
 * The group document is loaded on every single group request (`loadGroup`), so
 * members riding along would be read on every call. A separate collection also
 * gets real partial-unique indexes on email and phone — a unique index on an
 * array field does NOT enforce uniqueness within a document, so a subdocument
 * would need an application-level dedup anyway. `Staff` is a separate
 * collection for exactly these reasons; this mirrors it.
 *
 * ── permissions vs branches[].permissions ──────────────────────────────────
 * `permissions` governs the CHAIN console (/api/v1/group/*) and is an
 * ALLOW-LIST: it is the whole grant, and anything unlisted is refused.
 * `branches[].permissions` are #28 module keys applied INSIDE that branch,
 * where the member's branch `role` still runs every existing route gate.
 */
/**
 * The only roles a branch grant may name.
 *
 * Exported so controllers can whitelist against it BEFORE the database sees
 * the value. Relying on the schema enum alone is not enough: Mongoose skips
 * validators on `findOneAndUpdate` unless asked, so a PATCH could store
 * anything — including a platform admin role like `root`, which `authenticate`
 * treats as staff-of-the-platform and which bypasses session revocation.
 */
export const BRANCH_GRANT_ROLES = [
  'owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom',
];

const BranchGrantSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    /**
     * The Staff role assumed inside this branch. 'custom' for executives: it
     * triggers strict allow-list mode, so an unmapped route is refused rather
     * than waved through — which matters most for the people whose scope is
     * least certain.
     */
    role: {
      type: String,
      enum: BRANCH_GRANT_ROLES,
      default: 'custom',
    },
    permissions: { type: [String], default: [] },
    access: { type: String, enum: ['full', 'view'], default: 'full' },
  },
  { _id: false }
);

const GroupMemberSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true, index: true },
    name: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    /**
     * Normalised on assignment rather than in a hook, so no write path can
     * bypass it. Staff normalises in its controller, which means a phone
     * written from anywhere else lands unnormalised and dodges the unique
     * index below. A setter cannot be skipped. `undefined` (not '') when
     * there is nothing usable, so the partial index skips the document.
     */
    phone: { type: String, set: (v) => normalizeStaffPhone(v) || undefined },
    passwordHash: { type: String, required: true },
    /** Free text shown in the console header — 'CFO'. Carries no access. */
    title: { type: String, trim: true, maxlength: 60 },
    permissions: { type: [String], default: [] },
    branches: { type: [BranchGrantSchema], default: [] },
    /**
     * Chain tier — true for an OWNER of this chain (spec 2026-10-04 §4.1).
     *
     * immutable: set once at creation. Mongoose strips it from every later
     * update and ignores it on save(), so no controller bug can promote an
     * executive or demote an owner. Owners are created only through
     * services/groupOwner.service.js (superadmin and the migration).
     */
    isOwner: { type: Boolean, default: false, immutable: true },
    isActive: { type: Boolean, default: true },
    deactivatedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    lastLoginAt: { type: Date },
    // Self-service reset, mirroring Staff.
    otpCode: { type: String },
    otpExpiresAt: { type: Date },
    otpAttempts: { type: Number },
    otpLockedUntil: { type: Date },
  },
  { timestamps: true }
);

/**
 * At least one way to sign in, or the account is unreachable by anyone.
 * Mirrors the same guard on Staff.
 *
 * Note this fires on `save()` and `validate()` but NOT on `validateSync()` —
 * Mongoose skips middleware there. Tests must use the async form.
 */
GroupMemberSchema.pre('validate', function (next) {
  if (!this.email && !this.phone) {
    return next(new Error('A chain member needs an email or a phone number to sign in with'));
  }
  next();
});

// Partial so members with only one identity do not collide on `null`.
GroupMemberSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } }
);
GroupMemberSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: 'string' } } }
);
// Owner listing and the last-owner count.
GroupMemberSchema.index({ groupId: 1, isOwner: 1, isActive: 1 });

export default mongoose.model('GroupMember', GroupMemberSchema);
