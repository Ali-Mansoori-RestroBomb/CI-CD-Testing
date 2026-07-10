import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import StatCard from '../../components/ui/StatCard.jsx';

// Same day/period presets + look as the other reports (Sales/P&L) — the server
// resolves them into the business-day window via resolveWindow.
const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'last_7', label: 'Last 7d' },
  { key: 'last_30', label: 'Last 30d' },
  { key: 'this_month', label: 'This month' },
];
const datePill = (on) =>
  `rounded-full px-3.5 py-1.5 text-sm font-medium transition ${on ? 'bg-gray-900 text-white' : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50'}`;
function CalendarIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

export default function ShiftReportsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;

  if (restaurant && !hasPlanFeature(restaurant, 'shiftReports')) {
    return (
      <div>
        <PageHeader title="Shift Reports (Z-Report)" subtitle="Daily Z-report history and cash variance" />
        <Alert variant="info">Shift Reports are available on Growth plans and above. Please upgrade to access this feature.</Alert>
      </div>
    );
  }
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [preset, setPreset] = useState('last_30');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [customOpen, setCustomOpen] = useState(false);
  const usingCustom = customOpen && custom.from && custom.to;

  const fetchReports = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    const params = usingCustom ? { from: custom.from, to: custom.to } : { preset };
    axios.get(`/restaurants/${restaurantId}/shifts`, { params })
      .then(({ data }) => setReports(data.reports || []))
      .catch(() => setError('Failed to load shift reports'))
      .finally(() => setLoading(false));
  }, [restaurantId, preset, usingCustom, custom.from, custom.to]);

  useEffect(() => { fetchReports(); }, [fetchReports]);

  const pickPreset = (key) => { setCustomOpen(false); setCustom({ from: '', to: '' }); setPreset(key); };

  const viewDetail = (id) => {
    setDetailId(id);
    axios.get(`/restaurants/${restaurantId}/shifts/${id}`)
      .then(({ data }) => setDetail(data))
      .catch(() => setError('Failed to load details'));
  };

  return (
    <div>
      <PageHeader title="Shift Reports (Z-Report)" subtitle="Daily Z-report history and cash variance" />
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

      {/* Period toolbar — same day/preset format as the Sales & P&L reports */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.key} type="button" className={datePill(!customOpen && preset === p.key)} onClick={() => pickPreset(p.key)}>
            {p.label}
          </button>
        ))}
        <button type="button" onClick={() => setCustomOpen((v) => !v)} className={`inline-flex items-center gap-1.5 ${datePill(customOpen)}`}>
          <CalendarIcon /> Custom
        </button>
        {customOpen && (
          <div className="flex items-center gap-2">
            <input type="date" value={custom.from} max={custom.to || undefined}
              onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
              className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm text-gray-700 outline-none focus:ring-2 focus:ring-blue-400" />
            <span className="text-gray-400">to</span>
            <input type="date" value={custom.to} min={custom.from || undefined}
              onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
              className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm text-gray-700 outline-none focus:ring-2 focus:ring-blue-400" />
          </div>
        )}
      </div>

      {detail && (
        <Card title={`Shift Report — ${new Date(detail.closedAt).toLocaleString('en-IN')}`} className="mb-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-4">
            <StatCard label="Total Orders" value={detail.totalOrders} />
            <StatCard label="Revenue" value={`₹${(detail.totalRevenue || 0).toLocaleString()}`} />
            <StatCard label="Cancelled" value={detail.cancelledOrders} />
            <StatCard label="Cancelled Amount" value={`₹${(detail.cancelledAmount || 0).toLocaleString()}`} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash Expected</p>
              <p className="text-lg font-semibold">₹{(detail.paymentSummary?.cash?.expected || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash Actual</p>
              <p className="text-lg font-semibold">₹{(detail.paymentSummary?.cash?.actual || 0).toLocaleString()}</p>
            </div>
            <div className={`rounded-lg border p-3 ${(detail.paymentSummary?.cash?.variance || 0) < 0 ? 'border-red-200 bg-red-50' : ''}`}>
              <p className="text-xs text-gray-500">Cash Variance</p>
              <p className={`text-lg font-semibold ${(detail.paymentSummary?.cash?.variance || 0) < 0 ? 'text-red-600' : 'text-green-600'}`}>
                ₹{(detail.paymentSummary?.cash?.variance || 0).toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Card / UPI / Online</p>
              <p className="text-lg font-semibold">
                ₹{(detail.paymentSummary?.card?.total || 0).toLocaleString()} / ₹{(detail.paymentSummary?.upi?.total || 0).toLocaleString()} / ₹{(detail.paymentSummary?.online?.total || 0).toLocaleString()}
              </p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Opening float</p>
              <p className="text-base font-semibold">₹{(detail.openingFloat || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash expenses</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.expenses || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash withdrawals</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.withdrawals || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash deposits</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.payIns || 0).toLocaleString()}</p>
            </div>
          </div>
          {detail.notes && <p className="mt-3 text-sm text-gray-500">Notes: {detail.notes}</p>}
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => { setDetailId(null); setDetail(null); }}>Close</Button>
          </div>
        </Card>
      )}

      {loading ? (
        <Card><Skeleton className="h-40" /></Card>
      ) : (
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">Date</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Closed By</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Orders</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Revenue</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Cash Variance</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
            </tr></thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r._id} className="border-b border-gray-100 hover:bg-gray-50/50">
                  <td className="px-4 py-3 text-gray-700">{new Date(r.closedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td className="px-4 py-3 text-gray-600">{r.closedByName || '—'}</td>
                  <td className="px-4 py-3">{r.totalOrders}</td>
                  <td className="px-4 py-3 font-medium">₹{(r.totalRevenue || 0).toLocaleString()}</td>
                  <td className={`px-4 py-3 font-medium ${(r.paymentSummary?.cash?.variance || 0) < 0 ? 'text-red-600' : ''}`}>
                    ₹{(r.paymentSummary?.cash?.variance || 0).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <Button variant="secondary" size="sm" onClick={() => viewDetail(r._id)}>View</Button>
                  </td>
                </tr>
              ))}
              {reports.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No day-close reports for this period. Days are closed from the Cash Register.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      )}
    </div>
  );
}
