import test from 'node:test';
import assert from 'node:assert/strict';
import { attachTargets } from './groupFinance.controller.js';

const payload = () => ({
  range: { from: '2026-08-01', to: '2026-08-30' },
  combined: { revenue: 1100000, foodCostPct: 29 },
  branches: [
    { restaurantId: 'r1', name: 'Andheri', live: true, revenue: 800000, foodCostPct: 28 },
    { restaurantId: 'r2', name: 'Bandra', live: true, revenue: 300000, foodCostPct: 31 },
  ],
});

test('a chain target reaches every branch, marked as inherited', () => {
  const out = attachTargets(payload(), [{ metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30 }], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[0].targets.foodCostPct.target, 30);
  assert.equal(out.branches[0].targets.foodCostPct.source, 'chain');
  assert.equal(out.branches[0].targets.foodCostPct.met, true);   // 28 <= 30
  assert.equal(out.branches[1].targets.foodCostPct.met, false);  // 31 > 30
});

test('a branch override replaces the inherited target on that branch only', () => {
  const out = attachTargets(payload(), [
    { metric: 'foodCostPct', scope: 'chain', restaurantId: null, value: 30 },
    { metric: 'foodCostPct', scope: 'branch', restaurantId: 'r2', value: 33 },
  ], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[0].targets.foodCostPct.source, 'chain');
  assert.equal(out.branches[1].targets.foodCostPct.source, 'branch');
  assert.equal(out.branches[1].targets.foodCostPct.met, true);   // 31 <= 33
});

test('a money target is scaled by the days in the requested range', () => {
  const out = attachTargets(payload(), [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[0].targets.revenue.target, 750000); // 25,000 × 30 days
  assert.equal(out.branches[0].targets.revenue.perDay, 25000);
});

test('a single-day view scales the same money target down to one day', () => {
  const p = payload();
  p.range = { from: '2026-08-11', to: '2026-08-11' };
  const out = attachTargets(p, [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-11', '2026-08-11');
  assert.equal(out.branches[0].targets.revenue.target, 25000);
});

test('the chain total sums money targets across covered branches', () => {
  const out = attachTargets(payload(), [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-01', '2026-08-30');
  assert.equal(out.combined.targets.revenue.target, 1500000); // both branches × 750,000
  assert.equal(out.combined.targets.revenue.met, false);
});

test('a dead branch gets no targets and is excluded from the chain verdict', () => {
  const p = payload();
  p.branches[1].live = false;
  const out = attachTargets(p, [{ metric: 'revenue', scope: 'chain', restaurantId: null, value: 25000 }], '2026-08-01', '2026-08-30');
  assert.equal(out.branches[1].targets, undefined);
  // Only the live branch counts, so the total target is one branch's worth.
  assert.equal(out.combined.targets.revenue.target, 750000);
  assert.equal(out.combined.targets.revenue.totalBranches, 1);
});

test('no targets at all leaves the payload as it was, with empty blocks', () => {
  const out = attachTargets(payload(), [], '2026-08-01', '2026-08-30');
  assert.deepEqual(out.combined.targets, {});
  assert.deepEqual(out.branches[0].targets, {});
});
