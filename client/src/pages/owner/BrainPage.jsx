import ChotuGoalsPanel from './ChotuGoalsPanel.jsx';
import { useState, useEffect, useMemo, useCallback } from 'react';
import api from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { hasPlanFeature } from '../../config/plans.js';
import BrainTabBar from '../../components/brain/BrainTabBar.jsx';
import BrainSectionPanel from '../../components/brain/BrainSectionPanel.jsx';
import BrainUpgradePrompt from '../../components/brain/BrainUpgradePrompt.jsx';
import PulsePanelFull from '../../components/brain/PulsePanelFull.jsx';
import ChurnReportPanel from '../../components/brain/ChurnReportPanel.jsx';
import MenuDoctorPanel from '../../components/brain/MenuDoctorPanel.jsx';
import OfferEnginePanel from '../../components/brain/OfferEnginePanel.jsx';
import PrepPredictorPanel from '../../components/brain/PrepPredictorPanel.jsx';
import BottlenecksPanel from '../../components/brain/BottlenecksPanel.jsx';
import StaffInsightsPanel from '../../components/brain/StaffInsightsPanel.jsx';
import ComplaintPatternsPanel from '../../components/brain/ComplaintPatternsPanel.jsx';
import RevenueForecastPanel from '../../components/brain/RevenueForecastPanel.jsx';
import PricingSuggestionsPanel from '../../components/brain/PricingSuggestionsPanel.jsx';
import InventoryAlertsPanel from '../../components/brain/InventoryAlertsPanel.jsx';
import { useSearchParams } from 'react-router-dom';

/**
 * Tab registry — each entry drives the tab bar, plan gating, data fetch,
 * and panel render. Adding a new brain feature = one object here.
 */
const TAB_REGISTRY = [
  // Today
  { id: 'pulse', label: 'Daily Pulse', group: 'Today', feature: 'digest',
    desc: 'AI-generated daily business report with revenue, orders, and action items.',
    endpoint: (rid) => `/restaurants/${rid}/brain/pulse`,
    Panel: PulsePanelFull },
  { id: 'goals', label: 'Goals', group: 'Today', ownerChotuOnly: true,
    desc: 'Create and track up to three Chotu goals.',
    inline: true },
  { id: 'prep', label: 'Prep Sheet', group: 'Today', feature: 'inventory',
    desc: 'AI-predicted prep quantities by time slot for today.',
    endpoint: (rid) => `/restaurants/${rid}/brain/prep-today`,
    Panel: PrepPredictorPanel },
  { id: 'inventory', label: 'Inventory', group: 'Today', feature: 'inventory',
    desc: 'AI-detected low stock and expiring ingredient alerts.',
    endpoint: (rid) => `/restaurants/${rid}/brain/inventory-alerts`,
    Panel: InventoryAlertsPanel },
  { id: 'bottlenecks', label: 'Bottlenecks', group: 'Today', feature: 'digest',
    desc: 'Identifies slow-moving items causing kitchen delays.',
    endpoint: (rid) => `/restaurants/${rid}/brain/kitchen/bottlenecks`,
    Panel: BottlenecksPanel },
  // Business
  { id: 'menuDoctor', label: 'Menu Doctor', group: 'Business', feature: 'menuMatrix',
    desc: 'Menu engineering matrix — stars, workhorses, puzzles, dogs.',
    endpoint: (rid) => `/restaurants/${rid}/brain/menu-doctor`,
    Panel: MenuDoctorPanel, needsRestaurantId: true },
  { id: 'offers', label: 'Offers', group: 'Business', feature: 'deadHourOffers',
    desc: 'AI-suggested promotions based on inventory and dead hours.',
    endpoint: (rid) => `/restaurants/${rid}/brain/offer-suggestions`,
    Panel: OfferEnginePanel, needsRestaurantId: true },
  { id: 'churn', label: 'Churn', group: 'Business', feature: 'repeatCustomer',
    desc: 'Customers at risk of not returning, with win-back suggestions.',
    endpoint: (rid) => `/restaurants/${rid}/brain/churn`,
    Panel: ChurnReportPanel, needsRestaurantId: true },
  { id: 'forecast', label: 'Forecast', group: 'Business', feature: 'digest',
    desc: 'Predicted revenue for the next 7 days.',
    endpoint: (rid) => `/restaurants/${rid}/brain/forecast?days=7`,
    Panel: RevenueForecastPanel },
  // Deep Dive
  { id: 'complaints', label: 'Complaints', group: 'Deep Dive', feature: 'digest',
    desc: 'Recurring complaint themes and AI recommendations.',
    endpoint: (rid) => `/restaurants/${rid}/brain/complaints/patterns`,
    Panel: ComplaintPatternsPanel },
  { id: 'staff', label: 'Staff', group: 'Deep Dive', feature: 'digest',
    desc: 'Staff performance analysis and suggestions.',
    endpoint: (rid) => `/restaurants/${rid}/brain/staff/insights`,
    Panel: StaffInsightsPanel },
  { id: 'pricing', label: 'Pricing', group: 'Deep Dive', feature: 'menuMatrix',
    desc: 'AI-optimized pricing recommendations for your menu.',
    endpoint: (rid) => `/restaurants/${rid}/brain/pricing/suggestions`,
    Panel: PricingSuggestionsPanel },
];

