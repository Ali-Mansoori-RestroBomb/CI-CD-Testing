import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupPnl, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, StatBand, Panel, SectionTitle, CompareBars, LedgerTable, ExportBar, ReportHead, LoadingState, ErrorState } from '../reports/ui.jsx';

export default function PnlTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupPnl(range.from, range.to)); }
    catch (e) { setError(e?.response?.data?.error || 'Failed to load report'); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);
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
  const handleExport = (format) => window.open(groupReportExportUrl('pnl', { from: range.from, to: range.to, format }), '_blank');

  const c = payload?.combined || {};
  const branches = payload?.branches || [];
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: b.netProfit || 0, valueLabel: inr(b.netProfit),
    secondary: `${Number(b.netMarginPct || 0).toFixed(1)}% margin`, access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Profit & loss" title="Chain P&L" hint="Revenue, cost, and profit across every branch." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Revenue', value: inr(c.revenue) }}
            stats={[
              { label: 'Net margin', value: `${Number(c.netMarginPct || 0).toFixed(1)}%` },
              { label: 'Gross margin', value: `${Number(c.grossMarginPct || 0).toFixed(1)}%` },
              { label: 'Food cost', value: `${Number(c.foodCostPct || 0).toFixed(1)}%` },
            ]}
          />
          <Panel>
            <SectionTitle hint="Combined figures across the chain.">Combined P&L</SectionTitle>
            <LedgerTable
              head={['Line', 'Amount']}
              right={[1]} mono={[1]}
              rows={[
                ['Revenue', inr(c.revenue)],
                ['COGS', inr(c.cogs)],
                ['Gross profit', inr(c.grossProfit)],
                ['Labour', inr(c.labour)],
                ['Operating', inr(c.operating)],
                ['Net profit', inr(c.netProfit)],
              ]}
            />
          </Panel>
          <Panel>
            <SectionTitle hint="Net profit per branch — the taller the bar, the more it earns.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
          </Panel>
          <Panel>
            <SectionTitle>Detail</SectionTitle>
            <LedgerTable
              head={['Branch', 'Revenue', 'Net profit', 'Net %', 'Food cost %']}
              right={[1, 2, 3, 4]} mono={[1, 2, 3, 4]}
              rows={branches.map((b) => [
                b.name,
                inr(b.revenue),
                inr(b.netProfit),
                `${Number(b.netMarginPct || 0).toFixed(1)}%`,
                `${Number(b.foodCostPct || 0).toFixed(1)}%`,
              ])}
              empty="No P&L data for this window." />
          </Panel>
        </div>
      )}
    </div>
  );
}
