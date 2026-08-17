import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupGst, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, StatBand, Panel, SectionTitle, LedgerTable, ExportBar, ReportHead, LoadingState, ErrorState, DrillButton } from '../reports/ui.jsx';

export default function GstTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupGst(range.from, range.to)); }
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
  const handleExport = (format) => window.open(groupReportExportUrl('gst', { from: range.from, to: range.to, format }), '_blank');

  const c = payload?.combined || {};
  const branches = payload?.branches || [];

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="GST" title="GST by branch" hint="Taxable value and tax collected across the chain." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Tax payable', value: inr(c.totalTax) }}
            stats={[
              { label: 'Taxable', value: inr(c.taxable) },
              { label: 'CGST', value: inr(c.cgst) },
              { label: 'SGST', value: inr(c.sgst) },
            ]}
          />
          <p className="text-xs text-ledger-muted">Each branch files its own GST return.</p>
          <Panel>
            <SectionTitle hint="Each branch files its own return — open one to see its own GST report.">Detail</SectionTitle>
            <LedgerTable
              head={['Branch', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'Tax payable', '']}
              right={[2, 3, 4, 5]} mono={[2, 3, 4, 5]}
              rows={branches.map((b) => [
                b.name,
                b.gstin || '—',
                inr(b.taxable),
                inr(b.cgst),
                inr(b.sgst),
                inr(b.totalTax),
                <DrillButton key={b.restaurantId} onClick={() => openBranch(b)} />,
              ])}
              empty="No GST data for this window." />
          </Panel>
        </div>
      )}
    </div>
  );
}
