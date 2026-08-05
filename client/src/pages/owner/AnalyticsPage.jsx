import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { getLabels } from '../../utils/labels.js';
import { resolvePreset, weekdayName } from './analytics/periodPresets.js';
import { businessToday } from '../../utils/businessDay.js';
import { buildAnalyticsPdf } from './analytics/analyticsPdf.js';
import PeriodSwitch from './analytics/PeriodSwitch.jsx';
import HeroSummary from './analytics/HeroSummary.jsx';
import KpiRow from './analytics/KpiRow.jsx';
import Movers from './analytics/Movers.jsx';
import SectionGroup from './analytics/SectionGroup.jsx';
import SalesOrders from './analytics/SalesOrders.jsx';
import MenuSection from './analytics/MenuSection.jsx';
import ZoneSection from './analytics/ZoneSection.jsx';
import CustomersSection from './analytics/CustomersSection.jsx';
import OperationsSection from './analytics/OperationsSection.jsx';

export default function AnalyticsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [restaurant, setRestaurant] = useState(null);
  const [period, setPeriod] = useState(() => ({ preset: 'month', ...resolvePreset('month', businessToday(null)) }));
  const [overview, setOverview] = useState(null);
  const [dishes, setDishes] = useState([]);
  const [movers, setMovers] = useState(null);
  const [segments, setSegments] = useState(null);
  const [sizeBreakdown, setSizeBreakdown] = useState([]);
  const [zones, setZones] = useState(null);
  const [upsellStats, setUpsellStats] = useState(null);
  const [profitability, setProfitability] = useState([]);
  const [purchaseSuggestions, setPurchaseSuggestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const { from, to, granularity } = period;
  const labels = getLabels(restaurant?.segment);
  const isCafe = restaurant?.segment === 'cafe';

  const periodLabel = period.preset === 'today' ? 'today'
    : period.preset === 'yesterday' ? 'yesterday'
    : period.preset === 'week' ? 'this week'
    : period.preset === 'month' ? 'this month'
    : granularity === 'day' ? `on ${from}`
    : `${from} to ${to}`;
  const comparisonLabel = granularity === 'day' ? `last ${weekdayName(from)}`
    : period.preset === 'week' ? 'last week'
    : period.preset === 'month' ? 'last month'
    : 'the previous period';

  // Once the restaurant (tz + operating hours) is known, re-anchor a preset period on
  // the BUSINESS day so late-night hours resolve to the correct day (not calendar).
  useEffect(() => {
    if (!restaurant) return;
    setPeriod((p) => (p.preset && p.preset !== 'custom')
      ? { ...p, ...resolvePreset(p.preset, businessToday(restaurant)) }
      : p);
  }, [restaurant]);

  useEffect(() => {
    if (!restaurantId) return;
    axios.get('/restaurants/me')
      .then((meRes) => {
        setRestaurant(meRes.data);
        if (!hasPlanFeature(meRes.data, 'analytics')) { setLoading(false); return; }
        setLoading(true);
        const cafe = meRes.data?.segment === 'cafe';
        return Promise.all([
          axios.get(`/restaurants/${restaurantId}/analytics/overview`, { params: { from, to } }),
          axios.get(`/restaurants/${restaurantId}/analytics/dishes`, { params: { from, to, labels: 'true' } }),
          axios.get(`/restaurants/${restaurantId}/analytics/customer-segments`, { params: { from, to } }).catch(() => ({ data: null })),
          cafe ? axios.get(`/restaurants/${restaurantId}/analytics/size-breakdown`, { params: { from, to } }).catch(() => ({ data: [] })) : Promise.resolve({ data: [] }),
          // Reuses the sales 'zones' report rather than a second implementation of
          // the AC/Non-AC split. Tolerates failure — analytics must still render.
          axios.get(`/restaurants/${restaurantId}/reports/sales/zones`, { params: { from, to, format: 'json' } }).catch(() => ({ data: null })),
          axios.get(`/restaurants/${restaurantId}/analytics/upsell`, { params: { from, to } }).catch(() => ({ data: null })),
          axios.get(`/restaurants/${restaurantId}/analytics/profitability`, { params: { from, to } }).catch(() => ({ data: [] })),
          axios.get(`/restaurants/${restaurantId}/analytics/purchase-suggestions`).catch(() => ({ data: [] })),
        ])
          .then(([overviewRes, dishesRes, segmentsRes, sizeRes, zonesRes, upsellRes, profitRes, suggestRes]) => {
            setOverview(overviewRes.data);
            setDishes(dishesRes.data?.dishes ?? []);
            setMovers(dishesRes.data?.movers ?? null);
            setSegments(segmentsRes.data);
            setSizeBreakdown(sizeRes?.data ?? []);
            setZones(zonesRes?.data ?? null);
            setUpsellStats(upsellRes?.data ?? null);
            setProfitability(profitRes?.data ?? []);
            setPurchaseSuggestions(suggestRes?.data ?? []);
          })
          .catch((err) => setError(err.response?.status === 403 ? 'Upgrade to Growth to access Analytics.' : 'Failed to load analytics'))
          .finally(() => setLoading(false));
      })
      .catch(() => { setError('Failed to load restaurant'); setLoading(false); });
  }, [restaurantId, from, to]);

  const handleExportPdf = () => {
    const doc = buildAnalyticsPdf({
      restaurant, period, periodLabel, comparisonLabel,
      overview, dishes, movers, segments, upsellStats, profitability, purchaseSuggestions, labels,
      generatedOn: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
    });
    const slug = (restaurant?.name || 'analytics').replace(/\s+/g, '-').toLowerCase();
    doc.save(`${slug}-analytics-${from}-${to}.pdf`);
  };

  const canAnalytics = restaurant && hasPlanFeature(restaurant, 'analytics');

  if (restaurant && !canAnalytics) {
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader title="Analytics" description="How your restaurant is doing — in plain numbers." />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade to Growth to access Analytics.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade your plan.</p>
        </Card>
      </div>
    );
  }

  const exportBtn = !loading && overview ? (
    <button type="button" onClick={handleExportPdf} style={{ minHeight: 44 }}
      className="rounded-xl border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-700 transition hover:bg-gray-50">
      Export PDF
    </button>
  ) : null;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Analytics" description="How your restaurant is doing — pick a period and see." actions={exportBtn} />

      <PeriodSwitch value={period} onChange={setPeriod} todayYmd={businessToday(restaurant)} />

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}

      {loading ? (
        <>
          <Skeleton className="mb-4 h-28 w-full rounded-2xl" />
          <div className="mb-4 grid grid-cols-3 gap-3">
            <Skeleton className="h-24 rounded-2xl" /><Skeleton className="h-24 rounded-2xl" /><Skeleton className="h-24 rounded-2xl" />
          </div>
          <Skeleton className="mb-4 h-64 w-full rounded-2xl" />
        </>
      ) : (
        <>
          <HeroSummary overview={overview} periodLabel={periodLabel} comparisonLabel={comparisonLabel} />
          <KpiRow overview={overview} comparisonLabel={`vs ${comparisonLabel}`} />
          <Movers movers={movers} />

          <SectionGroup title="Sales &amp; orders">
            <SalesOrders overview={overview} granularity={granularity} />
          </SectionGroup>

          {zones?.hasAcZone && (
            <SectionGroup title="AC / Non-AC seating">
              <ZoneSection zones={zones} />
            </SectionGroup>
          )}

          <SectionGroup title="Menu">
            <MenuSection dishes={dishes} profitability={profitability} sizeBreakdown={sizeBreakdown} isCafe={isCafe} />
          </SectionGroup>

          <SectionGroup title="Customers">
            <CustomersSection segments={segments} upsellStats={upsellStats} />
          </SectionGroup>

          {purchaseSuggestions.length > 0 && (
            <SectionGroup title="Operations">
              <OperationsSection purchaseSuggestions={purchaseSuggestions} />
            </SectionGroup>
          )}
        </>
      )}
    </div>
  );
}
