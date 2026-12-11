import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  leave: 'bg-sky-100 text-sky-700',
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

/** 'YYYY-MM-DD' moved by `delta` days, clamped to today like the picker. */
function shiftDay(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  const iso = new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
  const today = todayYmd();
  return iso > today ? today : iso;
}

/** 'YYYY-MM-DD' -> 'Wednesday, 23 September 2026' (the date itself, no TZ drift). */
function formatDayLabel(ymd) {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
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

/** Active colour per status. Present is the default nearly everyone lands on,
 *  so the exceptions — the rows a manager is here to find — carry the louder
 *  colours, and only they get the left accent bar on their row. */
const STATUS_ACTIVE_CLASS = {
  present: 'bg-success-600 text-white shadow-sm',
  absent: 'bg-danger-600 text-white shadow-sm',
  half_day: 'bg-warning-500 text-white shadow-sm',
  week_off: 'bg-gray-600 text-white shadow-sm',
  leave: 'bg-sky-600 text-white shadow-sm',
};
const STATUS_ACCENT_CLASS = {
  present: 'border-l-transparent',
  absent: 'border-l-danger-500',
  half_day: 'border-l-warning-500',
  week_off: 'border-l-gray-300',
  leave: 'border-l-sky-500',
};
const STATUS_CHIP_DOT = {
  present: 'bg-success-500',
  absent: 'bg-danger-500',
  half_day: 'bg-warning-500',
  week_off: 'bg-gray-400',
  leave: 'bg-sky-500',
};
/** Statuses with no working hours — their row shows no time inputs at all. */
const NON_WORKING = new Set(['absent', 'week_off', 'leave']);

const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-gray-300 bg-white px-2 text-sm text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50';

const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
};

/**
 * Minutes late to show on a row. A locked day shows the server's own frozen
 * `lateMinutes` (computed once at lock — attendanceLock.service.js). A draft
 * shows a live hint from in-time vs the person's usual start, which is only a
 * hint: the frozen figure is what payroll reads.
 */
function lateMinutesFor(entry, person, locked) {
  if (locked) return entry.lateMinutes || 0;
  if (NON_WORKING.has(entry.status) || !entry.inTime) return 0;
  const start = toMinutes(person?.employment?.dutyStart);
  const inAt = toMinutes(entry.inTime);
  if (start == null || inAt == null) return 0;
  return Math.max(0, inAt - start);
}

function initials(name) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
}

/** Name, designation and usual hours, plus the row's save state. */
function PersonCell({ entry, person, name, locked, saveState }) {
  const emp = person?.employment;
  const hours = emp?.dutyStart ? `${emp.dutyStart}${emp.dutyEnd ? `–${emp.dutyEnd}` : ''}` : '';
  const meta = [emp?.designation, hours && `usual ${hours}`].filter(Boolean).join(' · ');
  const late = lateMinutesFor(entry, person, locked);

  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden="true"
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600"
      >
        {initials(name)}
      </span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="truncate font-medium text-gray-900">{name}</p>
          {entry.former && <Badge variant="neutral">Removed from team</Badge>}
          {entry.incomplete && (
            <Badge variant="danger" className="inline-flex items-center gap-1">
              <IconFlag /> Needs review
            </Badge>
          )}
          {late > 0 && <Badge variant="warning">{late} min late</Badge>}
          <span aria-live="polite" className="text-xs font-medium">
            {saveState === 'saving' && <span className="text-gray-400">Saving…</span>}
            {saveState === 'saved' && <span className="text-success-700">✓ Saved</span>}
          </span>
        </div>
        {meta && <p className="truncate text-xs text-gray-500">{meta}</p>}
      </div>
    </div>
  );
}

/**
 * One person's row in the day register.
 *
 * Every row is the same height whatever its status — the time slot swaps
 * between inputs, a leave-type picker and a "not working" note, all the same
 * size — so the screen never jumps under a manager's thumb mid-correction.
 * Out-time and shift-count are gated on wage basis, not status, for the same
 * reason.
 */
