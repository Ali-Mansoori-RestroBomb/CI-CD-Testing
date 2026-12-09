import { useState, useEffect, useCallback } from 'react';
import { getGroupExpenseReport } from '../../../api/group.js';
import { inr, num, StatBand, Panel, SectionTitle, CompareBars, LedgerTable, ReportHead, LoadingState, ErrorState } from './ui.jsx';

const MODE_LABELS = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank', credit: 'Credit' };

export default function ExpensesReportTab({ range }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setData(await getGroupExpenseReport(range.from, range.to)); }
    catch (e) { setError(e?.response?.data?.error || 'Failed to load report'); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);
  useEffect(() => { load(); }, [load]);

  const t = data?.totals || {};
  const branches = data?.branches || [];
  const byMode = data?.byPaymentMode || {};
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: b.expense || 0, valueLabel: inr(b.expense),
    secondary: `${inr(b.withdrawal)} wd`, access: b.access, live: b.live,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Expenses" title="What the chain spends" hint="Expenses, withdrawals and deposits across every branch." />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && data && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Total expense', value: inr(t.expense) }}
            stats={[
              { label: 'Withdrawal', value: inr(t.withdrawal) },
              { label: 'Deposit', value: inr(t.deposit) },
            ]}
          />
          <Panel>
            <SectionTitle hint="Spend per branch — spot the heavy spender.">By branch</SectionTitle>
            <CompareBars rows={compareRows} ranked />
            <div className="mt-3">
              <LedgerTable head={['Branch', 'Expense', 'Withdrawal', 'Deposit']} right={[1, 2, 3]} mono={[1, 2, 3]}
                rows={branches.map((b) => [b.name, inr(b.expense), inr(b.withdrawal), inr(b.deposit)])} empty="No expenses recorded in this window." />
            </div>
          </Panel>
          <Panel>
            <SectionTitle>By payment mode</SectionTitle>
            <LedgerTable head={['Mode', 'Amount']} right={[1]} mono={[1]}
              rows={Object.entries(MODE_LABELS).filter(([k]) => byMode[k]).map(([k, label]) => [label, inr(byMode[k])])}
              empty="No mode breakdown available." />
          </Panel>
        </div>
      )}
    </div>
  );
}
