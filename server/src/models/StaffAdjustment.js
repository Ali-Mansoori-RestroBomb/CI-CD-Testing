import mongoose from 'mongoose';

const { Schema } = mongoose;

/** `advance` — money out to the person, owed back.
 *  `repayment` — the person pays some of it back.
 *  `incentive` — money owed TO the person, paid out later. */
export const ADJUSTMENT_KINDS = ['advance', 'repayment', 'incentive'];
/** `payroll` is C3's, and nothing writes it today. A pay-run recovery moves
 *  money through none of cash, upi or bank — it is deducted from wages before
 *  they are paid — and `paymentMode` is required, so without this entry the
 *  pay run would have to record one of the other three as a falsehood. */
export const PAYMENT_MODES = ['cash', 'upi', 'bank', 'payroll'];
/** What a person is allowed to record by hand. Derived, so a mode added
 *  above is recordable unless it is deliberately excluded here — the two
 *  lists cannot drift apart. `payroll` is excluded because only the pay run
 *  writes it, server-side: a hand-recorded one would be a fabricated wage
 *  deduction sitting in a ledger whose whole job is to be explainable in a
 *  dispute. The schema still accepts it, because C3 has to write it. */
export const RECORDABLE_PAYMENT_MODES = PAYMENT_MODES.filter((m) => m !== 'payroll');

/**
 * One row per movement, append-only, balance DERIVED.
 *
 * Same shape as `StockLog`, which this codebase already trusts for stock. A
 * stored balance is a number that can drift from its own history, and the first
 * time it disagrees nobody can tell which side is right. This is money owed
 * between an employer and someone who works for them, so the history IS the
 * product — nothing is ever deleted, only rejected (while pending) or voided
 * (once approved), in place, with a reason and an attribution.
 */
const StaffAdjustmentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
    kind: { type: String, enum: ADJUSTMENT_KINDS, required: true },
    /** ALWAYS positive. `kind` carries the direction. */
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    occurredAt: { type: Date, default: Date.now },
    paymentMode: { type: String, enum: PAYMENT_MODES, required: true },
    note: { type: String, trim: true, default: '' },
    /** Mirrors `Expense.approval`, except the default: an Expense is approved
     *  on arrival, whereas an adjustment recorded by a MANAGER is a request.
     *  The controller flips it to 'approved' when the owner records it. */
    approval: {
      status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'pending' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      note: { type: String, default: '' },
    },
    /** `incentive` only — null until it has actually been handed over. C3's
     *  pay run will set this; until then an owner marks it by hand. */
    paidAt: { type: Date, default: null },
    /**
     * C3's idempotency key. Nothing writes it today.
     *
     * `advanceOutstanding` is derived from the WHOLE history, so a pay run
     * that recovers ₹3,000 in October without leaving an approved `repayment`
     * row behind will see the same ₹3,000 still outstanding in November and
     * recover it again. This is the field that says which pay run already
     * claimed a row, so a recovery cannot be applied twice. No `ref` yet —
     * the collection it will point at does not exist.
     */
    payRunId: { type: Schema.Types.ObjectId, default: null },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

/**
 * The two queries this collection actually serves: one person's ledger, and
 * the whole restaurant's list newest-first. `Expense` carries the same pair
 * for the same shapes.
 *
 * No single-field index on `restaurantId` or `staffId`. Every read here is
 * tenancy-scoped, so neither field is ever queried on its own: `restaurantId`
 * is the prefix of both compounds and `staffId` only ever arrives alongside
 * it. A standalone index buys no read and costs a write on every insert.
 */
StaffAdjustmentSchema.index({ restaurantId: 1, staffId: 1, occurredAt: -1 });
StaffAdjustmentSchema.index({ restaurantId: 1, occurredAt: -1 });

/**
 * Only the rows a pay run actually claimed, which will be a small minority.
 *
 * `partialFilterExpression`, not `sparse: true`: `payRunId` defaults to null
 * like every other optional field here, so it is PRESENT on every row and a
 * sparse index would happily index all of them. This repo has already paid
 * for that confusion once — see `migrate-order-external-index.js`, which
 * exists to move `Order.externalOrderId` off exactly this mistake.
 */
StaffAdjustmentSchema.index(
  { payRunId: 1 },
  { partialFilterExpression: { payRunId: { $type: 'objectId' } } }
);

export default mongoose.model('StaffAdjustment', StaffAdjustmentSchema);
