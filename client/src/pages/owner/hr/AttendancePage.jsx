import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDay, patchDay, reopenDay, getRange, listPeople } from '../../../api/hr.js';
import { useAuthStore } from '../../../store/authStore.js';
import MarksReviewTab from '../../../components/hr/MarksReviewTab.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import EmptyState from '../../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../../components/ui/Skeleton.jsx';
import { IconAttendance } from '../../../components/icons/index.jsx';

// This screen exists to be finished in about thirty seconds a day: it arrives
// pre-filled (everyone present at their usual start time, weekly-offs already
// marked by the server's prefill), and the manager's job is to correct the
// two or three people who were different — not to fill in twenty rows. Every
// choice below is in service of that: one tap to change a status, one field
// to blur to save it, nothing that reshuffles the layout mid-correction.

const todayYmd = () => new Date().toLocaleDateString('en-CA'); // browser-local 'YYYY-MM-DD'

const STATUS_ORDER = ['present', 'absent', 'half_day', 'week_off', 'leave'];
const STATUS_LABEL = {
  present: 'Present',
  absent: 'Absent',
  half_day: 'Half day',
  week_off: 'Week off',
  leave: 'Leave',
};
const STATUS_BADGE_VARIANT = {
  present: 'success',
  absent: 'danger',
  half_day: 'warning',
  week_off: 'neutral',
  leave: 'info',
};
const STATUS_DOT_CLASS = {
  present: 'bg-success-100 text-success-700',
  absent: 'bg-danger-100 text-danger-700',
  half_day: 'bg-warning-100 text-warning-700',
  week_off: 'bg-gray-100 text-gray-600',
  leave: 'bg-primary-100 text-primary-700',
};
const STATUS_ABBR = { present: 'P', absent: 'A', half_day: 'H', week_off: 'W', leave: 'L' };

/**
 * Leave types, matching the model's enum.
 *
 * Marking someone on leave DEFAULTS the type rather than leaving it null:
 * project C classifies leave by type, and a null it cannot classify is worse
 * than a default the manager can correct in one tap. `leavePaid` is
 * deliberately not offered here — it stays null so C's entitlement rules
 * decide, and C ships the override alongside the rules it overrides.
 */
const LEAVE_TYPES = ['casual', 'sick', 'earned', 'other'];
const LEAVE_TYPE_LABEL = { casual: 'Casual', sick: 'Sick', earned: 'Earned', other: 'Other' };
const DEFAULT_LEAVE_TYPE = 'casual';

/** 'YYYY-MM-DD' -> the same date one calendar month earlier/later, clamped to
 *  today so the month view can never be steered past what the API allows. */
function shiftMonth(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + delta, 1));
  const daysInTarget = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const clamped = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, daysInTarget)));
  const iso = clamped.toISOString().slice(0, 10);
  const today = todayYmd();
  return iso > today ? today : iso;
}

/** The calendar month containing `ymd`, capped at today (never a future date). */
function monthBounds(ymd) {
  const [y, m] = ymd.split('-').map(Number);
  const from = new Date(Date.UTC(y, m - 1, 1)).toISOString().slice(0, 10);
  const lastOfMonth = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const today = todayYmd();
  return { from, to: lastOfMonth > today ? today : lastOfMonth };
}

function IconWarning() {
  return (
    <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v4m0 4h.01M10.29 3.86l-8.18 14.18A1.5 1.5 0 003.5 20h17a1.5 1.5 0 001.39-1.96L13.7 3.86a1.5 1.5 0 00-2.42 0z" />
    </svg>
  );
}

function IconLock() {
  return (
    <svg className="h-4 w-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <rect x="5" y="11" width="14" height="9" rx="2" strokeLinecap="round" strokeLinejoin="round" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M8 11V7a4 4 0 118 0v4" />
    </svg>
  );
}

/** Small flag on a row the server marked `incomplete` at lock time — this is
 *  the register's own "needs a human" signal (attendanceLock.service.js),
 *  not something this page computes itself. */
