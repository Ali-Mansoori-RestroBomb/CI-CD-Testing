/**
 * The P&L metrics a chain target can be attached to.
 *
 * `direction` is a property of the METRIC, never a user choice: a 40% food cost
 * is not the good outcome under any chain's strategy. Making it configurable
 * would only let someone mis-set a target into being permanently green.
 *
 * `kind` decides how the stored number is read:
 *   money — rupees PER DAY, compared against value × days-in-range
 *   ratio — a percentage, compared as-is over any range
 * Storing money per-day is why one number in the database has exactly one
 * meaning whatever date range the screen happens to be showing.
 *
 * Every key here must exist on a P&L branch row — see the test.
 *
 * NO IMPORTS. The client mirror's drift guard loads this file directly, the
 * same way client/src/config/__tests__/groupModules.test.js loads its server
 * counterpart. An import of anything server-only would break that.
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

const BY_KEY = new Map(FINANCE_METRICS.map((m) => [m.key, m]));

/** @returns {object|null} the metric definition, or null if the key is unknown. */
export function financeMetric(key) {
  return BY_KEY.get(String(key ?? '')) || null;
}
