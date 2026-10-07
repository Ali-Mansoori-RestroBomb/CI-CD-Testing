import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { fetchGiveawayReport } from '../../api/reports.js';
import ReportDateRange from '../../components/reports/ReportDateRange.jsx';
import { downloadCsv } from '../../utils/downloadCsv.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake', other: 'Other' };
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');

const stamp = (d) => { try { return new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };

/**
 * One bogus-punch ticket: who punched it and why on the header, what they punched beneath.
 * (Labelled "Bogus punch" for users — 9T-16; route/API/field names stay `giveaway`.)
 * The date/time sits on the header because this page spans a range (default: this month).
 */
function TicketRow({ line }) {
  return (
    <li className="px-3 py-2">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate font-semibold text-gray-900">
            {line.staffName || 'Unknown'} · {REASON_LABELS[line.reason] || line.reason}
          </span>
          <span className="shrink-0 text-[11px] text-gray-400">{stamp(line.at)}</span>
        </span>
        <span className="shrink-0 font-semibold tabular-nums text-gray-900">{money(line.menu)}</span>
      </div>
      <ul className="mt-1 space-y-0.5 pl-4">
        {(line.items || []).map((it, i) => (
          <li key={`${line.orderId}-${i}`} className="flex items-baseline justify-between gap-2 text-sm text-gray-600">
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="truncate">{it.name}</span>
              <span className="shrink-0 text-[11px] text-gray-400">×{it.qty}</span>
            </span>
            <span className="shrink-0 tabular-nums">{money(it.menu)}</span>
          </li>
        ))}
      </ul>
    </li>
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
      .catch((e) => setError(e?.response?.data?.error || 'Could not load bogus punches'))
      .finally(() => setLoading(false));
  }, [restaurantId, range]);

  useEffect(() => { load(); }, [load]);

  const exportCsv = () => {
    if (!data) return;
    // One row per dish line, carrying its ticket's date/staff/reason — so the sheet can be
    // pivoted on any axis instead of shipping three pre-baked breakdowns.
    const rows = (data.lines || []).flatMap((l) => (l.items || []).map((it) => [
      stamp(l.at), l.staffName || 'Unknown', REASON_LABELS[l.reason] || l.reason, it.name, it.qty, it.menu,
    ]));
    downloadCsv(`bogus-punch-${data.range.from}-to-${data.range.to}.csv`, toCsv(['Date', 'Staff', 'Reason', 'Dish', 'Qty', 'Menu value'], rows));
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
          <p className="py-10 text-center text-sm text-gray-400">No bogus punches in this period.</p>
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between rounded-2xl bg-gray-900 px-5 py-4">
              <div>
                <p className="text-sm font-semibold text-gray-300">Total bogus punch — {data.range.label}</p>
                <p className="text-xs text-gray-500">{data.total.count} punches · cost {money(data.total.cost)}</p>
              </div>
              <span className="text-2xl font-black tabular-nums text-white">{money(data.total.menu)}</span>
            </div>
            <div className="rounded-xl border border-gray-200 bg-white max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
              <p className="border-b border-gray-100 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                Every bogus punch
              </p>
              <ul className="divide-y divide-gray-100">
                {(data.lines || []).map((l) => <TicketRow key={l.orderId} line={l} />)}
              </ul>
            </div>
          </>
        )
      )}
    </div>
  );
}
