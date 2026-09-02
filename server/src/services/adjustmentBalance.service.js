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
 * @param {Array<object>} rows plain StaffAdjustment objects for ONE person
 * @returns {{ advanceOutstanding: number, incentiveOwed: number }}
 *
 * Two figures, never netted. An advance is money owed BY the person, an
 * incentive money owed TO them; collapsing them into one signed number is how
 * a balance stops being explainable, which is the moment a dispute starts.
 */
export function computeBalances(rows) {
  let advances = 0;
  let repayments = 0;
  let incentives = 0;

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
  }

  return {
    // Clamped: over-recovery is refused at the API, but the maths must never
    // report a negative debt if a bad row somehow reaches it.
    advanceOutstanding: Math.max(0, advances - repayments),
    incentiveOwed: incentives,
  };
}
