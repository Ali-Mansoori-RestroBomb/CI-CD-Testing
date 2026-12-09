import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  listAdjustments,
  recordAdjustment,
  approveAdjustment,
  rejectAdjustment,
  voidAdjustment,
  markIncentivePaid,
  markPenaltySettled,
  listPeople,
} from '../../../api/hr.js';
import { useAuthStore } from '../../../store/authStore.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import EmptyState from '../../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../../components/ui/Skeleton.jsx';
import { IconCurrency } from '../../../components/icons/index.jsx';

// task-7: who owes the business, and what's waiting on the owner. Read this
// first: the pending queue comes before the balances table on purpose — a
// pending advance or incentive counts toward NOTHING (adjustmentBalance
// .service.js's computeBalances only sums approved, non-voided rows), so an
// unattended queue is a ledger that is quietly wrong. Balances are three
// figures that are NEVER netted: advanceOutstanding is owed BY the person,
// incentiveOwed and overRecovered are owed TO them for two different reasons
// — collapsing any of them into one signed figure is how a balance stops
// being explainable, which is the moment it gets disputed. The per-person
// ledger is the answer to that dispute: every row,
// including rejected and voided ones, with their reason, because nothing
// here is ever deleted.

const KIND_OPTIONS = [
  { value: 'advance', label: 'Advance' },
  { value: 'repayment', label: 'Repayment' },
  { value: 'incentive', label: 'Incentive' },
];
const PAYMENT_MODE_OPTIONS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank', label: 'Bank' },
];
const KIND_LABEL = { advance: 'Advance', repayment: 'Repayment', incentive: 'Incentive', penalty: 'Penalty' };
// Penalty is system-written (Ops rules) and read-only here: it is in these
// maps so it renders, and deliberately NOT in KIND_OPTIONS so it cannot be recorded.
const KIND_BADGE_VARIANT = { advance: 'warning', repayment: 'success', incentive: 'info', penalty: 'danger' };

const inputClass =
  'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
const labelClass = 'block text-xs font-medium text-gray-600';

function formatMoney(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN')}`;
}

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function IconClose() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

/**
 * One labelled figure in the "Owed by the business" column.
 *
 * There are two reasons the business can owe someone and they are not the
 * same debt: an unpaid incentive was promised, an over-repayment is their own
 * money back after an advance was voided out from under its repayments. They
 * are shown as separate labelled lines and never added together — a single
 * unexplainable number is exactly what a disputed balance cannot survive.
 */
function OwedLine({ label, amount }) {
  return (
    <span className="block">
      <span className="mr-1 text-[11px] uppercase tracking-wide text-gray-400">{label}</span>
      <span className="text-gray-700">{formatMoney(amount)}</span>
    </span>
  );
}

/**
 * Whichever approval/void/paid state a row is in, in one badge list.
 * Voided wins visually over its own approved status — the row happened and
 * was undone, and that undoing is the fact worth surfacing first.
 */
function rowBadges(row) {
  const badges = [];
  if (row.voided?.isVoided) {
    badges.push({ key: 'voided', variant: 'neutral', label: 'Voided' });
  } else if (row.approval?.status === 'pending') {
    badges.push({ key: 'pending', variant: 'warning', label: 'Pending' });
  } else if (row.approval?.status === 'rejected') {
    badges.push({ key: 'rejected', variant: 'danger', label: 'Rejected' });
  } else if (row.approval?.status === 'approved') {
    badges.push({ key: 'approved', variant: 'success', label: 'Approved' });
  }
  if (row.kind === 'incentive' && row.paidAt && !row.voided?.isVoided) {
    badges.push({ key: 'paid', variant: 'success', label: 'Paid' });
  }
  if (row.kind === 'penalty' && row.settledAt && !row.voided?.isVoided) {
    badges.push({ key: 'settled', variant: 'success', label: 'Settled' });
  }
  return badges;
}

/** A greyed-out reason line for a row that is rejected or voided — the
 *  history a balance dispute actually gets settled with. */
function rowReason(row) {
  if (row.voided?.isVoided) {
    return `Voided${row.voided.byName ? ` by ${row.voided.byName}` : ''}: ${row.voided.reason || 'No reason given'}`;
  }
  if (row.approval?.status === 'rejected') {
    return `Rejected${row.approval.byName ? ` by ${row.approval.byName}` : ''}${row.approval.note ? `: ${row.approval.note}` : ''}`;
  }
  return null;
}

/**
 * One row in the "pending approval" queue. Self-contained: its own busy flag
 * and its own inline reject-reason panel, so approving or rejecting one row
 * never disturbs the others while a request is in flight.
 */
