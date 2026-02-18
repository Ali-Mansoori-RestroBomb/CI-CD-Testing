import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import StatCard from '../../components/ui/StatCard.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconChart, IconCurrency, IconShoppingBag } from '../../components/icons/index.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { jsPDF } from 'jspdf';
import 'jspdf-autotable';

function defaultFrom() {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
}
function defaultTo() {
  return new Date().toISOString().slice(0, 10);
}

const SLOT_LABELS = {
  breakfast: 'Breakfast (6–11)',
  lunch: 'Lunch (11–15)',
  dinner: 'Dinner (15–21)',
  late_night: 'Late night (21–6)',
};

export default function AnalyticsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [restaurant, setRestaurant] = useState(null);
  const [from, setFrom] = useState(defaultFrom());
  const [to, setTo] = useState(defaultTo());
  const [overview, setOverview] = useState(null);
  const [dishes, setDishes] = useState([]);
  const [segments, setSegments] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get('/restaurants/me')
      .then((meRes) => {
        setRestaurant(meRes.data);
        if (!hasPlanFeature(meRes.data, 'analytics')) {
          setLoading(false);
          return;
        }
        setLoading(true);
        return Promise.all([
          axios.get(`/restaurants/${restaurantId}/analytics/overview`, { params: { from, to } }),
          axios.get(`/restaurants/${restaurantId}/analytics/dishes`, { params: { from, to, labels: 'true' } }),
          axios.get(`/restaurants/${restaurantId}/analytics/customer-segments`, { params: { from, to } }).catch(() => ({ data: null })),
        ])
          .then(([overviewRes, dishesRes, segmentsRes]) => {
            setOverview(overviewRes.data);
            setDishes(dishesRes.data);
            setSegments(segmentsRes.data);
          })
          .catch((err) => setError(err.response?.status === 403 ? 'Upgrade to Growth to access Analytics.' : 'Failed to load analytics'))
          .finally(() => setLoading(false));
      })
      .catch(() => {
        setError('Failed to load restaurant');
        setLoading(false);
      });
  }, [restaurantId, from, to]);

  const handleExportPdf = () => {
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('Analytics Report', 14, 20);
    doc.setFontSize(10);
    doc.text(`Period: ${from} to ${to}`, 14, 28);
    if (overview) {
      doc.text(`Total revenue: ₹${(overview.totalRevenue ?? 0).toFixed(2)}`, 14, 36);
      doc.text(`Orders: ${overview.orderCount ?? 0}`, 14, 42);
      doc.text(`AOV: ₹${(overview.aov ?? 0).toFixed(2)}`, 14, 48);
    }
    if (dishes.length > 0) {
      doc.text('Top dishes', 14, 58);
      doc.autoTable({
        startY: 62,
        head: [['Dish', 'Qty', 'Revenue', 'Labels']],
        body: dishes.slice(0, 15).map((d) => [
          d.name?.slice(0, 25) ?? '',
          d.quantity ?? 0,
          `₹${(d.revenue ?? 0).toFixed(0)}`,
          (d.labels || []).join(', ') || '—',
        ]),
      });
    }
    doc.save(`analytics-${from}-${to}.pdf`);
  };

  const canAnalytics = restaurant && hasPlanFeature(restaurant, 'analytics');

  if (restaurant && !canAnalytics) {
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Analytics" description="Revenue, order volume, and dish intelligence by date range." />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade to Growth to access Analytics.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade your plan.</p>
        </Card>
      </div>
    );
  }

  const toolbar = (
    <div className="flex flex-wrap items-end gap-4">
      <div>
        <label className="mb-1 block text-sm font-medium text-gray-700">From</label>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium text-gray-700">To</label>
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
        />
      </div>
      {!loading && overview && (
        <button
          type="button"
          onClick={handleExportPdf}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition duration-200"
        >
          Export PDF
        </button>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Analytics"
        description="Revenue, order volume, and dish intelligence by date range."
        actions={toolbar}
      />

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      {loading ? (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
          </div>
          <Skeleton className="mb-6 h-64 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </>
      ) : (
        <>
          {overview && (
            <>
              <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
                <StatCard
                  label="Total revenue"
                  value={`₹${(overview.totalRevenue ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                  icon={<IconCurrency />}
                />
                <StatCard
                  label="Orders"
                  value={String(overview.orderCount ?? 0)}
                  icon={<IconShoppingBag />}
                />
                <StatCard
                  label="AOV"
                  value={`₹${(overview.aov ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                  icon={<IconChart />}
                />
              </div>

              {segments && (
                <Card className="mb-6">
                  <h2 className="mb-4 text-lg font-semibold text-gray-900">Customer segments</h2>
                  <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                    <div>
                      <p className="text-sm text-gray-500">Total customers</p>
                      <p className="text-xl font-semibold text-gray-900">{segments.totalCustomers ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-sm text-gray-500">New (1 order)</p>
                      <p className="text-xl font-semibold text-gray-900">{segments.newCustomers ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-sm text-gray-500">Returning</p>
                      <p className="text-xl font-semibold text-gray-900">{segments.returningCustomers ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-sm text-gray-500">Repeat rate</p>
                      <p className="text-xl font-semibold text-gray-900">{segments.repeatRate != null ? `${(segments.repeatRate * 100).toFixed(0)}%` : '—'}</p>
                    </div>
                  </div>
                  {segments.topCustomers?.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-gray-200 text-gray-600">
                            <th className="pb-2 pr-4">Name</th>
                            <th className="pb-2 pr-4">Orders</th>
                            <th className="pb-2 pr-4">Revenue</th>
                          </tr>
                        </thead>
                        <tbody>
                          {segments.topCustomers.map((c) => (
                            <tr key={c._id} className="border-b border-gray-100">
                              <td className="py-2 pr-4">{c.name || '—'}</td>
                              <td className="py-2 pr-4">{c.orderCount ?? 0}</td>
                              <td className="py-2 pr-4">₹{(c.revenue ?? 0).toFixed(0)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              )}

              <Card className="mb-6">
                <h2 className="mb-4 text-lg font-semibold text-gray-900">Daily revenue</h2>
                {overview.daily?.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-gray-200 text-gray-600">
                          <th className="pb-2 pr-4">Date</th>
                          <th className="pb-2 pr-4">Revenue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.daily.map((row) => (
                          <tr key={row.date} className="border-b border-gray-100">
                            <td className="py-2 pr-4">{row.date}</td>
                            <td className="py-2 pr-4">₹{row.revenue?.toFixed(2) ?? '0.00'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              {overview.orderVolumeByDay?.length > 0 && (
                <Card className="mb-6">
                  <h2 className="mb-4 text-lg font-semibold text-gray-900">Order volume by day</h2>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overview.orderVolumeByDay}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="rgb(79, 70, 229)" name="Orders" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              )}

              {overview.revenueByTimeSlot?.length > 0 && (
                <Card className="mb-6">
                  <h2 className="mb-4 text-lg font-semibold text-gray-900">Revenue by time slot</h2>
                  <ul className="space-y-2">
                    {overview.revenueByTimeSlot.map(({ slot, revenue }) => (
                      <li key={slot} className="flex justify-between text-sm">
                        <span className="text-gray-600">{SLOT_LABELS[slot] ?? slot}</span>
                        <span className="font-medium">₹{(revenue ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}

              {overview.revenueByTable?.length > 0 && (
                <Card className="mb-6">
                  <h2 className="mb-4 text-lg font-semibold text-gray-900">Revenue by table</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-gray-200 text-gray-600">
                          <th className="pb-2 pr-4">Table</th>
                          <th className="pb-2 pr-4">Revenue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overview.revenueByTable.map((row) => (
                          <tr key={row.tableId} className="border-b border-gray-100">
                            <td className="py-2 pr-4">{row.tableNumber}</td>
                            <td className="py-2 pr-4">₹{(row.revenue ?? 0).toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </>
          )}

          <Card>
            <h2 className="mb-4 text-lg font-semibold text-gray-900">Dishes (with intelligence labels)</h2>
            {dishes.length === 0 ? (
              <p className="text-gray-500">No data for this period.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-surface-50 text-gray-600">
                      <th className="px-4 py-3 font-medium">Dish</th>
                      <th className="px-4 py-3 font-medium">Qty</th>
                      <th className="px-4 py-3 font-medium">Revenue</th>
                      <th className="px-4 py-3 font-medium">Labels</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dishes.map((row, i) => (
                      <tr key={i} className={`border-b border-gray-100 transition duration-200 hover:bg-surface-50 ${i % 2 === 1 ? 'bg-surface-50/50' : ''}`}>
                        <td className="px-4 py-3 font-medium text-gray-900">{row.name}</td>
                        <td className="px-4 py-3 text-gray-700">{row.quantity}</td>
                        <td className="px-4 py-3 text-gray-700">₹{(row.revenue ?? 0).toFixed(2)}</td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(row.labels || []).map((label) => (
                              <Badge key={label} variant="neutral">{label}</Badge>
                            ))}
                            {(row.labels || []).length === 0 && <span className="text-gray-400">—</span>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
