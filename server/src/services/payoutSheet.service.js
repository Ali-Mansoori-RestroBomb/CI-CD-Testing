// server/src/services/payoutSheet.service.js
/**
 * The run turned into the sheet the owner pays from.
 *
 * PURE. This is the end of the line for a payout: **[DECIDED 2026-09-21]**
 * there is no bank connection and no automated transfer, so there are no
 * per-bank column layouts to choose between and nothing here is ever
 * transmitted. One generic shape, in the order `PAYOUT_COLUMNS` states.
 *
 * Bank details may be MISSING and the row is still emitted, with the cells
 * blank: somebody whose account number has not been filled in is still owed
 * their wages, and dropping them from the sheet is how a person quietly does
 * not get paid.
 */
import { FORMER_STAFF_LABEL } from '../utils/formerStaff.js';

export const PAYOUT_COLUMNS = ['name', 'accountNumber', 'ifsc', 'amount', 'reference'];

export function buildPayoutRows({ run, employments }) {
  const byStaff = new Map((employments || []).map((e) => [String(e.staffId), e]));
  const stamp = `${run.period.year}-${String(run.period.month).padStart(2, '0')}`;

  const rows = (run.lines || [])
    // A held line (blocked at approval) has not been approved: its figure is
    // a preview, and a preview is not something to pay from.
    .filter((line) => !line.held)
    // A zero is not a payment. It happens legitimately — a month whose
    // recovery took the whole wage — and a bank file of zero-rupee transfers
    // is a support call waiting to happen.
    .filter((line) => (line.netPay || 0) > 0)
    .map((line) => {
      const emp = byStaff.get(String(line.staffId)) || {};
      // The reference has to survive two people sharing a first name, so the
      // staff id disambiguates when the name alone is not unique enough (see
      // the dedup pass below — it is what actually guarantees uniqueness,
      // since two people can share both a name AND a bank account number,
      // e.g. neither has bank details on file yet).
      const slug = String(line.name || '').trim() || `staff-${String(line.staffId).slice(-6)}`;
      // A6 (finding N5): a bare 16-18 digit account number is exactly what
      // Excel/Sheets coerce to `1.23457E+17`, keeping 15 significant digits
      // and dropping leading zeros — the one column this sheet exists to
      // carry, silently corrupted. A leading TAB forces a spreadsheet to
      // read the cell as text (the `="<digits>"` form does not survive
      // `csv-stringify`, which escapes the embedded quotes to
      // `"=""123"""` and Excel shows the literal). An empty value stays
      // empty — nothing to protect and no reason to print a bare tab.
      const accountNumber = emp.bankAccountNumber ? `\t${emp.bankAccountNumber}` : '';
      return {
        staffId: line.staffId,
        name: line.name || FORMER_STAFF_LABEL,
        accountNumber,
        ifsc: emp.bankIfsc || '',
        amount: line.netPay,
        reference: `PAYROLL-${stamp}-${slug}`,
      };
    });

  // De-duplicate on the STAFF ID, not the account number: a bank reference
  // that collides is two payments a reconciliation cannot tell apart, and an
  // account-number-based tiebreaker fails exactly when it is needed most —
  // two people who share a name typically also share "no bank details yet".
  // The staff id is always unique, so it is what actually disambiguates.
  return rows.map((row) => {
    const clashes = rows.filter((r) => r.reference === row.reference).length > 1;
    const { staffId, ...rest } = row;
    if (!clashes) return rest;
    // Untruncated: the constraint is uniqueness, not brevity, and a sliced
    // ObjectId is a truncation, not a guarantee.
    return { ...rest, reference: `${row.reference}-${String(staffId)}` };
  });
}
