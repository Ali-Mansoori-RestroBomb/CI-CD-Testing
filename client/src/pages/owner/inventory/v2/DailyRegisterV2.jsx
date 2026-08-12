import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { getRegister } from '../../../../api/registerV2.js';
import { fmt } from './format.js';

/** Today in the browser's own calendar, as YYYY-MM-DD. */
function todayKey() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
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
 * Read-only for now — counting a row (PATCH) and closing the register
 * (submit/reopen) are a later task; this screen only opens the register and
 * shows what is due.
 */
export default function DailyRegisterV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [date] = useState(todayKey);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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

  // Grouping, not sorting: the server has already decided both the group
  // order (`locations`) and each row's position within its group (`rows`).
  // Filtering rows into their location bucket preserves the incoming order —
  // Array#filter never reorders — so this cannot become a second sort site.
  const groups = (data?.locations || []).map((location) => ({
    location,
    rows: (data?.rows || []).filter((r) => r.location === location),
  }));

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-32 pt-4">
      <h1 className="text-lg font-semibold text-slate-900">Daily register</h1>

      {data && (
        <p data-testid="showing-count" className="mt-1 text-xs text-slate-500">
          Showing {data.summary.due} of {data.summary.total}
          {' · '}
          {/* No explicit tap-target sizing here: this is an inline text link
              inside a caption, which WCAG 2.5.5/2.5.8's own inline exception
              excludes from the 44px minimum — unlike the row list items
              below, which are the real tap targets on this screen. */}
          <Link to="/inventory/stock" className="underline">
            see all
          </Link>
        </p>
      )}

      {loading && <p className="mt-4 text-sm text-slate-500">Opening…</p>}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {data && !loading && !error && data.rows.length === 0 && (
        <p className="mt-6 text-sm text-slate-500">Nothing is due to be counted today.</p>
      )}

      {groups.map(({ location, rows }) => (
        <section key={location} data-testid={`location-group-${location}`} className="mt-5">
          <h2
            data-testid="location-heading"
            className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500"
          >
            {location}
          </h2>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li
                key={row.ingredientId}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2"
              >
                <div className="flex min-h-[44px] items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium text-slate-900">{row.name}</span>
                  <span
                    data-testid={`expected-${row.ingredientId}`}
                    className="shrink-0 text-xs text-slate-500"
                  >
                    should be {fmt(row.expected)} {row.unit}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
