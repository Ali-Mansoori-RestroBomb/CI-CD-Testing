/**
 * Today's Report card — dashboard operational truth.
 *
 * Phase 1: restro layout only (KPI strip + channel breakdown + payment split + top items).
 * Other segments fall back to the same layout for now; Phase 2 adds per-segment variants.
 *
 * Fetches GET /restaurants/:rid/orders/today-summary and refetches every 30s.
 * No socket live-updates in Phase 1 (deferred to Phase 3).
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { getTodaySummary } from '../../api/todayReport.js';
import { getLabels } from '../../utils/labels.js';
import KpiStrip from './todayReport/KpiStrip.jsx';
import ChannelBreakdown from './todayReport/ChannelBreakdown.jsx';
import PaymentBreakdown from './todayReport/PaymentBreakdown.jsx';
import TopItemsList from './todayReport/TopItemsList.jsx';

const REFRESH_MS = 30_000;

function formatAsOf(date = new Date()) {
  try {
    return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

export default function TodayReportCard({ restaurantId, segment }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [asOf, setAsOf] = useState(() => formatAsOf());
  const mounted = useRef(true);

  const fetchSummary = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const { data: payload } = await getTodaySummary(restaurantId);
      if (!mounted.current) return;
      setData(payload);
      setAsOf(formatAsOf());
      setError('');
    } catch (err) {
      if (!mounted.current) return;
      const msg = err?.response?.data?.error || "Couldn't load today's report";
      setError(msg);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    mounted.current = true;
    fetchSummary();
    const id = setInterval(fetchSummary, REFRESH_MS);
    return () => {
      mounted.current = false;
      clearInterval(id);
    };
  }, [fetchSummary]);

  const labels = getLabels(segment);

  if (loading && !data) {
    return (
      <div className="mb-8 rounded-2xl border border-gray-100 bg-white p-6 shadow-card">
        <div className="mb-4 h-5 w-40 animate-pulse rounded bg-gray-100" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-gray-100" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mb-8 rounded-2xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">
        {error}
      </div>
    );
  }

  const totals = data?.totals || {};
  const hasActivity = (totals.orders || 0) > 0 || (totals.cancelled || 0) > 0;

  return (
    <section className="mb-8">
      <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">Today&apos;s report</h2>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span className="inline-flex h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
          <span>
            As of {asOf} · <span className="text-gray-400">refreshes every 30s</span>
          </span>
        </div>
      </header>

      <KpiStrip totals={totals} labels={labels} />

      {!hasActivity ? (
        <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50 p-6 text-center text-sm text-gray-500">
          No orders booked yet today. Numbers will populate as orders come in.
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <ChannelBreakdown byChannel={data?.byChannel} />
          <PaymentBreakdown byPayment={data?.byPayment} />
          <div className="md:col-span-2">
            <TopItemsList items={data?.topItems} />
          </div>
        </div>
      )}
    </section>
  );
}
