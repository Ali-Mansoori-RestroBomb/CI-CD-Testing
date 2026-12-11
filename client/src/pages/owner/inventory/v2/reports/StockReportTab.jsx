import { useCallback, useEffect, useState } from 'react';
import { stockReport } from '../../../../../api/reportsV2.js';
import { fmt } from '../format.js';
import { toCsv, downloadCsv } from './csv.js';

/**
 * CSV headers — deliberately finer-grained than the on-screen table. The
 * table folds Sold + Order edits into one Consumed cell (with the split in
 * its title) because that is what an operator glancing at the screen needs;
 * the download is the record an owner reconciles against, so it keeps both
 * source numbers plus Consumed.
 */
const HEADERS = [
  'Ingredient', 'Unit', 'Opening', 'Purchased', 'Produced', 'Sold', 'Order edits',
  'Consumed', 'Used in mixes', 'Wasted', 'Adjusted', 'Closing',
  'Opening value', 'Purchased value', 'Consumed value', 'Wasted value', 'Closing value',
];

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Stock report tab (spec R1). Read-only — see server/src/services/v2/stockReport.js
 * for the row shape this renders. Variance and Waste tabs are Task 12.
 */
export default function StockReportTab({ rid, from, to }) {
  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({ value: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Final review M5: `isStale` is set by the effect cleanup, so a slow earlier
  // request that lands after a newer one never overwrites its state.
  const load = useCallback(async (isStale = () => false) => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await stockReport(rid, from, to);
      if (isStale()) return;
      setRows(data.rows || []);
      setTotals(data.totals || { value: {} });
    } catch (err) {
      if (isStale()) return;
      setError(err?.response?.data?.error || 'Could not load the stock report.');
    } finally {
      if (!isStale()) setLoading(false);
    }
  }, [rid, from, to]);

  useEffect(() => {
    let ignore = false;
    load(() => ignore);
    return () => { ignore = true; };
  }, [load]);

  const download = () => {
    const csvRows = rows.map((r) => [
      r.name, r.unit, r.opening, r.purchased, r.produced, r.sold, r.orderEdits,
      r.consumed, r.usedInMixes, r.wasted, r.adjusted, r.closing,
      r.value?.opening, r.value?.purchased, r.value?.consumed, r.value?.wasted, r.value?.closing,
    ]);
    downloadCsv(`stock-report-${from}-to-${to}.csv`, toCsv(HEADERS, csvRows));
  };

  if (error) return <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  if (loading) return <p className="mt-4 text-sm text-slate-500">Loading…</p>;

  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-xs text-slate-500">Opening value</div>
          <div className="text-sm font-semibold text-slate-800">{money(totals.value?.opening)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-xs text-slate-500">Purchased</div>
          <div className="text-sm font-semibold text-slate-800">{money(totals.value?.purchased)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-xs text-slate-500">Consumed</div>
          <div className="text-sm font-semibold text-slate-800">{money(totals.value?.consumed)}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-xs text-slate-500">Closing value</div>
          <div className="text-sm font-semibold text-slate-800">{money(totals.value?.closing)}</div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{rows.length} ingredient{rows.length === 1 ? '' : 's'}</p>
        <button
          type="button"
          onClick={download}
          className="min-h-[40px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700"
        >
          Download CSV
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="mt-6 text-sm text-slate-500">Nothing moved in this range.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500">
                <th className="px-2 py-1" scope="col">Ingredient</th>
                <th className="px-2 py-1" scope="col">Opening</th>
                <th className="px-2 py-1" scope="col">Purchased</th>
                <th className="px-2 py-1" scope="col">Produced</th>
                <th className="px-2 py-1" scope="col">Consumed</th>
                <th className="px-2 py-1" scope="col">Used in mixes</th>
                <th className="px-2 py-1" scope="col">Wasted</th>
                <th className="px-2 py-1" scope="col">Adjusted</th>
                <th className="px-2 py-1" scope="col">Closing</th>
                <th className="px-2 py-1" scope="col">Closing value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.ingredientId} className="border-t border-slate-100">
                  <td className="whitespace-nowrap px-2 py-1">
                    <div className="font-medium text-slate-900">
                      {r.name}
                      {!r.isActive && <span className="ml-1 text-xs text-slate-400">(inactive)</span>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {r.unit}
                      {r.costMissing && (
                        <span className="ml-1 rounded border border-amber-200 bg-amber-50 px-1 text-[10px] text-amber-800">
                          Cost not set
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.opening)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.purchased)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.produced)}</td>
                  <td className="whitespace-nowrap px-2 py-1" title={`Sold ${fmt(r.sold)} · order edits ${fmt(r.orderEdits)}`}>
                    {fmt(r.consumed)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.usedInMixes)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.wasted)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.adjusted)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{fmt(r.closing)}</td>
                  <td className="whitespace-nowrap px-2 py-1">{money(r.value?.closing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
