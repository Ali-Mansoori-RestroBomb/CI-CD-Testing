import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupLeaderboard, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, num, Panel, SectionTitle, CompareBars, ExportBar, ReportHead, Figure, DrillButton, LoadingState, ErrorState } from './ui.jsx';

const pct = (n) => (n != null && Number.isFinite(Number(n)) ? `${Number(n) >= 0 ? '+' : ''}${Number(n).toFixed(1)}%` : '—');

const METRICS = [
  { key: 'sales', label: 'Sales' },
  { key: 'orders', label: 'Orders' },
  { key: 'aov', label: 'Avg order' },
  { key: 'growth', label: 'Growth' },
];

function RankBadge({ tone, label }) {
  const cls = tone === 'top' ? 'bg-success-50 text-success-700' : 'bg-danger-50 text-danger-700';
  return <span className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${cls}`}>{label}</span>;
}

function metricValue(b, metric) {
  if (metric === 'orders') return b.orders || 0;
  if (metric === 'aov') return b.aov || 0;
  if (metric === 'growth') return Number.isFinite(Number(b.growthPct)) ? Number(b.growthPct) : 0;
  return b.sales || 0;
}
function metricLabel(b, metric) {
  if (metric === 'orders') return num(b.orders);
  if (metric === 'aov') return inr(b.aov);
  if (metric === 'growth') return pct(b.growthPct);
  return inr(b.sales);
}

export default function LeaderboardTab({ range }) {
  const navigate = useNavigate();
  const [metric, setMetric] = useState('sales');
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupLeaderboard(metric, range.from, range.to)); }
    catch (e) { setError(e?.response?.data?.error || 'Failed to load report'); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metric, range.from, range.to]);
  useEffect(() => { load(); }, [load]);

  const openBranch = async (branch) => {
    try {
      const r = await enterBranchApi(branch.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: r.role || 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId, modulePerms: r.modulePerms || [] },
        restaurantId: r.restaurantId, name: r.branchName || branch.name, access: r.access,
      });
      navigate('/reports/sales' + (range?.from ? `?from=${range.from}&to=${range.to}` : ''));
    } catch (e) { setError(e?.response?.data?.error || e?.message || 'Couldn’t open that branch.'); }
  };
  const handleExport = (format) => window.open(groupReportExportUrl('leaderboard', { from: range.from, to: range.to, format, metric }), '_blank');

  const branches = payload?.branches || [];
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: metricValue(b, metric), valueLabel: metricLabel(b, metric),
    secondary: metric === 'sales' ? `${num(b.orders)} ord` : inr(b.sales), access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-ledger-line bg-ledger-card p-0.5 shadow-ledger">
          {METRICS.map((m) => {
            const on = metric === m.key;
            return (
              <button key={m.key} type="button"
                onClick={() => { if (m.key !== metric) { setPayload(null); setMetric(m.key); } }}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${on ? 'bg-ledger-ink text-white shadow-sm' : 'text-ledger-muted hover:text-ledger-ink'}`}>
                {m.label}
              </button>
            );
          })}
        </div>
        <ExportBar onExport={handleExport} />
      </div>

      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}

      {!loading && !error && payload && (
        <div className="space-y-4">
          <Panel>
            <SectionTitle hint="Ranked by the metric above. The bar is each branch’s share.">Standings</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
          </Panel>

          <Panel>
            <SectionTitle>Full table</SectionTitle>
            <div className="overflow-x-auto">
              <table className="min-w-full">
                <thead>
                  <tr className="border-b border-ledger-line">
                    {['#', 'Branch', 'Sales', 'Orders', 'Avg order', 'Growth', '', ''].map((h, i) => (
                      <th key={i} className={`px-2 pb-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-ledger-faint ${[2, 3, 4, 5].includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {branches.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-ledger-faint">No branches for this period.</td></tr>}
                  {branches.map((b, i) => {
                    const hasGrowth = b.growthPct != null && Number.isFinite(Number(b.growthPct));
                    const growthTone = hasGrowth ? (Number(b.growthPct) < 0 ? 'text-danger-600' : 'text-success-600') : 'text-ledger-faint';
                    return (
                      <tr key={b.restaurantId} data-testid="leaderboard-row" className="group border-b border-ledger-line/60 transition last:border-0 hover:bg-ledger-paper">
                        <td className="px-2 py-2.5"><span className="font-mono text-xs text-ledger-faint">{i + 1}</span></td>
                        <td className="px-2 py-2.5 text-sm font-medium text-ledger-ink">
                          <span className="inline-flex items-center gap-2">
                            {b.name}
                            {payload.best === b.restaurantId && <RankBadge tone="top" label="Top" />}
                            {payload.worst === b.restaurantId && payload.worst !== payload.best && <RankBadge tone="bottom" label="Bottom" />}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 text-right"><Figure size="sm">{inr(b.sales)}</Figure></td>
                        <td className="px-2 py-2.5 text-right"><Figure size="sm">{num(b.orders)}</Figure></td>
                        <td className="px-2 py-2.5 text-right"><Figure size="sm">{inr(b.aov)}</Figure></td>
                        <td className={`px-2 py-2.5 text-right font-mono text-sm tabular-nums ${growthTone}`}>{pct(b.growthPct)}</td>
                        <td className="px-2 py-2.5" />
                        <td className="px-2 py-2.5 text-right"><DrillButton onClick={() => openBranch(b)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
