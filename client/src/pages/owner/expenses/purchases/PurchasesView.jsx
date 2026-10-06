import { useCallback, useEffect, useState } from 'react';
import Button from '../../../../components/ui/Button.jsx';
import { periodRange, downloadPurchasesXlsx, downloadPurchasesPdf } from './purchaseExport.js';

const inr = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const PERIODS = [{ key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'month', label: 'This month' }];
const MODES = [['', 'Any payment'], ['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank'], ['credit', 'Credit']];

/** What was bought, at what price. `load(params)` returns the API payload (outlet or chain). */
export default function PurchasesView({ load, showBranch = false, title = 'Purchases' }) {
  const [period, setPeriod] = useState('month');
  const [range, setRange] = useState(periodRange('month'));
  const [item, setItem] = useState('');
  const [mode, setMode] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const params = { ...range, ...(item.trim() ? { item: item.trim() } : {}), ...(mode ? { mode } : {}) };
  const fetchPage = useCallback(() => {
    setError('');
    load({ ...params, page }).then(setData).catch((e) => setError(e?.response?.data?.error || 'Could not load purchases'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, item, mode, page, load]);
  useEffect(() => { const t = setTimeout(fetchPage, item ? 300 : 0); return () => clearTimeout(t); }, [fetchPage, item]);

  const pick = (k) => { setPeriod(k); setRange(periodRange(k)); setPage(1); };
  const exportAs = async (kind) => {
    setBusy(true);
    try {
      const all = await load({ ...params, all: '1' });
      const name = `${title} ${range.from} to ${range.to}`;
      if (kind === 'xlsx') downloadPurchasesXlsx(all, name); else downloadPurchasesPdf(all, name);
      if (all.capped) setError('Only the first 5,000 lines were downloaded — narrow the dates for the rest.');
    } catch (e) { setError(e?.response?.data?.error || 'Download failed'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" onClick={() => pick(p.key)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${period === p.key ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-600'}`}>{p.label}</button>
          ))}
        </div>
        <input type="date" aria-label="From" value={range.from} onChange={(e) => { setPeriod('custom'); setRange((r) => ({ ...r, from: e.target.value })); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
        <input type="date" aria-label="To" value={range.to} onChange={(e) => { setPeriod('custom'); setRange((r) => ({ ...r, to: e.target.value })); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
        <input aria-label="Item" placeholder="Item" value={item} onChange={(e) => { setItem(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
        <select aria-label="Payment" value={mode} onChange={(e) => { setMode(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
          {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" size="sm" disabled={busy || !data?.total} onClick={() => exportAs('xlsx')}>Excel</Button>
          <Button variant="secondary" size="sm" disabled={busy || !data?.total} onClick={() => exportAs('pdf')}>PDF</Button>
        </div>
      </div>
      {showBranch && <p className="text-xs text-gray-500">Items are matched across outlets by name.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {data && (
        <>
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-400">
                <th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Bought</th><th className="px-3 py-2 text-right">Spend</th><th className="px-3 py-2 text-right">Average</th><th className="px-3 py-2 text-right">Last</th><th className="px-3 py-2 text-right">vs before</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {data.summary.map((s) => (
                  <tr key={`${s.item}|${s.unit}`}>
                    <th scope="row" className="px-3 py-2 text-left font-medium">{s.item}</th>
                    <td className="px-3 py-2 text-right">{s.quantity} {s.unit}</td>
                    <td className="px-3 py-2 text-right">{inr(s.spend)}</td>
                    <td className="px-3 py-2 text-right">{inr(s.avgPrice)} / {s.unit}</td>
                    <td className="px-3 py-2 text-right">{inr(s.lastPrice)}</td>
                    <td className={`px-3 py-2 text-right ${s.changePct > 0 ? 'text-red-600' : s.changePct < 0 ? 'text-green-600' : 'text-gray-500'}`}>
                      {s.changePct == null ? '—' : `${s.changePct > 0 ? '+' : ''}${s.changePct}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-400">
                <th className="px-3 py-2">Date</th>{showBranch && <th className="px-3 py-2">Outlet</th>}<th className="px-3 py-2">Supplier</th><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">Per unit</th><th className="px-3 py-2">Paid by</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {data.rows.map((r, i) => (
                  <tr key={`${r.expenseId}-${i}`}>
                    <td className="whitespace-nowrap px-3 py-2 text-gray-500">{new Date(r.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
                    {showBranch && <td className="px-3 py-2">{r.branchName}</td>}
                    <td className="px-3 py-2">{r.supplierName || '—'}</td>
                    <td className="px-3 py-2">{r.item}</td>
                    <td className="px-3 py-2 text-right">{r.quantity} {r.unit}</td>
                    <td className="px-3 py-2 text-right">{inr(r.amount)}</td>
                    <td className="px-3 py-2 text-right">{r.unitPrice == null ? '—' : `${inr(r.unitPrice)} / ${r.unit}`}</td>
                    <td className="px-3 py-2">{r.mode}{r.creditStatus ? ` · ${{ unpaid: 'Unpaid', part_paid: 'Part paid', paid: 'Paid' }[r.creditStatus]}` : ''}{r.pending ? ' · awaiting approval' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.pages > 1 && (
            <div className="flex items-center justify-end gap-2 text-sm">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span>Page {data.page} of {data.pages}</span>
              <Button variant="secondary" size="sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
