/**
 * Today's Report card — dashboard operational truth, now date-navigable.
 *
 * Default = today (live, polls every 30s). The ReportDatePicker lets owners pick any
 * past day or range (this week / this month / last 7 / last 30 / custom). Polling runs
 * only when the selected window includes today (meta.isLive). Un-gated (all plans).
 */

import { useEffect, useState, useCallback, useRef } from 'react';
import { getTodaySummary } from '../../api/todayReport.js';
import { isHubOrigin } from '../../services/hubOrigin.js';
import { getLabels } from '../../utils/labels.js';
import { DEFAULT_SELECTION } from '../../utils/reportDates.js';
import usePullToRefresh from '../../hooks/usePullToRefresh.js';
import PullIndicator from '../ui/PullIndicator.jsx';
import KpiStrip from './todayReport/KpiStrip.jsx';
import ChannelBreakdown from './todayReport/ChannelBreakdown.jsx';
import PaymentBreakdown from './todayReport/PaymentBreakdown.jsx';
import TopItemsList from './todayReport/TopItemsList.jsx';
import ReportDatePicker from './todayReport/ReportDatePicker.jsx';
import ServiceSpeed from './todayReport/ServiceSpeed.jsx';

const REFRESH_MS = 30_000;

function formatAsOf(date = new Date()) {
  try {
    return date.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

function selectionToParams(sel) {
  if (!sel) return {};
  if (sel.kind === 'preset') return { preset: sel.preset };
  if (sel.kind === 'day') return { date: sel.date };
  if (sel.kind === 'range') return { from: sel.from, to: sel.to };
  return {};
}

/**
 * Concrete window anchor for the picker's ‹ › stepping.
 * Day/range selections are self-describing; a preset is only trusted once the server
 * meta reflects THAT preset — otherwise the picker would step off the previous window
 * during an in-flight selection change.
 */
function pickerResolved(sel, meta) {
  if (sel?.kind === 'day' && sel.date) return { from: sel.date, to: sel.date };
  if (sel?.kind === 'range' && sel.from && sel.to) return { from: sel.from, to: sel.to };
  if (sel?.kind === 'preset' && meta && meta.preset === sel.preset) return { from: meta.from, to: meta.to };
  return null;
}

export default function TodayReportCard({ restaurantId, segment, timezone }) {
  const [selection, setSelection] = useState(DEFAULT_SELECTION);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [asOf, setAsOf] = useState(() => formatAsOf());
  const mounted = useRef(true);

  const fetchSummary = useCallback(async () => {
    if (!restaurantId) return;
    // The shop's offline hub has no report to serve (it holds a snapshot and an op-log,
    // not the order history), so asking would only put a raw 503 on the dashboard.
    if (isHubOrigin()) { if (mounted.current) setLoading(false); return; }
    try {
      const params = selectionToParams(selection);
      if (timezone) params.tz = timezone;
      const { data: payload } = await getTodaySummary(restaurantId, params);
      if (!mounted.current) return;
      setData(payload);
      setAsOf(formatAsOf());
      setError('');
    } catch (err) {
      if (!mounted.current) return;
      const msg = err?.response?.data?.error || "Couldn't load the report";
      setError(msg);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [restaurantId, selection, timezone]);

  const pull = usePullToRefresh(fetchSummary);

  useEffect(() => {
    mounted.current = true;
    fetchSummary();
    return () => { mounted.current = false; };
  }, [fetchSummary]);

  // Poll only for live (today-inclusive) windows.
  useEffect(() => {
    if (!data?.meta?.isLive) return undefined;
    const id = setInterval(fetchSummary, REFRESH_MS);
    return () => clearInterval(id);
  }, [data?.meta?.isLive, fetchSummary]);

  const labels = getLabels(segment);
  const meta = data?.meta;
  const isLive = !!meta?.isLive;
  const periodLabel = meta?.label || 'Today';
  const title = isLive ? "Today's report" : `${periodLabel} report`;

  const picker = (
    <ReportDatePicker
      value={selection}
      resolved={pickerResolved(selection, meta)}
      today={meta?.today || null}
      onChange={setSelection}
    />
  );

  if (loading && !data) {
    return (
      <section className="mb-8">
        <PullIndicator state={pull.state} distance={pull.distance} />
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Today&apos;s report</h2>
          {picker}
        </header>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-gray-100" />
          ))}
        </div>
      </section>
    );
  }

  if (isHubOrigin()) {
    return (
      <section className="mb-8">
        <header className="mb-3">
          <h2 className="text-lg font-semibold text-gray-900">Today&apos;s report</h2>
        </header>
        <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
          Reports are not available on the shop hub. They come back on their own once this device returns to the cloud.
        </div>
      </section>
    );
  }

  if (error && !data) {
    return (
      <section className="mb-8">
        <PullIndicator state={pull.state} distance={pull.distance} />
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Today&apos;s report</h2>
          {picker}
        </header>
        <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">{error}</div>
      </section>
    );
  }

  const totals = data?.totals || {};
  const hasActivity = (totals.orders || 0) > 0 || (totals.cancelled || 0) > 0;

  return (
    <section className="mb-8">
      <PullIndicator state={pull.state} distance={pull.distance} />
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <div className="flex flex-wrap items-center gap-3 max-md:w-full max-md:justify-between">
          {isLive ? (
            <div className="flex items-center gap-2 text-xs text-gray-500">
              <span className="inline-flex h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
              <span>As of {asOf} &middot; <span className="text-gray-400">refreshes every 30s</span></span>
            </div>
          ) : (
            <span className="text-xs text-gray-500">Showing {periodLabel}</span>
          )}
          {picker}
        </div>
      </header>

      <KpiStrip totals={totals} labels={labels} isLive={isLive} />

      {!hasActivity ? (
        <div className="mt-4 rounded-xl border border-gray-100 bg-gray-50 p-6 text-center text-sm text-gray-500">
          {isLive
            ? 'No orders booked yet today. Numbers will populate as orders come in.'
            : `No orders on ${periodLabel}.`}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2 max-md:gap-3">
          <ChannelBreakdown byChannel={data?.byChannel} />
          <PaymentBreakdown byPayment={data?.byPayment} />
          <div className="md:col-span-2">
            <ServiceSpeed serviceSpeed={data?.serviceSpeed} />
          </div>
          <div className="md:col-span-2">
            <TopItemsList items={data?.topItems} />
          </div>
        </div>
      )}
    </section>
  );
}
