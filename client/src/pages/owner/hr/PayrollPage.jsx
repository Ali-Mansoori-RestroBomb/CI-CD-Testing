import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getRules,
  saveRules,
  listRuns,
  computeRun,
  getRun,
  deleteRun,
  approveRun,
  payRun,
  downloadPayslip,
  downloadPayoutSheet,
} from '../../../api/payroll.js';
import { useAuthStore } from '../../../store/authStore.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import EmptyState from '../../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../../components/ui/Skeleton.jsx';
import { IconCurrency } from '../../../components/icons/index.jsx';

// task-13: the payroll run screen. Three lifecycle states — draft, approved,
// paid — and everything else here exists to keep an owner from committing
// money they haven't actually reviewed:
//   - draft is a PREVIEW. It reads C1's advance balances without the
//     per-person lease that approval takes, so an advance approved in
//     between changes what gets recovered — the preview note and the
//     approve confirmation both say so.
//   - Approve and Pay are two-step: click, review a figure, then a button
//     whose name literally starts with "Confirm". Nothing is committed on
//     the first click.
//   - Approval is PARTIAL. A person with a blocker is held — kept on the
//     run, outside its totals, with no payslip — and everyone cleared is
//     approved without waiting for them. Approve is only disabled when
//     NOBODY is cleared (the server would refuse that too). Once a held
//     person's blocker is fixed, "Approve held" adds them to the run. Mark
//     paid is not offered while anyone is held: paid is terminal, and the
//     server refuses it.

const PAYMENT_MODE_OPTIONS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank' },
  { value: 'credit', label: 'Credit' },
];
const PAYMENT_MODE_LABEL = Object.fromEntries(PAYMENT_MODE_OPTIONS.map((o) => [o.value, o.label]));

const ABSENCE_DEDUCTION_OPTIONS = [
  { value: 'full_day', label: 'Full day' },
  { value: 'none', label: 'None' },
];
const LEAVE_RESET_OPTIONS = [
  { value: 'financial_year', label: 'Financial year' },
  { value: 'calendar_year', label: 'Calendar year' },
  { value: 'joining_anniversary', label: 'Joining anniversary' },
];
const MONTHLY_DAYS_BASIS_OPTIONS = [
  { value: 'calendar', label: 'Calendar days' },
  { value: 'fixed_30', label: 'Fixed 30 days' },
];
const ADVANCE_RECOVERY_MODE_OPTIONS = [
  { value: 'full', label: 'Full' },
  { value: 'capped_percent', label: 'Capped percent' },
];

// What a pay line is called when its person's login has been deleted and no
// name could be recovered. Mirrors server/src/utils/formerStaff.js.
const FORMER_STAFF_LABEL = 'Former staff member';

const BLOCKER_REASON_LABEL = {
  no_wage: 'No wage set for this month',
  no_attendance: 'No attendance recorded',
  partial_attendance: 'Attendance only partly recorded',
  incomplete_attendance: 'Attendance incomplete',
  missing_hours: 'Hours worked not recorded',
};

const isHeld = (line) => line?.held === true;
const isBlocked = (line) => line?.payable === false;

/**
 * A blocker's person, by NAME. Never the raw staff id (BUG-022): a person
 * with no line, or no name on it, is somebody removed from the team, and a
 * 24-char hex string tells an owner nothing they can act on.
 */
const personName = (run, staffId) =>
  run.lines?.find((l) => String(l.staffId) === String(staffId))?.name || FORMER_STAFF_LABEL;

/** The run's blockers, one entry per person, in the order they appear. */
function blockersByPerson(run) {
  const byStaff = new Map();
  for (const b of run.blockers || []) {
    const key = String(b.staffId);
    if (!byStaff.has(key)) byStaff.set(key, { staffId: b.staffId, name: personName(run, b.staffId), items: [] });
    byStaff.get(key).items.push(b);
  }
  return [...byStaff.values()];
}