function PendingQueueRow({ row, name, onApprove, onReject }) {
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const handleApprove = async () => {
    setBusy(true);
    setError('');
    try {
      await onApprove(row._id);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not approve this adjustment.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectConfirm = async () => {
    setBusy(true);
    setError('');
    try {
      await onReject(row._id, note.trim());
      setRejecting(false);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not reject this adjustment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-900">{name}</span>
            <Badge variant={KIND_BADGE_VARIANT[row.kind]}>{KIND_LABEL[row.kind] || row.kind}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-gray-500">
            {formatMoney(row.amount)} · {row.paymentMode} · {formatDate(row.occurredAt)}
            {row.note ? ` · ${row.note}` : ''}
          </p>
        </div>
        {!rejecting && (
          <div className="flex shrink-0 gap-2">
            <Button size="sm" variant="primary" loading={busy} onClick={handleApprove}>
              Approve
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRejecting(true)}>
              Reject
            </Button>
          </div>
        )}
      </div>

      {rejecting && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-50 p-2">
          <input
            autoFocus
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Reason (optional)"
            aria-label="Reason for rejecting"
            className="min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-1.5 text-xs focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <Button size="sm" variant="secondary" loading={busy} onClick={handleRejectConfirm}>
            Confirm reject
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setRejecting(false); setError(''); }}>
            Cancel
          </Button>
        </div>
      )}

      {error && <Alert variant="error" className="!py-1.5 !text-xs">{error}</Alert>}
    </li>
  );
}

/**
 * One row in a person's full ledger. Owner-only actions: Void on an approved
 * row, Mark paid on an approved, unpaid incentive, Mark settled on an
 * unsettled penalty paid outside payroll. A voided or rejected row
 * renders greyed with its reason and offers nothing further — the history is
 * the point, not another action.
 */
