import { useState, useEffect, useCallback, useRef } from 'react';
import { listExpenses, expensesSummary, voidExpense } from '../../../api/expenses.js';
import Card from '../../../components/ui/Card.jsx';
import Alert from '../../../components/ui/Alert.jsx';

const TYPES = ['expense', 'withdrawal', 'deposit'];
const MODES = ['cash', 'upi', 'card', 'bank', 'credit'];
const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); } catch { return ''; } };

export default function ExpenseLedger({ restaurantId, refreshKey, canManage = false }) {
  const [filters, setFilters] = useState({ from: '', to: '', type: '', paymentMode: '' });
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const params = useCallback(() => {
    const p = {};
    if (filters.from) p.from = filters.from;
    if (filters.to) p.to = filters.to;
    if (filters.type) p.type = filters.type;
    if (filters.paymentMode) p.paymentMode = filters.paymentMode;
    return p;
  }, [filters]);

  const genRef = useRef(0);
  const fetchAll = useCallback(async () => {
    if (!restaurantId) { setLoading(false); return; }
    const gen = ++genRef.current;
    setLoading(true);
    try {
      const p = params();
      const [list, sum] = await Promise.all([
        listExpenses(restaurantId, p), // TODO(M2): paginate — fetches page 1 only
        expensesSummary(restaurantId, p),
      ]);
      if (gen !== genRef.current) return; // a newer fetch superseded this one
      setRows(list.data?.expenses || []);
      setSummary(sum.data || null);
      setError('');
    } catch (err) {
      if (gen !== genRef.current) return;
      setError(err?.response?.data?.error || 'Could not load the ledger');
    } finally {
      if (gen === genRef.current) setLoading(false);
    }
  }, [restaurantId, params]);

  useEffect(() => { fetchAll(); }, [fetchAll, refreshKey]);

  const onVoid = async (id) => {
    if (!window.confirm('Void this entry? This cannot be undone.')) return;
    try {
      await voidExpense(restaurantId, id, 'voided from ledger');
      fetchAll();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not void the entry');
    }
  };

  const setFilter = (k, v) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Total out" value={summary ? formatINR(summary.total) : '—'} />
        <Tile label="Expenses" value={summary ? formatINR(summary.byType?.expense?.total || 0) : '—'} />
        <Tile label="Withdrawals" value={summary ? formatINR(summary.byType?.withdrawal?.total || 0) : '—'} />
        <Tile label="Entries" value={summary ? String(summary.count || 0) : '—'} />
      </div>

      <Card title="Ledger">
        <div className="mb-3 flex flex-wrap gap-2">
          <input aria-label="From" type="date" value={filters.from} onChange={(e) => setFilter('from', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
          <input aria-label="To" type="date" value={filters.to} onChange={(e) => setFilter('to', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm" />
          <select aria-label="Type" value={filters.type} onChange={(e) => setFilter('type', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm">
            <option value="">All types</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Payment mode" value={filters.paymentMode} onChange={(e) => setFilter('paymentMode', e.target.value)} className="rounded-lg border border-gray-200 px-2 py-1 text-sm">
            <option value="">All modes</option>
            {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>

        {error && <Alert variant="error" className="mb-3">{error}</Alert>}

        {loading && !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">Loading…</p>
        ) : !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">No entries for this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-gray-500">
                  <th className="py-2">Date</th><th>Type</th><th>Category</th><th>Paid to</th><th>By</th><th>Mode</th><th className="text-right">Amount</th><th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id} className="border-t border-gray-100">
                    <td className="py-2">{fmtDate(r.occurredAt)}</td>
                    <td className="capitalize">
                      {r.type}
                      {r.approval?.status === 'pending' && (
                        <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-amber-700">Pending</span>
                      )}
                      {r.approval?.status === 'rejected' && (
                        <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-rose-700">Rejected</span>
                      )}
                    </td>
                    <td>{r.category?.name || '—'}</td>
                    <td>{r.paidTo || '—'}</td>
                    <td>{r.spentBy?.name || '—'}</td>
                    <td className="uppercase">{r.paymentMode}</td>
                    <td className="text-right font-medium">{formatINR(r.amount)}</td>
                    <td className="text-right">
                      {canManage && (
                        <button type="button" onClick={() => onVoid(r._id)} className="text-xs text-rose-600 hover:underline">Void</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Tile({ label, value }) {
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
    </div>
  );
}
