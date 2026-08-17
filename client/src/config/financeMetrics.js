/**
 * Mirrors server/src/config/financeMetrics.js — the SERVER is the source of
 * truth and enforces these; this copy exists only so the UI can label and
 * format a target without a round trip.
 *
 * Kept honest by the drift guard in __tests__/financeMetrics.test.js. The
 * chain groupModules mirror shipped without one and silently lost a whole
 * module, which broke the console nav for every executive.
 */
export const FINANCE_METRICS = [
  { key: 'revenue', label: 'Revenue', kind: 'money', direction: 'min' },
  { key: 'grossProfit', label: 'Gross profit', kind: 'money', direction: 'min' },
  { key: 'netProfit', label: 'Net profit', kind: 'money', direction: 'min' },
  { key: 'cogs', label: 'COGS', kind: 'money', direction: 'max' },
  { key: 'labour', label: 'Labour', kind: 'money', direction: 'max' },
  { key: 'operating', label: 'Operating cost', kind: 'money', direction: 'max' },
  { key: 'grossMarginPct', label: 'Gross margin', kind: 'ratio', direction: 'min' },
  { key: 'netMarginPct', label: 'Net margin', kind: 'ratio', direction: 'min' },
  { key: 'foodCostPct', label: 'Food cost', kind: 'ratio', direction: 'max' },
];

export const FINANCE_METRIC_KEYS = FINANCE_METRICS.map((m) => m.key);

// No `financeMetric(key)` lookup here — the server's copy
// (server/src/config/financeMetrics.js) is what every write path actually
// enforces; this file exists only to label and format on the client, and
// nothing on the client ever looked a metric up by key. PnlTab builds its own
// small Map from FINANCE_METRICS where it needs one.
