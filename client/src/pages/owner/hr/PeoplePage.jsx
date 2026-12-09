import { useCallback, useEffect, useMemo, useState } from 'react';
import { listPeople, saveEmployment } from '../../../api/hr.js';
import { useAuthStore } from '../../../store/authStore.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import EmptyState from '../../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../../components/ui/Skeleton.jsx';
import { IconIdBadge } from '../../../components/icons/index.jsx';

// task-16: this is where a restaurant's employment records get set up —
// designation, duty timing, weekly off, wages. It matters beyond its own
// screen: attendancePrefill.service.js reads StaffEmployment to seed the
// daily register, so someone with no record here does not appear on
// Attendance at all — AttendancePage.jsx's "needs setup" banner (dayData
// .needsSetup) links back to this page. Getting a person onto this list
// correctly is what makes them payable.

const EMPLOYMENT_TYPE_OPTIONS = [
  { value: 'full_time', label: 'Full time' },
  { value: 'part_time', label: 'Part time' },
  { value: 'casual', label: 'Casual' },
];
const WAGE_BASIS_OPTIONS = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'daily', label: 'Daily' },
  { value: 'per_shift', label: 'Per shift' },
  { value: 'hourly', label: 'Hourly' },
];
const WAGE_BASIS_UNIT = { monthly: 'month', daily: 'day', per_shift: 'shift', hourly: 'hour' };
const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Mirrors staffEmployment.controller.js's own validation exactly, so a bad
// value is refused here BEFORE a round trip, not just after. Both fields are
// optional — an empty string is allowed and clears whatever is stored.
const BANK_ACCOUNT_RE = /^\d{9,18}$/;
const BANK_IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;

const inputClass =
  'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';
const labelClass = 'block text-xs font-medium text-gray-600';

/**
 * True only when this employment payload actually carries wage fields.
 *
 * The server strips `wageBasis`/`wageAmount` for a non-owner caller
 * (staffEmployment.controller.js's `visibleEmployment` — a manager's GET
 * simply never has these keys). This is the ONLY thing the wage column's
 * presence is allowed to key off. A client-side role check here would be a
 * second, independent copy of the same rule, and the two can disagree — the
 * version that leaks wins, and it would be this page's, not the server's.
 */
function hasWageData(employment) {
  return !!employment && Object.prototype.hasOwnProperty.call(employment, 'wageBasis');
}

function formatWage(basis, amount) {
  if (!basis || amount == null) return '—';
  return `₹${Number(amount).toLocaleString('en-IN')} / ${WAGE_BASIS_UNIT[basis] || basis}`;
}

function formatDutyTiming(start, end) {
  if (!start && !end) return '—';
  return `${start || '—'}–${end || '—'}`;
}

/**
 * Three states, not two.
 *
 * Disabling a login and leaving the job are separate facts. Someone whose
 * login is off but whose exit was never recorded is UNFINISHED business — they
 * stay in the main table, flagged, because until `exitedOn` is set they remain
 * employed as far as the register and payroll are concerned. Someone with an
 * exit date is history: still listed so a wrong date can be corrected, but out
 * of the way.
 */
const hasLeft = (p) => p.isActive === false && Boolean(p.employment?.exitedOn);
const needsExitDate = (p) => p.isActive === false && p.employment != null && !p.employment.exitedOn;

function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatWeeklyOff(days) {
  if (!Array.isArray(days) || days.length === 0) return '—';
  return [...days].sort((a, b) => a - b).map((d) => DAY_LABELS[d] ?? d).join(', ');
}

function IconClose() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

/** Flag on a row with no employment record — the register's own "needs a
 *  human" signal, mirrored from the warning AttendancePage.jsx shows for the
 *  same underlying condition. */
function IconWarning() {
  return (
    <svg className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86l-8.18 14.18A1.5 1.5 0 003.5 20h17a1.5 1.5 0 001.39-1.96L13.7 3.86a1.5 1.5 0 00-2.42 0z" />
    </svg>
  );
}

/**
 * Edit drawer: designation, employment type, joining/exit, wage basis +
 * amount, duty start/end, weekly off. Save calls `saveEmployment`.
 *
 * Only ever mounted for an owner (see `isOwner` gate below) — the server's
 * write route refuses any other role outright, for the whole record, not
 * just the wage half of it (StaffEmployment requires `wageBasis`/`wageAmount`
 * on every save, so there is no such thing as a non-owner partial edit). The
 * 403 branch in `handleSubmit` is kept anyway as the honest fallback: this
 * component must never assume the button that opened it was the only way in.
 */
