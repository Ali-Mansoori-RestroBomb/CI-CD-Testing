import { useCallback, useEffect, useState } from 'react';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import { varianceReport } from '../../../../../api/reportsV2.js';
import { fmt } from '../format.js';

/**
 * Band chip colour tokens — same as RegisterRow.jsx's BAND_STYLE, since this
 * is the same band the daily register already trained an operator to read.
 * Labels differ (a report reads "Problem", the register reads a % or a
 * quantity) because this screen has room to spell it out.
 */
const BAND_STYLE = {
  green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  red: 'border-red-200 bg-red-50 text-red-700',
};

const BAND_LABEL = { green: 'Normal', amber: 'Investigate', red: 'Problem' };

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Variance tab (spec R2) — theoretical vs actual usage over submitted daily
 * registers, banded 3%/5% (server/src/services/v2/variance.js). Read-only —
 * see server/src/services/v2/varianceReport.js for the row shape this
 * renders.
 *
 * The register itself ships dark on top of v2 (DailyStockGate.jsx reads the
 * same `flags.dailyRegisterV2`) — with it off there is nothing to compare
 * against, so this never fetches and says so instead of showing an empty
 * report.
 */
export default function VarianceTab({ rid, from, to }) {
  const restaurant = useRestaurant();
  const registerOn = restaurant?.flags?.dailyRegisterV2 === true;

  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({ varianceValue: 0, red: 0, amber: 0, green: 0 });
  const [registers, setRegisters] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Final review M5: `isStale` is set by the effect cleanup, so a slow earlier
  // request that lands after a newer one never overwrites its state.
  const load = useCallback(async (isStale = () => false) => {
    if (!rid || !registerOn) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await varianceReport(rid, from, to);
      if (isStale()) return;
      setRows(data.rows || []);
      setTotals(data.totals || { varianceValue: 0, red: 0, amber: 0, green: 0 });
      setRegisters(data.registers ?? 0);
    } catch (err) {
      if (isStale()) return;
      setError(err?.response?.data?.error || 'Could not load the variance report.');
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [rid, from, to, registerOn]);

  useEffect(() => {
    let ignore = false;
    load(() => ignore);
    return () => { ignore = true; };
  }, [load]);

  if (!registerOn) {
    return (
      <p className="mt-4 text-sm text-slate-500">
        The daily register is off for this outlet, so there are no counts to compare.
      </p>
    );
  }

  if (error) return <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (loading) return <p className="mt-4 text-sm text-slate-500">Loading…</p>;

  if (registers === 0) {
    return <p className="mt-4 text-sm text-slate-500">No daily registers were submitted in this range.</p>;
  }

  return (
    <div>
      <p className="text-sm text-slate-700">
        {totals.red} problem{totals.red === 1 ? '' : 's'} · {totals.amber} to investigate · {totals.green} normal
        <span className="ml-2 font-medium text-slate-900">{money(totals.varianceValue)}</span>
      </p>

      {rows.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">No counted ingredients in this range.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="px-2 py-1" scope="col">Ingredient</th>
                <th className="px-2 py-1" scope="col">Should have used</th>
                <th className="px-2 py-1" scope="col">Actually used</th>
                <th className="px-2 py-1" scope="col">Variance</th>
                <th className="px-2 py-1" scope="col">%</th>
                <th className="px-2 py-1" scope="col">₹</th>
                <th className="px-2 py-1" scope="col">Days counted</th>
                <th className="px-2 py-1" scope="col">Band</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.ingredientId} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-2 py-1">
                    <div className="font-medium text-slate-900">{r.name}</div>
                    <div className="text-xs text-slate-500">{r.unit}</div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.theoretical)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.actualUsage)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.variance)}</td>
                  <td className="whitespace-nowrap px-2 py-1">
                    {r.variancePercent === null ? '—' : `${r.variancePercent > 0 ? '+' : ''}${fmt(r.variancePercent)}%`}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">{money(r.varianceValue)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{r.days}</td>
                  <td className="whitespace-nowrap px-2 py-1">
                    <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${BAND_STYLE[r.band]}`}>
                      {BAND_LABEL[r.band]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
