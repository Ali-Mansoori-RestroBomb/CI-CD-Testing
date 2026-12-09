import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupPaymentsReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, num, StatBand, Panel, SectionTitle, CompareBars, LedgerTable, ExportBar, ReportHead, LoadingState, ErrorState } from './ui.jsx';

const METHOD_LABELS = { cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', unpaid: 'Unpaid' };
const SOURCE_LABELS = { direct: 'Direct', swiggy: 'Swiggy', zomato: 'Zomato', other: 'Other' };

export default function PaymentsTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupPaymentsReport(range.from, range.to)); }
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
  const handleExport = (format) => window.open(groupReportExportUrl('payments', { from: range.from, to: range.to, format }), '_blank');

  const c = payload?.combined || {};
  const branches = payload?.branches || [];
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: b.total || 0, valueLabel: inr(b.total),
    secondary: `${(b.aggregatorSharePct ?? 0).toFixed(0)}% aggregator`, access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Payments & settlement" title="How the chain gets paid" hint="Method mix, aggregator share, and what’s still unsettled." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Total collected', value: inr(c.total) }}
            stats={[
              { label: 'Aggregator share', value: `${(c.aggregatorSharePct ?? 0).toFixed(1)}%` },
              { label: 'Unsettled', value: num(c.unsettledCount), sub: inr(c.unsettledAmount) },
              { label: 'Cash', value: inr(c.byMethod?.cash?.revenue) },
            ]}
          />

          <div className="grid gap-4 md:grid-cols-2">
            <Panel>
              <SectionTitle>By method</SectionTitle>
              <LedgerTable head={['Method', 'Orders', 'Revenue']} right={[1, 2]} mono={[1, 2]}
                rows={Object.entries(METHOD_LABELS).map(([k, label]) => [label, num(c.byMethod?.[k]?.orders), inr(c.byMethod?.[k]?.revenue)])} />
            </Panel>
            <Panel>
              <SectionTitle hint="Direct vs Swiggy / Zomato.">By source</SectionTitle>
              <LedgerTable head={['Source', 'Revenue']} right={[1]} mono={[1]}
                rows={Object.entries(SOURCE_LABELS).map(([k, label]) => [label, inr(c.bySource?.[k] ?? 0)])} />
            </Panel>
          </div>

          <Panel>
            <SectionTitle hint="Total collected per branch. Hover to open a branch.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
            <div className="mt-3">
              <LedgerTable head={['Branch', 'Total', 'Aggregator %', 'Unsettled']} right={[1, 2, 3]} mono={[1, 2, 3]}
                rows={branches.map((b) => [b.name, inr(b.total), `${(b.aggregatorSharePct ?? 0).toFixed(1)}%`, `${num(b.unsettledCount)} · ${inr(b.unsettledAmount)}`])} />
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
