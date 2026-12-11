import test from 'node:test';
import assert from 'node:assert/strict';
import { FINANCE_METRICS, FINANCE_METRIC_KEYS, financeMetric } from './financeMetrics.js';
import { branchPnlRow } from '../controllers/groupFinance.controller.js';

test('every targetable metric has an actual on the P&L branch row', () => {
  // The guard that would have caught labour/operating/grossMarginPct being
  // absent from the branch row. A metric you can target but cannot measure
  // renders a target against a blank.
  const row = branchPnlRow(
    { restaurantId: 'r1', name: 'A', access: 'full' },
    { netSales: 1000, cogs: 300, grossProfit: 700, labour: 200, operating: 100, netProfit: 400 }
  );
  for (const key of FINANCE_METRIC_KEYS) {
    assert.equal(typeof row[key], 'number', `metric "${key}" has no actual on the branch row`);
  }
});

test('cost metrics point down and profit metrics point up', () => {
  assert.equal(financeMetric('foodCostPct').direction, 'max');
  assert.equal(financeMetric('cogs').direction, 'max');
  assert.equal(financeMetric('labour').direction, 'max');
  assert.equal(financeMetric('operating').direction, 'max');
  assert.equal(financeMetric('revenue').direction, 'min');
  assert.equal(financeMetric('netProfit').direction, 'min');
  assert.equal(financeMetric('netMarginPct').direction, 'min');
});

test('percentage metrics are ratios and rupee metrics are money', () => {
  for (const m of FINANCE_METRICS) {
    const expected = m.key.endsWith('Pct') ? 'ratio' : 'money';
    assert.equal(m.kind, expected, `${m.key} has the wrong kind`);
  }
});

test('an unknown metric resolves to null rather than throwing', () => {
  assert.equal(financeMetric('sales'), null);
  assert.equal(financeMetric(undefined), null);
});

test('keys are unique', () => {
  assert.equal(new Set(FINANCE_METRIC_KEYS).size, FINANCE_METRIC_KEYS.length);
});
