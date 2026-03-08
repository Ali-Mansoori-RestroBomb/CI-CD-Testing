import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

const MODE_LABELS = {
  day1: { label: 'Day-1 Mode', color: 'bg-amber-100 text-amber-800', desc: 'Less than 50 orders — using food graph intelligence for recommendations' },
  learning: { label: 'Learning', color: 'bg-blue-100 text-blue-800', desc: '50–499 orders — co-occurrence data is growing, blended with food graph' },
  full: { label: 'Full Intelligence', color: 'bg-green-100 text-green-800', desc: '500+ orders — full co-occurrence engine active' },
};

const CATEGORY_COLORS = {
  hot_beverage: 'bg-orange-400', cold_beverage: 'bg-cyan-400', bakery: 'bg-yellow-400',
  fried_snack: 'bg-red-400', street_food_main: 'bg-pink-400', burger_sandwich: 'bg-amber-500',
  qsr_sides: 'bg-lime-400', pizza: 'bg-red-500', south_indian: 'bg-emerald-400',
  filter_coffee_category: 'bg-amber-600', rice_main: 'bg-yellow-500', north_indian_main: 'bg-orange-500',
  bread_side: 'bg-amber-300', raita_accompaniment: 'bg-green-300', dessert: 'bg-pink-300',
  soup_starter: 'bg-teal-400', unknown: 'bg-gray-300',
};

