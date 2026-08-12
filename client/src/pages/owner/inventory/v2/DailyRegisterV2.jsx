import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { getRegister, patchRegister, submitRegister, reopenRegister } from '../../../../api/registerV2.js';
import { useAuthStore } from '../../../../store/authStore.js';
import RegisterRow from './RegisterRow.jsx';
import RegisterSubmitBar from './RegisterSubmitBar.jsx';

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
 * Counting a row (PATCH, via RegisterRow) saves here. Submitting and
 * reopening the register are handled by `RegisterSubmitBar` below, which is
 * sticky at the foot of the screen for the same one-handed-in-the-walk-in
 * reason the row list is grouped by shelf.
 */
export default function DailyRegisterV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [date] = useState(todayKey);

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
              <RegisterRow
                key={row.ingredientId}
                row={row}
                onSave={saveEntry}
                readOnly={data?.status === 'submitted'}
              />
            ))}
          </ul>
        </section>
      ))}

      {data && (
        <RegisterSubmitBar
          summary={data.summary}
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
