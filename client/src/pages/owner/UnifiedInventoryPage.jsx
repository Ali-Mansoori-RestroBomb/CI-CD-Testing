import { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import InventoryAlertBanner from '../../components/owner/InventoryAlertBanner.jsx';
import ChotuStrip from '../../components/chotu/ChotuStrip.jsx';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { getUnifiedInventory } from '../../api/unifiedInventory.js';
import InventoryTable from '../../components/inventory/InventoryTable.jsx';
import RegisterMode from '../../components/inventory/RegisterMode.jsx';
import AlertsMode from '../../components/inventory/AlertsMode.jsx';
import {
  InventoryOfferSuggestions,
  StockDashboard,
  IngredientsTab,
  SuppliersTab,
  RecipesTab,
  PreparationsTab,
  StockReportTab,
  StockTakeTab,
  PurchaseOrdersTab,
  WasteTab,
} from './InventoryPage.jsx';

const VIEWS = [
  { key: 'all', label: 'All ingredients' },
  { key: 'register', label: 'Register (EOD)' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'dashboard', label: 'Stock Overview' },
  { key: 'ingredients', label: 'Ingredients (edit)' },
  { key: 'recipes', label: 'Recipes' },
  { key: 'preparations', label: 'Preparations' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'stock-report', label: 'Stock report' },
  { key: 'stock-take', label: 'Stock take' },
  { key: 'purchase-orders', label: 'Purchase Orders' },
  { key: 'waste', label: 'Waste Log' },
];

function StatChip({ label, value, tone = 'gray' }) {
  const toneClass = tone === 'red'
    ? 'bg-red-50 text-red-700 border-red-200'
    : tone === 'amber'
      ? 'bg-amber-50 text-amber-700 border-amber-200'
      : 'bg-gray-50 text-gray-700 border-gray-200';
  return (
    <div className={`flex items-baseline gap-2 rounded-lg border px-3 py-2 text-sm ${toneClass}`}>
      <span className="text-xs uppercase tracking-wide opacity-75">{label}</span>
      <span className="text-base font-semibold">{value}</span>
    </div>
  );
}

export default function UnifiedInventoryPage() {
  const auth = useAuthStore();
  const restaurant = useRestaurant();
  const restaurantId = auth.user?.restaurantId;
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const view = params.get('view') || 'all';
  const date = params.get('date') || '';

  const canAccess = restaurant && hasPlanFeature(restaurant, 'inventory');
  const isUnifiedView = view === 'all' || view === 'register' || view === 'alerts';

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    getUnifiedInventory(restaurantId, date || undefined)
      .then(({ data }) => setData(data))
      .catch((err) => setError(err.response?.data?.error || 'Failed to load inventory'))
      .finally(() => setLoading(false));
  }, [restaurantId, date]);

  useEffect(() => {
    if (isUnifiedView) load();
  }, [load, isUnifiedView]);

  const setView = (v) => {
    const next = new URLSearchParams(params);
    next.set('view', v);
    setParams(next, { replace: true });
  };

  const parEnabled = !!(restaurant && hasPlanFeature(restaurant, 'brainSuggestedPar'));

  const summary = data?.summary || {};

  if (!canAccess) {
    return (
      <div className="p-6">
        <PageHeader title="Inventory" subtitle="Inventory is a Growth+ feature." />
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader
        title="Inventory"
        subtitle={isUnifiedView && data?.date ? `As of ${data.date}` : 'Manage stock, ingredients, suppliers, recipes, and purchase orders'}
      />
      <ChotuStrip screen="inventory" />

      <InventoryAlertBanner restaurantId={restaurantId} />
      <InventoryOfferSuggestions restaurantId={restaurantId} />

      {isUnifiedView && (
        <div className="flex flex-wrap gap-3">
          <StatChip label="Ingredients" value={summary.totalIngredients ?? '—'} />
          <StatChip label="Below par" value={summary.belowPar ?? '—'} tone={summary.belowPar > 0 ? 'red' : 'gray'} />
          <StatChip label="Expiring ≤3d" value={summary.expiring ?? '—'} tone={summary.expiring > 0 ? 'amber' : 'gray'} />
          <StatChip label="Dishes unavailable" value={summary.dishesAffected ?? '—'} tone={summary.dishesAffected > 0 ? 'amber' : 'gray'} />
        </div>
      )}

      <div className="flex gap-1 overflow-x-auto border-b border-gray-200">
        {VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            onClick={() => setView(v.key)}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition ${
              view === v.key
                ? 'border-primary-600 text-primary-700'
                : 'border-transparent text-gray-600 hover:text-gray-900'
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      {isUnifiedView && error && <Alert variant="danger">{error}</Alert>}
      {isUnifiedView && loading && !data && <Skeleton className="h-64" />}

      {!loading && data && view === 'all' && (
        <InventoryTable
          restaurantId={restaurantId}
          rows={data.ingredients}
          brainEnabled={summary.brainEnabled}
          parEnabled={parEnabled}
          onRefresh={load}
        />
      )}
      {!loading && data && view === 'register' && (
        <RegisterMode restaurantId={restaurantId} />
      )}
      {!loading && data && view === 'alerts' && (
        <AlertsMode rows={data.ingredients} onRefresh={load} />
      )}

      {view === 'dashboard' && <StockDashboard restaurantId={restaurantId} />}
      {view === 'ingredients' && <IngredientsTab restaurantId={restaurantId} restaurant={restaurant} />}
      {view === 'recipes' && <RecipesTab restaurantId={restaurantId} />}
      {view === 'preparations' && <PreparationsTab restaurantId={restaurantId} />}
      {view === 'suppliers' && <SuppliersTab restaurantId={restaurantId} />}
      {view === 'stock-report' && <StockReportTab restaurantId={restaurantId} />}
      {view === 'stock-take' && <StockTakeTab restaurantId={restaurantId} />}
      {view === 'purchase-orders' && <PurchaseOrdersTab restaurantId={restaurantId} />}
      {view === 'waste' && <WasteTab restaurantId={restaurantId} />}
    </div>
  );
}