function AttendanceRow({ entry, person, locked, onFieldSave, saving, saveState, rowError }) {
  // The server names every entry (`entry.name`, `entry.former`) because the
  // People list only covers people whose login still exists — a row kept for
  // someone since removed (a locked day, or today's draft) would otherwise
  // have no name at all (BUG-023).
  const name = person?.name || entry.name || 'Team member';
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

  const rowClass = `border-b border-l-4 border-b-gray-100 px-4 py-3 last:border-b-0 ${STATUS_ACCENT_CLASS[entry.status] || 'border-l-transparent'} ${
    entry.incomplete ? 'bg-danger-50/40' : ''
  }`;

  if (locked) {
    return (
      <div className={rowClass}>
        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-4">
          <PersonCell entry={entry} person={person} name={name} locked />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 md:justify-end">
            <Badge variant={STATUS_BADGE_VARIANT[entry.status]}>{STATUS_LABEL[entry.status]}</Badge>
            {entry.status === 'leave' && entry.leaveType && <span>{LEAVE_TYPE_LABEL[entry.leaveType]} leave</span>}
            {entry.inTime && <span>In {entry.inTime}</span>}
            {showOutTime && entry.outTime && <span>Out {entry.outTime}</span>}
            {showShiftCount && entry.shiftCount != null && (
              <span>{entry.shiftCount} shift{entry.shiftCount === 1 ? '' : 's'}</span>
            )}
            {entry.note && <span className="italic text-gray-400">&quot;{entry.note}&quot;</span>}
          </div>
        </div>
        {rowError && <p className="mt-1 text-xs font-medium text-danger-700">{rowError}</p>}
      </div>
    );
  }

  const extraField = showOutTime ? 'out' : showShiftCount ? 'shifts' : null;

  return (
    <div className={rowClass}>
      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_15rem] md:items-center md:gap-4">
        <PersonCell entry={entry} person={person} name={name} saveState={saveState} />

        <div role="group" aria-label={`Status for ${name}`} className="inline-flex w-fit flex-wrap gap-0.5 rounded-lg bg-gray-100 p-0.5">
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
                className={`whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
                  active ? STATUS_ACTIVE_CLASS[s] : 'text-gray-600 hover:bg-white hover:text-gray-900'
                }`}
              >
                {STATUS_LABEL[s]}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {entry.status === 'leave' ? (
            <div className="col-span-2">
              <label htmlFor={`leave-type-${entry.staffId}`} className="sr-only">Leave type for {name}</label>
              <select
                id={`leave-type-${entry.staffId}`}
                value={entry.leaveType || DEFAULT_LEAVE_TYPE}
                disabled={saving}
                onChange={(e) => onFieldSave(entry.staffId, { leaveType: e.target.value })}
                className={INPUT_CLASS}
              >
                {LEAVE_TYPES.map((t) => (
                  <option key={t} value={t}>{LEAVE_TYPE_LABEL[t]} leave</option>
                ))}
              </select>
            </div>
          ) : NON_WORKING.has(entry.status) ? (
            <p className="col-span-2 flex h-9 items-center rounded-lg border border-dashed border-gray-200 px-3 text-xs text-gray-400">
              Not working — no times needed
            </p>
          ) : (
            <>
              <div>
                <label htmlFor={`in-${entry.staffId}`} className="sr-only">In time for {name}</label>
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute -top-2 left-2 bg-white px-1 text-[10px] font-medium text-gray-400">In</span>
                  <input
                    id={`in-${entry.staffId}`}
                    type="time"
                    value={inTime}
                    disabled={saving}
                    onChange={(e) => setInTime(e.target.value)}
                    onBlur={() => commitTime('inTime', inTime, entry.inTime)}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>
              {extraField === 'out' && (
                <div>
                  <label htmlFor={`out-${entry.staffId}`} className="sr-only">Out time for {name}</label>
                  <div className="relative">
                    <span aria-hidden="true" className="pointer-events-none absolute -top-2 left-2 bg-white px-1 text-[10px] font-medium text-gray-400">Out</span>
                    <input
                      id={`out-${entry.staffId}`}
                      type="time"
                      value={outTime}
                      disabled={saving}
                      onChange={(e) => setOutTime(e.target.value)}
                      onBlur={() => commitTime('outTime', outTime, entry.outTime)}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
              )}
              {extraField === 'shifts' && (
                <div>
                  <label htmlFor={`shifts-${entry.staffId}`} className="sr-only">Shifts for {name}</label>
                  <div className="relative">
                    <span aria-hidden="true" className="pointer-events-none absolute -top-2 left-2 bg-white px-1 text-[10px] font-medium text-gray-400">Shifts</span>
                    <input
                      id={`shifts-${entry.staffId}`}
                      type="number"
                      inputMode="numeric"
                      min="0"
                      step="1"
                      placeholder="0"
                      value={shiftCount}
                      disabled={saving}
                      onChange={(e) => setShiftCount(e.target.value)}
                      onBlur={commitShiftCount}
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {rowError && <p className="mt-1 text-xs font-medium text-danger-700">{rowError}</p>}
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
  const [savedId, setSavedId] = useState(null); // the row showing "✓ Saved"
  const savedTimer = useRef(null);
  // { status, ids } — `ids` is snapshotted when the chip is clicked, so a row
  // the manager corrects while filtered stays on screen instead of vanishing
  // out from under them the moment its status stops matching.
  const [filter, setFilter] = useState(null);

  useEffect(() => () => clearTimeout(savedTimer.current), []);
  useEffect(() => { setFilter(null); }, [date]);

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
      setSavedId(staffId);
      clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSavedId(null), 2000);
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
  const today = todayYmd();
  const isToday = date === today;
  const isCurrentMonth = date.slice(0, 7) === today.slice(0, 7);
  const monthLabel = new Date(`${date.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('en-IN', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  const counts = useMemo(() => {
    const c = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
    for (const e of entries) if (c[e.status] != null) c[e.status] += 1;
    return c;
  }, [entries]);
  const visibleEntries = filter ? entries.filter((e) => filter.ids.has(String(e.staffId))) : entries;

  const toggleFilter = (status) => {
    setFilter((prev) => (prev?.status === status
      ? null
      : { status, ids: new Set(entries.filter((e) => e.status === status).map((e) => String(e.staffId))) }));
  };

  const tabClass = (v) => `rounded-md px-4 py-1.5 text-sm font-semibold transition ${
    view === v ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
  }`;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Attendance"
        description={
          view === 'month'
            ? 'Everyone across the month at a glance.'
            : view === 'marks'
              ? 'Selfie marks from the counter tablet — refused ones first.'
              : isToday
                ? "Today's register, already marked. Fix the two or three who were different."
                : `Register for ${formatDayLabel(date)}.`
        }
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg bg-gray-100 p-1">
          <button type="button" aria-pressed={view === 'day'} onClick={() => setView('day')} className={tabClass('day')}>
            Day
          </button>
          <button type="button" aria-pressed={view === 'month'} onClick={() => setView('month')} className={tabClass('month')}>
            Month
          </button>
          <button type="button" aria-pressed={view === 'marks'} onClick={() => setView('marks')} className={tabClass('marks')}>
            Self-marking
          </button>
        </div>

        {(view === 'day' || view === 'marks') && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Previous day"
              onClick={() => setDate((d) => shiftDay(d, -1))}
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100"
            >
              <IconChevron dir="left" />
            </button>
            <label htmlFor="attendance-date-picker" className="sr-only">Date</label>
            <input
              id="attendance-date-picker"
              type="date"
              value={date}
              max={today}
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                setDate(v > todayYmd() ? todayYmd() : v); // future dates are for the roster, not attendance
              }}
              className="h-9 rounded-lg border border-gray-300 bg-white px-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <button
              type="button"
              aria-label="Next day"
              disabled={isToday}
              onClick={() => setDate((d) => shiftDay(d, 1))}
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 disabled:opacity-30"
            >
              <IconChevron dir="right" />
            </button>
            {!isToday && (
              <Button variant="secondary" size="sm" onClick={() => setDate(todayYmd())} className="ml-1">
                Today
              </Button>
            )}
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
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-gray-900">{formatDayLabel(registerDate)}</p>
                {locked ? (
                  <Badge variant="neutral" className="inline-flex items-center gap-1"><IconLock /> Locked</Badge>
                ) : (
                  <Badge variant="info">Draft · changes save as you go</Badge>
                )}
              </div>
              {locked && (
                <div className="flex items-center gap-3">
                  <p className="text-sm text-gray-500">This day is locked. Rows are read-only.</p>
                  {isOwner && (
                    <Button variant="secondary" size="sm" onClick={handleReopen} loading={reopening}>
                      Re-open day
                    </Button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 bg-surface-50 px-4 py-2.5">
              <span className="mr-1 text-xs font-medium text-gray-500">{entries.length} on register</span>
              {STATUS_ORDER.map((s) => {
                const active = filter?.status === s;
                return (
                  <button
                    key={s}
                    type="button"
                    aria-label={`Show ${STATUS_LABEL[s].toLowerCase()} only`}
                    aria-pressed={active}
                    disabled={!active && counts[s] === 0}
                    onClick={() => toggleFilter(s)}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
                      active ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                    }`}
                  >
                    <span aria-hidden="true" className={`h-2 w-2 rounded-full ${STATUS_CHIP_DOT[s]}`} />
                    {STATUS_LABEL[s]}
                    <span className="font-semibold">{counts[s]}</span>
                  </button>
                );
              })}
              {filter && (
                <button type="button" onClick={() => setFilter(null)} className="text-xs font-semibold text-primary-700 hover:underline">
                  Show everyone
                </button>
              )}
            </div>

            <div>
              {visibleEntries.map((entry) => (
                <AttendanceRow
                  key={entry._id || entry.staffId}
                  entry={entry}
                  person={peopleById.get(String(entry.staffId))}
                  locked={locked}
                  onFieldSave={handleFieldSave}
                  saving={savingId === entry.staffId}
                  saveState={savingId === entry.staffId ? 'saving' : savedId === entry.staffId ? 'saved' : null}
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
