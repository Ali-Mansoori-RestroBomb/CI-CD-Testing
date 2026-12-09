import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { getRegister, patchRegister, submitRegister, reopenRegister } from '../../../../api/registerV2.js';
import { useAuthStore } from '../../../../store/authStore.js';
import RegisterRow from './RegisterRow.jsx';
import RegisterSubmitBar from './RegisterSubmitBar.jsx';

/**
 * The date the register applies to, spelled out. The screen is date-scoped end
 * to end (`parseRegisterDate` on the server) and used to say only "Daily
 * register" — so a person reopening yesterday, or counting past midnight, had
 * nothing on screen telling them which day they were writing into.
 */
function longDate(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  if (!y || !m || !d) return key;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'long', day: 'numeric', month: 'long',
  });
}

/** Today at the outlet — timezone only, the same rule the server's register create check uses (S5). */
function todayKey(restaurant) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  return new Date().toLocaleDateString('en-CA', { timeZone: tz });
}

/** '03:00' → '3:00 am', '15:30' → '3:30 pm'. */
function clockLabel(hhmm) {
  const [h, m] = String(hhmm || '03:00').split(':').map(Number);
  const suffix = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${suffix}`;
}

/**
 * When the register actually closed itself, as a clock in the OUTLET's zone —
 * the sweep runs at :15 past the hour, so this is not the configured close
 * time. Read with h23 so clockLabel does the am/pm, not the ICU build.
 */
function closedAtLabel(iso, restaurant) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return clockLabel(`${get('hour')}:${get('minute')}`);
}

const isCounted = (r) => r.counted !== null && r.counted !== undefined;
const needsReason = (r) => (r.band === 'amber' || r.band === 'red') && !r.varianceReason;

// The 'reason' chip also lists rows the auto-close recorded as not explained,
// so the summary's "not explained" figure has somewhere to land (spec §5). On
// a draft there are none — reopening clears that system reason.
const FILTERS = [
  ['all', 'All', () => true],
  ['todo', 'To count', (r) => !isCounted(r)],
  ['reason', 'Needs reason', (r) => needsReason(r) || r.varianceReason === 'not_explained'],
  ['done', 'Done', (r) => isCounted(r) && !needsReason(r)],
];

function focusField(id) {
  const el = document.getElementById(id);
  if (el) { el.scrollIntoView?.({ block: 'center' }); el.focus(); }
}

/**
 * The Daily register — spec §5.4.
 *
 * Its whole job is to feel short. The legacy register lists every active
 * ingredient (often 200 rows, sorted by category), which sends staff round
 * the kitchen once per category. This shows only what is due tonight
 * (typically 8-15 rows), grouped by where each ingredient physically sits so
 * counting is one pass per shelf.
 *
 * The "Showing N of M" line is load-bearing, not decoration: without it a
 * three-row list reads as "stock has gone missing" rather than "this is what
 * is due". "see all" links to the All-stock screen (`/inventory/stock`) so an
 * operator who does not trust the short count has somewhere to check — a
 * count nobody trusts is a count that stops happening.
 *
 * The server orders rows by location then name (register.controller.js's
 * buildRegisterBody, via countDue.js's dueIngredients — spec §4.3). This
 * renders that order and never re-sorts: a client sort is how that ordering
 * silently stops holding the moment a filter or tab gets added later. The
 * filter chips and search below narrow which rows are VISIBLE — they never
 * reorder `groups`/`order`, which stay derived from the server's arrays.
 *
 * Counting a row (PATCH, via RegisterRow) saves here. Submitting and
 * reopening the register are handled by `RegisterSubmitBar` below, which is
 * sticky at the foot of the screen for the same one-handed-in-the-walk-in
 * reason the row list is grouped by shelf.
 */
export default function DailyRegisterV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [date, setDate] = useState(() => todayKey(restaurant));
  const [rolledOver, setRolledOver] = useState(false);
  // The current date for the rollover check, outside React's updater so that
  // updater stays pure (a side effect inside setDate(fn) runs twice in
  // StrictMode).
  const dateRef = useRef(date);
  dateRef.current = date;

  const role = useAuthStore((s) => s.user?.role);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const res = await getRegister(rid, date);
      setData(res.data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not open the register');
    } finally {
      setLoading(false);
    }
  }, [rid, date]);

  useEffect(() => { load(); }, [load]);

  // A tab left open past midnight must not keep writing into yesterday
  // (spec §5). Re-read the outlet date on focus/visibility and once a minute.
  useEffect(() => {
    const check = () => {
      const now = todayKey(restaurant);
      if (now === dateRef.current) return;
      dateRef.current = now;
      setDate(now);
      setRolledOver(true);
    };
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVis);
    const t = setInterval(check, 60_000);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(t);
    };
  }, [restaurant]);

  const saveEntry = useCallback(async (entry) => {
    if (!rid) return;
    setError('');
    try {
      const res = await patchRegister(rid, date, { entries: [entry] });
      setData((prev) => ({ ...prev, ...res.data }));
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save that count');
    }
  }, [rid, date]);

  const close = useCallback(async (opts = {}) => {
    setBusy(true);
    setError('');
    try {
      await submitRegister(rid, date, opts.allowUncounted ? { allowUncounted: true } : undefined);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not close the register');
    } finally {
      setBusy(false);
    }
  }, [rid, date, load]);

  const reopen = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await reopenRegister(rid, date);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not reopen the register');
    } finally {
      setBusy(false);
    }
  }, [rid, date, load]);

  // Grouping, not sorting: the server has already decided both the group
  // order (`locations`) and each row's position within its group (`rows`).
  // Filtering rows into their location bucket preserves the incoming order —
  // Array#filter never reorders — so this cannot become a second sort site.
  const matchFilter = (FILTERS.find(([k]) => k === filter) || FILTERS[0])[2];
  const q = query.trim().toLowerCase();
  const visible = (data?.rows || []).filter((r) => matchFilter(r) && (!q || r.name.toLowerCase().includes(q)));
  const showHeadings = (data?.locations || []).length > 1;
  const groups = (data?.locations || []).map((location) => ({
    location,
    rows: visible.filter((r) => r.location === location),
  })).filter((g) => g.rows.length > 0);
  const order = groups.flatMap((g) => g.rows.map((r) => r.ingredientId));

  const onEnter = (ingredientId) => {
    const i = order.indexOf(ingredientId);
    const next = order[i + 1];
    if (next) focusField(`counted-${next}`);
    else document.getElementById('register-close')?.focus();
  };
  const jumpToReason = () => {
    const r = (data?.rows || []).find(needsReason);
    if (!r) return;
    setFilter('reason');
    setTimeout(() => focusField(`reason-${r.ingredientId}`), 0);
  };
  const jumpToUncounted = () => {
    const r = (data?.rows || []).find((x) => !isCounted(x));
    if (!r) return;
    setFilter('todo');
    setTimeout(() => focusField(`counted-${r.ingredientId}`), 0);
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-32 pt-4 lg:max-w-4xl lg:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Daily register</h1>
        <p className="text-sm text-slate-500">{longDate(date)}</p>
      </div>

      {rolledOver && (
        <p data-testid="rolled-over-note" className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">
          Moved to today's register — yesterday's closes automatically.
        </p>
      )}

      {data && (
        <>
          {/* Progress is the operator's only sense of "how much is left", and it
              used to live as five words in the sticky bar. A bar earns its place
              here: this list is walked shelf by shelf, and the question between
              shelves is always how much further. */}
          <div className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-medium text-slate-800">
                <span className="tabular-nums">{data.summary.counted}</span>
                {' of '}
                <span className="tabular-nums">{data.summary.due}</span>
                {' counted'}
              </p>
              {data.status === 'submitted' && (
                <span data-testid="register-status" className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                  {data.autoClosedAt ? `Closed automatically at ${closedAtLabel(data.autoClosedAt, restaurant)}` : 'Closed'}
                </span>
              )}
              {data.status === 'missed' && (
                <span data-testid="register-status" className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                  Not counted
                </span>
              )}
            </div>
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={data.summary.due}
              aria-valuenow={data.summary.counted}
              aria-label="Register progress"
            >
              <div
                className="h-full rounded-full bg-slate-800 transition-all duration-300"
                style={{ width: `${data.summary.due ? Math.min(100, (data.summary.counted / data.summary.due) * 100) : 0}%` }}
              />
            </div>
            {data.status === 'draft' && (
              <p data-testid="autoclose-note" className="mt-2 text-xs text-slate-500">
                Closes automatically after {clockLabel(data.autoCloseTime)} — everything counted by then is applied.
              </p>
            )}
            {data.autoSummary && (
              // Each figure is a way into the rows behind it (spec §5).
              <p data-testid="autoclose-summary" className="mt-2 flex flex-wrap items-center text-xs text-slate-600">
                {[
                  ['done', `${data.autoSummary.applied} applied`],
                  ['todo', `${data.autoSummary.uncounted} not counted`],
                  ['reason', `${data.autoSummary.notExplained} not explained`],
                ].map(([key, label], i) => (
                  <span key={key} className="inline-flex items-center whitespace-pre">
                    {i > 0 && <span aria-hidden="true">{' · '}</span>}
                    <button
                      type="button"
                      onClick={() => setFilter(key)}
                      className="min-h-[44px] px-1 font-medium text-slate-700 underline decoration-slate-300 underline-offset-2"
                    >
                      {label}
                    </button>
                  </span>
                ))}
              </p>
            )}
            {/* Load-bearing, not decoration: without it a three-row list reads as
                "stock has gone missing" rather than "this is what is due today".
                "See all stock" links to the All-stock screen so an operator who
                does not trust the short count has somewhere to check — a count
                nobody trusts is a count that stops happening. */}
            {data.status === 'missed' && (
              <p data-testid="missed-note" className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                Nobody counted this day, so it was closed unmarked. Stock was not adjusted
                and nothing was lost — the opening balance carries on from the ledger.
              </p>
            )}
            <p data-testid="showing-count" className="mt-2 text-xs text-slate-500">
              Showing {data.summary.due} of {data.summary.total} ingredients — the rest are not due today.
              {' '}
              {/* No explicit tap-target sizing here: this is an inline text link
                  inside a caption, which WCAG 2.5.5/2.5.8's own inline exception
                  excludes from the 44px minimum — unlike the row list items
                  below, which are the real tap targets on this screen. */}
              <Link to="/inventory/stock" className="font-medium text-slate-700 underline">
                See all stock
              </Link>
            </p>
          </div>
        </>
      )}

      {data && data.rows.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {FILTERS.map(([key, label, test]) => {
            const n = data.rows.filter(test).length;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                aria-pressed={filter === key}
                className={`min-h-[36px] rounded-full border px-3 text-xs font-medium ${
                  filter === key ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 bg-white text-slate-700'
                }`}
              >
                {label} <span className="tabular-nums opacity-70">{n}</span>
              </button>
            );
          })}
          <input
            type="search"
            aria-label="Search ingredients"
            placeholder="Search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-h-[36px] w-full rounded-lg border border-slate-200 px-3 text-sm sm:ml-auto sm:w-48"
          />
        </div>
      )}

      {loading && <p className="mt-4 text-sm text-slate-500">Opening…</p>}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {data && !loading && !error && data.rows.length === 0 && (
        <div className="mt-6 rounded-xl border border-slate-200 bg-white px-4 py-6 text-center">
          <p className="text-sm font-medium text-slate-800">Nothing is due to be counted today.</p>
          <p className="mt-1 text-xs text-slate-500">
            Count cadence decides what appears here. <Link to="/inventory/stock" className="font-medium text-slate-700 underline">See all stock</Link>
          </p>
        </div>
      )}

      {groups.map(({ location, rows }) => (
        <section key={location} data-testid={`location-group-${location}`} className="mt-6">
          {/* Counting happens one shelf at a time, so each shelf gets its own
              finish line rather than only the whole register having one. */}
          {showHeadings && (
            <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-slate-200 pb-1">
              <h2
                data-testid="location-heading"
                className="text-xs font-semibold uppercase tracking-wide text-slate-600"
              >
                {location === 'unassigned' ? 'No location' : location}
              </h2>
              <span className="text-xs tabular-nums text-slate-400">
                {rows.filter(isCounted).length} of {rows.length}
              </span>
            </div>
          )}
          <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
            {rows.map((row) => (
              <RegisterRow
                key={row.ingredientId}
                row={row}
                onSave={saveEntry}
                onEnter={onEnter}
                readOnly={data?.status !== 'draft'}
              />
            ))}
          </ul>
        </section>
      ))}

      {data && !loading && !error && data.rows.length > 0 && visible.length === 0 && (
        <p className="mt-6 text-center text-sm text-slate-500">Nothing matches this filter.</p>
      )}

      {data && (
        <RegisterSubmitBar
          summary={data.summary}
          rows={data.rows}
          status={data.status}
          busy={busy}
          onSubmit={(opts) => close(opts)}
          onReopen={reopen}
          isOwner={role === 'owner'}
          role={role}
          onJumpToReason={jumpToReason}
          onJumpToUncounted={jumpToUncounted}
        />
      )}
    </div>
  );
}
