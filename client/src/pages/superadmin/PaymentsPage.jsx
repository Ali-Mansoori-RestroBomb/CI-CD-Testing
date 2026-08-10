import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../../api/axiosInstance.js';

const PAGE_SIZE = 50;

const METHOD_LABELS = {
  bank_transfer: 'Bank Transfer',
  upi: 'UPI',
  cash: 'Cash',
  cheque: 'Cheque',
  other: 'Other',
};

function fmtDate(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function RecordPaymentForm({ restaurants, onSubmit, onCancel, saving }) {
  const [form, setForm] = useState({
    restaurantId: '', amount: '', method: 'upi', reference: '',
    periodStart: '', periodEnd: '', receivedDate: new Date().toISOString().slice(0, 10), notes: '',
  });
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" onClick={onCancel}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative w-full max-w-lg rounded-3xl bg-white/95 p-6 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-4 text-lg font-semibold text-gray-900">Record Payment</h2>
        <div className="space-y-3">
          <select value={form.restaurantId} onChange={(e) => set('restaurantId', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
            <option value="">Select restaurant…</option>
            {restaurants.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-3">
            <input type="number" placeholder="Amount (₹)" value={form.amount} onChange={(e) => set('amount', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <select value={form.method} onChange={(e) => set('method', e.target.value)}
              className="rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10">
              {Object.entries(METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          <input type="text" placeholder="Reference (UTR, cheque no.)" value={form.reference} onChange={(e) => set('reference', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">Period Start</label>
              <input type="date" value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)}
                className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">Period End</label>
              <input type="date" value={form.periodEnd} onChange={(e) => set('periodEnd', e.target.value)}
                className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-gray-400">Received Date</label>
            <input type="date" value={form.receivedDate} onChange={(e) => set('receivedDate', e.target.value)}
              className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </div>
          <input type="text" placeholder="Notes (optional)" value={form.notes} onChange={(e) => set('notes', e.target.value)}
            className="w-full rounded-xl bg-black/[0.03] px-4 py-2.5 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onCancel} className="rounded-full bg-black/[0.04] px-5 py-2 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.06]">Cancel</button>
          <button onClick={() => onSubmit(form)} disabled={saving || !form.restaurantId || !form.amount || !form.periodStart || !form.periodEnd}
            className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-50">
            {saving ? 'Saving…' : 'Record Payment'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PaymentsPage() {
  const [data, setData] = useState({ payments: [], total: 0, sumAmount: 0 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [restaurants, setRestaurants] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ method: '', startDate: '', endDate: '' });

  const fetchPayments = useCallback(() => {
    const params = { page, limit: PAGE_SIZE };
    if (filters.method) params.method = filters.method;
    if (filters.startDate) params.startDate = filters.startDate;
    if (filters.endDate) params.endDate = filters.endDate;
    api.get('/superadmin/payments', { params })
      .then(({ data: d }) => setData({ payments: d.items, total: d.total, sumAmount: d.sumAmount }))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [filters, page]);

  // A filter change can strand the user on a page number that no longer has any rows —
  // snap back to page 1 whenever the filter set changes (mirrors RestaurantsPage.jsx).
  const prevFiltersRef = useRef(filters);
  useEffect(() => {
    if (prevFiltersRef.current !== filters) {
      prevFiltersRef.current = filters;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    fetchPayments();
  }, [filters, page, fetchPayments]);

  useEffect(() => {
    // limit: 200 is the pagination contract's max — this dropdown wants "every restaurant",
    // and there is no search/typeahead UI here to narrow it further.
    api.get('/superadmin/restaurants', { params: { limit: 200 } }).then(({ data: r }) => setRestaurants(r.items)).catch(() => {});
  }, []);

  const handleRecord = async (form) => {
    setSaving(true);
    setError('');
    try {
      await api.post('/superadmin/payments', {
        ...form,
        amount: Number(form.amount),
      });
      setShowForm(false);
      fetchPayments();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to record payment');
    } finally { setSaving(false); }
  };

  const handleDelete = async (id) => {
    if (!confirm('Delete this payment record?')) return;
    try {
      await api.delete(`/superadmin/payments/${id}`);
      fetchPayments();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete payment');
    }
  };

  const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const rangeStart = data.total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = data.total === 0 ? 0 : Math.min(page * PAGE_SIZE, data.total);

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Payments</h1>
          <p className="mt-1 text-[15px] text-gray-400">
            {loading ? 'Loading…' : `${data.total} record${data.total !== 1 ? 's' : ''} · ₹${data.sumAmount.toLocaleString('en-IN')} total`}
          </p>
        </div>
        <button onClick={() => setShowForm(true)}
          className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Record Payment
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <select value={filters.method} onChange={(e) => setFilters((p) => ({ ...p, method: e.target.value }))}
          className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition focus:outline-none ${
            filters.method ? 'bg-primary-500/10 text-primary-600' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
          }`}
          style={{ backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
          <option value="">Method</option>
          {Object.entries(METHOD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input type="date" value={filters.startDate} onChange={(e) => setFilters((p) => ({ ...p, startDate: e.target.value }))}
          className="h-8 rounded-full bg-black/[0.04] px-3 text-[13px] text-gray-500 focus:outline-none" />
        <input type="date" value={filters.endDate} onChange={(e) => setFilters((p) => ({ ...p, endDate: e.target.value }))}
          className="h-8 rounded-full bg-black/[0.04] px-3 text-[13px] text-gray-500 focus:outline-none" />
        {(filters.method || filters.startDate || filters.endDate) && (
          <button onClick={() => setFilters({ method: '', startDate: '', endDate: '' })}
            className="flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-600">
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            Clear
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between rounded-2xl bg-red-500/10 px-4 py-3">
          <p className="text-[13px] font-medium text-red-600">{error}</p>
          <button onClick={() => setError('')} className="text-red-400 hover:text-red-600">
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>
      )}

      {/* Table */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : data.payments.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">No payments recorded</p>
          <p className="mt-1 text-[13px] text-gray-300">Click "Record Payment" to add one</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-black/[0.02]">
                  {['Restaurant', 'Amount', 'Method', 'Reference', 'Period', 'Received', 'Recorded By', 'Invoice', ''].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p._id} className="transition-colors hover:bg-black/[0.015]">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900">{p.restaurantId?.name || '—'}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-gray-900">₹{p.amount.toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3"><span className="rounded-full bg-black/[0.04] px-2.5 py-0.5 text-[11px] font-medium text-gray-600">{METHOD_LABELS[p.method] || p.method}</span></td>
                    <td className="px-4 py-3 text-[13px] text-gray-500">{p.reference || '—'}</td>
                    <td className="px-4 py-3 text-[12px] text-gray-500">{fmtDate(p.periodStart)} — {fmtDate(p.periodEnd)}</td>
                    <td className="px-4 py-3 text-[12px] text-gray-500">{fmtDate(p.receivedDate)}</td>
                    <td className="px-4 py-3 text-[13px] text-gray-500">{p.recordedByName}</td>
                    <td className="px-4 py-3">
                      {p.invoiceUrl ? (
                        <a href={p.invoiceUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-medium text-blue-600 hover:underline">{p.invoiceNumber || 'View'}</a>
                      ) : <span className="text-[12px] text-gray-300">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      <button onClick={() => handleDelete(p._id)}
                        className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-400 transition hover:bg-red-500/10 hover:text-red-600">
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {!loading && data.total > 0 && (
        <div className="flex items-center justify-between px-1">
          <p className="text-[13px] text-gray-400">
            Showing {rangeStart}–{rangeEnd} of {data.total}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="flex h-8 items-center rounded-full bg-black/[0.04] px-3.5 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-black/[0.04]"
            >
              Prev
            </button>
            <span className="text-[13px] text-gray-400">
              Page {page} of {lastPage}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
              disabled={page >= lastPage}
              className="flex h-8 items-center rounded-full bg-black/[0.04] px-3.5 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-black/[0.04]"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {showForm && (
        <RecordPaymentForm
          restaurants={restaurants}
          onSubmit={handleRecord}
          onCancel={() => setShowForm(false)}
          saving={saving}
        />
      )}
    </div>
  );
}
