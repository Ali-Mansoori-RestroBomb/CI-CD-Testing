import { useState, useEffect, useCallback, useRef } from 'react';
import { listExpenses, expensesSummary, voidExpense, editExpense } from '../../../api/expenses.js';
import Card from '../../../components/ui/Card.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';

const TYPES = ['expense', 'withdrawal', 'deposit'];
const MODES = ['cash', 'upi', 'card', 'bank', 'credit'];
const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); } catch { return ''; } };

const CREDIT_PILLS = { unpaid: ['Unpaid', 'bg-red-50 text-red-700 border-red-200'], part_paid: ['Part paid', 'bg-amber-50 text-amber-700 border-amber-200'], paid: ['Paid', 'bg-green-50 text-green-700 border-green-200'] };
/** Credit bill status pill, or null for a non-credit row. */
export function creditPill(e) {
  if (e?.paymentMode !== 'credit' || (e?.type !== undefined && e.type !== 'expense')) return null;
  const [label, cls] = CREDIT_PILLS[e.credit?.status || 'unpaid'];
  return { label, cls };
}

export default function ExpenseLedger({ restaurantId, refreshKey, canManage = false }) {
  // Credit-status pills belong to supplier credit; a flag-off outlet sees exactly
  // the old ledger (its credit rows have no `credit` subdoc to describe anyway).
  const creditOn = useRestaurant()?.flags?.supplierCredit === true;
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

  const [editing, setEditing] = useState(null); // the row being edited, or null
  const onSaveEdit = async (id, body) => {
    await editExpense(restaurantId, id, body);
    setEditing(null);
    fetchAll();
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
                    <td className="uppercase">
                      {r.paymentMode}
                      {creditOn && (() => { const p = creditPill(r); return p ? <span className={`ml-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${p.cls}`}>{p.label}</span> : null; })()}
                    </td>
                    <td className="text-right font-medium">{formatINR(r.amount)}</td>
                    <td className="text-right">
                      {canManage && (
                        <span className="inline-flex items-center gap-2 whitespace-nowrap">
                          <button type="button" onClick={() => setEditing(r)} className="text-xs text-blue-600 hover:underline">Edit</button>
                          <button type="button" onClick={() => onVoid(r._id)} className="text-xs text-rose-600 hover:underline">Void</button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <EditEntrySheet
          entry={editing}
          onClose={() => setEditing(null)}
          onSave={onSaveEdit}
        />
      )}
    </div>
  );
}

/** Fix a mistaken entry in place (wrong date/amount/mode) instead of void + re-enter. */
function EditEntrySheet({ entry, onClose, onSave }) {
  // Amount is derived for stock purchases / PO payments — locked there (server enforces too).
  const amountLocked = (Array.isArray(entry.inventoryItems) && entry.inventoryItems.length > 0) || !!entry.poId;
  const toLocalDate = (d) => { try { const x = new Date(d); return Number.isNaN(x.getTime()) ? '' : `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; } catch { return ''; } };
  const [form, setForm] = useState({
    amount: String(entry.amount ?? ''),
    date: toLocalDate(entry.occurredAt),
    paymentMode: entry.paymentMode || 'cash',
    paidTo: entry.paidTo || '',
    notes: entry.notes || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    const body = {};
    if (!amountLocked && Number(form.amount) !== Number(entry.amount)) body.amount = Number(form.amount);
    if (form.date && form.date !== toLocalDate(entry.occurredAt)) {
      // Keep the original time of day; only the calendar date was wrong.
      const orig = new Date(entry.occurredAt);
      const [y, m, d] = form.date.split('-').map(Number);
      const merged = new Date(orig);
      merged.setFullYear(y, m - 1, d);
      body.occurredAt = merged.toISOString();
    }
    if (form.paymentMode !== entry.paymentMode) body.paymentMode = form.paymentMode;
    if (form.paidTo !== (entry.paidTo || '')) body.paidTo = form.paidTo;
    if (form.notes !== (entry.notes || '')) body.notes = form.notes;
    if (!Object.keys(body).length) { onClose(); return; }
    setSaving(true);
    setError('');
    try {
      await onSave(entry._id, body);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the changes');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl"
      >
        <h3 className="text-base font-semibold text-gray-900">Edit entry</h3>
        <p className="mt-0.5 text-xs text-gray-500">Every change is kept in the entry's history.</p>

        {error && <Alert variant="error" className="mt-3">{error}</Alert>}

        <div className="mt-4 space-y-3">
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500">Amount (₹)</span>
            <input
              type="number" min="0.01" step="0.01" value={form.amount} disabled={amountLocked}
              onChange={(e) => set('amount', e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm disabled:bg-gray-50 disabled:text-gray-400"
            />
            {amountLocked && (
              <span className="mt-1 block text-[11px] text-gray-400">
                Amount comes from the stock lines / purchase order — void and re-enter to change it.
              </span>
            )}
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500">Date</span>
            <input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500">Payment mode</span>
            <select value={form.paymentMode} onChange={(e) => set('paymentMode', e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
              {MODES.map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500">Paid to</span>
            <input type="text" value={form.paidTo} onChange={(e) => set('paidTo', e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          </label>
          <label className="block">
            <span className="text-xs font-medium uppercase tracking-wide text-gray-500">Note</span>
            <input type="text" value={form.notes} onChange={(e) => set('notes', e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
          </label>
        </div>

        <div className="mt-5 flex gap-2">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600">Cancel</button>
          <button type="submit" disabled={saving} className="flex-1 rounded-xl bg-gray-900 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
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