/**
 * The twelve panels.
 *
 * `embedded` renders them WITHOUT the page's own title, for the notebook's
 * "Gehrai mein" view (B7.1): once Chotu's page is the face, a second "Brain"
 * heading inside it reads as a different product. Standalone — a store with
 * `flags.chotuNotes` off, which is every store today — nothing changes.
 *
 * `initialTab` lets a caller land on one panel, so the notebook's Goals
 * section can reach goal editing directly.
 */
export default function BrainPage({ embedded = false, initialTab = 'pulse' }) {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const user = useAuthStore((s) => s.user);
  const [restaurant, setRestaurant] = useState(null);
  const [params, setParams] = useSearchParams();
  const [standaloneTab, setStandaloneTab] = useState(initialTab);

  const activeTab = embedded
    ? (params.get('tab') || initialTab)
    : standaloneTab;

  const setActiveTab = useCallback((nextTab) => {
    if (embedded) {
      const next = new URLSearchParams(params);
      next.set('view', 'more');
      next.set('tab', nextTab);
      setParams(next);
    } else {
      setStandaloneTab(nextTab);
    }
  }, [embedded, params, setParams]);
  const [loadingRestaurant, setLoadingRestaurant] = useState(true);

  useEffect(() => {
    if (!restaurantId) return;
    api.get('/restaurants/me')
      .then((r) => setRestaurant(r.data))
      .catch(() => {})
      .finally(() => setLoadingRestaurant(false));
  }, [restaurantId]);

  // Ask the server, not a second copy of the tier rule. No flag means no request
  // and no tab: a store with Chotu off must not see anything change.
  const [goalsAllowed, setGoalsAllowed] = useState(false);
  const canAskTier = user?.role === 'owner' && restaurant?.flags?.chotuNotes === true;
  useEffect(() => {
    if (!canAskTier) return;
    api.get(`/restaurants/${restaurantId}/chotu/tier`)
      .then((r) => setGoalsAllowed(r.data?.tier === 'full'))
      .catch(() => setGoalsAllowed(false));
  }, [canAskTier, restaurantId]);

  const tabBarTabs = useMemo(
    () => TAB_REGISTRY
      .filter((t) => !t.ownerChotuOnly || goalsAllowed)
      .map(({ id, label, group }) => ({ id, label, group })),
    [goalsAllowed]
  );

  const activeEntry = TAB_REGISTRY.find((t) => t.id === activeTab);
  const featureAllowed = !activeEntry?.feature || !restaurant || hasPlanFeature(restaurant, activeEntry.feature);

  const makeLoadFn = useCallback(
    (entry) => () => api.get(entry.endpoint(restaurantId)).then((r) => r.data),
    [restaurantId]
  );

  if (loadingRestaurant) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" />
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      {!embedded && (
        <div className="px-4 pt-4 pb-2 md:px-6">
          <h1 className="text-xl font-bold text-gray-900">Brain</h1>
          <p className="text-sm text-gray-500 mt-0.5">AI-powered intelligence for your restaurant</p>
        </div>
      )}

      <BrainTabBar tabs={tabBarTabs} activeTab={activeTab} onTabChange={setActiveTab} />

      <div className={embedded ? 'flex-1 pt-4' : 'flex-1 overflow-y-auto p-4 md:p-6'}>
        {activeTab === 'goals' ? (
          goalsAllowed ? (
            <ChotuGoalsPanel restaurantId={restaurantId} />
          ) : (
            <div className="flex items-center justify-center h-32 text-sm text-gray-500">
              Loading goals...
            </div>
          )
        ) : !featureAllowed ? (
          <BrainUpgradePrompt
            featureLabel={activeEntry?.label || activeTab}
            featureDescription={activeEntry?.desc || ''}
          />
        ) : (
          <BrainSectionPanel
            key={activeTab}
            active
            loadFn={makeLoadFn(activeEntry)}
          >
            {(props) => {
              const { Panel } = activeEntry;
              return <Panel {...props} {...(activeEntry.needsRestaurantId ? { restaurantId } : {})} />;
            }}
          </BrainSectionPanel>
        )}
      </div>
    </div>
  );
}
