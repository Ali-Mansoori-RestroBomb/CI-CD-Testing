// client/src/pages/superadmin/FinderInsightsPage.jsx
import { useState, useEffect } from 'react';
import {
  getOverview, getDemandGap, getRestaurantDemand, getSearchIntel, getConciergeGroup, getFunnel,
} from '../../api/finderInsights.js';
import OverviewTab from './finderInsights/OverviewTab.jsx';
import FunnelTab from './finderInsights/FunnelTab.jsx';
import DemandGapTab from './finderInsights/DemandGapTab.jsx';
import RestaurantDemandTab from './finderInsights/RestaurantDemandTab.jsx';
import SearchIntelTab from './finderInsights/SearchIntelTab.jsx';
import ConciergeGroupTab from './finderInsights/ConciergeGroupTab.jsx';
import MarketingTab from './finderInsights/MarketingTab.jsx';
import ReceiptsTab from './finderInsights/ReceiptsTab.jsx';

const WINDOWS = [7, 30, 90];

// Tab registry — each entry: key, label, fetch(days)->Promise<data>, Component({data}).
// Tabs are added across Tasks 3–7; the shell renders whatever is registered.
const TABS = [
  { key: 'overview', label: 'Overview', fetch: getOverview, Component: OverviewTab },
  { key: 'funnel', label: 'Funnel', fetch: getFunnel, Component: FunnelTab },
  { key: 'demand-gap', label: 'Demand Gap', fetch: getDemandGap, Component: DemandGapTab },
  { key: 'restaurant-demand', label: 'Restaurant Demand', fetch: getRestaurantDemand, Component: RestaurantDemandTab },
  { key: 'search-intel', label: 'Search Intelligence', fetch: getSearchIntel, Component: SearchIntelTab },
  { key: 'concierge-group', label: 'Concierge & Group', fetch: getConciergeGroup, Component: ConciergeGroupTab },
  // Interactive tab — owns its own data + actions (compose + send a push).
  { key: 'marketing', label: 'Marketing', Component: MarketingTab, interactive: true },
  // Interactive tab — fetches both receipt-funnel + area-trend with its own controls.
  { key: 'receipts', label: 'Receipts', Component: ReceiptsTab, interactive: true },
];

export default function FinderInsightsPage() {
  const [tab, setTab] = useState('overview');
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const active = TABS.find((t) => t.key === tab) || TABS[0];

  useEffect(() => {
    if (active.interactive) { setLoading(false); setError(''); return undefined; }
    let cancelled = false;
    setLoading(true); setError(''); setData(null);
    active.fetch(days)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setError('Could not load — the finder analytics service may be unavailable.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tab, days]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-gray-900">Finder Insights</h1>
        {!active.interactive && (
          <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
            {WINDOWS.map((w) => (
              <button key={w} onClick={() => setDays(w)}
                className={`rounded-md px-3 py-1 text-sm ${days === w ? 'bg-white shadow font-medium' : 'text-gray-500'}`}>
                {w}d
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-gray-200">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? 'border-orange-500 font-medium text-gray-900' : 'border-transparent text-gray-500'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {active.interactive ? (
        <active.Component />
      ) : (
        <>
          {loading && (
            <div className="flex h-64 items-center justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
            </div>
          )}
          {!loading && error && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">{error}</div>
          )}
          {!loading && !error && <active.Component data={data} />}
        </>
      )}
    </div>
  );
}