function formatCategoryType(type) {
  return (type || 'unknown').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function MenuIntelligencePage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [applyingPairing, setApplyingPairing] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    setLoading(true);
    axios.get(`/restaurants/${restaurantId}/menu/intelligence`)
      .then(({ data }) => setData(data))
      .catch((err) => setError(err.response?.data?.error || 'Failed to load menu intelligence'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const handleApplyPairing = async (itemId, partnerId) => {
    setApplyingPairing(`${itemId}-${partnerId}`);
    try {
      await axios.patch(`/restaurants/${restaurantId}/me`, {
        'settings.upsell.customPairings': { $push: { triggerItemId: itemId, suggestItemId: partnerId } },
      });
    } catch {
      // Fallback: try the upsell settings endpoint
      try {
        const { data: restData } = await axios.get(`/restaurants/${restaurantId}/me`);
        const existing = restData?.restaurant?.settings?.upsell?.customPairings || [];
        existing.push({ triggerItemId: itemId, suggestItemId: partnerId });
        await axios.patch(`/restaurants/${restaurantId}/me`, {
          'settings.upsell.customPairings': existing,
        });
      } catch {
        // silently fail — pairing will still work via food graph
      }
    }
    setApplyingPairing(null);
  };

  if (!restaurantId) return null;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Menu Intelligence"
        description="AI-powered analysis of your menu structure, pairing opportunities, and combo suggestions."
      />

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-32 rounded-xl" />
        </div>
      ) : !data ? (
        <Alert variant="info">No intelligence data available. Add menu items and come back.</Alert>
      ) : (
        <div className="space-y-6">
          {/* Mode Badge */}
          {data.mode && (
            <Card>
              <div className="flex items-center gap-3">
                <span className={`px-3 py-1 rounded-full text-sm font-semibold ${MODE_LABELS[data.mode]?.color || 'bg-gray-100 text-gray-700'}`}>
                  {MODE_LABELS[data.mode]?.label || data.mode}
                </span>
                <div>
                  <p className="text-sm text-gray-600">{MODE_LABELS[data.mode]?.desc}</p>
                  <p className="text-xs text-gray-400 mt-0.5">{data.orderCount} orders in last 30 days</p>
                </div>
              </div>
            </Card>
          )}

          {/* AI Summary */}
          {data.aiSummary && (
            <Card>
              <h3 className="font-semibold text-gray-800 mb-2">AI Summary</h3>
              <p className="text-sm text-gray-600 leading-relaxed">{data.aiSummary}</p>
            </Card>
          )}

          {/* Category Balance */}
          {data.categoryBalance?.length > 0 && (
            <Card>
              <h3 className="font-semibold text-gray-800 mb-3">Category Balance</h3>
              <div className="space-y-2">
                {data.categoryBalance.map((cat) => {
                  const maxCount = data.categoryBalance[0]?.count || 1;
                  const pct = Math.max(8, (cat.count / maxCount) * 100);
                  return (
                    <div key={cat.categoryType} className="flex items-center gap-3">
                      <span className="text-xs text-gray-500 w-32 truncate text-right">{formatCategoryType(cat.categoryType)}</span>
                      <div className="flex-1 h-5 bg-gray-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${CATEGORY_COLORS[cat.categoryType] || 'bg-gray-400'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-xs font-medium text-gray-700 w-8">{cat.count}</span>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {/* Category Gap Alerts */}
          {data.categoryGaps?.length > 0 && (
            <Card>
              <h3 className="font-semibold text-gray-800 mb-3">Category Gaps</h3>
              <div className="space-y-2">
                {data.categoryGaps.map((gap, i) => (
                  <Alert key={i} variant={gap.severity === 'warning' ? 'warning' : 'info'}>
                    {gap.message}
                  </Alert>
                ))}
              </div>
            </Card>
          )}

          {/* Price Gaps */}
          {data.priceGaps?.length > 0 && (
            <Card>
              <h3 className="font-semibold text-gray-800 mb-3">Price Distribution</h3>
              <div className="space-y-2">
                {data.priceGaps.map((gap, i) => (
                  <Alert key={i} variant="info">{gap.message}</Alert>
                ))}
              </div>
            </Card>
          )}

          {/* Pairing Opportunities */}
          {data.pairingOpportunities?.length > 0 && (
            <Card>
              <h3 className="font-semibold text-gray-800 mb-3">Pairing Opportunities</h3>
              <p className="text-xs text-gray-400 mb-3">Items without custom pairings — apply suggested pairings for better upsell results.</p>
              <div className="space-y-3">
                {data.pairingOpportunities.slice(0, 10).map((opp) => (
                  <div key={opp.itemId} className="flex flex-col sm:flex-row sm:items-center gap-2 p-2 rounded-lg border border-gray-100 bg-gray-50">
                    <div className="flex-1">
                      <p className="text-sm font-medium text-gray-800">{opp.itemName}</p>
                      <p className="text-xs text-gray-400">Best paired with: {formatCategoryType(opp.suggestedPartnerType)}</p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {opp.availablePartners.slice(0, 3).map((p) => (
                        <Button
                          key={p.id}
                          size="sm"
                          variant="secondary"
                          disabled={applyingPairing === `${opp.itemId}-${p.id}`}
                          onClick={() => handleApplyPairing(opp.itemId, p.id)}
                        >
                          + {p.name}
                        </Button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Combo Suggestions */}
          {data.comboSuggestions?.length > 0 && (
            <Card>
              <h3 className="font-semibold text-gray-800 mb-3">Combo Suggestions</h3>
              <p className="text-xs text-gray-400 mb-3">Food-graph suggested bundles. Create as combo offers to boost average order value.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {data.comboSuggestions.map((combo, i) => (
                  <div key={i} className="p-3 rounded-lg border border-gray-200 bg-white">
                    <p className="font-medium text-sm text-gray-800">{combo.name}</p>
                    <p className="text-xs text-gray-500 mt-1">
                      {combo.items.map((it) => `${it.name} ₹${it.price}`).join(' + ')}
                    </p>
                    <div className="flex items-center justify-between mt-2">
                      <span className="text-xs font-semibold text-green-600">
                        Combo ₹{combo.suggestedComboPrice} — Save ₹{combo.savings}
                      </span>
                      <Button
                        size="sm"
                        onClick={() => {
                          const ids = combo.items.map((it) => it.id).join(',');
                          navigate(`/offers?prefill=combo&items=${ids}&price=${combo.suggestedComboPrice}`);
                        }}
                      >
                        Create Combo
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
