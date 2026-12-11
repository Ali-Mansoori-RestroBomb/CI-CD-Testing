// The client keeps a hand-written mirror of the server's finance metric
// registry. The SERVER is the source of truth; this copy only labels and
// formats. When the two drift, the UI offers a metric the server refuses —
// or silently mislabels a cost target as a profit one, which turns a red
// verdict green.
//
// Imports the server file directly rather than scraping it: the server module
// has no imports of its own, so it loads cleanly here, and a structural
// comparison cannot be fooled by formatting.

import { describe, it, expect } from 'vitest';

import { FINANCE_METRICS, FINANCE_METRIC_KEYS } from '../financeMetrics.js';
import { FINANCE_METRICS as SERVER_METRICS } from '../../../../server/src/config/financeMetrics.js';

describe('financeMetrics mirror', () => {
  it('has the same keys as the server, in the same order', () => {
    expect(SERVER_METRICS.length).toBeGreaterThan(0);
    expect(FINANCE_METRIC_KEYS).toEqual(SERVER_METRICS.map((m) => m.key));
  });

  it('agrees with the server on every field', () => {
    // Label included on purpose: it is the whole of what the CFO reads when
    // choosing what to target. Direction and kind decide whether a verdict
    // reads as met or missed, so a drift there is a wrong answer, not a typo.
    expect(FINANCE_METRICS).toEqual(SERVER_METRICS);
  });
});
