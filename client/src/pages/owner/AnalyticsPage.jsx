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
import { getLabels } from '../../utils/labels.js';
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

function getSlotLabels(labels) {
  return {
    breakfast: labels.breakfast,
    lunch: labels.lunch,
    dinner: labels.dinner,
    late_night: labels.lateNight,
  };
}

export default function AnalyticsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [restaurant, setRestaurant] = useState(null);
  const [from, setFrom] = useState(defaultFrom());
  const [to, setTo] = useState(defaultTo());
  const [overview, setOverview] = useState(null);
  const [dishes, setDishes] = useState([]);
  const [segments, setSegments] = useState(null);
  const [sizeBreakdown, setSizeBreakdown] = useState([]);
  const [upsellStats, setUpsellStats] = useState(null);
  const [profitability, setProfitability] = useState([]);
  const [menuMatrix, setMenuMatrix] = useState(null);
  const [purchaseSuggestions, setPurchaseSuggestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const labels = getLabels(restaurant?.segment);
  const slotLabels = getSlotLabels(labels);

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
        const isCafe = meRes.data?.segment === 'cafe';
        return Promise.all([
          axios.get(`/restaurants/${restaurantId}/analytics/overview`, { params: { from, to } }),
          axios.get(`/restaurants/${restaurantId}/analytics/dishes`, { params: { from, to, labels: 'true' } }),
          axios.get(`/restaurants/${restaurantId}/analytics/customer-segments`, { params: { from, to } }).catch(() => ({ data: null })),
          isCafe ? axios.get(`/restaurants/${restaurantId}/analytics/size-breakdown`, { params: { from, to } }).catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
          axios.get(`/restaurants/${restaurantId}/analytics/upsell`, { params: { from, to } }).catch(() => ({ data: null })),
          axios.get(`/restaurants/${restaurantId}/analytics/profitability`, { params: { from, to } }).catch(() => ({ data: [] })),
          axios.get(`/restaurants/${restaurantId}/analytics/menu-matrix`, { params: { from, to } }).catch(() => ({ data: null })),
          axios.get(`/restaurants/${restaurantId}/analytics/purchase-suggestions`).catch(() => ({ data: [] })),
        ])
          .then(([overviewRes, dishesRes, segmentsRes, sizeRes, upsellRes, profitRes, matrixRes, suggestRes]) => {
            setOverview(overviewRes.data);
            setDishes(dishesRes.data);
            setSegments(segmentsRes.data);
            setSizeBreakdown(sizeRes?.data ?? []);
            setUpsellStats(upsellRes?.data ?? null);
            setProfitability(profitRes?.data ?? []);
            setMenuMatrix(matrixRes?.data ?? null);
            setPurchaseSuggestions(suggestRes?.data ?? []);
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
      doc.text(`${labels.aov}: ₹${(overview.aov ?? 0).toFixed(2)}`, 14, 48);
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
                  label={labels.aov}
                  value={`₹${(overview.aov ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`}
                  icon={<IconChart />}
                />
              </div>

              {restaurant?.segment === 'cafe' && sizeBreakdown.length > 0 && (
                <Card className="mb-6">
                  <h2 className="mb-4 text-lg font-semibold text-gray-900">Size breakdown</h2>
                  <p className="mb-4 text-sm text-gray-500">Which variant sells most per item (last 30 days).</p>
                  <div className="space-y-3">
                    {sizeBreakdown.slice(0, 20).map((row, idx) => (
                      <div key={idx} className="rounded-lg border border-gray-100 bg-gray-50/50 px-4 py-3">
                        <p className="font-medium text-gray-900">{row.name}</p>
                        <p className="mt-1 text-sm text-gray-600">
                          {row.variants?.map((v) => `${v.label} ${v.pct}%`).join(' / ') || '—'}
                        </p>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {upsellStats && (
                <Card className="mb-6">
                  <h2 className="mb-4 text-lg font-semibold text-gray-900">Upsell performance</h2>
                  <p className="mb-4 text-sm text-gray-500">Suggestions shown, accepted, and revenue from add-ons.</p>
                  <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                    <div>
                      <p className="text-sm text-gray-500">Shown</p>
                      <p className="text-xl font-semibold text-gray-900">{upsellStats.shown ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-sm text-gray-500">Accepted</p>
                      <p className="text-xl font-semibold text-gray-900">{upsellStats.accepted ?? 0}</p>
                    </div>
                    <div>
                      <p className="text-sm text-gray-500">Acceptance rate</p>
                      <p className="text-xl font-semibold text-gray-900">{upsellStats.acceptanceRate != null ? `${upsellStats.acceptanceRate}%` : '—'}</p>
                    </div>
                    <div>
                      <p className="text-sm text-gray-500">Upsell revenue</p>
                      <p className="text-xl font-semibold text-gray-900">₹{(upsellStats.upsellRevenue ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
                    </div>
                  </div>
                  {(upsellStats.aovLift != null && upsellStats.aovLift !== 0) && (
                    <p className="mb-4 text-sm text-gray-600">
                      {labels.aov} lift (orders with upsell vs without): <strong>{upsellStats.aovLift > 0 ? '+' : ''}{upsellStats.aovLift}%</strong>
                    </p>
                  )}
                  {upsellStats.topPairings?.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-gray-200 text-gray-600">
                            <th className="pb-2 pr-4">When added</th>
                            <th className="pb-2 pr-4">Suggested</th>
                            <th className="pb-2 pr-4">Accepted</th>
                          </tr>
                        </thead>
                        <tbody>
                          {upsellStats.topPairings.map((row, i) => (
                            <tr key={i} className="border-b border-gray-100">
                              <td className="py-2 pr-4">{row.triggerItemName || '—'}</td>
                              <td className="py-2 pr-4">{row.suggestedItemName || '—'}</td>
                              <td className="py-2 pr-4">{row.count ?? 0}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              )}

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
                        <span className="text-gray-600">{slotLabels[slot] ?? slot}</span>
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

          {profitability.length > 0 && (
            <Card>
              <h2 className="mb-4 text-lg font-semibold text-gray-900">Per-Dish Profitability</h2>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-surface-50 text-gray-600">
                      <th className="px-4 py-3 font-medium">Dish</th>
                      <th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 font-medium">Qty Sold</th>
                      <th className="px-4 py-3 font-medium">Revenue</th>
                      <th className="px-4 py-3 font-medium">Cost</th>
                      <th className="px-4 py-3 font-medium">Profit</th>
                      <th className="px-4 py-3 font-medium">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profitability.slice(0, 30).map((row, i) => (
                      <tr key={i} className={`border-b border-gray-100 transition hover:bg-surface-50 ${i % 2 === 1 ? 'bg-surface-50/50' : ''}`}>
                        <td className="px-4 py-3 font-medium text-gray-900">{row.name}</td>
                        <td className="px-4 py-3 text-gray-600">{row.category || '—'}</td>
                        <td className="px-4 py-3 text-gray-700">{row.totalQty}</td>
                        <td className="px-4 py-3 text-gray-700">₹{(row.totalRevenue ?? 0).toFixed(0)}</td>
                        <td className="px-4 py-3 text-gray-700">₹{(row.totalCost ?? 0).toFixed(0)}</td>
                        <td className={`px-4 py-3 font-semibold ${row.profit < 0 ? 'text-red-600' : 'text-green-700'}`}>₹{(row.profit ?? 0).toFixed(0)}</td>
                        <td className="px-4 py-3">
                          <Badge variant={row.marginPct >= 60 ? 'success' : row.marginPct >= 30 ? 'warning' : 'danger'}>{row.marginPct}%</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          {menuMatrix && menuMatrix.matrix?.length > 0 && (
            <Card>
              <h2 className="mb-2 text-lg font-semibold text-gray-900">Menu Engineering Matrix</h2>
              <p className="mb-4 text-sm text-gray-500">
                Avg Popularity: {menuMatrix.avgPopularity} | Avg Contribution: ₹{menuMatrix.avgContribution}
              </p>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {['Star', 'Plow Horse', 'Puzzle', 'Dog'].map((q) => {
                  const items = menuMatrix.matrix.filter((m) => m.quadrant === q);
                  const colors = { Star: 'border-green-300 bg-green-50', 'Plow Horse': 'border-blue-300 bg-blue-50', Puzzle: 'border-amber-300 bg-amber-50', Dog: 'border-red-300 bg-red-50' };
                  const descriptions = { Star: 'High popularity, high profit', 'Plow Horse': 'High popularity, low profit', Puzzle: 'Low popularity, high profit', Dog: 'Low popularity, low profit' };
                  return (
                    <div key={q} className={`rounded-lg border p-4 ${colors[q]}`}>
                      <h3 className="mb-1 text-sm font-bold text-gray-900">{q} ({items.length})</h3>
                      <p className="mb-2 text-xs text-gray-500">{descriptions[q]}</p>
                      {items.length === 0 ? (
                        <p className="text-xs text-gray-400">None</p>
                      ) : (
                        <ul className="space-y-1 text-sm">
                          {items.slice(0, 8).map((item, i) => (
                            <li key={i} className="flex items-center justify-between">
                              <span className="truncate text-gray-800">{item.name}</span>
                              <span className="ml-2 shrink-0 text-xs text-gray-500">₹{item.contribution.toFixed(0)}</span>
                            </li>
                          ))}
                          {items.length > 8 && <li className="text-xs text-gray-400">+{items.length - 8} more</li>}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {purchaseSuggestions.length > 0 && (
            <Card>
              <h2 className="mb-4 text-lg font-semibold text-gray-900">Smart Purchase Suggestions</h2>
              <p className="mb-3 text-sm text-gray-500">Based on 30-day usage patterns and current stock levels</p>
              <div className="overflow-x-auto rounded-lg border border-gray-200">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-surface-50 text-gray-600">
                      <th className="px-4 py-3 font-medium">Ingredient</th>
                      <th className="px-4 py-3 font-medium">Current Stock</th>
                      <th className="px-4 py-3 font-medium">Daily Usage</th>
                      <th className="px-4 py-3 font-medium">Days Left</th>
                      <th className="px-4 py-3 font-medium">Suggested Order</th>
                      <th className="px-4 py-3 font-medium">Est. Cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseSuggestions.map((row, i) => (
                      <tr key={i} className={`border-b border-gray-100 transition hover:bg-surface-50 ${i % 2 === 1 ? 'bg-surface-50/50' : ''}`}>
                        <td className="px-4 py-3 font-medium text-gray-900">{row.name}</td>
                        <td className="px-4 py-3 text-gray-700">{row.currentStock} {row.unit}</td>
                        <td className="px-4 py-3 text-gray-700">{row.dailyUsageRate} {row.unit}/day</td>
                        <td className="px-4 py-3">
                          <Badge variant={row.daysOfStockLeft != null && row.daysOfStockLeft <= 3 ? 'danger' : row.daysOfStockLeft != null && row.daysOfStockLeft <= 7 ? 'warning' : 'neutral'}>
                            {row.daysOfStockLeft != null ? `${row.daysOfStockLeft} days` : 'N/A'}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 font-semibold text-primary-700">{row.suggestedOrderQty} {row.unit}</td>
                        <td className="px-4 py-3 text-gray-700">₹{(row.estimatedCost ?? 0).toFixed(0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
