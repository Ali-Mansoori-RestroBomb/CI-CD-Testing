import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PAY_RUN_STATUSES = ['draft', 'approved', 'paid'];

/**
 * Mirrors `Expense.paymentMode`, because that is the document this run
 * eventually posts. Deliberately NOT `StaffAdjustment`'s list: `payroll` is
 * how a recovery moves inside the ledger, never how the business paid the
 * wages out.
 */
export const PAY_RUN_PAYMENT_MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

/**
 * Closed vocabulary, matching what `computePayLine` returns. A line carrying
 * one is held out of approval; the rest of the run approves without it.
 */
export const BLOCKER_REASONS = [
  'no_wage', 'no_attendance', 'partial_attendance', 'incomplete_attendance', 'missing_hours',
];

/** One rule, one count, one amount — never a lump sum. The shape is the whole
 *  reason the rules engine exists: "deductions ₹1,200" starts arguments,
 *  "6 lates → 2 days, ₹1,200" ends them. */
const DeductionSchema = new Schema({
  ruleKey: { type: String, required: true },
  label: { type: String, default: '' },
  basis: { type: Schema.Types.Mixed, default: {} },
  days: { type: Number, default: 0 },
  amount: { type: Number, default: 0 },
}, { _id: false });

const LineSchema = new Schema({
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true },
  /** Copied at compute time. A person renamed in December must not change
   *  what September's payslip says. */
  name: { type: String, default: '' },
  designation: { type: String, default: '' },
  wageBasis: { type: String, default: null },
  wageAmount: { type: Number, default: null },
  dayCounts: { type: Schema.Types.Mixed, default: {} },
  hoursWorked: { type: Number, default: 0 },
  shiftCount: { type: Number, default: 0 },
  earnings: {
    base: { type: Number, default: 0 },
    overtime: { type: Number, default: 0 },
    incentives: { type: Number, default: 0 },
  },
  deductions: { type: [DeductionSchema], default: () => [] },
  /**
   * The ENGINE's `gross`: everything owed before advance recovery — base plus
   * overtime plus incentives, less deductions.
   *
   * Named `grossBeforeRecovery` and not `gross` on purpose. `totals.gross`
   * below means something different (earnings BEFORE deductions), and the two
   * were one rename away from being summed into each other.
   */
  grossBeforeRecovery: { type: Number, default: 0 },
  advanceRecovered: { type: Number, default: 0 },
  overRecoveryReturned: { type: Number, default: 0 },
  /** Ops penalties ("Ops penalties" on the payslip), taken AFTER advance
   *  recovery from what was left — whole rows, oldest first, never below
   *  zero. Not part of `deductions`, which `grossBeforeRecovery` is already
   *  net of. `penaltyAdjustmentIds` are the exact rows approval stamped
   *  settled (`payRunId` + `settledAt`). */
  penaltyDeducted: { type: Number, default: 0 },
  penaltyAdjustmentIds: { type: [Schema.Types.ObjectId], default: () => [] },
  netPay: { type: Number, default: 0 },
  /** Every C1 row this line consumed — incentives it paid out, the repayment
   *  it wrote, the over-recovery it returned. The audit trail from a payslip
   *  figure back to the exact ledger rows behind it. */
  adjustmentIds: { type: [Schema.Types.ObjectId], default: () => [] },
  payable: { type: Boolean, default: true },
  /**
   * Blocked when the run was approved, so NOT approved with it. Approval is
   * partial: everybody cleared is frozen and paid from the ledger, a blocked
   * person waits here — their figures are a preview, outside `totals`, with no
   * payslip and no payout row — and approving the run again once their
   * blocker is fixed adds them. Always false on a draft.
   */
  held: { type: Boolean, default: false },
  /**
   * This line's C1 ledger writes are done. Per line, because a supplementary
   * approval must run the ledger for the people it adds and NOBODY else:
   * re-running `applyLedgerForLine` for someone already settled would recover
   * an advance approved since, out of wages that were already frozen.
   * Absent on runs approved before this field existed, which is why the run-
   * level `approval.ledgerApplied` still decides whether a run is finished.
   */
  ledgerApplied: { type: Boolean, default: false },
  blockers: {
    type: [{
      _id: false,
      date: { type: Date, default: null },
      reason: { type: String, enum: BLOCKER_REASONS, required: true },
    }],
    default: () => [],
  },
}, { _id: false });

/**
 * One document per restaurant per calendar month.
 *
 * There is no `cancelled` state and no run history per period: a draft has
 * written nothing and is freely deletable, and once approved a run is
 * permanent because it has moved money in the C1 ledger. A correction is next
 * month's business — the same argument C1 makes for never deleting a row.
 */
const PayRunSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    period: {
      year: { type: Number, required: true, min: 2000, max: 2200 },
      month: { type: Number, required: true, min: 1, max: 12 },
    },
    status: { type: String, enum: PAY_RUN_STATUSES, default: 'draft' },
    /**
     * `settings.payroll` AS IT WAS when this run was computed. LOAD-BEARING:
     * rules live on the restaurant and get edited, so without a frozen copy,
     * opening March's approved run in June restates it under June's rules and
     * the payslip stops matching the money that left the bank.
     */
    rulesSnapshot: { type: Schema.Types.Mixed, required: true },
    lines: { type: [LineSchema], default: () => [] },
    totals: {
      /** Earnings BEFORE deductions — base + overtime + incentives, summed
       *  over every line. Not the engine's `gross`; see `grossBeforeRecovery`. */
      gross: { type: Number, default: 0 },
      deductions: { type: Number, default: 0 },
      incentives: { type: Number, default: 0 },
      advanceRecovered: { type: Number, default: 0 },
      /** Sum of the committed lines' `penaltyDeducted`. */
      penalties: { type: Number, default: 0 },
      netPay: { type: Number, default: 0 },
      headcount: { type: Number, default: 0 },
    },
    blockers: {
      type: [{
        _id: false,
        date: { type: Date, default: null },
        staffId: { type: Schema.Types.ObjectId, default: null },
        reason: { type: String, enum: BLOCKER_REASONS, required: true },
      }],
      default: () => [],
    },
    approval: {
      status: { type: String, enum: ['pending', 'approved'], default: 'pending' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      /**
       * Not in the spec; it exists because of an ordering the spec does not
       * discuss. The `draft → approved` compare-and-set MUST happen before any
       * ledger row is written — otherwise two concurrent approvals could both
       * write recovery rows before either lost the CAS. That leaves a window
       * where the run is approved and the ledger is not yet consumed, and a
       * crash in it would strand the run for ever. This flag is how the
       * approve endpoint knows to RESUME instead of refusing, and the
       * `payRunId` guard in payrollLedger.service.js is what makes resuming
       * safe: a row this run already wrote is reused, never written twice.
       */
      ledgerApplied: { type: Boolean, default: false },
    },
    paidAt: { type: Date, default: null },
    paymentMode: { type: String, enum: [...PAY_RUN_PAYMENT_MODES, null], default: null },
    expenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    computedAt: { type: Date, default: Date.now },
    computedBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true }
);

/** One run per month, enforced by the database rather than by a check that can
 *  be raced. `POST /compute` replaces the draft in place on the strength of it. */
PayRunSchema.index({ restaurantId: 1, 'period.year': 1, 'period.month': 1 }, { unique: true });
/** The list screen: newest first, per restaurant. */
PayRunSchema.index({ restaurantId: 1, 'period.year': -1, 'period.month': -1 });

export default mongoose.model('PayRun', PayRunSchema);
