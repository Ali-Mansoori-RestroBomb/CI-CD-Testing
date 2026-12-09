import test from 'node:test';
import assert from 'node:assert/strict';
import { branchPnlRow } from './groupFinance.controller.js';

const CURRENT = { netSales: 100000, cogs: 30000, grossProfit: 70000, labour: 20000, operating: 10000, netProfit: 40000 };
const ROW = { restaurantId: 'r1', name: 'Andheri', access: 'full' };

test('branchPnlRow carries every line the chain total accumulates', () => {
  const out = branchPnlRow(ROW, CURRENT);
  assert.equal(out.revenue, 100000);
  assert.equal(out.cogs, 30000);
  assert.equal(out.grossProfit, 70000);
  assert.equal(out.labour, 20000);
  assert.equal(out.operating, 10000);
  assert.equal(out.netProfit, 40000);
});

test('branchPnlRow computes all three ratios against revenue', () => {
  const out = branchPnlRow(ROW, CURRENT);
  assert.equal(out.grossMarginPct, 70);
  assert.equal(out.netMarginPct, 40);
  assert.equal(out.foodCostPct, 30);
});

test('a branch that failed to compute is not live and reports zeroes, not NaN', () => {
  const out = branchPnlRow({ ...ROW, error: 'boom' }, undefined);
  assert.equal(out.live, false);
  assert.equal(out.revenue, 0);
  assert.equal(out.foodCostPct, 0);
  assert.equal(Number.isNaN(out.netMarginPct), false);
});

test('zero revenue does not divide by zero', () => {
  const out = branchPnlRow(ROW, { netSales: 0, cogs: 0, grossProfit: 0, labour: 0, operating: 0, netProfit: 0 });
  assert.equal(out.foodCostPct, 0);
  assert.equal(out.netMarginPct, 0);
});
