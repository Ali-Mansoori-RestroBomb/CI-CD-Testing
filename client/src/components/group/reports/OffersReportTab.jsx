import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupOffersReport, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, num, Panel, SectionTitle, LedgerTable, CompareBars, ExportBar, ReportHead, LoadingState, ErrorState } from './ui.jsx';

export default function OffersReportTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupOffersReport(range.from, range.to)); }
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
  const handleExport = (format) => window.open(groupReportExportUrl('offers', { from: range.from, to: range.to, format }), '_blank');

  const combined = payload?.combined || [];
  const branches = payload?.branches || [];
  const branchTotal = (b) => (b.offers || []).reduce((s, o) => s + (o.revenueOnOffer || 0), 0);
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: branchTotal(b), valueLabel: inr(branchTotal(b)),
    secondary: `${(b.offers || []).length} offer${(b.offers || []).length === 1 ? '' : 's'}`, access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Offers" title="Offer performance" hint="Which offers move the needle — chain-wide, then per branch." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <Panel>
            <SectionTitle hint="Combined across every branch running each offer.">Offers, ranked by redemptions</SectionTitle>
            <LedgerTable
              head={['Offer', 'Redemptions', 'Discount given', 'Revenue on offer']}
              right={[1, 2, 3]} mono={[1, 2, 3]}
              rows={combined.map((o) => [o.label, num(o.redemptions), inr(o.discountGiven), inr(o.revenueOnOffer)])}
              empty="No offers redeemed in this window." />
          </Panel>

          <Panel>
            <SectionTitle hint="Offer-driven revenue per branch. Hover to open a branch.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
            <div className="mt-4 space-y-3">
              {branches.filter((b) => (b.offers || []).length).map((b) => (
                <div key={b.restaurantId} className="rounded-xl border border-ledger-line bg-ledger-paper/60 p-3">
                  <div className="mb-2 text-sm font-medium text-ledger-ink">{b.name}</div>
                  <LedgerTable head={['Offer', 'Redemptions', 'Discount', 'Revenue']} right={[1, 2, 3]} mono={[1, 2, 3]}
                    rows={(b.offers || []).map((o) => [o.label, num(o.redemptions), inr(o.discountGiven), inr(o.revenueOnOffer)])} />
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
