import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import CustomerDetailDrawer from './CustomerDetailDrawer.jsx';

const PAGE_SIZE = 25;

const SEGMENT_STYLES = {
  new: { bg: 'bg-blue-500/10 text-blue-600', label: 'New' },
  regular: { bg: 'bg-emerald-500/10 text-emerald-600', label: 'Regular' },
  vip: { bg: 'bg-amber-500/10 text-amber-700', label: 'VIP' },
  churned: { bg: 'bg-red-500/10 text-red-600', label: 'Churned' },
};

export default function CustomersPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const showLoyalty = hasPlanFeature(restaurant, 'loyaltyProgram');

  const [customers, setCustomers] = useState([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState('');
  const [sort, setSort] = useState('lastSeenAt');
  const [selectedId, setSelectedId] = useState(null);

  const fetchCustomers = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    const params = { page, limit: PAGE_SIZE, sort, order: 'desc' };
    if (search) params.search = search;
    if (segment) params.segment = segment;

    axios.get(`/restaurants/${restaurantId}/customers`, { params })
      .then(({ data }) => {
        setCustomers(data.customers || []);
        setTotal(data.total || 0);
        setSummary(data.summary || null);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId, page, search, segment, sort]);

  useEffect(() => { fetchCustomers(); }, [fetchCustomers]);
  useEffect(() => { setPage(1); }, [search, segment, sort]);

  const handleExport = () => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/customers/export`, { responseType: 'blob' })
      .then(({ data }) => {
        const url = URL.createObjectURL(data);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'customers.csv';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => {});
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="min-h-screen px-4 py-6 sm:px-8 sm:py-8 lg:px-12 lg:py-10">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-gray-900 sm:text-[28px]">Customers</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${total} customer${total !== 1 ? 's' : ''}`}</p>
        </div>
        <button onClick={handleExport}
          className="min-h-[40px] shrink-0 rounded-full bg-gray-900 px-5 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Export CSV
        </button>
      </div>

      {/* Summary */}
      {summary && (
        <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: 'Total Customers', value: summary.total },
            { label: 'New This Month', value: summary.newThisMonth },
            { label: 'VIP', value: summary.vip },
            { label: 'Churned', value: summary.churned },
          ].map((m) => (
            <div key={m.label} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{m.label}</p>
              <p className="mt-1 text-xl font-semibold text-gray-900">{m.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="mt-4 flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="relative w-full sm:w-auto">
          <input type="text" placeholder="Search by name or phone…" value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search customers"
            className="h-11 w-full rounded-full bg-black/[0.04] pl-9 pr-3 text-[13px] text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10 sm:h-9 sm:w-64" />
          <svg className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
          </svg>
        </div>
        {['', 'new', 'regular', 'vip', 'churned'].map((seg) => (
          <button key={seg || 'all'} onClick={() => setSegment(seg)}
            className={`h-10 rounded-full px-3.5 text-[13px] font-medium transition sm:h-9 sm:px-3 ${
              segment === seg ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
            }`}>
            {seg ? SEGMENT_STYLES[seg]?.label : 'All'}
          </button>
        ))}
        <select value={sort} onChange={(e) => setSort(e.target.value)}
          aria-label="Sort customers by"
          className="h-10 rounded-full bg-black/[0.04] px-3 pr-7 text-[13px] font-medium text-gray-500 focus:outline-none sm:h-9"
          style={{ appearance: 'none', backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
          <option value="lastSeenAt">Last visit</option>
          <option value="orderCount">Orders</option>
          <option value="totalSpend">Spend</option>
          <option value="name">Name</option>
        </select>
      </div>

      {/* Table */}
      <div className="mt-6">
        {loading ? (
          <div className="space-y-4">{[1, 2, 3, 4].map((i) => <SkeletonCard key={i} />)}</div>
        ) : customers.length === 0 ? (
          <EmptyState title="No customers yet" description="Customers will appear here after they place their first order." />
        ) : (
          <>
          {/* Mobile: one card per customer. The desktop table is eight columns
              wide; on a phone that meant scrolling sideways to find out whether
              the row you were reading was the one you tapped. Same rows, same
              tap-to-open — only the shape changes. */}
          <ul data-testid="customer-cards" className="space-y-2 md:hidden">
            {customers.map((c) => (
              <li key={c._id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(c._id)}
                  className="w-full rounded-2xl bg-white p-3.5 text-left shadow-sm transition active:bg-gray-50"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[15px] font-semibold text-gray-900">{c.name || 'No name'}</p>
                      <p className="mt-0.5 truncate text-[13px] text-gray-400">{c.phone || '—'}</p>
                    </div>
                    {c.segment && (
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${SEGMENT_STYLES[c.segment]?.bg || 'bg-gray-100 text-gray-500'}`}>
                        {SEGMENT_STYLES[c.segment]?.label || c.segment}
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                    <span className="text-gray-500">
                      <span className="font-semibold tabular-nums text-gray-900">{c.orderCount}</span> order{c.orderCount === 1 ? '' : 's'}
                    </span>
                    <span className="font-semibold tabular-nums text-gray-900">
                      ₹{(c.totalSpend || 0).toLocaleString('en-IN')}
                    </span>
                    {showLoyalty && c.loyaltyPoints ? (
                      <span className="font-mono font-semibold tabular-nums text-amber-700">
                        {c.loyaltyPoints.toLocaleString('en-IN')} pts
                      </span>
                    ) : null}
                    <span className="text-gray-400">
                      {c.lastSeenAt
                        ? new Date(c.lastSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
                        : 'Never'}
                    </span>
                  </div>
                  {(c.tags || []).length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {(c.tags || []).slice(0, 3).map((tag) => (
                        <span key={tag} className="rounded-full bg-gray-900/5 px-2 py-0.5 text-[10px] font-medium text-gray-600">{tag}</span>
                      ))}
                      {(c.tags || []).length > 3 && (
                        <span className="text-[10px] text-gray-400">+{c.tags.length - 3}</span>
                      )}
                    </div>
                  )}
                </button>
              </li>
            ))}
          </ul>

          <div className="hidden overflow-x-auto rounded-2xl bg-white shadow-sm md:block">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Name</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Phone</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Orders</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Total Spend</th>
                  {showLoyalty && <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400" scope="col">Points</th>}
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Last Visit</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Segment</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Tags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {customers.map((c) => (
                  <tr key={c._id} onClick={() => setSelectedId(c._id)}
                    className="cursor-pointer transition hover:bg-gray-50/50">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900">{c.name || '—'}</td>
                    <td className="px-4 py-3 text-sm text-gray-500">{c.phone}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-gray-900">{c.orderCount}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-gray-900">₹{(c.totalSpend || 0).toLocaleString('en-IN')}</td>
                    {showLoyalty && (
                      <td className="px-4 py-3">
                        {c.loyaltyPoints ? (
                          <span className="inline-flex items-center gap-1 font-mono text-sm font-semibold text-amber-700">
                            {/* coin icon */}
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                              <circle cx="12" cy="12" r="9" />
                              <path d="M12 7v10M9.5 9.5C9.5 8.5 10.3 8 12 8s2.5.7 2.5 1.5c0 1.6-5 1.6-5 3.5S10.5 15 12 15s2.5-.6 2.5-1.5" />
                            </svg>
                            {c.loyaltyPoints.toLocaleString('en-IN')}
                          </span>
                        ) : (
                          <span className="text-sm text-gray-300">—</span>
                        )}
                      </td>
                    )}
                    <td className="px-4 py-3 text-[12px] text-gray-400">
                      {c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      {c.segment && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${SEGMENT_STYLES[c.segment]?.bg || 'bg-gray-100 text-gray-500'}`}>
                          {SEGMENT_STYLES[c.segment]?.label || c.segment}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {(c.tags || []).slice(0, 3).map((tag) => (
                          <span key={tag} className="rounded-full bg-gray-900/5 px-2 py-0.5 text-[10px] font-medium text-gray-600">{tag}</span>
                        ))}
                        {(c.tags || []).length > 3 && (
                          <span className="text-[10px] text-gray-400">+{c.tags.length - 3}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13px] text-gray-400">
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}
              className="min-h-[40px] rounded-lg bg-black/[0.04] px-3 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40">
              ← Prev
            </button>
            {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
              const pageNum = totalPages <= 5 ? i + 1 : Math.max(1, Math.min(page - 2, totalPages - 4)) + i;
              return (
                <button key={pageNum} onClick={() => setPage(pageNum)}
                  aria-current={page === pageNum ? 'page' : undefined}
                  className={`min-h-[40px] min-w-[40px] rounded-lg px-3 text-[12px] font-medium transition ${
                    page === pageNum ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
                  }`}>
                  {pageNum}
                </button>
              );
            })}
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
              className="min-h-[40px] rounded-lg bg-black/[0.04] px-3 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40">
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Customer detail drawer */}
      {selectedId && (
        <CustomerDetailDrawer
          customerId={selectedId}
          restaurantId={restaurantId}
          onClose={() => { setSelectedId(null); fetchCustomers(); }}
        />
      )}
    </div>
  );
}
