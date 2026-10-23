import mongoose from 'mongoose';

const { Schema } = mongoose;

/** `advance` — money out to the person, owed back.
 *  `repayment` — the person pays some of it back.
 *  `incentive` — money owed TO the person, paid out later.
 *  `penalty` — money the person owes, deducted from wages. SYSTEM-ONLY: written
 *  from Ops rule decisions, never recorded by hand (see RECORDABLE_KINDS). */
export const ADJUSTMENT_KINDS = ['advance', 'repayment', 'incentive', 'penalty'];
/** What a person may record by hand. Derived so a new kind is recordable
 *  unless deliberately excluded here. */
export const RECORDABLE_KINDS = ADJUSTMENT_KINDS.filter((k) => k !== 'penalty');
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
    /** `penalty` only — the Ops case that produced it; null for every other kind. */
    opsCaseId: { type: Schema.Types.ObjectId, default: null },
    /** `penalty` only — null until settled outside payroll (owner marks it by
     *  hand). Payroll claims a penalty via `payRunId` instead. */
    settledAt: { type: Date, default: null },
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
    /** `advance` only — the staff-app AdvanceRequest this row came from. Unique, so a
     *  retried approval finds the row it already wrote instead of writing a second. */
    advanceRequestId: { type: Schema.Types.ObjectId, default: null },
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

/**
 * One adjustment per Ops case. `opsCases.service.js` writes a case's money as
 * an upsert keyed on `opsCaseId`, and this is what makes a retried or raced
 * apply land on the same row instead of charging the person twice.
 * `partialFilterExpression` for the same reason as `payRunId` above: the field
 * defaults to null and is present on every row.
 */
StaffAdjustmentSchema.index(
  { opsCaseId: 1 },
  { unique: true, partialFilterExpression: { opsCaseId: { $type: 'objectId' } } }
);

/**
 * The second line of defence `ledgerLock.service.js`'s own docblock promises:
 * "the write itself is additionally a compare-and-set, so the common case is
 * closed twice over." The lease guarding `payrollLedger.service.js` is a
 * LEASE, not a fence — if a guarded body outlives its 10s TTL between its own
 * read and its `create` (a stall, a slow primary), a second body can acquire
 * the same lease and reach the same insert. Without a database-level
 * constraint, that is the same advance recovered twice, permanently, in a
 * ledger that is append-only by design.
 *
 * One pay run writes AT MOST one repayment and AT MOST one reversal (the
 * over-recovery `advance`) per person, so `(payRunId, staffId, kind)` is
 * exactly the uniqueness that closes it: a second insert for the same
 * run+person+kind fails at the database instead of silently duplicating.
 * Incentive stamping is an `updateMany`, not an insert, so it needs no
 * uniqueness here — its own idempotency comes from the `paidAt: null` filter.
 *
 * `partialFilterExpression`, not `sparse`, for the same reason the `payRunId`
 * index above gives: `paymentMode` is required and present on every row, so a
 * sparse index would index the whole collection. Filtering to
 * `paymentMode: 'payroll'` confines this constraint to rows only
 * `payrollLedger.service.js` ever creates — `RECORDABLE_PAYMENT_MODES`
 * excludes `payroll` precisely so no hand-recorded row can ever match this
 * filter and collide with a run's own repayment or reversal.
 */
StaffAdjustmentSchema.index(
  { payRunId: 1, staffId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { paymentMode: 'payroll' } }
);

// One adjustment per staff-app advance request: what makes a retried approval idempotent.
StaffAdjustmentSchema.index(
  { advanceRequestId: 1 },
  { unique: true, partialFilterExpression: { advanceRequestId: { $type: 'objectId' } } }
);

export default mongoose.model('StaffAdjustment', StaffAdjustmentSchema);