function IconFlag() {
  return (
    <svg className="h-3 w-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 3v18M5 4h11l-2.5 3.5L16 11H5" />
    </svg>
  );
}

function IconChevron({ dir = 'left' }) {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={dir === 'left' ? 'M15 19l-7-7 7-7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}

/**
 * One person's row in the day register.
 *
 * The in-time input is always shown (a row's shape never changes as its
 * status changes — that would make the screen jump under a manager's thumb
 * mid-correction). Out-time and shift-count are gated purely on wage basis,
 * not on status, for the same reason.
 */
function AttendanceRow({ entry, person, locked, onFieldSave, saving, rowError }) {
  const name = person?.name || 'Team member';
  const wageBasis = person?.employment?.wageBasis;
  const showOutTime = wageBasis === 'hourly';
  const showShiftCount = wageBasis === 'per_shift';

  const [inTime, setInTime] = useState(entry.inTime || '');
  const [outTime, setOutTime] = useState(entry.outTime || '');
  const [shiftCount, setShiftCount] = useState(entry.shiftCount ?? '');

  // Sync local drafts when the entry changes from outside this row (a save on
  // this row landing, another row's save refreshing the whole register, or a
  // date switch) — not on every keystroke, which would fight the user's typing.
  useEffect(() => { setInTime(entry.inTime || ''); }, [entry.inTime]);
  useEffect(() => { setOutTime(entry.outTime || ''); }, [entry.outTime]);
  useEffect(() => { setShiftCount(entry.shiftCount ?? ''); }, [entry.shiftCount]);

  // `onFieldSave` resolves `true`/`false` (task-15 review, Important 1): a
  // failed save must not leave the input still showing the manager's typed
  // value, which reads as "saved" with only a small red line to notice
  // otherwise. Revert to the entry's own (pre-edit) value on failure — the
  // status buttons don't need this because their active state is driven
  // straight from `entry.status`, but these three inputs have their own
  // local draft state that a failure never otherwise touches.
  const commitTime = async (field, value, original) => {
    const next = value || null;
    if (next === (original || null)) return; // untouched — no network call
    const ok = await onFieldSave(entry.staffId, { [field]: next });
    if (!ok) {
      if (field === 'inTime') setInTime(entry.inTime || '');
      else setOutTime(entry.outTime || '');
    }
  };

  const commitShiftCount = async () => {
    const next = shiftCount === '' ? null : Number(shiftCount);
    const original = entry.shiftCount ?? null;
    if (next === original) return;
    const ok = await onFieldSave(entry.staffId, { shiftCount: next });
    if (!ok) setShiftCount(entry.shiftCount ?? '');
  };

  return (
    <div
      className={`flex flex-col gap-2 border-b border-gray-100 py-4 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4 ${
        entry.incomplete ? 'bg-danger-50/40' : ''
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium text-gray-900">{name}</p>
          {entry.incomplete && (
            <Badge variant="danger" className="inline-flex items-center gap-1">
              <IconFlag /> Needs review
            </Badge>
          )}
          {locked && <Badge variant={STATUS_BADGE_VARIANT[entry.status]}>{STATUS_LABEL[entry.status]}</Badge>}
        </div>

        {locked ? (
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-500">
            {entry.inTime && <span>In {entry.inTime}</span>}
            {showOutTime && entry.outTime && <span>Out {entry.outTime}</span>}
            {showShiftCount && entry.shiftCount != null && (
              <span>{entry.shiftCount} shift{entry.shiftCount === 1 ? '' : 's'}</span>
            )}
            {entry.lateMinutes ? <span>{entry.lateMinutes} min late</span> : null}
            {entry.note && <span className="italic text-gray-400">&quot;{entry.note}&quot;</span>}
          </div>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STATUS_ORDER.map((s) => {
                const active = entry.status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-label={`Mark ${name} ${STATUS_LABEL[s].toLowerCase()}`}
                    aria-pressed={active}
                    disabled={saving}
                    onClick={() => {
                      if (active) return;
                      // Never land a leave day with no type for C to classify.
                      onFieldSave(entry.staffId, s === 'leave'
                        ? { status: s, leaveType: entry.leaveType || DEFAULT_LEAVE_TYPE }
                        : { status: s });
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-60 ${
                      active ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {STATUS_LABEL[s]}
                  </button>
                );
              })}
            </div>

            {entry.status === 'leave' && (
              <div className="mt-2">
                <label
                  htmlFor={`leave-type-${entry.staffId}`}
                  className="block text-xs font-medium text-gray-500"
                >
                  Leave type for {name}
                </label>
                <select
                  id={`leave-type-${entry.staffId}`}
                  value={entry.leaveType || DEFAULT_LEAVE_TYPE}
                  disabled={saving}
                  onChange={(e) => onFieldSave(entry.staffId, { leaveType: e.target.value })}
                  className="mt-1 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  {LEAVE_TYPES.map((t) => (
                    <option key={t} value={t}>{LEAVE_TYPE_LABEL[t]}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="mt-2 flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor={`in-${entry.staffId}`} className="block text-xs font-medium text-gray-500">In time</label>
                <input
                  id={`in-${entry.staffId}`}
                  type="time"
                  value={inTime}
                  disabled={saving}
                  onChange={(e) => setInTime(e.target.value)}
                  onBlur={() => commitTime('inTime', inTime, entry.inTime)}
                  className="mt-1 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>
              {showOutTime && (
                <div>
                  <label htmlFor={`out-${entry.staffId}`} className="block text-xs font-medium text-gray-500">Out time</label>
                  <input
                    id={`out-${entry.staffId}`}
                    type="time"
                    value={outTime}
                    disabled={saving}
                    onChange={(e) => setOutTime(e.target.value)}
                    onBlur={() => commitTime('outTime', outTime, entry.outTime)}
                    className="mt-1 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
              )}
              {showShiftCount && (
                <div>
                  <label htmlFor={`shifts-${entry.staffId}`} className="block text-xs font-medium text-gray-500">Shifts</label>
                  <input
                    id={`shifts-${entry.staffId}`}
                    type="number"
                    min="0"
                    step="1"
                    value={shiftCount}
                    disabled={saving}
                    onChange={(e) => setShiftCount(e.target.value)}
                    onBlur={commitShiftCount}
                    className="mt-1 w-20 rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
              )}
            </div>
          </>
        )}

        {rowError && <p className="mt-1 text-xs font-medium text-danger-700">{rowError}</p>}
      </div>
    </div>
  );
}

/** Month grid: people down the side, dates across the top. Scrolls inside its
 *  own container so the page body never scrolls sideways. */
function MonthGrid({ people, monthData, loading, error }) {
  if (loading) {
    return (
      <div className="space-y-2 p-6">
        <SkeletonCard />
      </div>
    );
  }
  if (error) {
    return (
      <div className="p-4">
        <Alert variant="error">{error}</Alert>
      </div>
    );
  }
  if (!monthData?.days?.length) {
    return (
      <EmptyState
        className="border-0"
        icon={<IconAttendance />}
        title="No attendance recorded yet this month."
      />
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className="sticky left-0 z-10 whitespace-nowrap bg-surface-50 px-3 py-2 text-left text-xs font-semibold text-gray-600">
              Team member
            </th>
            {monthData.days.map((d) => (
              <th key={d.date} className="min-w-[2.25rem] border-l border-gray-100 bg-surface-50 px-1 py-2 text-center text-xs font-semibold text-gray-500">
                {d.date.slice(8, 10)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <tr key={p.staffId} className="border-t border-gray-100">
              <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2 font-medium text-gray-900">{p.name}</td>
              {monthData.days.map((d) => {
                const e = d.entries.find((x) => String(x.staffId) === String(p.staffId));
                return (
                  <td key={d.date} className="border-l border-gray-100 px-1 py-2 text-center">
                    {e ? (
                      <span
                        title={STATUS_LABEL[e.status]}
                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-bold ${STATUS_DOT_CLASS[e.status]}`}
                      >
                        {STATUS_ABBR[e.status]}
                      </span>
                    ) : (
                      <span className="text-gray-300">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function AttendancePage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  // Re-open is owner-only server-side (route gate on POST .../reopen) — the
  // control is hidden for anyone else so the UI never implies a manager can
  // reverse a lock only the owner is allowed to reverse.
  const isOwner = user?.role === 'owner';

  const [date, setDate] = useState(todayYmd);
  const [view, setView] = useState('day'); // 'day' | 'month' | 'marks'

  const [people, setPeople] = useState([]);
  const [dayData, setDayData] = useState(null); // { date, status, lockedAt, entries, needsSetup }
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');
  const [rowErrors, setRowErrors] = useState({});
  const [savingId, setSavingId] = useState(null);
  const [reopening, setReopening] = useState(false);

  const [monthData, setMonthData] = useState(null);
  const [monthLoading, setMonthLoading] = useState(false);
  const [monthError, setMonthError] = useState('');

  const loadPeople = useCallback(() => {
    // Same guard as OpsPage.jsx's `load` — without it, a render before the
    // auth store has hydrated fires `GET /restaurants/undefined/hr/people`.
    if (!restaurantId) return;
    listPeople(restaurantId)
      .then((data) => setPeople(Array.isArray(data) ? data : []))
      .catch(() => setPeople([]));
  }, [restaurantId]);

  const loadDay = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setPageError('');
    getDay(restaurantId, date)
      .then((data) => setDayData(data))
      .catch((err) => {
        setDayData(null);
        setPageError(err?.response?.data?.error || "Could not load this day's attendance.");
      })
      .finally(() => setLoading(false));
  }, [restaurantId, date]);

  useEffect(() => { loadPeople(); }, [loadPeople]);
  useEffect(() => { loadDay(); }, [loadDay]);

  const { from: monthFrom, to: monthTo } = useMemo(() => monthBounds(date), [date]);

  useEffect(() => {
    if (!restaurantId || view !== 'month') return;
    setMonthLoading(true);
    setMonthError('');
    getRange(restaurantId, monthFrom, monthTo)
      .then((data) => setMonthData(data))
      .catch((err) => {
        setMonthData(null);
        setMonthError(err?.response?.data?.error || 'Could not load the month view.');
      })
      .finally(() => setMonthLoading(false));
  }, [restaurantId, view, monthFrom, monthTo]);

  const peopleById = useMemo(() => new Map(people.map((p) => [String(p.staffId), p])), [people]);
  const entries = dayData?.entries || [];
  const locked = dayData?.status === 'locked';
  // The date a save targets is the register's OWN date (echoed back by
  // getDay), not whatever the picker currently shows — if the picker moves
  // while a save is in flight, the edit must still land on the day it was
  // made against.
  const registerDate = dayData?.date || date;

  // Returns `true`/`false` (task-15 review, Important 1) so a row can revert
  // an input's local draft when a save fails, rather than leaving a typed
  // value on screen with no persisted match behind it.
  const handleFieldSave = useCallback(async (staffId, fields) => {
    if (!restaurantId) return false;
    setSavingId(staffId);
    setRowErrors((prev) => ({ ...prev, [staffId]: '' }));
    try {
      const res = await patchDay(restaurantId, registerDate, [{ staffId, ...fields }]);
      setDayData((prev) => (prev ? { ...prev, status: res.status ?? prev.status, entries: res.entries ?? prev.entries } : prev));
      return true;
    } catch (err) {
      setRowErrors((prev) => ({ ...prev, [staffId]: err?.response?.data?.error || 'Could not save this change.' }));
      // 409 means the day locked underneath this page — the boundary sweep ran,
      // or the drawer closed. Without re-reading, the page keeps offering
      // controls that will all keep failing, and the manager cannot tell the
      // day became history rather than their edit being broken.
      if (err?.response?.status === 409) loadDay();
      return false;
    } finally {
      setSavingId(null);
    }
  }, [restaurantId, registerDate, loadDay]);

  const handleReopen = async () => {
    if (!restaurantId) return;
    setReopening(true);
    setPageError('');
    try {
      const res = await reopenDay(restaurantId, registerDate);
      setDayData((prev) => (prev ? { ...prev, status: res.status, entries: res.entries ?? prev.entries } : prev));
    } catch (err) {
      setPageError(err?.response?.data?.error || 'Could not re-open this day.');
    } finally {
      setReopening(false);
    }
  };

  const needsSetup = dayData?.needsSetup || [];
  const isCurrentMonth = date.slice(0, 7) === todayYmd().slice(0, 7);
  const monthLabel = new Date(`${date.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Attendance"
        description="Today's register, already marked. Fix the two or three who were different."
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setView('day')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              view === 'day' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Day
          </button>
          <button
            type="button"
            onClick={() => setView('month')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              view === 'month' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Month
          </button>
          <button
            type="button"
            onClick={() => setView('marks')}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${
              view === 'marks' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
            }`}
          >
            Self-marking
          </button>
        </div>

        {(view === 'day' || view === 'marks') && (
          <div className="flex items-center gap-2">
            <label htmlFor="attendance-date-picker" className="shrink-0 text-sm font-medium text-gray-700">Date</label>
            <input
              id="attendance-date-picker"
              type="date"
              value={date}
              max={todayYmd()}
              onChange={(e) => {
                const v = e.target.value;
                setDate(v > todayYmd() ? todayYmd() : v); // future dates are for the roster, not attendance
              }}
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
        )}
        {view === 'month' && (
          <div className="flex items-center gap-1">
            <button type="button" aria-label="Previous month" onClick={() => setDate((d) => shiftMonth(d, -1))} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100">
              <IconChevron dir="left" />
            </button>
            <p className="w-32 text-center text-sm font-semibold text-gray-700">{monthLabel}</p>
            <button
              type="button"
              aria-label="Next month"
              disabled={isCurrentMonth}
              onClick={() => setDate((d) => shiftMonth(d, 1))}
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-30"
            >
              <IconChevron dir="right" />
            </button>
          </div>
        )}
      </div>

      {view === 'day' && needsSetup.length > 0 && (
        <Alert variant="warning" className="mb-5 flex items-start gap-2">
          <IconWarning />
          <span>
            {needsSetup.length} team member{needsSetup.length === 1 ? '' : 's'} {needsSetup.length === 1 ? 'has' : 'have'} no
            employment details — they won&apos;t appear in attendance or payroll.{' '}
            <Link to="/hr/people" className="font-semibold underline">Set up now</Link>
          </span>
        </Alert>
      )}

      {view === 'day' && pageError && (
        <Alert variant="error" className="mb-5">{pageError}</Alert>
      )}

      {view === 'day' && locked && !pageError && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-surface-50 px-4 py-3">
          <p className="inline-flex items-center gap-2 text-sm font-medium text-gray-700">
            <IconLock /> This day is locked. Rows are read-only.
          </p>
          {isOwner && (
            <Button variant="secondary" size="sm" onClick={handleReopen} loading={reopening}>
              Re-open day
            </Button>
          )}
        </div>
      )}

      {view === 'day' ? (
        loading ? (
          <div className="space-y-4">
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : pageError ? null : entries.length === 0 ? (
          <EmptyState
            icon={<IconAttendance />}
            title="No one on the register yet."
            description="Team members appear here once they have an employment record — set that up from People."
          />
        ) : (
          <Card padding="none" className="overflow-hidden">
            <div className="px-4">
              {entries.map((entry) => (
                <AttendanceRow
                  key={entry._id || entry.staffId}
                  entry={entry}
                  person={peopleById.get(String(entry.staffId))}
                  locked={locked}
                  onFieldSave={handleFieldSave}
                  saving={savingId === entry.staffId}
                  rowError={rowErrors[entry.staffId]}
                />
              ))}
            </div>
          </Card>
        )
      ) : view === 'month' ? (
        <Card padding="none" className="overflow-hidden">
          <MonthGrid people={people} monthData={monthData} loading={monthLoading} error={monthError} />
        </Card>
      ) : (
        <Card>
          <MarksReviewTab restaurantId={restaurantId} date={date} />
        </Card>
      )}
    </div>
  );
}
