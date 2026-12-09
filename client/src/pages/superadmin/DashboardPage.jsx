// client/src/pages/superadmin/DashboardPage.jsx
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import StatCard from '../../components/superadmin/StatCard.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';

const SEGMENT_COLORS = {
  cafe: '#f97316',
  qsr: '#3b82f6',
  cloud_kitchen: '#8b5cf6',
  restro: '#10b981',
  restro_hotel: '#06b6d4',
  bar_restro: '#ec4899',
  bar_restro_hotel: '#f43f5e',
  other: '#6b7280',
};

const SEGMENT_LABELS = {
  cafe: 'Cafe',
  qsr: 'QSR',
  cloud_kitchen: 'Cloud Kitchen',
  restro: 'Restaurant',
  restro_hotel: 'Restro + Hotel',
  bar_restro: 'Bar + Restro',
  bar_restro_hotel: 'Bar + Restro + Hotel',
  other: 'Other',
};

const ATTENTION_LABELS = {
  overdue: 'Overdue payment',
  inactive: 'No orders (7d)',
  escalated_complaint: 'Escalated complaint',
  low_health: 'Low health score',
};

function TimeSince({ date }) {
  if (!date) return <span className="text-gray-300">—</span>;
  const d = new Date(date);
  const now = new Date();
  const diffMin = Math.floor((now - d) / 60000);
  if (diffMin < 1) return <span>Just now</span>;
  if (diffMin < 60) return <span>{diffMin}m ago</span>;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return <span>{diffHrs}h ago</span>;
  return <span>{d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>;
}

export default function DashboardPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const role = useAuthStore((s) => s.user?.role);

  useEffect(() => {
    api.get('/superadmin/dashboard')
      .then((r) => setData(r.data))
      .catch(() => setError('Failed to load dashboard'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
      </div>
    );
  }

  if (error) return <Alert variant="error" className="m-8">{error}</Alert>;
  if (!data) return null;

  const orderDelta = data.ordersYesterday > 0
    ? Math.round(((data.ordersToday - data.ordersYesterday) / data.ordersYesterday) * 100)
    : null;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">Command Center</h1>
        <p className="mt-0.5 text-sm text-gray-400">
          Platform overview — {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}
        </p>
      </div>

      {/* Row 1: Key Metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Restaurants"
          value={data.totalRestaurants}
          subtext={data.newThisMonth > 0 ? `+${data.newThisMonth} this month` : null}
        />
        {role === 'root' && (
          <StatCard
            label="MRR"
            value={`₹${(data.mrr || 0).toLocaleString('en-IN')}`}
            subtext={data.pendingPayments > 0 ? `${data.pendingPayments} pending` : 'All current'}
            accent={data.pendingPayments > 0 ? 'text-amber-600' : 'text-gray-900'}
          />
        )}
        {(role === 'root' || role === 'support') && (
          <StatCard
            label="Orders Today"
            value={data.ordersToday ?? 0}
            subtext={orderDelta != null ? `${orderDelta >= 0 ? '+' : ''}${orderDelta}% vs yesterday` : null}
          />
        )}
        {(role === 'root' || role === 'sales') && (
          <StatCard
            label="Active Trials"
            value={data.activeTrials ?? 0}
            subtext={
              data.expiringTrials?.length > 0
                ? `${data.expiringTrials.length} expiring in 7d`
                : null
            }
            accent={data.expiringTrials?.length > 0 ? 'text-amber-600' : 'text-gray-900'}
          />
        )}
      </div>

      {/* Row 2: Charts + Needs Attention */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Revenue by Segment (root only) */}
        {role === 'root' && data.revenueBySegment?.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-sm font-semibold text-gray-700">Revenue by Segment</h2>
            <div className="flex items-center gap-6">
              <div className="h-48 w-48 flex-shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.revenueBySegment}
                      dataKey="revenue"
                      nameKey="segment"
                      cx="50%"
                      cy="50%"
                      innerRadius={40}
                      outerRadius={70}
                      paddingAngle={2}
                    >
                      {data.revenueBySegment.map((entry) => (
                        <Cell
                          key={entry.segment}
                          fill={SEGMENT_COLORS[entry.segment] || SEGMENT_COLORS.other}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value) => [`₹${value.toLocaleString('en-IN')}`, 'Revenue']}
                      labelFormatter={(label) => SEGMENT_LABELS[label] || label}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-2">
                {data.revenueBySegment.map((s) => (
                  <div key={s.segment} className="flex items-center gap-2 text-xs">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SEGMENT_COLORS[s.segment] || SEGMENT_COLORS.other }}
                    />
                    <span className="text-gray-600">{SEGMENT_LABELS[s.segment] || s.segment}</span>
                    <span className="ml-auto font-medium tabular-nums text-gray-900">
                      ₹{s.revenue.toLocaleString('en-IN')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Needs Attention */}
        {data.needsAttention?.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-sm font-semibold text-gray-700">Needs Attention</h2>
            <div className="space-y-1 max-h-64 overflow-y-auto">
              {data.needsAttention.map((item, i) => (
                <button
                  key={i}
                  onClick={() => item._id && navigate(`/superadmin/restaurants/${item._id}`)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-gray-50"
                >
                  <span className={`h-2 w-2 flex-shrink-0 rounded-full ${
                    item.type === 'overdue' ? 'bg-red-500' :
                    item.type === 'low_health' ? 'bg-red-400' :
                    item.type === 'escalated_complaint' ? 'bg-amber-500' :
                    'bg-gray-400'
                  }`} />
                  <span className="flex-1 truncate font-medium text-gray-800">{item.name}</span>
                  <span className="flex-shrink-0 text-xs text-gray-400">
                    {ATTENTION_LABELS[item.type] || item.type}
                    {item.healthScore != null && ` (${item.healthScore})`}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Expiring Trials (root + sales) */}
        {(role === 'root' || role === 'sales') && data.expiringTrials?.length > 0 && (
          <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-sm font-semibold text-gray-700">Trials Expiring Soon</h2>
            <div className="space-y-1">
              {data.expiringTrials.map((t) => (
                <button
                  key={t._id}
                  onClick={() => navigate(`/superadmin/restaurants/${t._id}`)}
                  className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition hover:bg-gray-50"
                >
                  <span className="flex-1 truncate font-medium text-gray-800">{t.name}</span>
                  <span className={`text-xs font-medium ${t.daysLeft <= 2 ? 'text-red-500' : 'text-amber-500'}`}>
                    {t.daysLeft}d left
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Recent Activity */}
        <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
          <h2 className="mb-4 text-sm font-semibold text-gray-700">Recent Activity</h2>
          <div className="space-y-1 max-h-64 overflow-y-auto">
            {data.recentActivity?.map((a, i) => (
              <div key={i} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm">
                <div className="flex-1 min-w-0">
                  <span className="font-medium text-gray-700">{a.adminName}</span>{' '}
                  <span className="text-gray-500">{a.action?.replace(/\./g, ' ')}</span>
                  {a.targetLabel && (
                    <span className="text-gray-800"> — {a.targetLabel}</span>
                  )}
                </div>
                <span className="flex-shrink-0 text-xs text-gray-400">
                  <TimeSince date={a.timestamp} />
                </span>
              </div>
            ))}
            {(!data.recentActivity || data.recentActivity.length === 0) && (
              <p className="py-4 text-center text-xs text-gray-300">No recent activity</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
