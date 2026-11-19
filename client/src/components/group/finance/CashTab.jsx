import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupCash, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { inr, StatBand, Panel, SectionTitle, CompareBars, LedgerTable, ExportBar, ReportHead, LoadingState, ErrorState, DrillButton } from '../reports/ui.jsx';

export default function CashTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupCash(range.from, range.to)); }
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
  const handleExport = (format) => window.open(groupReportExportUrl('cash', { from: range.from, to: range.to, format }), '_blank');

  const c = payload?.combined || {};
  const branches = payload?.branches || [];
  // Envelope is flag-gated per branch (cash-envelope + extended daily report both
  // on) — most chains will never have it, so the column only appears once at
  // least one branch actually reports a balance; the rest show "—".
  const hasEnvelope = branches.some((b) => b.envelopeBalance != null);
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: b.netCash || 0, valueLabel: inr(b.netCash),
    secondary: `${inr(b.cashSales)} sales`, access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Cash" title="Cash position" hint="Cash sales, cash out, and net cash across every branch." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Net cash', value: inr(c.netCash) }}
            stats={[
              { label: 'Cash sales', value: inr(c.cashSales) },
              { label: 'Expenses', value: inr(c.cashOutExpense) },
              { label: 'Withdrawals', value: inr(c.cashOutWithdrawal) },
            ]}
          />
          {payload?.headOffice && (payload.headOffice.cash > 0 || payload.headOffice.bank > 0) && (
            <p className="text-sm text-ledger-muted">Paid to suppliers (head office): {inr(payload.headOffice.cash + payload.headOffice.bank)}{payload.headOffice.cash > 0 ? ` · ${inr(payload.headOffice.cash)} cash` : ''}</p>
          )}
          <Panel>
            <SectionTitle hint="Net cash per branch — the taller the bar, the more cash it's holding.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
          </Panel>
          <Panel>
            <SectionTitle>Detail</SectionTitle>
            <LedgerTable
              head={['Branch', 'Cash sales', 'Expenses', 'Supplier payments', 'Withdrawals', 'Deposits', 'Net', ...(hasEnvelope ? ['Envelope (now)'] : []), '']}
              right={hasEnvelope ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6]}
              mono={hasEnvelope ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6]}
              rows={branches.map((b) => [
                b.name,
                inr(b.cashSales),
                inr(b.cashOutExpense),
                inr(b.cashOutSupplier),
                inr(b.cashOutWithdrawal),
                inr(b.cashInDeposit),
                inr(b.netCash),
                ...(hasEnvelope ? [b.envelopeBalance != null ? inr(b.envelopeBalance) : '—'] : []),
                <DrillButton key={b.restaurantId} onClick={() => openBranch(b)} />,
              ])}
              empty="No cash data for this window." />
          </Panel>
        </div>
      )}
    </div>
  );
}
