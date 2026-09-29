import { useCallback, useEffect, useState } from 'react';
import { wasteReport } from '../../../../../api/reportsV2.js';
import { fmt } from '../format.js';
import { reasonLabel } from '../wasteReasons.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Waste tab (spec R6) — waste grouped by reason, with a table of
 * ingredient/reason rows a reason card filters down to. Read-only — see
 * server/src/services/v2/wasteReport.js for the row and byReason shapes this
 * renders. `reason: 'not_recorded'` (D4 — a row with no structured reason and
 * no parseable note) reads "Reason not recorded" via `reasonLabel`.
 */
export default function WasteTab({ rid, from, to }) {
  const [byReason, setByReason] = useState([]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState(null);

  // Final review M5: `isStale` is set by the effect cleanup, so a slow earlier
  // request that lands after a newer one never overwrites its state.
  const load = useCallback(async (isStale = () => false) => {
    if (!rid) return;
    setLoading(true);
    setError('');
    setFilter(null);
    try {
      const { data } = await wasteReport(rid, from, to);
      if (isStale()) return;
      setByReason(data.byReason || []);
      setRows(data.rows || []);
    } catch (err) {
      if (isStale()) return;
      setError(err?.response?.data?.error || 'Could not load the waste report.');
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [rid, from, to]);

  useEffect(() => {
    let ignore = false;
    load(() => ignore);
    return () => { ignore = true; };
  }, [load]);

  const toggleFilter = (reason) => setFilter((f) => (f === reason ? null : reason));

  if (error) return <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (loading) return <p className="mt-4 text-sm text-slate-500">Loading…</p>;

  if (rows.length === 0) {
    return <p className="mt-4 text-sm text-slate-500">No waste logged in this range.</p>;
  }

  const visibleRows = filter ? rows.filter((r) => r.reason === filter) : rows;

  return (
    <div>
      <div data-testid="waste-reason-cards" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {byReason.map((r) => (
          <button
            key={r.reason}
            type="button"
            onClick={() => toggleFilter(r.reason)}
            aria-pressed={filter === r.reason}
            className={`min-h-[44px] rounded-lg border px-3 py-2 text-left ${
              filter === r.reason ? 'border-slate-900 bg-slate-100' : 'border-slate-200 bg-white'
            }`}
          >
            <div className="text-xs text-slate-500">{reasonLabel(r.reason)}</div>
            <div className="text-sm font-semibold text-slate-900">
              {r.entries} entr{r.entries === 1 ? 'y' : 'ies'}
            </div>
            <div className="text-xs text-slate-500">{money(r.value)}</div>
          </button>
        ))}
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="px-2 py-1" scope="col">Ingredient</th>
              <th className="px-2 py-1" scope="col">Reason</th>
              <th className="px-2 py-1" scope="col">Quantity</th>
              <th className="px-2 py-1" scope="col">Entries</th>
              <th className="px-2 py-1" scope="col">₹</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r) => (
              <tr key={`${r.ingredientId}|${r.reason}`} className="border-t border-slate-100">
                <td className="whitespace-nowrap px-2 py-1">
                  <div className="font-medium text-slate-900">{r.name}</div>
                  <div className="text-xs text-slate-500">{r.unit}</div>
                </td>
                <td className="whitespace-nowrap px-2 py-1">{reasonLabel(r.reason)}</td>
                <td className="whitespace-nowrap px-2 py-1">{fmt(r.quantity)}</td>
                <td className="whitespace-nowrap px-2 py-1">{r.entries}</td>
                <td className="whitespace-nowrap px-2 py-1">{money(r.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
