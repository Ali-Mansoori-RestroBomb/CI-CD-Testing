import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchGiveawayReport } from '../../api/reports.js';
import ReportDateRange from '../../components/reports/ReportDateRange.jsx';
import { downloadCsv } from '../../utils/downloadCsv.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake', other: 'Other' };
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');

function Panel({ title, empty, rows }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <p className="mb-2 border-b border-gray-100 pb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</p>
      {rows.length === 0 ? (
        <p className="py-1 text-sm text-gray-400">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.key} className="flex items-baseline justify-between gap-2 text-sm text-gray-800">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate">{r.left}</span>
                {r.mid && <span className="shrink-0 text-[11px] text-gray-400">{r.mid}</span>}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{r.right}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ReportsGiveawaysPage() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [range, setRange] = useState({ preset: 'this_month' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true); setError('');
    fetchGiveawayReport(restaurantId, range)
      .then(setData)
      .catch((e) => setError(e?.response?.data?.error || 'Could not load give-aways'))
      .finally(() => setLoading(false));
  }, [restaurantId, range]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    const rows = [
      ['— By dish —', '', ''],
      ...data.byDish.map((d) => [d.name, d.qty, d.menu]),
      ['— By staff —', '', ''],
      ...data.byStaff.map((s) => [s.staffName, s.count, s.menu]),
      ['— By reason —', '', ''],
      ...data.byReason.map((r) => [REASON_LABELS[r.reason] || r.reason, r.count, r.menu]),
    ];
    downloadCsv(`giveaways-${data.range.from}-to-${data.range.to}.csv`, toCsv(['Name', 'Qty/Count', 'Menu value'], rows));
  };

  const isEmpty = data && (data.total?.count || 0) === 0;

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
          <p className="py-10 text-center text-sm text-gray-400">Nothing given away in this period.</p>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-gray-300">Total given away — {data.range.label}</p>
                <p className="text-xs text-gray-500">{data.total.count} punches · cost {money(data.total.cost)}</p>
              </div>
              <span className="text-2xl font-black tabular-nums text-white">{money(data.total.menu)}</span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Panel title="By dish" empty="None" rows={data.byDish.map((d) => ({ key: d.name, left: d.name, mid: `×${d.qty}`, right: money(d.menu) }))} />
              <Panel title="By staff" empty="None" rows={data.byStaff.map((s) => ({ key: s.staffId, left: s.staffName, mid: `×${s.count}`, right: money(s.menu) }))} />
              <Panel title="By reason" empty="None" rows={data.byReason.map((r) => ({ key: r.reason, left: REASON_LABELS[r.reason] || r.reason, mid: `×${r.count}`, right: money(r.menu) }))} />
            </div>
          </>
        )
      )}
    </div>
  );
}
