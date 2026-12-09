import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import * as api from '../../api/aggregator.js';
import OverviewTab from '../../components/aggregator/hub/OverviewTab.jsx';
import MappingTab from '../../components/aggregator/hub/MappingTab.jsx';
import AlertsTab from '../../components/aggregator/hub/AlertsTab.jsx';
import OrdersTab from '../../components/aggregator/hub/OrdersTab.jsx';
import SettingsTab from '../../components/aggregator/hub/SettingsTab.jsx';

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'mapping', label: 'Item mapping' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'orders', label: 'Recent orders' },
  { key: 'settings', label: 'Settings' },
];

export default function AggregatorHubPage() {
  const restaurant = useRestaurant();
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [params, setParams] = useSearchParams();
  const view = TABS.some((t) => t.key === params.get('view')) ? params.get('view') : 'overview';

  const [status, setStatus] = useState(null);
  const [alertCount, setAlertCount] = useState(0);

  const reload = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const [s, a] = await Promise.all([
        api.getStatus(restaurantId),
        api.listAlerts(restaurantId, 'open'),
      ]);
      setStatus(s.data);
      setAlertCount((a.data.alerts || []).length);
    } catch {
      // ignore; tabs will surface their own errors
    }
  }, [restaurantId]);

  useEffect(() => { reload(); }, [reload]);

  if (!restaurant) return <div className="p-6 text-gray-500">Loading…</div>;

  if (!hasPlanFeature(restaurant, 'aggregatorSync')) {
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader title="Aggregator" description="Swiggy + Zomato via Dyno" />
        <Alert variant="info">Aggregator sync is not enabled on your plan. Contact support to enable it.</Alert>
      </div>
    );
  }

  const setView = (next) => {
    const p = new URLSearchParams(params);
    p.set('view', next);
    setParams(p);
  };

  const goToMapping = (vendor) => {
    const p = new URLSearchParams(params);
    p.set('view', 'mapping');
    if (vendor) p.set('vendor', vendor);
    setParams(p);
  };

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Aggregator" description="Swiggy + Zomato via Dyno" />

      <div className="mb-4 flex flex-wrap gap-2 border-b pb-2">
        {TABS.map((t) => {
          const active = view === t.key;
          const badge = t.key === 'alerts' && alertCount > 0 ? alertCount : null;
          return (
            <button
              key={t.key}
              onClick={() => setView(t.key)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-medium ${active ? 'bg-primary-600 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
            >
              {t.label}
              {badge != null && (
                <span className={`text-xs rounded-full px-1.5 py-0.5 ${active ? 'bg-white text-primary-700' : 'bg-red-100 text-red-700'}`}>
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {view === 'overview' && (
        <OverviewTab restaurantId={restaurantId} status={status} onRefresh={reload} />
      )}
      {view === 'mapping' && (
        <MappingTab restaurantId={restaurantId} />
      )}
      {view === 'alerts' && (
        <AlertsTab restaurantId={restaurantId} onFixMapping={goToMapping} />
      )}
      {view === 'orders' && (
        <OrdersTab restaurantId={restaurantId} />
      )}
      {view === 'settings' && (
        <SettingsTab restaurant={restaurant} onSaved={reload} />
      )}
    </div>
  );
}