const inputClass =
  'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
const labelClass = 'block text-xs font-medium text-gray-600';

function formatMoney(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

// Blocker/attendance dates arrive as an ISO string over the wire. Rendering
// via `.slice(0, 10)` reads the calendar date the server meant literally —
// parsing it into a `Date` and formatting back out risks a timezone shift
// landing on the wrong day for a money screen.
function formatIsoDate(value) {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

function periodKey(p) {
  return `${p.year}-${String(p.month).padStart(2, '0')}`;
}

function monthLabel(year, month) {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// Deliberately a SHORT form ("Sep 2026"), not `monthLabel`'s full "September
// 2026" — the run header below renders the full name for the selected month,
// and having both on screen at once (dropdown option + header) would put the
// same text in two places, which is exactly what breaks a single `getByText`
// lookup for it.
function monthOptionLabel(year, month) {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The calendar month before `now` — payroll is run after a month ends, so
 *  this is the sensible starting point for a store with no history yet. */
function previousCalendarMonth(now = new Date()) {
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-indexed current month
  return m === 0 ? { year: y - 1, month: 12 } : { year: y, month: m };
}

/**
 * Which month the picker opens on.
 *
 * Once a store has computed runs, showing the most recently computed one is
 * more useful than always defaulting to "last month" and making a returning
 * owner reselect it. Only a store with NO runs at all falls back to the
 * previous calendar month — the sensible first thing to compute.
 */
function defaultPeriodFromRuns(list) {
  if (!list.length) return previousCalendarMonth();
  return list.reduce((best, r) => {
    const score = r.period.year * 12 + r.period.month;
    const bestScore = best.period.year * 12 + best.period.month;
    return score > bestScore ? r : best;
  }).period;
}

function slug(name) {
  const s = String(name || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'team-member';
}

function periodSuffix(period) {
  return `${period.year}-${String(period.month).padStart(2, '0')}`;
}

function grossOf(line) {
  const e = line.earnings || {};
  return (e.base || 0) + (e.overtime || 0) + (e.incentives || 0);
}

function deductionsTotalOf(line) {
  return (line.deductions || []).reduce((sum, d) => sum + (d.amount || 0), 0);
}

function NumberField({ id, label, value, onChange, min, max, step = 1 }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <input
        id={id}
        type="number"
        min={min}
        max={max}
        step={step}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        className={inputClass}
      />
    </div>
  );
}

function SelectField({ id, label, value, onChange, options }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

/**
 * The review-and-commit step for Approve/Pay. Deliberately REPLACES the run
 * view rather than sitting alongside it: the total this names is already
 * shown once, on the row (or the footer, once there's more than one row) —
 * showing it a second time next to it would double the same figure on a
 * screen that is supposed to have exactly one number for "what happens if I
 * click this".
 */
function ConfirmView({ kind, run, paymentMode, onPaymentModeChange, busy, error, onConfirm, onCancel }) {
  // A draft's totals count everybody, blocked included; approval commits only
  // the cleared people, so the figure named here is theirs alone.
  const approving = kind === 'approve' && run.status === 'draft'
    ? (run.lines || []).filter((l) => !isBlocked(l))
    : null;
  const totalLabel = formatMoney(approving ? approving.reduce((s, l) => s + (l.netPay || 0), 0) : run.totals?.netPay);
  const headcount = approving ? approving.length : (run.totals?.headcount ?? run.lines?.length ?? 0);
  const blockedCount = (run.lines || []).filter(isBlocked).length;
  const supplementary = kind === 'approve' && run.status === 'approved' && run.approval?.ledgerApplied;
  return (
    <Card className="mx-auto max-w-lg">
      <h2 className="text-base font-semibold text-gray-900">
        {kind === 'approve' ? 'Confirm approval' : 'Confirm payment'}
      </h2>
      <p className="mt-2 text-sm text-gray-600">
        {supplementary
          ? 'Approving again adds everyone held whose blockers have now been fixed, recalculated against current advance balances. Anyone still blocked stays held; everyone already approved is unchanged.'
          : kind === 'approve'
            ? `Approving will commit a net pay of ${totalLabel} across ${headcount} ${headcount === 1 ? 'person' : 'people'}, recalculated against current advance balances.`
            : `Marking this run paid will post an expense of ${totalLabel} under Salary / Wages.`}
      </p>
      {kind === 'approve' && !supplementary && run.status === 'draft' && blockedCount > 0 && (
        <p className="mt-2 text-sm text-gray-600">
          {`${blockedCount} blocked ${blockedCount === 1 ? 'person is' : 'people are'} held out of this approval. Fix their blockers, then approve again to add them.`}
        </p>
      )}
      {kind === 'pay' && (
        <div className="mt-4">
          <label htmlFor="pay-mode" className={labelClass}>Payment mode</label>
          <select id="pay-mode" value={paymentMode} onChange={(e) => onPaymentModeChange(e.target.value)} className={inputClass}>
            {PAYMENT_MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      )}
      {error && <Alert variant="error" className="mt-4">{error}</Alert>}
      <div className="mt-4 flex gap-2">
        {/* The total is already named once, in the sentence above — the
            button's own label doesn't repeat it, so the figure this is
            about to commit appears exactly once on this screen. */}
        <Button variant="primary" loading={busy} onClick={onConfirm}>
          {`Confirm ${kind === 'approve' ? 'approval' : 'payment'}`}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  );
}

/**
 * One payroll line. The toggle button carries name/designation, wage basis,
 * gross, deductions, advance recovered and net — the summary an owner scans
 * a twenty-person run for. The itemized rules underneath (on expand) are the
 * EXPLANATION of that deductions figure, not a replacement for it: hiding
 * the summary because it happens to equal a single itemized line on a
 * one-person fixture would invert the rules engine's whole point, which is
 * that a deduction is explainable, not that it's invisible until expanded.
 *
 * Payslip is a SIBLING of the toggle button, not nested inside it — both so
 * it stays visible without expanding the row, and because a `<button>`
 * inside a `<button>` is invalid HTML that also confuses accessible-name
 * computation.
 */
function PayrollLineRow({ line, expanded, onToggle, showDownloads, onPayslip }) {
  const dc = line.dayCounts || {};
  return (
    <div className="border-b border-gray-100 last:border-0">
      <div className="flex items-center gap-2 px-4 py-3 hover:bg-surface-50">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => onToggle(line.staffId)}
          className="grid flex-1 grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] items-center gap-2 text-left text-sm focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500"
        >
          <span className="min-w-0">
            <span className="block truncate font-medium text-gray-900">{line.name || FORMER_STAFF_LABEL}</span>
            <span className="block truncate text-xs text-gray-500">{line.designation || '—'}</span>
            {line.penaltyDeducted > 0 && (
              <span className="block text-xs text-danger-600">Ops penalties −{formatMoney(line.penaltyDeducted)}</span>
            )}
            {isHeld(line)
              ? <Badge variant="warning" className="mt-1">Held</Badge>
              : isBlocked(line) && <Badge variant="danger" className="mt-1">Blocked</Badge>}
          </span>
          <span className="capitalize text-gray-600">{line.wageBasis}</span>
          <span className="text-gray-700">{formatMoney(grossOf(line))}</span>
          <span className="text-gray-700">{formatMoney(deductionsTotalOf(line))}</span>
          <span className="text-gray-700">{formatMoney(line.advanceRecovered)}</span>
          <span className="font-semibold text-gray-900">{formatMoney(line.netPay)}</span>
        </button>
        {showDownloads && (isHeld(line) ? (
          // A held line has no payslip, but keeps the button's width so its
          // columns line up with the rows that do.
          <span aria-hidden="true" className="invisible">
            <Button size="sm" variant="secondary" tabIndex={-1}>Payslip</Button>
          </span>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => onPayslip(line)}>Payslip</Button>
        ))}
      </div>

      {expanded && (
        <div className="space-y-3 border-t border-gray-100 bg-surface-50 px-4 py-3 text-xs text-gray-600">
          <div>
            <p className="mb-1 font-semibold text-gray-500">Deductions</p>
            {(!line.deductions || line.deductions.length === 0) ? (
              <p>None.</p>
            ) : (
              <ul className="space-y-1">
                {line.deductions.map((d, i) => (
                  <li key={i} className="flex items-center justify-between gap-3">
                    <span>{d.label}</span>
                    <span className="text-gray-400">{d.days != null ? `${d.days} day${d.days === 1 ? '' : 's'}` : ''}</span>
                    <span>{formatMoney(d.amount)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="mb-1 font-semibold text-gray-500">Day counts</p>
            <p>
              Present {dc.present ?? 0} · Half day {dc.halfDay ?? 0} · Week off {dc.weekOff ?? 0} · Paid leave {dc.paidLeave ?? 0} · Unpaid leave {dc.unpaidLeave ?? 0} · Absent {dc.absent ?? 0} · Late days {dc.lateDays ?? 0}
            </p>
          </div>

          {line.overRecoveryReturned > 0 && (
            <p className="text-primary-700">Over-recovery returned: {formatMoney(line.overRecoveryReturned)}</p>
          )}

          {line.payable === false && line.blockers?.length > 0 && (
            <div>
              <p className="mb-1 font-semibold text-danger-600">
                {isHeld(line) ? 'Why this person is held' : 'Why this person is blocked'}
              </p>
              <ul className="space-y-1">
                {line.blockers.map((b, i) => (
                  <li key={i}>
                    {BLOCKER_REASON_LABEL[b.reason] || b.reason}{b.date ? ` — ${formatIsoDate(b.date)}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The lines table. The footer totals row only renders once there's more than
 * one line — for a single-person run the row above already IS the total, and
 * repeating it would (again) put the same figure on screen twice.
 */
function PayrollLinesTable({ run, expandedStaffId, onToggle, showDownloads, onPayslip }) {
  const lines = run.lines || [];
  return (
    <Card padding="none" className="overflow-hidden">
      <div className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="grid grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] gap-2 border-b border-gray-100 bg-surface-50 px-4 py-2 text-xs font-semibold text-gray-500">
            <span>Name</span><span>Wage basis</span><span>Gross</span><span>Deductions</span><span>Advance recovered</span><span>Net</span>
          </div>

          {lines.map((line) => (
            <PayrollLineRow
              key={line.staffId}
              line={line}
              expanded={expandedStaffId === line.staffId}
              onToggle={onToggle}
              showDownloads={showDownloads}
              onPayslip={onPayslip}
            />
          ))}

          {lines.length > 1 && (
            <div className="grid grid-cols-[2fr_1fr_1fr_1fr_1fr_1fr] gap-2 border-t border-gray-200 bg-surface-50 px-4 py-3 text-sm font-semibold text-gray-900">
              <span>Total ({run.totals?.headcount ?? lines.length})</span>
              <span />
              <span>{formatMoney(run.totals?.gross)}</span>
              <span>{formatMoney(run.totals?.deductions)}</span>
              <span>{formatMoney(run.totals?.advanceRecovered)}</span>
              <span>{formatMoney(run.totals?.netPay)}</span>
            </div>
          )}

          {run.totals?.penalties > 0 && (
            <div className="flex items-center justify-between border-t border-gray-200 bg-surface-50 px-4 py-2 text-sm text-gray-700">
              <span>Total ops penalties (taken from net pay)</span>
              <span className="font-semibold text-danger-600">−{formatMoney(run.totals.penalties)}</span>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}

export default function PayrollPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [runsList, setRunsList] = useState([]);
  const [rules, setRules] = useState(null);
  const [selectedPeriod, setSelectedPeriod] = useState(null);
  const [run, setRun] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [expandedStaffId, setExpandedStaffId] = useState(null);
  const [pendingConfirm, setPendingConfirm] = useState(null); // null | 'approve' | 'pay'
  const [paymentMode, setPaymentMode] = useState('cash');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState(null);
  const [rulesSaving, setRulesSaving] = useState(false);
  const [rulesError, setRulesError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return Promise.resolve();
    setLoading(true);
    setError('');
    return Promise.all([listRuns(restaurantId), getRules(restaurantId)])
      .then(([runsRes, rulesRes]) => {
        const list = Array.isArray(runsRes?.runs) ? runsRes.runs : [];
        setRunsList(list);
        setRules(rulesRes?.rules || null);
        // Only set the default once — after that the month picker owns it.
        setSelectedPeriod((prev) => prev || defaultPeriodFromRuns(list));
      })
      .catch((err) => {
        setError(err?.response?.data?.error || 'Could not load payroll.');
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  // Re-fetch the selected month's run whenever the month changes or the run
  // list is refreshed (after compute/approve/pay/delete). `getRun` is only
  // called when a run actually exists for the month — the empty-state month
  // must never fire it.
  useEffect(() => {
    if (!restaurantId || !selectedPeriod) { setRun(null); return; }
    const match = runsList.find(
      (r) => r.period?.year === selectedPeriod.year && r.period?.month === selectedPeriod.month,
    );
    if (!match) { setRun(null); return; }
    getRun(restaurantId, match._id)
      .then((res) => setRun(res?.run ? { ...res.run, label: res.label } : null))
      .catch((err) => setError(err?.response?.data?.error || 'Could not load this run.'));
  }, [restaurantId, selectedPeriod, runsList]);

  // Seed the editable rule form from the loaded rules — but only while the
  // panel is closed, so a background reload (triggered by an unrelated
  // action) never clobbers an owner's in-progress edits.
  useEffect(() => {
    if (rules && !rulesOpen) setRuleForm(rules);
  }, [rules, rulesOpen]);

  const monthOptions = useMemo(() => {
    const opts = [];
    const now = new Date();
    let y = now.getFullYear();
    let m = now.getMonth() + 1; // current month, 1-indexed — never offer a future one
    for (let i = 0; i < 15; i += 1) {
      opts.push({ year: y, month: m });
      m -= 1;
      if (m === 0) { m = 12; y -= 1; }
    }
    return opts;
  }, []);

  const handleMonthChange = (e) => {
    const [yy, mm] = e.target.value.split('-').map(Number);
    setPendingConfirm(null);
    setConfirmingDelete(false);
    setExpandedStaffId(null);
    setSelectedPeriod({ year: yy, month: mm });
  };

  const handleCompute = async () => {
    if (!selectedPeriod) return;
    setActionBusy(true);
    setError('');
    try {
      await computeRun(restaurantId, selectedPeriod.year, selectedPeriod.month);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not compute this run.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!run) return;
    setActionBusy(true);
    setError('');
    try {
      await deleteRun(restaurantId, run._id);
      setConfirmingDelete(false);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not delete this draft.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmApprove = async () => {
    if (!run) return;
    setActionBusy(true);
    setError('');
    try {
      await approveRun(restaurantId, run._id);
      setPendingConfirm(null);
      await load();
    } catch (err) {
      // Stay on the confirm view — the refusal names what's wrong, and the
      // owner may just need to fix it and retry without losing their place.
      setError(err?.response?.data?.error || 'Could not approve this run.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmPay = async () => {
    if (!run) return;
    setActionBusy(true);
    setError('');
    try {
      await payRun(restaurantId, run._id, paymentMode);
      setPendingConfirm(null);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not mark this run paid.');
    } finally {
      setActionBusy(false);
    }
  };

  const handlePayslip = async (line) => {
    if (!run) return;
    setError('');
    try {
      const filename = `payslip-${slug(line.name || FORMER_STAFF_LABEL)}-${periodSuffix(run.period)}.pdf`;
      await downloadPayslip(restaurantId, run._id, line.staffId, filename);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not download this payslip.');
    }
  };

  const handlePayoutSheet = async () => {
    if (!run) return;
    setError('');
    try {
      const filename = `payout-${periodSuffix(run.period)}.csv`;
      await downloadPayoutSheet(restaurantId, run._id, filename);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not download the payout sheet.');
    }
  };

  const handleSaveRules = async (e) => {
    e.preventDefault();
    if (!ruleForm) return;
    setRulesSaving(true);
    setRulesError('');
    try {
      const res = await saveRules(restaurantId, ruleForm);
      setRules(res?.rules || ruleForm);
      setRulesOpen(false);
    } catch (err) {
      setRulesError(err?.response?.data?.error || 'Could not save these rules.');
    } finally {
      setRulesSaving(false);
    }
  };

  const setRuleField = (key) => (value) => setRuleForm((f) => ({ ...f, [key]: value }));

  const runLines = run?.lines || [];
  const blockedCount = runLines.filter(isBlocked).length;
  const clearedCount = runLines.length - blockedCount;
  const heldCount = runLines.filter(isHeld).length;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Payroll"
        description="Compute, approve and pay the monthly wage run."
        actions={(
          <>
            <div>
              <label htmlFor="payroll-month" className="sr-only">Month</label>
              <select
                id="payroll-month"
                value={selectedPeriod ? periodKey(selectedPeriod) : ''}
                onChange={handleMonthChange}
                className={inputClass}
              >
                {monthOptions.map((p) => {
                  const match = runsList.find((r) => r.period?.year === p.year && r.period?.month === p.month);
                  return (
                    <option key={periodKey(p)} value={periodKey(p)}>
                      {monthOptionLabel(p.year, p.month)}{match ? ` — ${match.status}` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
            <Button variant="secondary" onClick={() => setRulesOpen((o) => !o)}>Rules</Button>
          </>
        )}
      />

      {/* While confirming, the ConfirmView is the only place the error
          renders — showing it here too would put the same message on
          screen twice. */}
      {error && !pendingConfirm && <Alert variant="error" className="mb-5">{error}</Alert>}

      {rulesOpen && (
        <Card className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-900">Payroll rules</h2>
            <Button variant="ghost" size="sm" onClick={() => setRulesOpen(false)}>Close</Button>
          </div>
          <p className="mb-4 text-xs text-gray-500">
            Saving these rules changes nothing about a run that already exists — every run
            keeps a snapshot of the rules it was computed under. This only affects runs
            computed after you save.
          </p>
          {rulesError && <Alert variant="error" className="mb-3">{rulesError}</Alert>}
          {/* noValidate: native number-input step validation (e.g. a float
              like 1.5 against `step={0.1}`) can flag a perfectly valid value
              as a step mismatch due to floating-point representation,
              silently canceling submission with no visible error. These
              fields are validated server-side. */}
          {ruleForm && (
            <form onSubmit={handleSaveRules} noValidate className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <NumberField id="rule-lateGraceMinutes" label="Late grace minutes" value={ruleForm.lateGraceMinutes} onChange={setRuleField('lateGraceMinutes')} min={0} />
              <NumberField id="rule-latesPerDayCut" label="Lates per day cut" value={ruleForm.latesPerDayCut} onChange={setRuleField('latesPerDayCut')} min={0} />
              <SelectField id="rule-absenceDeduction" label="Absence deduction" value={ruleForm.absenceDeduction} onChange={setRuleField('absenceDeduction')} options={ABSENCE_DEDUCTION_OPTIONS} />
              <NumberField id="rule-halfDayThresholdHours" label="Half day threshold hours" value={ruleForm.halfDayThresholdHours} onChange={setRuleField('halfDayThresholdHours')} min={0} step={0.5} />
              <NumberField id="rule-overtimeMultiplier" label="Overtime multiplier" value={ruleForm.overtimeMultiplier} onChange={setRuleField('overtimeMultiplier')} min={0} step={0.1} />
              <NumberField id="rule-paidLeavePerYear" label="Paid leave per year" value={ruleForm.paidLeavePerYear} onChange={setRuleField('paidLeavePerYear')} min={0} />
              <SelectField id="rule-leaveResetOn" label="Leave reset on" value={ruleForm.leaveResetOn} onChange={setRuleField('leaveResetOn')} options={LEAVE_RESET_OPTIONS} />
              <SelectField id="rule-monthlyDaysBasis" label="Monthly days basis" value={ruleForm.monthlyDaysBasis} onChange={setRuleField('monthlyDaysBasis')} options={MONTHLY_DAYS_BASIS_OPTIONS} />
              <SelectField id="rule-advanceRecoveryMode" label="Advance recovery mode" value={ruleForm.advanceRecoveryMode} onChange={setRuleField('advanceRecoveryMode')} options={ADVANCE_RECOVERY_MODE_OPTIONS} />
              <NumberField id="rule-advanceRecoveryMaxPercent" label="Advance recovery max percent" value={ruleForm.advanceRecoveryMaxPercent} onChange={setRuleField('advanceRecoveryMaxPercent')} min={0} max={100} />
              <div className="sm:col-span-2">
                <Button type="submit" variant="primary" loading={rulesSaving}>Save rules</Button>
              </div>
            </form>
          )}
        </Card>
      )}

      {loading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : !selectedPeriod ? null : run && pendingConfirm ? (
        <ConfirmView
          kind={pendingConfirm}
          run={run}
          paymentMode={paymentMode}
          onPaymentModeChange={setPaymentMode}
          busy={actionBusy}
          error={error}
          onConfirm={pendingConfirm === 'approve' ? handleConfirmApprove : handleConfirmPay}
          onCancel={() => setPendingConfirm(null)}
        />
      ) : !run ? (
        <EmptyState
          icon={<IconCurrency />}
          title={`No pay run yet for ${monthLabel(selectedPeriod.year, selectedPeriod.month)}.`}
          description="Compute it once the month's attendance is settled."
          action={<Button variant="primary" loading={actionBusy} onClick={handleCompute}>Compute</Button>}
        />
      ) : (
        <>
          {run.status === 'draft' && (
            <Alert variant="warning" className="mb-4">
              These figures are a <strong>preview</strong>. Approving re-derives each
              person&apos;s advance recovery against the current balances — an advance
              approved between now and then changes what gets recovered.
            </Alert>
          )}

          {run.status === 'approved' && !run.approval?.ledgerApplied && (
            <Alert variant="warning" className="mb-4">
              This run is only <strong>part-applied</strong> — approval was interrupted
              partway through. Nobody should be paid until it finishes; click Finish
              approval below to complete it.
            </Alert>
          )}

          {run.blockers?.length > 0 && (
            <Alert variant="warning" className="mb-4">
              <p className="mb-1 font-semibold">
                {run.status === 'draft'
                  ? `${blockedCount} ${blockedCount === 1 ? 'person is' : 'people are'} blocked and will be held out of approval.`
                  : `${heldCount} ${heldCount === 1 ? 'person is' : 'people are'} held — not approved with this run.`}
              </p>
              <p className="mb-2">
                {run.status === 'draft'
                  ? (clearedCount > 0
                    ? 'Everyone else can be approved now. Fix these, then approve again to add them.'
                    : 'Nobody is cleared yet — fix these before approving.')
                  : 'Fix these, then click Approve held to add them. The run can be marked paid once nobody is held.'}
              </p>
              <ul className="space-y-1">
                {blockersByPerson(run).map((p) => (
                  <li key={String(p.staffId)}>
                    <span className="font-medium">{p.name}</span> — {p.items.map((b) => (
                      `${BLOCKER_REASON_LABEL[b.reason] || b.reason}${b.date ? ` (${formatIsoDate(b.date)})` : ' (the whole month)'}`
                    )).join('; ')}
                  </li>
                ))}
              </ul>
            </Alert>
          )}

          <Card className="mb-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">
                  {run.label || monthLabel(run.period.year, run.period.month)}
                </h2>
                {run.approval?.status === 'approved' && (
                  <p className="mt-1 text-xs text-gray-500">
                    Approved by {run.approval.byName || 'the owner'}
                    {run.approval.at ? ` on ${formatDateTime(run.approval.at)}` : ''}.
                  </p>
                )}
                {run.status === 'paid' && (
                  <p className="mt-1 text-xs text-gray-500">
                    Paid on {formatDateTime(run.paidAt)} via {PAYMENT_MODE_LABEL[run.paymentMode] || run.paymentMode || '—'}.
                    {run.expenseId && (
                      <> <Link to="/expenses" className="text-primary-700 hover:underline">View the expense</Link>.</>
                    )}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {run.status === 'draft' && (
                  <>
                    <Button variant="secondary" size="sm" loading={actionBusy} onClick={handleCompute}>Recompute</Button>
                    {confirmingDelete ? (
                      <span className="inline-flex items-center gap-2">
                        <Button variant="secondary" size="sm" loading={actionBusy} onClick={handleConfirmDelete}>Confirm delete</Button>
                        <Button variant="ghost" size="sm" disabled={actionBusy} onClick={() => setConfirmingDelete(false)}>Cancel</Button>
                      </span>
                    ) : (
                      <Button variant="secondary" size="sm" disabled={actionBusy} onClick={() => setConfirmingDelete(true)}>Delete draft</Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={(clearedCount === 0 && blockedCount > 0) || actionBusy}
                      onClick={() => setPendingConfirm('approve')}
                    >
                      {blockedCount > 0 && clearedCount > 0 ? `Approve ${clearedCount} cleared` : 'Approve'}
                    </Button>
                  </>
                )}
                {run.status === 'approved' && (
                  !run.approval?.ledgerApplied ? (
                    // approveRun is deliberately re-callable to resume: a
                    // mid-loop LedgerBusyError leaves status 'approved' with
                    // the ledger only partly written. Mark paid/Payout
                    // sheet/Payslip all 409 in this state (the server refuses
                    // them the same way payRun does), so none of them are
                    // offered — a button that always fails is worse than no
                    // button.
                    <Button variant="primary" size="sm" onClick={() => setPendingConfirm('approve')}>
                      Finish approval
                    </Button>
                  ) : (
                    <>
                      {heldCount > 0 ? (
                        <Button variant="primary" size="sm" onClick={() => setPendingConfirm('approve')}>
                          {`Approve held (${heldCount})`}
                        </Button>
                      ) : (
                        <Button variant="primary" size="sm" onClick={() => setPendingConfirm('pay')}>Mark paid</Button>
                      )}
                      <Button variant="secondary" size="sm" onClick={handlePayoutSheet}>Payout sheet</Button>
                    </>
                  )
                )}
                {run.status === 'paid' && (
                  <Button variant="secondary" size="sm" onClick={handlePayoutSheet}>Payout sheet</Button>
                )}
              </div>
            </div>
          </Card>

          <PayrollLinesTable
            run={run}
            expandedStaffId={expandedStaffId}
            onToggle={(id) => setExpandedStaffId((cur) => (cur === id ? null : id))}
            showDownloads={run.status === 'paid' || !!run.approval?.ledgerApplied}
            onPayslip={handlePayslip}
          />
        </>
      )}
    </div>
  );
}
