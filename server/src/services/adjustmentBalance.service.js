/**
 * Turning a ledger into what is owed, in each direction.
 *
 * Pure by design: no database, no clock. This decides money a person is owed
 * or owes, so the three exclusions below are the whole point — a row counts
 * ONLY if it was approved and has not been voided. Pending is a request.
 * Rejected never happened. Voided happened and was undone.
 */
export function countsTowardBalance(row) {
  return row?.approval?.status === 'approved' && !row?.voided?.isVoided;
}

/**
 * Money in rupees, snapped to the smallest unit that exists.
 *
 * Binary floats do not settle: 0.10 + 0.20 − 0.30 leaves 5.55e-17, which is
 * `> 0`. Unrounded, a fully repaid person stays in the balances table for ever
 * reading "₹0", and their next repayment is refused for exceeding it.
 */
export const toPaise = (n) => Math.round(n * 100) / 100;

/**
 * @param {Array<object>} rows plain StaffAdjustment objects for ONE person
 * @returns {{ advanceOutstanding: number, incentiveOwed: number, penaltyOwed: number, overRecovered: number }}
 *
 * Three figures, never netted. An advance is money owed BY the person; an
 * incentive and an over-recovery are money owed TO them, for two different
 * reasons. Collapsing any of them into one signed number is how a balance
 * stops being explainable, which is the moment a dispute starts.
 */
export function computeBalances(rows) {
  let advances = 0;
  let repayments = 0;
  let incentives = 0;
  let penalties = 0;

  for (const row of rows || []) {
    if (!countsTowardBalance(row)) continue;

    // Guard: amount must be a finite number. A non-finite amount silently
    // poisons the entire ledger total as NaN, understating what is owed and
    // overpaying someone. Throw loudly so upstream bugs are caught.
    if (!Number.isFinite(row.amount)) {
      throw new Error(
        `Invalid amount in adjustment row: amount must be a finite number, ` +
        `got ${row.amount} (${typeof row.amount}). ` +
        `Row: kind=${row.kind} _id=${row._id || 'unknown'}`
      );
    }

    if (row.kind === 'advance') advances += row.amount;
    else if (row.kind === 'repayment') repayments += row.amount;
    else if (row.kind === 'incentive' && row.paidAt == null) incentives += row.amount;
    // Owed BY the person; ends when settled by hand or claimed by a pay run.
    else if (row.kind === 'penalty' && row.settledAt == null && row.payRunId == null) penalties += row.amount;
  }

  return {
    // Clamped for display: a negative debt is not a readable figure.
    advanceOutstanding: toPaise(Math.max(0, advances - repayments)),
    incentiveOwed: toPaise(incentives),
    penaltyOwed: toPaise(penalties),
    // The other half of that clamp, kept rather than discarded. Over-recovery
    // is refused where it can be — recordAdjustment and approveAdjustment both
    // check — but VOIDING an approved advance leaves its approved repayments
    // standing, and two approvals can still race. On its own the clamp reports
    // both balances as zero and the person disappears from the table with
    // their repaid money owed to them and nowhere shown. This is that money.
    overRecovered: toPaise(Math.max(0, repayments - advances)),
  };
}
