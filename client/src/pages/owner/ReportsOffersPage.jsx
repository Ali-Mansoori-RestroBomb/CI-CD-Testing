import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchOfferReport } from '../../api/reports.js';
import ReportDateRange from '../../components/reports/ReportDateRange.jsx';
import { downloadCsv } from '../../utils/downloadCsv.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const ratio = (n) => (n == null ? '—' : `${n}×`);
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');

export default function ReportsOffersPage() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [range, setRange] = useState({ preset: 'this_month' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true); setError('');
    fetchOfferReport(restaurantId, range)
      .then(setData)
      .catch((e) => setError(e?.response?.data?.error || 'Could not load offers'))
      .finally(() => setLoading(false));
  }, [restaurantId, range]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    const rows = data.rows.map((r) => [r.label, r.code || '', r.redemptions, r.discountGiven, r.revenue, r.returnPerRupee == null ? '' : r.returnPerRupee]);
    downloadCsv(`offers-${data.range.from}-to-${data.range.to}.csv`, toCsv(['Offer', 'Code', 'Redemptions', 'Discount given', 'Revenue', 'Return per ₹1'], rows));
  };

  const isEmpty = data && data.rows.length === 0;

  return (
    <div>
      <div className="mb-3 flex items-center justify-between max-md:flex-wrap max-md:gap-2">
        <ReportDateRange value={range} onChange={setRange} />
        {data && !isEmpty && (
          <button type="button" onClick={exportCsv} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Export CSV
          </button>
        )}
      </div>

      {error && <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {loading && <p className="py-8 text-center text-sm text-gray-400">Loading…</p>}

      {data && !loading && (
        isEmpty ? (
          <p className="py-10 text-center text-sm text-gray-400">No offers used in this period.</p>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-gray-300">Offers used — {data.range.label}</p>
                <p className="text-xs text-gray-500">{data.totals.redemptions} redemptions · discount given {money(data.totals.discountGiven)}</p>
              </div>
              <span className="text-2xl font-black tabular-nums text-white">{money(data.totals.revenue)}</span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-gray-200 max-md:rounded-2xl">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                    <th className="px-3 py-2">Offer</th>
                    <th className="px-3 py-2 text-right">Redemptions</th>
                    <th className="px-3 py-2 text-right">Discount given</th>
                    <th className="px-3 py-2 text-right">Revenue</th>
                    <th className="px-3 py-2 text-right">Return / ₹1</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, i) => (
                    <tr key={r.offerId} className={`border-b border-gray-100 ${i === 0 ? 'bg-emerald-50/60' : ''}`}>
                      <td className="px-3 py-2 font-medium text-gray-900">
                        {r.label}{r.code ? <span className="ml-1 text-xs text-gray-400">{r.code}</span> : null}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{r.redemptions}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.discountGiven)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(r.revenue)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{ratio(r.returnPerRupee)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {data.unused.length > 0 && (
              <div className="mt-4 rounded-xl border border-gray-200 bg-white p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Configured but unused this period</p>
                <div className="flex flex-wrap gap-1.5">
                  {data.unused.map((u) => (
                    <span key={u.offerId} className="rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-500">
                      {u.label}{u.code ? ` · ${u.code}` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
