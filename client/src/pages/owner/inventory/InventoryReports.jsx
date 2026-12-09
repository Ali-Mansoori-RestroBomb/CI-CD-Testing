/**
 * InventoryReports — Stock movement report page (Task 7)
 *
 * Reuses the EXACT endpoint + CSV logic from InventoryPage.jsx StockReportTab.
 * UI redesigned: orange #ea580c primary, color-coded columns, inline SVG icons.
 * NO emoji. NO external icon library.
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Button from '../../../components/ui/Button.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';

// ---------------------------------------------------------------------------
// Helpers (exact copies from InventoryPage.jsx — DO NOT diverge from endpoint logic)
// ---------------------------------------------------------------------------

const todayYmd = () => new Date().toLocaleDateString('en-CA');

/**
 * BUG-016: the report silently showed today's data for a future date/month/
 * year with no indication anything was wrong. YYYY-MM-DD / YYYY-MM strings
 * compare correctly with plain string comparison (lexicographic == chronological
 * for a fixed-width, zero-padded format), so no Date parsing is needed here.
 */
export function isFuturePeriod(period, date, today = todayYmd()) {
  if (!date) return false;
  if (period === 'yearly') return Number(date) > Number(today.slice(0, 4));
  if (period === 'monthly') return String(date) > today.slice(0, 7);
  return String(date) > today;
}

const stockReportDefault = (period) => {
  const ymd = todayYmd();
  if (period === 'monthly') return ymd.slice(0, 7);
  if (period === 'yearly') return ymd.slice(0, 4);
  return ymd;
};

function fmtQty(n, unit) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) < 0.0005) return unit ? `0 ${unit}` : '0';
  const s = v.toLocaleString(undefined, { maximumFractionDigits: 3 });
  return unit ? `${s} ${unit}` : s;
}

