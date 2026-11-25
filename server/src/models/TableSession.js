import mongoose from 'mongoose';
import readCacheInvalidation from './plugins/readCacheInvalidation.js';

const { Schema } = mongoose;

const PaymentSplitLineSchema = new Schema(
  {
    method: { type: String, enum: ['cash', 'upi', 'card', 'online', 'manual'], required: true },
    amount: { type: Number, required: true },
  },
  { _id: false }
);

const ManualDiscountSchema = new Schema(
  {
    /** percentage | fixed (stored as discountType; API may send `type`) */
    discountType: { type: String, enum: ['percentage', 'fixed'] },
    value: { type: Number },
    amount: { type: Number },
    /**
     * Cap on a percentage discount — the "up to ₹100" half of a "10% up to ₹100" preset.
     * computeSessionBill has always applied this cap (see its manualDiscount branch) and
     * both Order.manualDiscount and the preset itself store it; only this schema omitted
     * it, so a cap set on a SESSION was silently dropped on save and the customer got the
     * uncapped percentage. Online that never showed, because applyDiscountPreset pre-caps
     * and stores a plain `fixed`; the offline settle path sends the preset as-is and
     * relies on the cap being honoured here.
     */
    maxAmount: { type: Number },
    /** Human-readable preset label (e.g. "10% off") — surfaced on the bill + Orders drawer. */
    presetName: { type: String },
    reason: {
      type: String,
      enum: ['complaint', 'regular_customer', 'staff_error', 'festival', 'manager_discretion', 'other'],
    },
    reasonNote: { type: String },
    appliedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    appliedAt: { type: Date },
    replacedOffer: { type: Boolean, default: false },
  },
  { _id: false }
);

const TableSessionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    tableId: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    checkNumber: { type: String, default: null }, // base order number of this table's bill
    tokenNumber: { type: Number, default: null },  // the bill's daily "Order #" — shared by all rounds
    // Business day the CURRENT tokenNumber was minted on — not startedAt, which
    // never changes. Lets the token-rollover sweep (cron.service.js) tell "was
    // this number minted before today's business day rolled over" without
    // re-firing forever on the same session after its first rollover.
    tokenMintedAt: { type: Date, default: null },
    roundCount: { type: Number, default: 0 },      // rounds punched on this session so far
    startedAt: { type: Date, default: Date.now },
    // Tables physically joined to this seating (big group across spots) — ONE
    // session, ONE bill. Every by-table session lookup matches tableId OR this
    // array; settle frees all of them together.
    mergedTableIds: { type: [Schema.Types.ObjectId], default: undefined },
    /** Last customer-side activity (scan, ping, order); drives idle session auto-close */
    lastActivityAt: { type: Date },
    endedAt: { type: Date },
    closedBy: { type: String },
    billRequestedAt: { type: Date },
    /**
     * A bill was printed for this seating without taking payment — the slip is in
     * the customer's hands and the money is not in yet. Stamped by
     * POST /tables/:tableId/bill-printed after a successful print on any route
     * (the server never sees most of them — printDispatcher prints locally in five
     * of its six modes). Unset again when a new round joins the session, because
     * the table is eating again and the kitchen signal takes the tile back.
     * Settling ends the session, so this is never read on a closed one.
     */
    billPrintedAt: { type: Date },
    /**
     * #308: a waiter / assistance call from the customer PWA.
     *
     * Deliberately NOT folded into the tile's `status` enum: a table that is
     * "Making" can also be calling a waiter, and collapsing the two would make
     * one hide the other. The spot tile reads this as a separate badge.
     *
     * Cleared when staff attend — explicitly from the running sheet, or
     * implicitly by punching the table's next order. Dies with the session.
     */
    assistanceRequestedAt: { type: Date },
    assistanceType: { type: String, enum: ['waiter', 'assistance'] },
    /** Hash of the ownerToken issued at creation (`sha256:<hex>`, or bcrypt `$2…` for sessions
     *  opened before PERF-032); used to prove session ownership on resume. utils/ownerToken.js. */
    ownerTokenHash: { type: String },
    partySize: { type: Number },
    /** Bill / invoice: walk-in guest for this session (owner-entered). */
    customerName: { type: String, trim: true, maxlength: 120 },
    customerPhone: { type: String, trim: true, maxlength: 20 },
    payment: {
      status: { type: String, enum: ['unpaid', 'paid', 'partial'], default: 'unpaid' },
      gatewayOrderId: { type: String },
      /** When the gateway order was created: only orders placed at/before this are covered by the payment. */
      gatewayOrderCreatedAt: { type: Date },
      gatewayPaymentId: { type: String },
      method: { type: String },
      paidAt: { type: Date },
      amount: { type: Number },
      /** One-close split tender: multiple methods summing to grand total. */
      split: { type: [PaymentSplitLineSchema], default: undefined },
    },
    manualDiscount: { type: ManualDiscountSchema, default: undefined },
    // ₹ discount actually applied on this bill (offer + manual/lucky). Stamped at settle so
    // reports can tally give-aways without re-deriving from orders.
    discountAmount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

TableSessionSchema.index({ restaurantId: 1, tableId: 1, endedAt: 1 });
TableSessionSchema.index({ endedAt: 1, lastActivityAt: 1 });
// Post-settle goodbye lookup ($or on tableId / mergedTableIds, latest endedAt); sparse in practice.
TableSessionSchema.index({ restaurantId: 1, mergedTableIds: 1, endedAt: -1 });
// PERF-011: the today report, the sales report and the waitlist's dining-time
// learner all ask "this restaurant's sessions started in [from, to)". The only
// restaurantId-led index continues with tableId, so each of those read every
// session the restaurant ever had.
TableSessionSchema.index({ restaurantId: 1, startedAt: -1 });
// getCurrentShift (Cash Register) filters by exactly this shape on every
// load and every order-event refresh — see
// docs/superpowers/plans/2026-09-06-cash-register-perf.md. Not unique, so
// (unlike uniq_open_session_per_table below) autoIndex can build this safely
// even with pre-existing duplicate open sessions in prod.
TableSessionSchema.index({ restaurantId: 1, 'payment.status': 1, 'payment.paidAt': 1 });
// At most ONE open session per table — bulletproofs the upsert against the
// find-then-create race that produced duplicate open sessions. Partial filter
// matches open sessions (endedAt absent/null); closed sessions (endedAt set) are
// excluded so they can coexist. Created on prod via createIndex; do NOT enable
// autoIndex against a DB with pre-existing duplicate open sessions (run
// scripts/cleanup-duplicate-open-sessions.js first).
TableSessionSchema.index(
  { restaurantId: 1, tableId: 1 },
  { unique: true, partialFilterExpression: { endedAt: null }, name: 'uniq_open_session_per_table' }
);

// Shared board reads (services/readCoalescer.js) are invalidated on every write.
TableSessionSchema.plugin(readCacheInvalidation);

export default mongoose.model('TableSession', TableSessionSchema);
