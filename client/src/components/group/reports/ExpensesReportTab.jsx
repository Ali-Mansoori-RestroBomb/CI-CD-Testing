import { useState, useEffect, useCallback } from 'react';
import { getGroupExpenseReport } from '../../../api/group.js';

const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function Kpi({ label, value, sub, hero }) {
  return (
    <div className={`rounded-xl border p-4 ${hero ? 'border-primary-200 bg-primary-50/50' : 'border-gray-200 bg-white'}`}>
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className={`mt-1 font-semibold tabular-nums ${hero ? 'text-2xl text-primary-700' : 'text-lg text-gray-900'}`}>{value}</div>
      {sub != null && <div className="mt-0.5 text-xs text-gray-400">{sub}</div>}
    </div>
  );
}

function Table({ head, rows, right = [] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200">
      <table className="min-w-full text-sm">
        <thead className="bg-gray-50 text-gray-600">
          <tr>{head.map((h, i) => <th key={i} className={`px-3 py-2 font-medium ${right.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.length === 0 && <tr><td colSpan={head.length} className="px-3 py-6 text-center text-gray-400">No data for this period.</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="hover:bg-gray-50">
              {r.map((c, j) => <td key={j} className={`px-3 py-2 ${right.includes(j) ? 'text-right tabular-nums' : ''}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ExpensesView({ d }) {
  const t = d.totals || {};
  const branches = d.branches || [];
  const byMode = d.byPaymentMode || {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Kpi label="Expense" value={inr(t.expense)} hero />
        <Kpi label="Withdrawal" value={inr(t.withdrawal)} />
        <Kpi label="Deposit" value={inr(t.deposit)} />
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By branch</div>
        <Table
          head={['Branch', 'Expense', 'Withdrawal', 'Deposit']}
          right={[1, 2, 3]}
          rows={branches.map((b) => [b.name, inr(b.expense), inr(b.withdrawal), inr(b.deposit)])}
        />
      </div>

      <div>
        <div className="mb-1 text-sm font-medium text-gray-700">By payment mode</div>
        <Table
          head={['Mode', 'Amount']}
          right={[1]}
          rows={['cash', 'upi', 'card', 'bank', 'credit'].filter((k) => byMode[k]).map((k) => [k.toUpperCase(), inr(byMode[k])])}
        />
      </div>
    </div>
  );
}

export default function ExpensesReportTab({ range }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await getGroupExpenseReport(range.from, range.to);
      setData(res);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load report');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      {data?.range && (
        <div className="flex items-center gap-2 text-sm text-gray-500">
          <span className="font-medium text-gray-700">{data.range.from}</span>
          <span className="text-gray-300">→</span>
          <span className="font-medium text-gray-700">{data.range.to}</span>
        </div>
      )}

      {loading && <div className="py-10 text-center text-gray-400">Loading…</div>}
      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {!loading && !error && data && <ExpensesView d={data} />}
    </div>
  );
}
