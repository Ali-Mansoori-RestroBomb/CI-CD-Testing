import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Who did what on a chain.
 *
 * A separate collection from the platform `AuditLog` on purpose. That one is
 * read by our superadmins; this one is read by customers. Separate collections
 * make tenant scoping structural rather than a filter somebody has to
 * remember — and this codebase has already shipped two fail-open permission
 * bugs that were exactly "a check somebody forgot".
 *
 * `AuditLog` is also the wrong shape: its `adminId` is a required ref to
 * `Admin`, and a chain owner is a `RestaurantGroup`.
 *
 * Nothing here is authoritative. The books live on the `Expense` document.
 * This is a timeline for humans, which is why a 365-day TTL is acceptable.
 */
const ChainAuditLogSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true },

  /**
   * `kind` matters as much as the id: 'superadmin' is us acting on the
   * customer's chain, and an owner must be able to tell that apart from their
   * own action — otherwise a support fix looks like it came from nowhere.
   *
   * name and title are DENORMALISED. A log that renders "deactivated by
   * (deleted account)" is useless at exactly the moment it matters.
   */
  actor: {
    kind: { type: String, enum: ['owner', 'superadmin', 'member'], required: true },
    id: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
    title: { type: String, default: '' },
  },

  action: {
    type: String,
    required: true,
    enum: [
      'member.created', 'member.updated', 'member.deactivated',
      'member.reactivated', 'member.password_reset',
      // Chain owners — written only by superadmin (spec 2026-10-04 §4.4).
      'owner.created', 'owner.updated', 'owner.deactivated', 'owner.reactivated', 'owner.password_reset',
      'finance.approved', 'finance.rejected',
      'offer.published', 'offer.updated',
      // Finance targets. `target.set` is the owner writing one directly;
      // `target.proposed` is an executive asking. The audit document's own
      // field is also called `target`, so a row reads
      // { action: 'target.approved', target: { type: 'target', ... } } —
      // repetitive, but unambiguous.
      'target.set', 'target.proposed', 'target.approved', 'target.rejected', 'target.cleared',
      // Chain supplier credit — linking a supplier across branches, and paying
      // it once from head office. See groupSupplierCredit.controller.js.
      'finance.chain_supplier_created', 'finance.chain_supplier_updated',
      'finance.supplier_paid', 'finance.supplier_payment_voided', 'finance.supplier_advance_applied',
      // Utility bills from the chain console. See groupBills.controller.js.
      'bills.paid', 'bills.unpaid', 'bills.skipped', 'bills.occurrence_edited',
      'bills.template_created', 'bills.template_updated', 'bills.template_archived',
    ],
  },

  target: {
    type: { type: String, enum: ['member', 'owner', 'expense', 'offer', 'target', 'chain_supplier', 'supplier_payment', 'bill', 'bill_occurrence'], required: true },
    id: { type: Schema.Types.ObjectId, default: null },
    label: { type: String, default: '' },
  },

  // Access changes only, and only when something actually moved.
  changes: {
    added: { type: [String], default: undefined },
    removed: { type: [String], default: undefined },
    branches: { type: Schema.Types.Mixed, default: undefined },
  },

  // Money actions only.
  amount: { type: Number, default: null },
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  // Denormalised beside the id, for the same reason actor.name is: a detached
  // or renamed branch must not turn an old row into a bare ObjectId.
  restaurantName: { type: String, default: '' },
  note: { type: String, default: '' },

  at: { type: Date, default: Date.now },
  ip: { type: String, default: '' },
});

ChainAuditLogSchema.index({ groupId: 1, at: -1 });
ChainAuditLogSchema.index({ 'target.id': 1, at: -1 });
// Matches the platform AuditLog. Safe because nothing here is the record of
// truth — see the header.
ChainAuditLogSchema.index({ at: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

export default mongoose.model('ChainAuditLog', ChainAuditLogSchema);
