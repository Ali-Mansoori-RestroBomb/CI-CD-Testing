// server/src/services/payrollLedger.service.js
import mongoose from 'mongoose';
import StaffAdjustment from '../models/StaffAdjustment.js';
import { computeBalances, toPaise } from './adjustmentBalance.service.js';
import { withLedgerLock } from './ledgerLock.service.js';
import { recoveryFor, penaltiesThatFit } from './payrollRun.service.js';

/**
 * The only place a pay run writes to the C1 ledger.
 *
 * Per person, inside `withLedgerLock`: re-read the whole history, derive what
 * is owed each way, recover what this month can, return an over-recovery,
 * stamp the incentives this line paid out, and claim the Ops penalties that
 * still fit. The draft's figures are a preview
 * and are never an input here — an advance approved in between changes the
 * number, and approval's number is the one that moves money.
 *
 * IDEMPOTENT ON `payRunId`. Approval takes the run's compare-and-set BEFORE
 * calling this (otherwise two concurrent approvals could both write rows
 * before either lost the CAS), which leaves a window where the run is approved
 * and the ledger is not. A retry lands back here and finds the rows this run
 * already wrote, reuses their amounts, and writes nothing new.
 */
export async function applyLedgerForLine({ restaurantId, payRunId, line, rules, actor }) {
  const staffId = line.staffId;

  return withLedgerLock(restaurantId, staffId, async () => {
    const rows = await StaffAdjustment.find({ restaurantId, staffId }).lean();
    const mine = rows.filter((r) => String(r.payRunId || '') === String(payRunId));
    const existingRepayment = mine.find((r) => r.kind === 'repayment');
    const existingReturn = mine.find((r) => r.kind === 'advance');

    // Balances already include anything this run wrote on an earlier attempt,
    // so a reused row's own amount is the figure to report — recomputing from
    // the reduced balance would report a second, smaller recovery.
    const { advanceOutstanding, overRecovered } = computeBalances(rows);
    const fresh = recoveryFor({
      grossBeforeRecovery: line.grossBeforeRecovery, advanceOutstanding, overRecovered, rules,
    });

    let advanceRecovered = existingRepayment ? existingRepayment.amount : fresh.advanceRecovered;
    let overRecoveryReturned = existingReturn ? existingReturn.amount : fresh.overRecoveryReturned;

    const now = new Date();
    const stamp = {
      payRunId,
      paymentMode: 'payroll',
      occurredAt: now,
      approval: {
        status: 'approved', by: actor?.userId ?? null, byName: actor?.name || '', at: now, note: '',
      },
      // Attributed to the OWNER who approved the run, not to a synthetic
      // `system` actor: a wage deduction filed against nobody is a row nobody
      // can be asked about, and approving a pay run is a decision a person made.
      recordedBy: { userId: actor?.userId ?? null, name: actor?.name || '', role: 'owner' },
    };

    // Penalties this run claimed are reported on their own field
    // (`penaltyAdjustmentIds`), never mixed into `adjustmentIds` — on a first
    // attempt they would be absent and on a retry present otherwise.
    const writtenIds = mine.filter((r) => r.kind !== 'penalty').map((r) => r._id);

    /**
     * Create a row for this run+person+kind, or reuse one that already exists.
     *
     * The lease is a lease, not a fence (see `ledgerLock.service.js`'s own
     * docblock): a body that outlives its TTL can overlap another one holding
     * the "same" lease. The unique partial index on
     * `{ payRunId, staffId, kind }` (`paymentMode: 'payroll'`) is the second
     * line of defence that promise depends on — a duplicate insert fails at
     * the database, and `err.code === 11000` means exactly one thing here:
     * another attempt for this run already wrote this row. Re-read it and
     * reuse ITS amount rather than trusting the figure this attempt computed,
     * the same reuse-on-replay rule the rest of this function follows for a
     * row found on the way in. Any other error is a real failure and is
     * rethrown.
     */
    async function createOrReuse(kind, amount, note) {
      try {
        return await StaffAdjustment.create({
          restaurantId, staffId, kind, amount, note, ...stamp,
        });
      } catch (err) {
        if (err?.code !== 11000) throw err;
        const already = await StaffAdjustment.findOne(
          { restaurantId, staffId, payRunId, kind, paymentMode: 'payroll' }
        ).lean();
        if (!already) throw err;
        return already;
      }
    }

    if (!existingRepayment && advanceRecovered > 0) {
      const row = await createOrReuse('repayment', advanceRecovered, 'Recovered from wages by payroll');
      advanceRecovered = row.amount;
      writtenIds.push(row._id);
    }

    /**
     * Returning an over-recovery.
     *
     * `kind: 'advance'`, because there is deliberately no `refund` kind: the
     * three kinds are the ledger's whole vocabulary and adding a fourth would
     * mean revisiting every reader of it. An `advance` of exactly the
     * over-recovered amount makes `advances - repayments` come to zero, so
     * nothing is owed in either direction afterwards — and `paymentMode:
     * 'payroll'` says it left through the wages, so it is not money anybody can
     * be asked for again. The payslip line ("excess recovery returned") is the
     * document that explains it, which is the point of a ledger whose
     * justification is being explainable in a dispute.
     */
    if (!existingReturn && overRecoveryReturned > 0) {
      const row = await createOrReuse('advance', overRecoveryReturned, 'Excess recovery returned in payroll');
      overRecoveryReturned = row.amount;
      writtenIds.push(row._id);
    }

    /**
     * Incentives this line paid out.
     *
     * Only the ids the line actually counted, and only those STILL eligible —
     * a row voided between the compute and the approval must not be stamped
     * paid. `paidAt: null` in the filter makes this idempotent on a replay;
     * `payRunId` records which run paid it. `voided.isVoided: false` and
     * `approval.status: 'approved'` are repeated in the UPDATE's own filter,
     * not just the earlier read: voiding an incentive deliberately takes no
     * lease, so a void landing between the read above and this write must not
     * be raced past — the update has to re-check the same conditions it was
     * selected on, not just trust them.
     */
    const countedIncentives = (line.adjustmentIds || []).map(String);
    const eligible = rows.filter(
      (r) => r.kind === 'incentive' && countedIncentives.includes(String(r._id))
        && r.paidAt == null && r.approval?.status === 'approved' && !r.voided?.isVoided
    );
    if (eligible.length) {
      await StaffAdjustment.updateMany(
        {
          _id: { $in: eligible.map((r) => r._id) },
          restaurantId,
          staffId,
          paidAt: null,
          'approval.status': 'approved',
          'voided.isVoided': false,
        },
        { $set: { paidAt: now, payRunId } }
      );
    }
    const alreadyPaidByThisRun = rows
      .filter((r) => r.kind === 'incentive' && String(r.payRunId || '') === String(payRunId))
      .map((r) => r._id);

    const netAfterRecovery = recoveryFor({
      grossBeforeRecovery: line.grossBeforeRecovery,
      advanceOutstanding: advanceRecovered,
      overRecovered: overRecoveryReturned,
      rules: { advanceRecoveryMode: 'full' },
    }).netPay;

    /**
     * Ops penalties, deducted AFTER recovery out of what is left.
     *
     * Re-decided HERE, from the rows just read under the lease — never from the
     * draft's `penaltyAdjustmentIds`: a penalty voided, reversed or settled by
     * hand since the draft must not be deducted, exactly as recovery is
     * re-derived rather than trusted.
     *
     * Replay: if an earlier attempt for this run already claimed penalties for
     * this person, those ARE the answer — the stamp is a single `updateMany`,
     * so any row carrying this `payRunId` means the step ran. Re-fitting would
     * stamp a penalty approved since then, a different set from the one the
     * first attempt took.
     *
     * The stamp's filter repeats every eligibility condition (a mark-settled or
     * a void does not take this lease), and the figures reported are re-read
     * from what was actually stamped — the line's numbers equal the ledger's.
     * A subset of rows that fit still fits, so net pay cannot go negative.
     */
    const claimedBefore = rows.filter(
      (r) => r.kind === 'penalty' && String(r.payRunId || '') === String(payRunId)
    );
    let claimed = claimedBefore;
    if (!claimedBefore.length) {
      const fit = penaltiesThatFit(rows, netAfterRecovery);
      if (fit.ids.length) {
        await StaffAdjustment.updateMany(
          {
            _id: { $in: fit.ids },
            restaurantId,
            staffId,
            kind: 'penalty',
            settledAt: null,
            payRunId: null,
            'approval.status': 'approved',
            'voided.isVoided': false,
          },
          { $set: { payRunId, settledAt: now } }
        );
        claimed = await StaffAdjustment.find({
          restaurantId, staffId, kind: 'penalty', payRunId,
        }).lean();
      }
    }
    claimed = [...claimed].sort((a, b) => (new Date(a.occurredAt) - new Date(b.occurredAt))
      || String(a._id).localeCompare(String(b._id)));
    const penaltyDeducted = toPaise(claimed.reduce((sum, r) => sum + r.amount, 0));
    const netPay = toPaise(Math.max(0, netAfterRecovery - penaltyDeducted));

    return {
      advanceRecovered,
      overRecoveryReturned,
      penaltyDeducted,
      penaltyAdjustmentIds: claimed.map((r) => r._id),
      netPay,
      // The union the caller must get: incentives this call just stamped paid,
      // incentives an earlier attempt for this run already stamped, and the
      // repayment/reversal rows (this attempt's or a reused earlier one) — a
      // freshly-recomputed line must never lose the ids a resumed approval
      // already wrote.
      adjustmentIds: [
        ...new Set([
          ...eligible.map((r) => String(r._id)),
          ...alreadyPaidByThisRun.map(String),
          ...writtenIds.map(String),
        ]),
      ].map((id) => new mongoose.Types.ObjectId(id)),
    };
  });
}
