import { useCallback, useEffect, useState } from 'react';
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
 * silently stops holding the moment a filter or tab gets added later.
 *
 * Counting a row (PATCH, via RegisterRow) saves here. Submitting and
 * reopening the register are handled by `RegisterSubmitBar` below, which is
 * sticky at the foot of the screen for the same one-handed-in-the-walk-in
 * reason the row list is grouped by shelf.
 */
export default function DailyRegisterV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [date] = useState(() => todayKey(restaurant));

  const role = useAuthStore((s) => s.user?.role);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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

  const close = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await submitRegister(rid, date);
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
  const groups = (data?.locations || []).map((location) => ({
    location,
    rows: (data?.rows || []).filter((r) => r.location === location),
  }));

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-32 pt-4 lg:max-w-4xl lg:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Daily register</h1>
        <p className="text-sm text-slate-500">{longDate(date)}</p>
      </div>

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
                  Closed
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
          <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-slate-200 pb-1">
            <h2
              data-testid="location-heading"
              className="text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              {location}
            </h2>
            <span className="text-xs tabular-nums text-slate-400">
              {rows.filter((r) => r.counted !== null && r.counted !== undefined).length} of {rows.length}
            </span>
          </div>
          <ul className="space-y-2">
            {rows.map((row) => (
              <RegisterRow
                key={row.ingredientId}
                row={row}
                onSave={saveEntry}
                readOnly={data?.status !== 'draft'}
              />
            ))}
          </ul>
        </section>
      ))}

      {data && (
        <RegisterSubmitBar
          summary={data.summary}
          rows={data.rows}
          status={data.status}
          busy={busy}
          onSubmit={close}
          onReopen={reopen}
          isOwner={role === 'owner'}
        />
      )}
    </div>
  );
}