function fmtSigned(n, unit) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  if (Math.abs(v) < 0.0005) return unit ? `0 ${unit}` : '0';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toLocaleString(undefined, { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ''}`;
}

function downloadCsv(filename, rows, headers) {
  const esc = (v) => {
    let s = v == null ? '' : String(v);
    // CSV formula-injection guard (CWE-1236): a cell a spreadsheet would execute
    // as a formula gets a leading single-quote. Skip genuine numbers (e.g. -5)
    // so numeric columns stay numeric.
    if (/^[=+@\t\r]/.test(s) || (s[0] === '-' && Number.isNaN(Number(s)))) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = [
    headers.map((h) => esc(h.label)).join(','),
    ...rows.map((r) => headers.map((h) => esc(h.value(r))).join(',')),
  ].join('\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Inline SVG icons
// ---------------------------------------------------------------------------

function IconArrowLeft() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    </svg>
  );
}

function IconDownload() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function IconRefresh() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </svg>
  );
}

function IconBarChart() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="18" y1="20" x2="18" y2="10" />
      <line x1="12" y1="20" x2="12" y2="4" />
      <line x1="6" y1="20" x2="6" y2="14" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Skeleton loader
// ---------------------------------------------------------------------------

function TableSkeleton() {
  return (
    <div className="animate-pulse space-y-2 p-4">
      <div className="h-8 rounded bg-gray-100" />
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="h-12 rounded bg-gray-50" />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export default function InventoryReports() {
  const navigate = useNavigate();
  // useRestaurant() reads `null` on the render BEFORE the restaurant has
  // loaded (context/RestaurantContext.jsx). A hard reload lands on exactly
  // that render, so destructuring it directly crashed the whole page
  // ("Cannot destructure property '_id' of 'null'") — BUG-018.
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;

  const [period, setPeriod] = useState('daily');
  const [date, setDate] = useState(() => stockReportDefault('daily'));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handlePeriodChange = (next) => {
    setPeriod(next);
    setDate(stockReportDefault(next));
  };

  // EXACT endpoint reuse from StockReportTab
  const fetchReport = useCallback(() => {
    if (!restaurantId) return;
    // BUG-016: a future date/month/year used to fetch and display TODAY's
    // report with no indication the selection was invalid. Refuse it outright
    // instead — the `max` on each picker below stops the native calendar
    // getting here in most browsers, but a manually-typed value can still
    // reach this point, so the real guard has to live here, not just in the
    // input's `max` attribute.
    if (isFuturePeriod(period, date)) {
      setError(`That ${period === 'yearly' ? 'year' : period === 'monthly' ? 'month' : 'date'} hasn't happened yet — pick today or earlier.`);
      return;
    }
    setLoading(true);
    setError('');
    axios
      .get(`/restaurants/${restaurantId}/inventory/stock-report`, { params: { period, date } })
      .then(({ data: res }) => setData(res))
      .catch(() => setError('Failed to load report. Please try again.'))
      .finally(() => setLoading(false));
  }, [restaurantId, period, date]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const rows = data?.rows ?? [];
  const totals = data?.totals ?? {};
  const hasRows = rows.length > 0;
  const anyAdjusted = rows.some((r) => Math.abs(Number(r.adjusted) || 0) > 0.0005);
  const anyVariance = rows.some((r) => Math.abs(Number(r.variance) || 0) > 0.0005);

  const periodLabel =
    period === 'yearly' ? `Year ${date}` :
    period === 'monthly' ? `Month of ${date}` :
    `Day of ${date}`;

  // EXACT CSV logic reuse from StockReportTab
  const exportCsv = () => {
    if (!hasRows) return;
    const headers = [
      { label: 'Ingredient', value: (r) => r.name },
      { label: 'Unit', value: (r) => r.unit || '' },
      { label: 'Opening', value: (r) => r.opening },
      { label: 'Purchased', value: (r) => r.purchased },
      { label: 'Produced', value: (r) => r.produced },
      { label: 'Received (total)', value: (r) => r.received },
      { label: 'Consumed', value: (r) => r.consumed },
      { label: 'Wasted', value: (r) => r.wasted },
      { label: 'Adjusted', value: (r) => r.adjusted },
      { label: 'Closing', value: (r) => r.closing },
      { label: 'Live stock', value: (r) => r.currentStock },
      { label: 'Variance', value: (r) => r.variance },
    ];
    downloadCsv(`stock-report-${period}-${date}.csv`, rows, headers);
  };

  // Summary stats derived from data
  const totalReceived = Number(totals.received) || 0;
  const totalConsumed = Number(totals.consumed) || 0;
  const totalWasted = Number(totals.wasted) || 0;

  return (
    <div className="space-y-6">
      {/* Page header with back link */}
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <span className="text-orange-600">
              <IconBarChart />
            </span>
            Stock Report
          </span>
        }
        description={`Movement report — ${periodLabel}${data?.timezone ? ` · ${data.timezone}` : ''}`}
        actions={
          <button
            type="button"
            onClick={() => navigate('/inventory')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-600 shadow-sm transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-2 cursor-pointer"
          >
            <IconArrowLeft />
            Back to Inventory
          </button>
        }
      />

      {/* Error banner */}
      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Controls card */}
      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          {/* Period selector */}
          <div>
            <label htmlFor="report-period" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">
              Period
            </label>
            <select
              id="report-period"
              aria-label="Period"
              value={period}
              onChange={(e) => handlePeriodChange(e.target.value)}
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 cursor-pointer"
            >
              <option value="daily">Daily</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>

          {/* Date input — type changes with period */}
          <div>
            <label htmlFor="report-date" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500">
              {period === 'yearly' ? 'Year' : period === 'monthly' ? 'Month' : 'Date'}
            </label>
            {period === 'yearly' ? (
              <input
                id="report-date"
                type="number"
                min="2020"
                // BUG-016: was a hardcoded 2100 — a report page has no business
                // offering 70+ future years. This still only locks the spinner
                // UI, not a typed value; fetchReport's isFuturePeriod check is
                // the real guard (see its comment).
                max={todayYmd().slice(0, 4)}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-28 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            ) : (
              <input
                id="report-date"
                type={period === 'monthly' ? 'month' : 'date'}
                // BUG-016: caps the native calendar/month picker at today, in
                // whichever browsers honour it for a manually-typed value too.
                max={period === 'monthly' ? todayYmd().slice(0, 7) : todayYmd()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 shadow-sm transition focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20"
              />
            )}
          </div>

          {/* Refresh */}
          <Button
            variant="secondary"
            onClick={fetchReport}
            loading={loading}
            aria-label="Refresh report"
          >
            <IconRefresh />
            Refresh
          </Button>

          {/* Export CSV */}
          <Button
            variant="ghost"
            onClick={exportCsv}
            disabled={!hasRows}
            className="gap-1.5 text-orange-700 hover:bg-orange-50 focus:ring-orange-500"
          >
            <IconDownload />
            Export CSV
          </Button>
        </div>
      </Card>

      {/* Summary strip — visible once data loaded */}
      {hasRows && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <SummaryTile label="Ingredients" value={`${rows.length} ingredient${rows.length !== 1 ? 's' : ''}`} accent="orange" />
          <SummaryTile label="Total Received" value={fmtQty(totalReceived)} accent="green" />
          <SummaryTile label="Total Consumed" value={fmtQty(totalConsumed)} accent="gray" />
          <SummaryTile label="Total Wasted" value={fmtQty(totalWasted)} accent="amber" />
        </div>
      )}

      {/* Table / empty / skeleton */}
      {loading && !data ? (
        <Card padding="none">
          <TableSkeleton />
        </Card>
      ) : !hasRows && !loading ? (
        <Card className="py-12 text-center">
          <p className="text-sm text-gray-500">
            No ingredients to report on yet. Add ingredients and record activity to see movement here.
          </p>
        </Card>
      ) : hasRows ? (
        <Card padding="none">
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-gray-50 text-left">
                  <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Ingredient
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Opening
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-emerald-700">
                    Received
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Consumed
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-amber-700">
                    Wasted
                  </th>
                  {anyAdjusted && (
                    <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-500">
                      Adjusted
                    </th>
                  )}
                  <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wide text-gray-700">
                    Closing
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((r) => {
                  const hasVariance = Math.abs(Number(r.variance) || 0) > 0.0005;
                  const receivedTitle = [
                    r.purchased ? `Purchased: ${fmtQty(r.purchased, r.unit)}` : null,
                    r.produced ? `Produced: ${fmtQty(r.produced, r.unit)}` : null,
                  ].filter(Boolean).join(' · ') || 'No receipts';

                  return (
                    <tr key={r.ingredientId} className="transition-colors duration-150 hover:bg-orange-50/30">
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{r.name}</div>
                        {r.unit && <div className="text-xs text-gray-400">{r.unit}</div>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-600">
                        {fmtQty(r.opening, r.unit)}
                      </td>
                      <td
                        className="px-4 py-3 text-right tabular-nums font-medium text-emerald-700"
                        title={receivedTitle}
                      >
                        {fmtQty(r.received, r.unit)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                        {fmtQty(r.consumed, r.unit)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-amber-700">
                        {fmtQty(r.wasted, r.unit)}
                      </td>
                      {anyAdjusted && (
                        <td className="px-4 py-3 text-right tabular-nums text-gray-600">
                          {fmtSigned(r.adjusted, r.unit)}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right">
                        <div className="tabular-nums font-semibold text-gray-900">
                          {fmtQty(r.closing, r.unit)}
                        </div>
                        {hasVariance && (
                          <Badge
                            variant="warning"
                            className="mt-0.5 font-mono text-[10px]"
                            title="Difference between closing and live stock — usually means activity happened after the report period."
                          >
                            live {fmtSigned(r.variance, r.unit)}
                          </Badge>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold text-sm text-gray-700">
                  <td className="px-4 py-3 text-gray-900">
                    Total ({rows.length})
                  </td>
                  <td className="px-4 py-3" />
                  <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                    {fmtQty(totals.received)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-gray-700">
                    {fmtQty(totals.consumed)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-amber-700">
                    {fmtQty(totals.wasted)}
                  </td>
                  {anyAdjusted && (
                    <td className="px-4 py-3 text-right tabular-nums text-gray-600">
                      {fmtSigned(totals.adjusted)}
                    </td>
                  )}
                  <td className="px-4 py-3" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Legend footnote */}
          <div className="border-t border-gray-100 px-4 py-3 text-xs text-gray-400">
            <strong className="text-gray-500">Received</strong> = purchases + preparations produced.{' '}
            <strong className="text-gray-500">Consumed</strong> = sold in orders + used as raw ingredients in preparations.
            {anyVariance &&
              ' The "live" chip on closing means stock changed after the selected period — totals still reflect the period itself.'}
          </div>
        </Card>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary tile sub-component
// ---------------------------------------------------------------------------

const ACCENT_CLASSES = {
  orange: 'border-orange-200 bg-orange-50 text-orange-800',
  green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  gray: 'border-gray-200 bg-gray-50 text-gray-800',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
};

function SummaryTile({ label, value, accent = 'gray' }) {
  return (
    <div className={`rounded-xl border px-4 py-3 ${ACCENT_CLASSES[accent] || ACCENT_CLASSES.gray}`}>
      <div className="text-xs font-medium uppercase tracking-wide opacity-70">{label}</div>
      <div className="mt-0.5 text-base font-semibold tabular-nums">{value}</div>
    </div>
  );
}