function EmploymentDrawer({ restaurantId, person, onClose, onSaved, canSetWage }) {
  const emp = person.employment || {};
  const [designation, setDesignation] = useState(emp.designation || '');
  const [employmentType, setEmploymentType] = useState(emp.employmentType || 'full_time');
  const [joinedOn, setJoinedOn] = useState(emp.joinedOn ? String(emp.joinedOn).slice(0, 10) : '');
  const [exitedOn, setExitedOn] = useState(emp.exitedOn ? String(emp.exitedOn).slice(0, 10) : '');
  const [exitReason, setExitReason] = useState(emp.exitReason || '');
  const [wageBasis, setWageBasis] = useState(emp.wageBasis || 'monthly');
  const [wageAmount, setWageAmount] = useState(emp.wageAmount != null ? String(emp.wageAmount) : '');
  const [bankAccountNumber, setBankAccountNumber] = useState(emp.bankAccountNumber || '');
  const [bankIfsc, setBankIfsc] = useState(emp.bankIfsc || '');
  const [dutyStart, setDutyStart] = useState(emp.dutyStart || '');
  const [dutyEnd, setDutyEnd] = useState(emp.dutyEnd || '');
  const [weeklyOff, setWeeklyOff] = useState(Array.isArray(emp.weeklyOff) ? emp.weeklyOff : []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggleDay = (idx) => {
    setWeeklyOff((prev) => (prev.includes(idx) ? prev.filter((d) => d !== idx) : [...prev, idx].sort((a, b) => a - b)));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!dutyStart || !dutyEnd) {
      setError('Duty start and end times are required.');
      return;
    }
    // Pay is optional now: a manager sets someone up without one and the owner
    // fills it in later. Only validate a figure that was actually entered.
    const amountNum = Number(wageAmount);
    const hasAmount = wageAmount !== '';
    if (hasAmount && (!Number.isFinite(amountNum) || amountNum < 0)) {
      setError('Wage amount must be a number 0 or more.');
      return;
    }
    // Trim+uppercase before validating, same normalisation the server applies
    // before its own regex check — so a value this accepts is a value the
    // server accepts too.
    const trimmedAccount = bankAccountNumber.trim();
    const normalisedIfsc = bankIfsc.trim().toUpperCase();
    if (canSetWage && trimmedAccount !== '' && !BANK_ACCOUNT_RE.test(trimmedAccount)) {
      setError('Bank account number must be 9 to 18 digits.');
      return;
    }
    if (canSetWage && normalisedIfsc !== '' && !BANK_IFSC_RE.test(normalisedIfsc)) {
      setError('IFSC must look like HDFC0001234.');
      return;
    }
    setSaving(true);
    try {
      const body = {
        designation: designation.trim(),
        employmentType,
        joinedOn: joinedOn || null,
        exitedOn: exitedOn || null,
        exitReason: exitReason.trim(),
        dutyStart,
        dutyEnd,
        weeklyOff,
      };
      // Only send pay when this caller may set it AND a figure exists. A
      // manager echoing the stored wage back is allowed by the server, but not
      // sending it at all is simpler and removes the whole class of accidental
      // change.
      if (canSetWage && hasAmount) {
        body.wageBasis = wageBasis;
        body.wageAmount = amountNum;
      }
      // Bank fields ONLY for the owner. This is not merely a UI nicety: the
      // server masks bankAccountNumber to its last 4 digits and blanks
      // bankIfsc for a non-owner GET (staffEmployment.controller.js's
      // `visibleEmployment`), and its write guard treats any resent value
      // that differs from what's stored as an owner-only change — so a
      // manager echoing the masked/blank value back would be refused 403 on
      // an otherwise legitimate duty-timing save. Sending neither key at all
      // for a manager is what keeps that save unaffected.
      if (canSetWage) {
        body.bankAccountNumber = trimmedAccount;
        body.bankIfsc = normalisedIfsc;
      }
      const res = await saveEmployment(restaurantId, person.staffId, body);
      onSaved(res);
    } catch (err) {
      // A 403 here means one thing: the caller is not the owner. Named for
      // what a manager will actually recognise — they cannot set wages —
      // rather than the generic "Forbidden" the route also happens to use
      // for a cross-restaurant staffId.
      if (err?.response?.status === 403) {
        setError('Only the owner can change wages');
      } else {
        setError(err?.response?.data?.error || 'Could not save this record.');
      }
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
          <h2 className="truncate text-lg font-semibold text-gray-900">{person.name || 'Team member'}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
          >
            <IconClose />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-4 px-4 py-4 sm:px-6">
          {error && <Alert variant="error">{error}</Alert>}

          <div>
            <label htmlFor="emp-designation" className={labelClass}>Designation</label>
            <input
              id="emp-designation"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="e.g. Head chef"
              className={inputClass}
            />
          </div>

          <div>
            <label htmlFor="emp-type" className={labelClass}>Employment type</label>
            <select
              id="emp-type"
              value={employmentType}
              onChange={(e) => setEmploymentType(e.target.value)}
              className={inputClass}
            >
              {EMPLOYMENT_TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="emp-joined" className={labelClass}>Joined on</label>
              <input id="emp-joined" type="date" value={joinedOn} onChange={(e) => setJoinedOn(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label htmlFor="emp-exited" className={labelClass}>Exited on</label>
              <input id="emp-exited" type="date" value={exitedOn} onChange={(e) => setExitedOn(e.target.value)} className={inputClass} />
            </div>
          </div>

          {exitedOn && (
            <div>
              <label htmlFor="emp-exit-reason" className={labelClass}>Exit reason</label>
              <input
                id="emp-exit-reason"
                value={exitReason}
                onChange={(e) => setExitReason(e.target.value)}
                placeholder="Optional"
                className={inputClass}
              />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="emp-duty-start" className={labelClass}>Duty start</label>
              <input
                id="emp-duty-start"
                type="time"
                value={dutyStart}
                onChange={(e) => setDutyStart(e.target.value)}
                required
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="emp-duty-end" className={labelClass}>Duty end</label>
              <input
                id="emp-duty-end"
                type="time"
                value={dutyEnd}
                onChange={(e) => setDutyEnd(e.target.value)}
                required
                className={inputClass}
              />
            </div>
          </div>

          <div>
            <p className={labelClass}>Weekly off</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {DAY_LABELS.map((label, idx) => {
                const active = weeklyOff.includes(idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    aria-pressed={active}
                    aria-label={`${active ? 'Remove' : 'Add'} ${label} as a weekly off`}
                    onClick={() => toggleDay(idx)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      active ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="emp-wage-basis" className={labelClass}>Wage basis</label>
              <select id="emp-wage-basis" value={wageBasis} disabled={!canSetWage} onChange={(e) => setWageBasis(e.target.value)} className={inputClass}>
                {WAGE_BASIS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="emp-wage-amount" className={labelClass}>Wage amount</label>
              <input
                id="emp-wage-amount"
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                value={wageAmount}
                disabled={!canSetWage}
                onChange={(e) => setWageAmount(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>

          {/* Owner-only, same gate as the wage row above — never a role
              check of its own (see the coupling note in handleSubmit). Not
              merely disabled like the wage inputs: a manager must not even
              see these, since the server's read for them is a masked
              last-4-digits stand-in, not a real value worth showing. */}
          {canSetWage && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="emp-bank-account" className={labelClass}>Bank account number</label>
                <input
                  id="emp-bank-account"
                  value={bankAccountNumber}
                  onChange={(e) => setBankAccountNumber(e.target.value)}
                  placeholder="Optional"
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="emp-bank-ifsc" className={labelClass}>IFSC</label>
                <input
                  id="emp-bank-ifsc"
                  value={bankIfsc}
                  onChange={(e) => setBankIfsc(e.target.value)}
                  placeholder="Optional"
                  className={inputClass}
                />
              </div>
            </div>
          )}

          <div className="mt-auto flex gap-2 pt-2">
            <Button type="submit" variant="primary" loading={saving} className="flex-1">Save</Button>
            <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function PeoplePage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  // Employment writes are owner-only server-side (staffEmployment.controller
  // .js's `upsertEmployment` refuses any other role outright, for the whole
  // record — not just wages, since wageBasis/wageAmount are required on
  // every save). Offering Edit/Set up to a manager would only ever end in
  // the 403 EmploymentDrawer already handles, so — same pattern as
  // AttendancePage.jsx's owner-only Re-open — the action itself is hidden
  // rather than offered and then refused.
  //
  // This is a UX choice about which BUTTONS render, not how wage DATA is
  // hidden. That distinction matters: `showWageColumn` below is the one
  // guard that must never become a role check (see `hasWageData`'s
  // docblock) — this `isOwner` guard is not standing in for it.
  const isOwner = user?.role === 'owner';

  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [editingStaffId, setEditingStaffId] = useState(null);

  const load = useCallback(() => {
    // Same guard as OpsPage.jsx/AttendancePage.jsx — without it, a render
    // before the auth store has hydrated fires `GET /restaurants/undefined/hr/people`.
    if (!restaurantId) return;
    setLoading(true);
    setPageError('');
    listPeople(restaurantId)
      .then((data) => setPeople(Array.isArray(data) ? data : []))
      .catch((err) => {
        setPeople([]);
        setPageError(err?.response?.data?.error || 'Could not load the team.');
      })
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  // The single most important line in this file: whether the Wage column
  // exists at all is decided by what actually arrived in the payload, never
  // by `user.role`. A manager's `listPeople` response has no `wageBasis` key
  // on any entry (the server deleted it), so this is `false` for them
  // regardless of what this page's own `isOwner` constant says.
  /**
   * Show the wage column for anyone who has an employment record at all — not
   * only when a wage already exists.
   *
   * This used to key off `hasWageData`, back when the server stripped wage
   * fields for a manager and their absence meant "hidden from you". The server
   * no longer strips them, so an absent wage now means exactly one thing:
   * nobody has set pay yet. Hiding the column in that case would hide the very
   * gap that makes those people unpayable — and the realistic starting state,
   * once a manager has set everyone up, is that NOBODY has a wage.
   */
  const showWageColumn = useMemo(() => people.some((p) => p.employment != null), [people]);
  // Anyone still on the books — including someone whose login is off but whose
  // exit has not been recorded, because that is precisely the row an owner
  // needs to act on.
  const currentPeople = useMemo(() => people.filter((p) => !hasLeft(p)), [people]);
  const formerPeople = useMemo(() => people.filter(hasLeft), [people]);

  const editingPerson = useMemo(
    () => people.find((p) => p.staffId === editingStaffId) || null,
    [people, editingStaffId],
  );

  const handleSaved = (res) => {
    setEditingStaffId(null);
    setPeople((prev) => prev.map((p) => (p.staffId === res.staffId ? { ...p, employment: res.employment } : p)));
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="People"
        description="Designation, duty timing, and weekly off — required for someone to show up on the attendance register."
      />

      {pageError && <Alert variant="error" className="mb-5">{pageError}</Alert>}

      {loading ? (
        <div className="space-y-4">
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : people.length === 0 && !pageError ? (
        <EmptyState
          icon={<IconIdBadge />}
          title="No team members yet."
          description="Add staff from Team, then add their employment details here."
        />
      ) : (
        <Card padding="none" className="overflow-hidden">
          {/* Wide content scrolls inside its own container — the page body
              never scrolls sideways on a narrow screen. */}
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-gray-100 text-sm">
              <thead className="bg-surface-50">
                <tr>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Name</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Role</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Designation</th>
                  {showWageColumn && (
                    <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Wage</th>
                  )}
                  <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Duty timing</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-xs font-semibold text-gray-600">Weekly off</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {currentPeople.map((p) => {
                  const emp = p.employment;
                  const needsSetup = emp == null;
                  const awaitingExit = needsExitDate(p);
                  return (
                    <tr
                      key={p.staffId}
                      className={needsSetup || awaitingExit ? 'bg-warning-50/40' : ''}
                    >
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-gray-900">{p.name || 'Team member'}</span>
                          {needsSetup && (
                            <Badge variant="warning" className="inline-flex items-center gap-1">
                              <IconWarning /> Needs setup
                            </Badge>
                          )}
                          {awaitingExit && (
                            <Badge variant="warning" className="inline-flex items-center gap-1">
                              <IconWarning /> Login disabled — record exit date
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 capitalize text-gray-600">{p.role || '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{emp?.designation || '—'}</td>
                      {showWageColumn && (
                        <td className="whitespace-nowrap px-4 py-3 text-gray-600">
                          {emp?.wageAmount != null ? (
                            formatWage(emp.wageBasis, emp.wageAmount)
                          ) : emp ? (
                            <Badge variant="warning" className="inline-flex items-center gap-1">
                              <IconWarning /> Wage not set
                            </Badge>
                          ) : (
                            '—'
                          )}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-4 py-3 text-gray-600">{formatDutyTiming(emp?.dutyStart, emp?.dutyEnd)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-gray-600">{formatWeeklyOff(emp?.weeklyOff)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {(
                          <Button
                            size="sm"
                            variant={needsSetup || awaitingExit ? 'primary' : 'secondary'}
                            onClick={() => setEditingStaffId(p.staffId)}
                          >
                            {needsSetup ? 'Set up' : awaitingExit ? 'Set exit date' : 'Edit'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {formerPeople.length > 0 && (
        <Card className="mt-6" padding="none">
          <div className="border-b border-gray-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900">Former team members</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Their exit is recorded, so they no longer appear on the attendance register.
            </p>
          </div>
          <ul className="divide-y divide-gray-100">
            {formerPeople.map((p) => (
              <li key={p.staffId} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <span className="text-sm text-gray-600">{p.name || 'Team member'}</span>
                  <span className="ml-2 text-xs capitalize text-gray-400">{p.role || ''}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="whitespace-nowrap text-xs text-gray-500">
                    Left {formatDate(p.employment?.exitedOn)}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setEditingStaffId(p.staffId)}>
                    Edit
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {editingPerson && (
        <EmploymentDrawer
          canSetWage={isOwner}
          restaurantId={restaurantId}
          person={editingPerson}
          onClose={() => setEditingStaffId(null)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