function LedgerRow({ row, isOwner, onVoid, onMarkPaid, onMarkSettled }) {
  const [busy, setBusy] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const isVoided = !!row.voided?.isVoided;
  const isRejected = row.approval?.status === 'rejected';
  const muted = isVoided || isRejected;
  // A row written by payroll (`payRunId` set) describes money already
  // withheld from a paid wage — the server refuses a void on it outright
  // (`POST .../void`), so the button must not be offered in the first
  // place. A hand-recorded row (no `payRunId`) keeps the Void action.
  // A row an Ops case wrote is undone by reversing the case (which voids it),
  // never voided here — the server 409s that, so the button is not offered.
  const canVoid = isOwner && row.approval?.status === 'approved' && !isVoided && !row.payRunId && !row.opsCaseId;
  const canMarkPaid =
    isOwner && row.kind === 'incentive' && row.approval?.status === 'approved' && !isVoided && !row.paidAt;
  // A pay run that claimed the penalty has already deducted it; only one
  // still waiting can be settled by hand (cash handed over).
  const canMarkSettled =
    isOwner && row.kind === 'penalty' && !isVoided && !row.settledAt && !row.payRunId;
  const reason_ = rowReason(row);

  const handleVoidConfirm = async () => {
    if (!reason.trim()) {
      setError('A reason is required to void an adjustment.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onVoid(row._id, reason.trim());
      setVoiding(false);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not void this adjustment.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkSettled = async () => {
    setBusy(true);
    setError('');
    try {
      await onMarkSettled(row._id);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not mark this penalty settled.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async () => {
    setBusy(true);
    setError('');
    try {
      await onMarkPaid(row._id);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not mark this incentive paid.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`flex flex-col gap-2 px-4 py-3 ${muted ? 'opacity-60' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={KIND_BADGE_VARIANT[row.kind]}>{KIND_LABEL[row.kind] || row.kind}</Badge>
            {rowBadges(row).map((b) => (
              <Badge key={b.key} variant={b.variant}>{b.label}</Badge>
            ))}
          </div>
          <p className={`mt-0.5 text-xs ${muted ? 'text-gray-400' : 'text-gray-500'}`}>
            {formatMoney(row.amount)} · {row.paymentMode} · {formatDate(row.occurredAt)}
            {row.note ? ` · ${row.note}` : ''}
            {row.paidAt ? ` · Paid ${formatDate(row.paidAt)}` : ''}
          </p>
          {reason_ && <p className="mt-0.5 text-xs italic text-gray-400">{reason_}</p>}
        </div>

        {!voiding && (canVoid || canMarkPaid || canMarkSettled) && (
          <div className="flex shrink-0 gap-2">
            {canMarkPaid && (
              <Button size="sm" variant="primary" loading={busy} onClick={handleMarkPaid}>
                Mark paid
              </Button>
            )}
            {canMarkSettled && (
              <Button size="sm" variant="primary" loading={busy} onClick={handleMarkSettled}>
                Mark settled
              </Button>
            )}
            {canVoid && (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => setVoiding(true)}>
                Void
              </Button>
            )}
          </div>
        )}
      </div>

      {voiding && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-50 p-2">
          <input
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for voiding (required)"
            aria-label="Reason for voiding"
            className="min-w-0 flex-1 rounded-lg border border-gray-300 px-2 py-1.5 text-xs focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <Button size="sm" variant="secondary" loading={busy} onClick={handleVoidConfirm}>
            Confirm void
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setVoiding(false); setError(''); }}>
            Cancel
          </Button>
        </div>
      )}

      {error && <Alert variant="error" className="!py-1.5 !text-xs">{error}</Alert>}
    </li>
  );
}

/**
 * A person's full history — including rejected and voided rows. This is the
 * product when a balance is disputed: not the number, the paper trail behind
 * it. `rows` arrives already sorted newest-first (listAdjustments.controller
 * .js sorts by occurredAt descending before this page ever sees it).
 */
function LedgerDrawer({ name, rows, isOwner, onClose, onVoid, onMarkPaid, onMarkSettled }) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20" />
      <div
        className="relative flex h-full w-full max-w-lg flex-col overflow-y-auto overscroll-contain bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-gray-100 bg-white px-4 py-3 sm:px-6 sm:py-5">
          <h2 className="truncate text-lg font-semibold text-gray-900">{name || 'Team member'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
          >
            <IconClose />
          </button>
        </div>

        {rows.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500 sm:px-6">No adjustments recorded for this person yet.</p>
        ) : (
          <ul className="flex-1 divide-y divide-gray-100">
            {rows.map((row) => (
              <LedgerRow key={row._id} row={row} isOwner={isOwner} onVoid={onVoid} onMarkPaid={onMarkPaid} onMarkSettled={onMarkSettled} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Record an advance, repayment or incentive. Not exercised by the test file
 * — spec'd in the brief instead: pick a person, pick the kind, amount,
 * payment mode, note. A manager's submission lands pending; an owner's is
 * approved on arrival (staffAdjustment.controller.js's recordAdjustment
 * decides that server-side, not here).
 */
function RecordDrawer({ restaurantId, people, onClose, onSaved }) {
  const [staffId, setStaffId] = useState(people[0]?.staffId || '');
  const [kind, setKind] = useState('advance');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!staffId) {
      setError('Pick a team member.');
      return;
    }
    const amountNum = Number(amount);
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      setError('Amount must be greater than 0.');
      return;
    }
    setSaving(true);
    try {
      await recordAdjustment(restaurantId, {
        staffId,
        kind,
        amount: amountNum,
        paymentMode,
        note: note.trim(),
      });
      await onSaved();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not record this adjustment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20" />
      <div
        className="relative flex h-full w-full max-w-md flex-col overflow-y-auto overscroll-contain bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-gray-100 bg-white px-4 py-3 sm:px-6 sm:py-5">
          <h2 className="text-lg font-semibold text-gray-900">Record adjustment</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
          >
            <IconClose />
          </button>
        </div>

        {people.length === 0 ? (
          <p className="px-4 py-6 text-sm text-gray-500 sm:px-6">
            Add someone to the team before recording an advance, repayment or incentive.
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 px-4 py-4 sm:px-6">
            {error && <Alert variant="error">{error}</Alert>}

            <div>
              <label htmlFor="adj-person" className={labelClass}>Person</label>
              <select id="adj-person" value={staffId} onChange={(e) => setStaffId(e.target.value)} className={inputClass}>
                {people.map((p) => (
                  <option key={p.staffId} value={p.staffId}>
                    {p.name || 'Team member'}{p.role ? ` — ${p.role}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <p className={labelClass}>Type</p>
              <div className="mt-1 flex gap-1.5">
                {KIND_OPTIONS.map((k) => (
                  <button
                    key={k.value}
                    type="button"
                    aria-pressed={kind === k.value}
                    onClick={() => setKind(k.value)}
                    className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold transition ${
                      kind === k.value ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="adj-amount" className={labelClass}>Amount</label>
                <input
                  id="adj-amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="adj-mode" className={labelClass}>Payment mode</label>
                <select id="adj-mode" value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className={inputClass}>
                  {PAYMENT_MODE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="adj-note" className={labelClass}>Note</label>
              <textarea
                id="adj-note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional"
                className={inputClass}
              />
            </div>

            <div className="mt-auto flex gap-2 pt-2">
              <Button type="submit" variant="primary" loading={saving} className="flex-1">Save</Button>
              <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/**
 * A quiet way into the ledger of someone the balances table does not list.
 * Two of these render, with different titles, because "no balance" has two
 * quite different causes and only one of them is settlement.
 */
function LedgerShortcuts({ title, people, onOpen }) {
  if (people.length === 0) return null;
  return (
    <div className="mt-6">
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">{title}</h2>
      <div className="flex flex-wrap gap-2">
        {people.map((p) => (
          <button
            key={p.staffId}
            type="button"
            onClick={() => onOpen(p.staffId)}
            className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-500 transition hover:border-primary-300 hover:text-primary-700"
          >
            {p.name}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function AdjustmentsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  // Approve, reject, void and mark-paid are owner-only on the server
  // (staffAdjustment.controller.js checks req.user?.role === 'owner' before
  // ever touching a row). Offering those buttons to a manager would only end
  // in the 403 that check produces — same call this codebase already makes
  // for wages in PeoplePage.jsx's EmploymentDrawer.
  const isOwner = user?.role === 'owner';

  const [rows, setRows] = useState([]);
  const [balances, setBalances] = useState([]);
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [showRecordDrawer, setShowRecordDrawer] = useState(false);
  const [ledgerStaffId, setLedgerStaffId] = useState(null);

  const loadAdjustments = useCallback(() => {
    if (!restaurantId) return Promise.resolve();
    setPageError('');
    return listAdjustments(restaurantId)
      .then((data) => {
        setRows(Array.isArray(data?.rows) ? data.rows : []);
        setBalances(Array.isArray(data?.balances) ? data.balances : []);
      })
      .catch((err) => {
        setRows([]);
        setBalances([]);
        setPageError(err?.response?.data?.error || 'Could not load adjustments.');
      });
  }, [restaurantId]);

  useEffect(() => {
    // Same guard as PeoplePage.jsx/OpsPage.jsx — without it, a render before
    // the auth store has hydrated fires `GET /restaurants/undefined/hr/...`.
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      loadAdjustments(),
      listPeople(restaurantId).then((data) => setPeople(Array.isArray(data) ? data : [])),
    ]).finally(() => setLoading(false));
  }, [restaurantId, loadAdjustments]);

  // Rows carry only `staffId` — this is the join to a name that the pending
  // queue and the per-person ledger both need. `balances` already arrives
  // with a name (staffAdjustment.controller.js's listAdjustments attaches
  // it), but a row for someone with no non-zero balance yet (their first,
  // still-pending advance) has no balances entry to borrow a name from.
  const nameById = useMemo(() => {
    const m = new Map();
    for (const p of people) m.set(String(p.staffId), p.name || 'Team member');
    return m;
  }, [people]);
  const nameFor = useCallback((staffId) => nameById.get(String(staffId)) || 'Team member', [nameById]);

  const pendingRows = useMemo(() => rows.filter((r) => r.approval?.status === 'pending'), [rows]);
  const ledgerRows = useMemo(
    () => (ledgerStaffId ? rows.filter((r) => String(r.staffId) === String(ledgerStaffId)) : []),
    [rows, ledgerStaffId],
  );

  // The balances table is deliberately non-zero-only — that's what keeps the
  // primary question ("who owes what right now") uncluttered. But `rows` is
  // unfiltered, and the server drops anyone from `balances` the instant all
  // three of their figures hit zero (fully repaid, paid out, or only ever
  // pending/rejected/voided) — staffAdjustment.controller.js. Without this,
  // that person's history becomes permanently unreachable from the UI the
  // moment it's settled, which is exactly when a dispute is most likely to
  // ask for it.
  //
  // Two groups, not one. Calling everybody here "settled" was a false
  // headline: a person whose only row is a PENDING advance has settled
  // nothing — the row simply counts toward no balance until an owner acts on
  // it. And the approval queue above is owner-only, so for a MANAGER that
  // word was the only thing this page said about an advance they had just
  // recorded.
  const { awaitingPeople, settledPeople } = useMemo(() => {
    const balanceIds = new Set(balances.map((b) => String(b.staffId)));
    const pendingIds = new Set(pendingRows.map((r) => String(r.staffId)));
    const seen = new Set();
    const awaiting = [];
    const settled = [];
    for (const r of rows) {
      const id = String(r.staffId);
      if (balanceIds.has(id) || seen.has(id)) continue;
      seen.add(id);
      (pendingIds.has(id) ? awaiting : settled).push({ staffId: r.staffId, name: nameFor(r.staffId) });
    }
    return { awaitingPeople: awaiting, settledPeople: settled };
  }, [rows, balances, pendingRows, nameFor]);

  const doApprove = (id) => approveAdjustment(restaurantId, id).then(() => loadAdjustments());
  const doReject = (id, note) => rejectAdjustment(restaurantId, id, note).then(() => loadAdjustments());
  const doVoid = (id, reason) => voidAdjustment(restaurantId, id, reason).then(() => loadAdjustments());
  const doMarkPaid = (id) => markIncentivePaid(restaurantId, id).then(() => loadAdjustments());
  const doMarkSettled = (id) => markPenaltySettled(restaurantId, id).then(() => loadAdjustments());

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Adjustments"
        description="Advances, repayments and incentives — who owes the business, and what's waiting on you."
        actions={(
          <Button variant="primary" onClick={() => setShowRecordDrawer(true)}>
            Record adjustment
          </Button>
        )}
      />

      {pageError && <Alert variant="error" className="mb-5">{pageError}</Alert>}

      {loading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : pageError ? null : (
        <>
          {isOwner && pendingRows.length > 0 && (
            <Card padding="none" className="mb-6 overflow-hidden">
              <div className="border-b border-gray-100 px-4 py-3">
                <h2 className="text-sm font-semibold text-gray-900">Pending approval</h2>
                <p className="mt-0.5 text-xs text-gray-500">
                  Recorded by a manager. Until approved, none of these count toward a balance.
                </p>
              </div>
              <ul className="divide-y divide-gray-100">
                {pendingRows.map((row) => (
                  <PendingQueueRow
                    key={row._id}
                    row={row}
                    name={nameFor(row.staffId)}
                    onApprove={doApprove}
                    onReject={doReject}
                  />
                ))}
              </ul>
            </Card>
          )}

          {balances.length === 0 ? (
            <EmptyState
              icon={<IconCurrency />}
              {...(awaitingPeople.length > 0
                ? {
                    // Nothing is COUNTED yet, but something has been recorded, and a
                    // manager cannot see the pending queue above to learn that. Saying
                    // "the business owes nobody" to the person who just recorded an
                    // advance would be a flat lie on a money screen.
                    title: 'Nothing counted yet.',
                    description:
                      'Everything recorded so far is still waiting on the owner to approve it. Balances start counting once it is approved.',
                  }
                : {
                    title: 'No outstanding balances.',
                    description: 'Nobody currently owes the business, and the business owes nobody.',
                  })}
            />
          ) : (
            <Card padding="none" className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-100 text-sm">
                  <thead className="bg-surface-50">
                    <tr>
                      <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Name</th>
                      <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Owes the business</th>
                      <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Owed by the business</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {balances.map((b) => (
                      <tr key={b.staffId}>
                        <td className="whitespace-nowrap px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setLedgerStaffId(b.staffId)}
                            className="font-medium text-primary-700 hover:underline"
                          >
                            {b.name || 'Team member'}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-700">
                          {b.advanceOutstanding > 0 ? formatMoney(b.advanceOutstanding) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-gray-700">
                          {b.incentiveOwed > 0 || b.overRecovered > 0 || b.penaltyOwed > 0 ? (
                            <div className="flex flex-col gap-0.5">
                              {b.incentiveOwed > 0 && <OwedLine label="Incentive" amount={b.incentiveOwed} />}
                              {b.overRecovered > 0 && <OwedLine label="Over-repaid" amount={b.overRecovered} />}
                              {b.penaltyOwed > 0 && <OwedLine label="Penalty owed" amount={b.penaltyOwed} />}
                            </div>
                          ) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <LedgerShortcuts
            title="Awaiting approval — nothing counted yet"
            people={awaitingPeople}
            onOpen={setLedgerStaffId}
          />
          <LedgerShortcuts
            title="Settled — no outstanding balance"
            people={settledPeople}
            onOpen={setLedgerStaffId}
          />
        </>
      )}

      {showRecordDrawer && (
        <RecordDrawer
          restaurantId={restaurantId}
          people={people}
          onClose={() => setShowRecordDrawer(false)}
          onSaved={async () => {
            setShowRecordDrawer(false);
            await loadAdjustments();
          }}
        />
      )}

      {ledgerStaffId && (
        <LedgerDrawer
          name={nameFor(ledgerStaffId)}
          rows={ledgerRows}
          isOwner={isOwner}
          onClose={() => setLedgerStaffId(null)}
          onVoid={doVoid}
          onMarkPaid={doMarkPaid}
          onMarkSettled={doMarkSettled}
        />
      )}
    </div>
  );
}
