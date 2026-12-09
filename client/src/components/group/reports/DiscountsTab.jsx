import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupDiscountsReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, num, StatBand, Panel, SectionTitle, CompareBars, LedgerTable, ExportBar, ReportHead, LoadingState, ErrorState } from './ui.jsx';

export default function DiscountsTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupDiscountsReport(range.from, range.to)); }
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
  const handleExport = (format) => window.open(groupReportExportUrl('discounts', { from: range.from, to: range.to, format }), '_blank');

  const t = payload?.totals || {};
  const branches = payload?.branches || [];
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: b.discountTotal || 0, valueLabel: inr(b.discountTotal),
    secondary: `${num(b.cancelledCount)} canc · ${num(b.refundedCount)} ref`, access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Discounts & cancellations" title="Where money leaks" hint="Discounts given, plus cancelled and refunded orders — watch the outliers." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Total discount given', value: inr(t.discountTotal), sub: `${num(t.discountedOrders)} discounted orders` }}
            stats={[
              { label: 'Cancelled', value: num(t.cancelledCount), sub: inr(t.cancelledAmount) },
              { label: 'Refunded', value: num(t.refundedCount), sub: inr(t.refundedAmount) },
            ]}
          />
          <Panel>
            <SectionTitle hint="Discount given per branch — the taller the bar, the more it gives away.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
          </Panel>
          <Panel>
            <SectionTitle>Detail</SectionTitle>
            <LedgerTable
              head={['Branch', 'Discount', 'Cancelled', 'Refunded']}
              right={[1, 2, 3]} mono={[1, 2, 3]}
              rows={branches.map((b) => [b.name, inr(b.discountTotal), `${num(b.cancelledCount)} · ${inr(b.cancelledAmount)}`, `${num(b.refundedCount)} · ${inr(b.refundedAmount)}`])}
              empty="No discounts or cancellations in this window." />
          </Panel>
        </div>
      )}
    </div>
  );
}
