import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import axios from '../../api/axiosInstance.js';
import { useSocket } from '../../hooks/useSocket.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import StatCard from '../../components/ui/StatCard.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconShoppingBag, IconCurrency, IconChart } from '../../components/icons/index.jsx';
import { hasPlanFeature, getSegmentPlanName, FEATURE_DESCRIPTIONS } from '../../config/plans.js';
import { getLabels } from '../../utils/labels.js';
import TokenDisplay from '../../components/TokenDisplay.jsx';
import DailyPulseCard from '../../components/owner/DailyPulseCard.jsx';
import ChurnPanel from '../../components/owner/ChurnPanel.jsx';
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';
import AggregatorAlertBanner from '../../components/aggregator/AggregatorAlertBanner.jsx';

const MAX_READY_ALERTS = 10;

function todayYYYYMMDD() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function Dashboard() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const [todayStats, setTodayStats] = useState(null);
  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [readyAlerts, setReadyAlerts] = useState([]);
  const [pipeline, setPipeline] = useState(null);
  const [lowStockItems, setLowStockItems] = useState([]);
  const [pulse, setPulse] = useState(null);

  const fetchPipeline = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/orders/pipeline-counts`).then(({ data }) => setPipeline(data)).catch(() => {});
  }, [restaurantId]);

  useEffect(() => {
    fetchPipeline();
    const interval = setInterval(fetchPipeline, 30000);
    return () => clearInterval(interval);
  }, [fetchPipeline]);

  useEffect(() => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    const today = todayYYYYMMDD();
    axios
      .get('/restaurants/me')
      .then((meRes) => {
        setRestaurant(meRes.data);
        if (hasPlanFeature(meRes.data, 'analytics')) {
          return axios
            .get(`/restaurants/${restaurantId}/analytics/revenue`, { params: { from: today, to: today } })
            .then((revRes) => setTodayStats(revRes.data))
            .catch(() => setError('Failed to load today\'s stats'))
            .finally(() => setLoading(false));
        }
        setLoading(false);
      })
      .catch(() => {
        setError('Failed to load restaurant');
        setLoading(false);
      });
  }, [restaurantId]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const onReady = (order) => {
      const label = order.orderType === 'delivery'
        ? `Delivery ${order.orderNumber || ''}`
        : order.orderType === 'counter'
          ? `Token #${order.tokenNumber || order.orderNumber || ''}`
          : `Table ${order.tableNumber ?? ''}`;
      setReadyAlerts((prev) => [
        { id: order._id, label, orderNumber: order.orderNumber, at: Date.now() },
        ...prev.slice(0, MAX_READY_ALERTS - 1),
      ]);
    };
    socket.on('order:ready', onReady);
    return () => socket.off('order:ready', onReady);
  }, [socket, restaurantId]);

  useEffect(() => {
    if (!restaurantId || !restaurant || !hasPlanFeature(restaurant, 'inventory')) return;
    axios.get(`/restaurants/${restaurantId}/inventory/dashboard`).then(({ data }) => {
      setLowStockItems(data.lowStockItems || []);
    }).catch(() => {});
  }, [restaurantId, restaurant]);

  useEffect(() => {
    if (!restaurantId || !restaurant || !hasPlanFeature(restaurant, 'digest')) return;
    axios.get(`/restaurants/${restaurantId}/brain/pulse`).then(({ data }) => setPulse(data)).catch(() => {});
  }, [restaurantId, restaurant]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const refresh = () => fetchPipeline();
    socket.on('order:new', refresh);
    socket.on('order:updated', refresh);
    return () => {
      socket.off('order:new', refresh);
      socket.off('order:updated', refresh);
    };
  }, [socket, restaurantId, fetchPipeline]);

  const formatMoney = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
  const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({ screen: 'dashboard' });
  const aggregatorOn = restaurant && hasPlanFeature(restaurant, 'aggregatorSync');
  const [aggStatus, setAggStatus] = useState(null);

  const refreshAggStatus = useCallback(async () => {
    if (!aggregatorOn || !restaurantId) return;
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/aggregator/status`);
      setAggStatus(data);
    } catch {
      setAggStatus(null);
    }
  }, [aggregatorOn, restaurantId]);

  useEffect(() => { refreshAggStatus(); }, [refreshAggStatus]);

  const pauseVendor = async (v) => {
    await axios.post(`/restaurants/${restaurantId}/aggregator/pause/${v}`, { minutes: 30 });
    await refreshAggStatus();
  };
  const resumeVendor = async (v) => {
    await axios.post(`/restaurants/${restaurantId}/aggregator/resume/${v}`);
    await refreshAggStatus();
  };

  const labels = getLabels(restaurant?.segment);
  const restaurantName = restaurant?.name || 'there';
  const canAnalytics = restaurant && hasPlanFeature(restaurant, 'analytics');
  const canDigest = restaurant && hasPlanFeature(restaurant, 'digest');
  const canRepeatCustomer = restaurant && hasPlanFeature(restaurant, 'repeatCustomer');

  return (
    <div className="mx-auto max-w-4xl">
      {/* Hero / Welcome */}
      <div className="mb-8 rounded-2xl border border-gray-100 bg-gradient-to-br from-primary-50/80 to-white p-6 shadow-card md:p-8">
        <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">
          {getGreeting()}, {restaurantName}
        </h1>
        <p className="mt-1 text-sm text-gray-500">
          Here&apos;s what&apos;s happening today.
        </p>
        {restaurant?.plan && (
          <p className="mt-2 text-sm font-medium text-gray-600">
            Plan: {getSegmentPlanName(restaurant)}
          </p>
        )}
      </div>

      {aggregatorOn && (
        <div className="mb-6 space-y-2">
          <AggregatorAlertBanner restaurantId={restaurantId} />
          {aggStatus && (
            <div className="flex flex-wrap gap-2">
              {['swiggy', 'zomato'].map((v) => {
                const s = aggStatus[v];
                if (!s?.configured) return null;
                const paused = s.pausedUntil && new Date(s.pausedUntil) > new Date();
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => (paused ? resumeVendor(v) : pauseVendor(v))}
                    className={`px-3 py-2 rounded border text-sm capitalize ${paused ? 'bg-red-50 border-red-300 text-red-700' : 'bg-white border-gray-300 text-gray-700 hover:border-gray-400'}`}
                  >
                    {paused ? `Resume ${v}` : `Pause ${v} 30m`}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Alerts */}
      {restaurant?.plan?.tier === 'starter' && restaurant?.segment !== 'cafe' && restaurant?.segment !== 'cloud_kitchen' && (
        <div className="mb-6 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-800">
          <p className="font-medium">Upgrade to Growth for Analytics, AI Mood, Delivery and weekly digest.</p>
          <p className="mt-2 text-xs text-primary-700">What you get:</p>
          <ul className="mt-1 space-y-0.5 text-xs text-primary-700/90">
            <li>• {FEATURE_DESCRIPTIONS.analytics}</li>
            <li>• {FEATURE_DESCRIPTIONS.mood}</li>
            <li>• {FEATURE_DESCRIPTIONS.digest}</li>
            <li>• {FEATURE_DESCRIPTIONS.delivery}</li>
            <li>• {FEATURE_DESCRIPTIONS.waitlist}</li>
            <li>• {FEATURE_DESCRIPTIONS.groupOrder}</li>
            <li>• {FEATURE_DESCRIPTIONS.invoice}</li>
          </ul>
        </div>
      )}
      {restaurant?.plan?.tier === 'starter' && restaurant?.segment === 'cafe' && (
        <div className="mb-6 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-800">
          <p className="font-medium">Upgrade to Cafe Growth for Analytics, Upsell, Online payments and more.</p>
          <p className="mt-2 text-xs text-primary-700">What you get:</p>
          <ul className="mt-1 space-y-0.5 text-xs text-primary-700/90">
            <li>• {FEATURE_DESCRIPTIONS.analytics}</li>
            <li>• {FEATURE_DESCRIPTIONS.upsell}</li>
            <li>• {FEATURE_DESCRIPTIONS.onlinePayments}</li>
            <li>• {FEATURE_DESCRIPTIONS.csvImport}</li>
            <li>• {FEATURE_DESCRIPTIONS.inventory}, {FEATURE_DESCRIPTIONS.shiftReports}</li>
          </ul>
        </div>
      )}
      {restaurant?.segment === 'qsr' && restaurant?.plan?.tier === 'starter' && (
        <div className="mb-6 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-800">
          <p className="font-medium">Upgrade to QSR Growth for Fast POS, Build-your-combo, Analytics and more.</p>
          <p className="mt-2 text-xs text-primary-700">What you get:</p>
          <ul className="mt-1 space-y-0.5 text-xs text-primary-700/90">
            <li>• {FEATURE_DESCRIPTIONS.fastPos}</li>
            <li>• {FEATURE_DESCRIPTIONS.buildYourCombo}</li>
            <li>• {FEATURE_DESCRIPTIONS.analytics}</li>
            <li>• {FEATURE_DESCRIPTIONS.push}</li>
            <li>• {FEATURE_DESCRIPTIONS.frequentItems}</li>
          </ul>
        </div>
      )}
      {restaurant?.plan?.tier === 'custom' && !hasPlanFeature(restaurant, 'analytics') && (
        <div className="mb-6 rounded-lg border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-800">
          <p className="font-medium">Contact us to add Analytics, Upsell or other features to your plan.</p>
          <p className="mt-2 text-xs text-primary-700">Popular add-ons: Analytics, Upsell, Delivery, Waitlist, Invoice PDF, AI Mood.</p>
        </div>
      )}
      {restaurant?.warningCount > 0 && (
        <div className="mb-6 rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
          You have {restaurant.warningCount} warning(s). Contact support if you have questions.
        </div>
      )}

      {/* Live pipeline cards */}
      {pipeline && (
        <div className="mb-6 grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center">
            <p className="text-3xl font-bold text-amber-700">{pipeline.received}</p>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-amber-600">{labels.received}</p>
          </div>
          <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-center">
            <p className="text-3xl font-bold text-blue-700">{pipeline.preparing}</p>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-blue-600">{labels.preparing}</p>
          </div>
          <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-center">
            <p className="text-3xl font-bold text-green-700">{pipeline.ready}</p>
            <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-green-600">Ready</p>
          </div>
        </div>
      )}

      {/* Low stock warning */}
      {lowStockItems.length > 0 && (
        <div className="mb-6 rounded-lg border border-warning-200 bg-warning-50 px-4 py-3">
          <p className="text-sm font-semibold text-warning-800">Low stock ({lowStockItems.length} items)</p>
          <p className="mt-1 text-xs text-warning-700">
            {lowStockItems.slice(0, 5).map((i) => `${i.name} (${i.currentStock}${i.unit})`).join(', ')}
            {lowStockItems.length > 5 ? ` +${lowStockItems.length - 5} more` : ''}
          </p>
          <Link to="/inventory" className="mt-2 inline-block text-xs font-medium text-warning-900 underline">
            View inventory →
          </Link>
        </div>
      )}

      {/* Stats row */}
      <div className="mb-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {loading ? (
          <>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </>
        ) : error ? (
          <Card className="sm:col-span-2">
            <p className="text-danger-600">{error}</p>
          </Card>
        ) : !canAnalytics ? (
          <Card className="sm:col-span-2">
            <p className="text-gray-500">Upgrade to Growth to see today&apos;s stats.</p>
          </Card>
        ) : (
          <>
            <StatCard
              label="Today's orders"
              value={todayStats?.orderCount ?? 0}
              icon={<IconShoppingBag />}
            />
            <StatCard
              label="Today's revenue"
              value={formatMoney(todayStats?.totalRevenue)}
              icon={<IconCurrency />}
            />
            <StatCard
              label={labels.aov}
              value={todayStats?.orderCount ? formatMoney((todayStats?.totalRevenue ?? 0) / todayStats.orderCount) : '—'}
              icon={<IconChart />}
            />
          </>
        )}
      </div>

      {canDigest && (
        <DailyPulseCard
          pulse={pulse}
          canAnalytics={canAnalytics}
          canInventory={restaurant && hasPlanFeature(restaurant, 'inventory')}
        />
      )}

      {canRepeatCustomer && restaurantId && <ChurnPanel restaurantId={restaurantId} />}

      {/* Staff alerts: order ready */}
      {readyAlerts.length > 0 && (
        <Card title="Order ready" className="mb-8 border-l-4 border-l-green-500">
          <p className="mb-2 text-sm text-gray-600">Pick up and serve:</p>
          <ul className="space-y-1">
            {readyAlerts.map((a) => (
              <li key={`${a.id}-${a.at}`} className="flex items-center justify-between rounded bg-green-50 px-3 py-2 text-sm">
                <span className="font-medium text-gray-900">{a.label} – {a.orderNumber || 'Ready'}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Token display for counter orders */}
      {(restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr') && (
        <div className="mb-8">
          <TokenDisplay />
        </div>
      )}

      {/* Share your ordering link — cloud kitchen */}
      {restaurant?.segment === 'cloud_kitchen' && restaurant?.slug && (
        <Card title="Share your ordering link" className="mb-8 border-l-4 border-l-primary-500">
          <p className="mb-3 text-sm text-gray-600">
            Share this link so customers can order directly. Add it to your website, social media, or delivery platforms.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-gray-100 px-2 py-1.5 text-sm break-all">
              {(import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '')}/order/{restaurant.slug}
            </code>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const url = (import.meta.env.VITE_PWA_URL || (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')).replace(/\/$/, '') + '/order/' + restaurant.slug;
                navigator.clipboard?.writeText(url);
              }}
            >
              Copy
            </Button>
          </div>
        </Card>
      )}

      {/* Quick actions */}
      <Card title="Quick actions">
        <div className="flex flex-wrap gap-3">
          <Link to="/orders">
            <Button size="lg">Orders</Button>
          </Link>
          {(restaurant?.segment === 'qsr' || restaurant?.segment === 'cafe') && hasPlanFeature(restaurant, 'fastPos') && (
            <Link to="/qsr-pos">
              <Button size="lg">Fast POS</Button>
            </Link>
          )}
          {canAnalytics && (
            <Link to="/analytics">
              <Button variant="secondary" size="lg">Analytics</Button>
            </Link>
          )}
          {restaurant?.segment !== 'cloud_kitchen' && restaurant?.segment !== 'qsr' && (
            <Link to="/table-map">
              <Button variant="secondary" size="lg">{labels.tableMap}</Button>
            </Link>
          )}
          <Link to="/kitchen">
            <Button variant="secondary" size="lg">{labels.kitchen}</Button>
          </Link>
        </div>
      </Card>
      <AudioUnlockBanner />
      <AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
    </div>
  );
}
