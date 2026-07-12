import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupLeaderboard, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const pct = (n) => (n != null && Number.isFinite(Number(n)) ? `${Number(n) >= 0 ? '+' : ''}${Number(n).toFixed(1)}%` : '—');

const METRICS = [
  { key: 'sales', label: 'Sales' },
  { key: 'orders', label: 'Orders' },
  { key: 'aov', label: 'Avg order' },
  { key: 'growth', label: 'Growth' },
];

function TrophyIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 4h8v3a4 4 0 0 1-8 0V4z" />
      <path d="M6 5H4a2 2 0 0 0 2 3M14 5h2a2 2 0 0 1-2 3" />
      <path d="M8 11v2M12 11v2M7 16h6M8 13h4l1 3H7l1-3z" />
    </svg>
  );
}

function Badge({ label, tone }) {
  const cls = tone === 'top'
    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200'
    : 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200';
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{label}</span>;
}

function ExportIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v9M10 12l-3-3M10 12l3-3" /><path d="M4 14v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
    </svg>
  );
}

function ViewIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="10" cy="10" r="2" />
    </svg>
  );
}

function ExportButtons({ onExport }) {
  return (
    <div className="flex items-center gap-1.5">
      <button type="button" onClick={() => onExport('csv')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
        <ExportIcon />Export CSV
      </button>
      <button type="button" onClick={() => onExport('pdf')}
        className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">
        <ExportIcon />Export PDF
      </button>
    </div>
  );
}

export default function LeaderboardTab({ range }) {
  const navigate = useNavigate();
  const [metric, setMetric] = useState('sales');
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await getGroupLeaderboard(metric, range.from, range.to);
      setPayload(res);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric, range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  const openBranch = async (branch) => {
    try {
      const r = await enterBranchApi(branch.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId },
        restaurantId: r.restaurantId,
        name: r.branchName || branch.name,
        access: r.access,
      });
      navigate('/reports/sales' + (range?.from ? `?from=${range.from}&to=${range.to}` : ''));
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Failed to enter branch');
    }
  };

  const handleExport = (format) => {
    window.open(groupReportExportUrl('leaderboard', { from: range.from, to: range.to, format, metric }), '_blank');
  };

  const branches = payload?.branches || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1">
          {METRICS.map((m) => {
            const on = metric === m.key;
            return (
              <button key={m.key} type="button"
                onClick={() => { if (m.key !== metric) { setPayload(null); setMetric(m.key); } }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-900'}`}>
                {m.label}
              </button>
            );
          })}
        </div>
        <ExportButtons onExport={handleExport} />
      </div>

      {payload?.range && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <span className="font-medium text-gray-700">{payload.range.from}</span>
          <span className="text-gray-300">→</span>
          <span className="font-medium text-gray-700">{payload.range.to}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {!loading && !error && payload && (
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Rank</th>
                <th className="px-3 py-2 text-left font-medium">Branch</th>
                <th className="px-3 py-2 text-right font-medium">Sales</th>
                <th className="px-3 py-2 text-right font-medium">Orders</th>
                <th className="px-3 py-2 text-right font-medium">Avg order</th>
                <th className="px-3 py-2 text-right font-medium">Growth</th>
                <th className="px-3 py-2 text-left font-medium"></th>
                <th className="px-3 py-2 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {branches.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-gray-400">No branches for this period.</td></tr>
              )}
              {branches.map((b, i) => {
                const hasGrowth = b.growthPct != null && Number.isFinite(Number(b.growthPct));
                return (
                  <tr key={b.restaurantId} data-testid="leaderboard-row" className="hover:bg-gray-50">
                    <td className="px-3 py-2 tabular-nums text-gray-500">
                      <span className="inline-flex items-center gap-1">
                        {i === 0 && <TrophyIcon />}#{i + 1}
                      </span>
                    </td>
                    <td className="px-3 py-2 font-medium text-gray-800">{b.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{inr(b.sales)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{b.orders ?? 0}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{inr(b.aov)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${hasGrowth ? (Number(b.growthPct) < 0 ? 'text-rose-600' : 'text-emerald-600') : 'text-gray-400'}`}>{pct(b.growthPct)}</td>
                    <td className="px-3 py-2">
                      {payload.best === b.restaurantId && <Badge label="Top" tone="top" />}
                      {payload.worst === b.restaurantId && payload.worst !== payload.best && <Badge label="Bottom" tone="bottom" />}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button type="button" onClick={() => openBranch(b)}
                        className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:bg-gray-100">
                        <ViewIcon />View full report
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
