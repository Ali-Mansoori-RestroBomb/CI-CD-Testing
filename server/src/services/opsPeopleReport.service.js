/**
 * Staff-wise Ops report: a pure builder over judged outcomes, rule cases and
 * penalty adjustments. No I/O - the controllers load the rows.
 */

const sid = (v) => (v == null ? null : String(v));
const money = (n) => Math.round(n * 100) / 100;
const caseAmount = (c) => Number(c.amount ?? c.proposedAmount ?? 0);

/**
 * RULE for penalties / incentives: a person's figure is the sum of their
 * APPLIED cases' amounts (`amount ?? proposedAmount`) where AT LEAST ONE
 * evidence line falls inside `range` (inclusive YYYY-MM-DD; no range = all).
 * Pending, waived and reversed cases contribute nothing.
 *
 * `unsettled` is NOT range-bound - it is what is owed now: the person's penalty
 * adjustments that are unsettled (settledAt null), unclaimed by a pay run
 * (payRunId null) and not voided.
 */
export function buildPeopleReport({ outcomes = [], cases = [], adjustments = [], range = null }) {
  const byStaff = new Map();
  const noOneToCharge = [];
  const inRange = (ymd) => !range || (ymd >= range.from && ymd <= range.to);

  // outcomeId -> cases naming it (any status, for the item's caseIds).
  const casesByOutcome = new Map();
  for (const c of cases) {
    for (const e of c.evidence || []) {
      const k = sid(e.outcomeId);
      if (!k) continue;
      if (!casesByOutcome.has(k)) casesByOutcome.set(k, []);
      casesByOutcome.get(k).push(c);
    }
  }

  const sorted = [...outcomes].sort((a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : String(a.label).localeCompare(String(b.label))));
  for (const o of sorted) {
    if (!o.staffId || o.unowned) {
      noOneToCharge.push({ ymd: o.ymd, label: o.label, role: o.role, restaurantId: sid(o.restaurantId), outcome: o.outcome });
      continue;
    }
    const key = sid(o.staffId);
    if (!byStaff.has(key)) {
      byStaff.set(key, {
        staffId: key, name: o.staffName, role: o.role, restaurantId: sid(o.restaurantId),
        done: 0, late: 0, missed: 0, sentBack: 0, owed: 0, rate: null,
        penalties: 0, incentives: 0, unsettled: 0, items: [],
      });
    }
    const p = byStaff.get(key);
    p.name = o.staffName || p.name; // sorted ascending, so the latest snapshot wins
    p.role = o.role || p.role;
    p.owed += 1;
    if (o.outcome === 'done') p.done += 1;
    else if (o.outcome === 'late') p.late += 1;
    else if (o.outcome === 'missed') p.missed += 1;
    else if (o.outcome === 'sent_back') p.sentBack += 1;
    p.items.push({
      ymd: o.ymd, label: o.label, outcome: o.outcome, doneAt: o.doneAt || null,
      photoUrls: o.photoUrls || [],
      caseIds: (casesByOutcome.get(sid(o._id)) || []).map((c) => sid(c._id)),
      penalty: 0, incentive: 0, _id: sid(o._id),
    });
  }

    // Applied money: include a case once when any evidence is in range, and
  // attribute its full amount to the latest in-range evidence date.
  for (const c of cases) {
    if (c.status !== 'applied') continue;
    const p = byStaff.get(sid(c.staffId));
    if (!p) continue;

    const inRangeEvidence = (c.evidence || [])
      .filter((e) => inRange(e.ymd))
      .sort((a, b) => String(a.ymd).localeCompare(String(b.ymd))
        || String(sid(a.outcomeId) ?? '').localeCompare(String(sid(b.outcomeId) ?? '')));
    if (!inRangeEvidence.length) continue;

    const amt = caseAmount(c);
    const isIncentive = c.effect === 'incentive';

    const attributedOutcomeId = sid(inRangeEvidence[inRangeEvidence.length - 1].outcomeId);
    const item = p.items.find((i) => i._id === attributedOutcomeId);

    if (item) {
      const field = isIncentive ? 'incentives' : 'penalties';
      p[field] = money(p[field] + amt);

      const amountField = isIncentive ? 'incentive' : 'penalty';
      item[amountField] = money(item[amountField] + amt);
      item.caseAdjustments ||= [];
      item.caseAdjustments.push({
        caseId: sid(c._id),
        effect: amountField,
        amount: amt,
      });
    }
  }

  for (const a of adjustments) {
    if (a.kind !== 'penalty' || a.settledAt || a.payRunId || a.voided?.isVoided) continue;
    const p = byStaff.get(sid(a.staffId));
    if (p) p.unsettled = money(p.unsettled + Number(a.amount || 0));
  }

  const people = [...byStaff.values()].map((p) => {
    p.rate = p.owed ? Math.round(((p.done + p.late) / p.owed) * 100) : null;
    p.items.forEach((i) => { delete i._id; });
    return p;
  });
  people.sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101) || String(a.name).localeCompare(String(b.name)));
  return { people, noOneToCharge };
}

/** User-entered text starting with = + - @ would run as a formula in Excel/Sheets. */
const guard = (v) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

export const PEOPLE_CSV_HEADER = ['Date', 'Branch', 'Person', 'Role', 'Item', 'Outcome', 'Done at', 'Case ID', 'Penalty ₹', 'Incentive ₹'];

/** One line per person per item per day. Cells are guarded, not yet CSV-escaped (see toCsv). */
export function peopleCsvRows(report) {
  const rows = [PEOPLE_CSV_HEADER];
  for (const p of report.people) {
    for (const i of p.items) {
      rows.push([
        i.ymd, guard(p.branchName ?? ''), guard(p.name ?? ''), guard(p.role ?? ''), guard(i.label ?? ''), i.outcome,
        i.doneAt ? new Date(i.doneAt).toISOString() : '',
        guard((i.caseAdjustments || []).map((a) => a.caseId).filter(Boolean).join('; ')),
        i.penalty || '', i.incentive || '',
      ].map((c) => (c === '' || c == null ? '' : String(c))));
    }
  }
  return rows;
}

/** RFC 4180: quote any cell with a comma, quote or newline; double inner quotes. */
export function toCsv(rows) {
  const esc = (c) => (/[",\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}
