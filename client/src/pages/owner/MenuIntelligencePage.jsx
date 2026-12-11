import { useState, useEffect, useCallback } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { hasPlanFeature } from '../../config/plans.js';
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

const IMPACT_STYLES = {
  high: 'bg-orange-100 text-orange-800',
  medium: 'bg-amber-100 text-amber-800',
  low: 'bg-gray-100 text-gray-600',
};

function formatCategoryType(type) {
  return (type || 'unknown').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function relativeTime(date) {
  if (!date) return '';
  const diffMs = Date.now() - new Date(date).getTime();
  const diffSec = Math.floor(diffMs / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH} h ago`;
  const diffD = Math.floor(diffH / 24);
  return `${diffD} d ago`;
}

function IconCheck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
      strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function pairKey(triggerId, suggestId) {
  return `${triggerId}:${suggestId}`;
}

/** "Set pairing" button — POSTs the pairing, flips to a disabled "Added" state on success. */
function SetPairingButton({ restaurantId, triggerId, suggestId, applied, onApplied }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const key = pairKey(triggerId, suggestId);
  const isApplied = applied.has(key);

  const handleClick = async () => {
    setBusy(true);
    setErr('');
    try {
      await axios.post(`/restaurants/${restaurantId}/menu/intelligence/pairing`, {
        triggerItemId: triggerId,
        suggestItemId: suggestId,
      });
      onApplied(key);
    } catch (e) {
      setErr(e.response?.data?.error || 'Could not set pairing');
    } finally {
      setBusy(false);
    }
  };

  if (isApplied) {
    return (
      <Button size="sm" variant="secondary" disabled className="text-green-700 border-green-200 bg-green-50">
        <IconCheck /> Added
      </Button>
    );
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button size="sm" variant="secondary" disabled={busy} onClick={handleClick}>
        {busy ? 'Setting…' : 'Set pairing'}
      </Button>
      {err && <span className="text-xs text-red-600">{err}</span>}
    </div>
  );
}

export default function MenuIntelligencePage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const navigate = useNavigate();

  const [restaurant, setRestaurant] = useState(null);
  const [restaurantLoaded, setRestaurantLoaded] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [limitNote, setLimitNote] = useState('');
  const [appliedPairs, setAppliedPairs] = useState(() => new Set());

  useEffect(() => {
    axios.get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null))
      .finally(() => setRestaurantLoaded(true));
  }, []);

  const load = useCallback(
    async (refresh = false) => {
      if (!restaurantId) return;
      try {
        if (refresh) setRefreshing(true);
        else setLoading(true);
        setError('');
        setLimitNote('');
        const params = refresh ? { refresh: 'true' } : {};
        const { data } = await axios.get(`/restaurants/${restaurantId}/menu/intelligence`, { params });
        setData(data);
      } catch (e) {
        if (e.response?.status === 429) {
          setLimitNote(e.response?.data?.error || 'Daily AI limit reached');
        } else {
          setError(e.response?.data?.error || 'Failed to load menu intelligence');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [restaurantId]
  );

  useEffect(() => {
    if (!restaurantId || !restaurantLoaded) return;
    if (!hasPlanFeature(restaurant, 'analytics')) {
      setLoading(false);
      return;
    }
    load(false);
  }, [restaurantId, restaurantLoaded, restaurant, load]);

  const markApplied = (key) => setAppliedPairs((prev) => new Set(prev).add(key));

  const goToCombo = (itemIds, price) => {
    navigate(`/offers?prefill=combo&items=${itemIds.join(',')}&price=${price || ''}`);
  };

  if (!restaurantId) return null;

  if (restaurantLoaded && !hasPlanFeature(restaurant, 'analytics')) {
    return (
      <div className="mx-auto max-w-4xl">
        <PageHeader title="Menu Intelligence" description="AI analysis of how your menu actually sells." />
        <Card>
          <h3 className="text-lg font-semibold text-gray-900">Upgrade to unlock Menu Intelligence</h3>
          <p className="mt-2 text-sm text-gray-600">
            Menu Intelligence — AI combo suggestions, upsell pairing, and revenue analytics — is available on plans
            that include Analytics.
          </p>
          <Link to="/settings" className="mt-4 inline-block">
            <Button size="sm">View plans</Button>
          </Link>
        </Card>
      </div>
    );
  }

  const headerActions = data ? (
    <div className="flex items-center gap-3">
      {data.mode && (
        <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${MODE_LABELS[data.mode]?.color || 'bg-gray-100 text-gray-700'}`}>
          {MODE_LABELS[data.mode]?.label || data.mode}
        </span>
      )}
      <span className="text-xs text-gray-400">Updated {relativeTime(data.generatedAt)}</span>
      {user?.role === 'owner' && (
        <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => load(true)}>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      )}
    </div>
  ) : null;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Menu Intelligence"
        description="AI analysis of how your menu actually sells."
        actions={headerActions}
      />

      {limitNote && <Alert variant="warning" className="mb-4">{limitNote}</Alert>}
      {error && <Alert variant="error" className="mb-4">{error}</Alert>}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-32 rounded-xl" />
        </div>
      ) : !data ? (
        !error && <Alert variant="info">No intelligence data available. Add menu items and come back.</Alert>
      ) : (
        <div className="space-y-6">
          {data.mode && (
            <p className="text-xs text-gray-400">{MODE_LABELS[data.mode]?.desc} · {data.orderCount} orders in last 30 days</p>
          )}

          {/* AI panel */}
          {data.ai && (
            <Card>
              <h3 className="text-lg font-bold text-gray-900">{data.ai.headline}</h3>
              <p className="mt-1 text-sm text-gray-600">{data.ai.narrative}</p>

              {data.ai.actions?.length > 0 && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {data.ai.actions.map((action, i) => {
                    let ctaLabel = 'Open in Menu';
                    let onClick = () => navigate('/menu');
                    if (action.type === 'create_combo') {
                      ctaLabel = 'Create combo';
                      onClick = () => goToCombo(action.itemIds, action.suggestedPrice);
                    }
                    return (
                      <div key={i} className="p-3 rounded-lg border border-gray-200 bg-white">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-gray-800">{action.title}</p>
                          <span className={`shrink-0 px-2 py-0.5 rounded-full text-[11px] font-semibold ${IMPACT_STYLES[action.impact] || IMPACT_STYLES.low}`}>
                            {action.impact || 'low'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-gray-500">{action.rationale}</p>
                        <div className="mt-3 flex justify-end">
                          {action.type === 'set_pairing' && action.partnerItemId ? (
                            <SetPairingButton
                              restaurantId={restaurantId}
                              triggerId={action.itemIds[0]}
                              suggestId={action.partnerItemId}
                              applied={appliedPairs}
                              onApplied={markApplied}
                            />
                          ) : (
                            <Button size="sm" onClick={onClick}>{ctaLabel}</Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          )}

          {/* Bought Together */}
          {data.boughtTogether?.length > 0 && (
            <Card title="Bought Together">
              <div className="space-y-3">
                {data.boughtTogether.map((row, i) => (
                  <div key={i} className="p-3 rounded-lg border border-gray-100 bg-gray-50">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-gray-800">{row.a.name} + {row.b.name}</p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                          {row.source === 'orders' ? (
                            <span className="font-medium text-gray-700">{row.lift}× · {Math.round(row.confidence * 100)}%</span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded-full bg-gray-200 text-gray-600 text-[11px] font-semibold">suggested</span>
                          )}
                          {row.coCount > 0 && <span>bought together {row.coCount}×</span>}
                        </div>
                        {row.source === 'foodgraph' && (
                          <p className="mt-1 text-xs text-gray-400 italic">based on food pairing (limited history)</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button size="sm" onClick={() => goToCombo([row.a.id, row.b.id], row.suggestedComboPrice)}>
                          Create combo
                        </Button>
                        <SetPairingButton
                          restaurantId={restaurantId}
                          triggerId={row.a.id}
                          suggestId={row.b.id}
                          applied={appliedPairs}
                          onApplied={markApplied}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Missed Attach */}
          {data.missedAttach?.filter((m) => m.partner).length > 0 && (
            <Card title="Missed Attach">
              <div className="space-y-3">
                {data.missedAttach.filter((m) => m.partner).map((m, i) => (
                  <div key={i} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-3 rounded-lg border border-gray-100 bg-gray-50">
                    <div>
                      <p className="text-sm font-medium text-gray-800">{m.item.name}</p>
                      <p className="text-xs text-gray-500">
                        usually bought alone ({Math.round(m.item.attachRate * 100)}% attach, {m.item.itemOrders} orders)
                      </p>
                      <p className="text-xs text-gray-400 mt-0.5">Best partner: {m.partner.name}</p>
                    </div>
                    <SetPairingButton
                      restaurantId={restaurantId}
                      triggerId={m.item.id}
                      suggestId={m.partner.id}
                      applied={appliedPairs}
                      onApplied={markApplied}
                    />
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Menu Performance */}
          {data.performance && (
            <Card title="Menu Performance">
              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Anchors</h4>
                  <ul className="space-y-1.5">
                    {(data.performance.anchors || []).length === 0 && <li className="text-xs text-gray-400">None yet</li>}
                    {(data.performance.anchors || []).map((it) => (
                      <li key={it.id} className="flex items-center justify-between text-sm">
                        <span className="text-gray-700 truncate">{it.name}</span>
                        <span className="text-xs text-gray-400 shrink-0 ml-2">{it.qty} sold</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Hidden Gems</h4>
                  <ul className="space-y-1.5">
                    {(data.performance.hiddenGems || []).length === 0 && <li className="text-xs text-gray-400">None yet</li>}
                    {(data.performance.hiddenGems || []).map((it) => (
                      <li key={it.id} className="flex items-center justify-between text-sm">
                        <span className="text-gray-700 truncate">{it.name}</span>
                        <span className="text-xs text-gray-400 shrink-0 ml-2">{Math.round(it.attachRate * 100)}% attach</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Dead Weight</h4>
                  <ul className="space-y-1.5">
                    {(data.performance.deadWeight || []).length === 0 && <li className="text-xs text-gray-400">None</li>}
                    {(data.performance.deadWeight || []).map((it) => (
                      <li key={it.id} className="flex items-center justify-between text-sm">
                        <span className="text-gray-700 truncate">{it.name}</span>
                        <span className="text-xs text-gray-400 shrink-0 ml-2">{it.velocity}/day</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {data.categoryMix?.length > 0 && (
                <div className="mt-6">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3">Category Mix (revenue share)</h4>
                  <div className="space-y-2">
                    {data.categoryMix.map((cat) => (
                      <div key={cat.categoryType} className="flex items-center gap-3">
                        <span className="text-xs text-gray-500 w-32 truncate text-right">{formatCategoryType(cat.categoryType)}</span>
                        <div className="flex-1 h-5 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${CATEGORY_COLORS[cat.categoryType] || 'bg-gray-400'}`}
                            style={{ width: `${Math.max(2, cat.revenueShare * 100)}%` }}
                          />
                        </div>
                        <span className="text-xs font-medium text-gray-700 w-28 text-right">
                          ₹{cat.revenue} · {Math.round(cat.revenueShare * 100)}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* Menu setup gaps (secondary) */}
          {(data.setup?.categoryGaps?.length > 0 || data.setup?.priceGaps?.length > 0) && (
            <Card title="Menu Setup">
              <div className="space-y-2">
                {data.setup.categoryGaps.map((gap, i) => (
                  <Alert key={`cat-${i}`} variant={gap.severity === 'warning' ? 'warning' : 'info'}>{gap.message}</Alert>
                ))}
                {data.setup.priceGaps.map((gap, i) => (
                  <Alert key={`price-${i}`} variant="info">{gap.message}</Alert>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
