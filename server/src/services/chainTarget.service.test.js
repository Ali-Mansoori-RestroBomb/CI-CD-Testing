import test from 'node:test';
import assert from 'node:assert/strict';
import { daysInRange, resolveTargets, targetsForRow, combinedTargets } from './chainTarget.service.js';

const chainT = (metric, value) => ({ metric, scope: 'chain', restaurantId: null, value });
const branchT = (metric, value, rid) => ({ metric, scope: 'branch', restaurantId: rid, value });

test('daysInRange counts inclusively', () => {
  assert.equal(daysInRange('2026-08-01', '2026-08-31'), 31);
  assert.equal(daysInRange('2026-08-11', '2026-08-11'), 1);
  assert.equal(daysInRange('2026-08-11', null), 1);
});

test('daysInRange never returns zero or a negative for junk input', () => {
  assert.equal(daysInRange(null, null), 1);
  assert.equal(daysInRange('nonsense', '2026-08-11'), 1);
  assert.equal(daysInRange('2026-08-31', '2026-08-01'), 1); // inverted
});

test('daysInRange is not thrown off by a month boundary or a DST-free IST', () => {
  assert.equal(daysInRange('2026-02-01', '2026-03-01'), 29); // 2026 is not a leap year → Feb has 28
});

test('a branch override beats the chain default whatever the document order', () => {
  const rows = [branchT('foodCostPct', 26, 'r1'), chainT('foodCostPct', 30)];
  const reversed = [chainT('foodCostPct', 30), branchT('foodCostPct', 26, 'r1')];
  for (const set of [rows, reversed]) {
    const r = resolveTargets(set, 'r1');
    assert.equal(r.get('foodCostPct').value, 26);
    assert.equal(r.get('foodCostPct').source, 'branch');
  }
});

test('a branch with no override inherits the chain default', () => {
  const r = resolveTargets([chainT('foodCostPct', 30), branchT('foodCostPct', 26, 'r1')], 'r2');
  assert.equal(r.get('foodCostPct').value, 30);
  assert.equal(r.get('foodCostPct').source, 'chain');
});

test('a proposal that was never approved annotates nothing', () => {
  const r = resolveTargets([{ metric: 'revenue', scope: 'chain', restaurantId: null, value: null, pending: { value: 25000 } }], 'r1');
  assert.equal(r.has('revenue'), false);
});

test('a money target scales by the number of days; a ratio target does not', () => {
  const resolved = resolveTargets([chainT('revenue', 25000), chainT('foodCostPct', 30)], 'r1');
  const row = { revenue: 700000, foodCostPct: 28 };
  const out = targetsForRow(row, resolved, 30);
  assert.equal(out.revenue.target, 750000);
  assert.equal(out.revenue.perDay, 25000);
  assert.equal(out.foodCostPct.target, 30);
  assert.equal(out.foodCostPct.perDay, undefined);
});

test('direction decides the verdict', () => {
  const resolved = resolveTargets([chainT('revenue', 25000), chainT('foodCostPct', 30)], 'r1');
  const out = targetsForRow({ revenue: 700000, foodCostPct: 28 }, resolved, 30);
  assert.equal(out.revenue.met, false);    // 700,000 < 750,000, and higher is better
  assert.equal(out.foodCostPct.met, true); // 28 <= 30, and lower is better
});

test('hitting a target exactly counts as met, both directions', () => {
  const resolved = resolveTargets([chainT('revenue', 25000), chainT('foodCostPct', 30)], 'r1');
  const out = targetsForRow({ revenue: 750000, foodCostPct: 30 }, resolved, 30);
  assert.equal(out.revenue.met, true);
  assert.equal(out.foodCostPct.met, true);
});

test('a metric with no actual on the row is skipped rather than compared to undefined', () => {
  const resolved = resolveTargets([chainT('labour', 5000)], 'r1');
  assert.deepEqual(targetsForRow({ revenue: 1000 }, resolved, 1), {});
});

test('the chain total sums money targets when every branch is covered', () => {
  const blocks = [
    { revenue: { target: 750000, perDay: 25000, kind: 'money', direction: 'min' } },
    { revenue: { target: 300000, perDay: 10000, kind: 'money', direction: 'min' } },
  ];
  const out = combinedTargets(blocks, { revenue: 1100000 });
  assert.equal(out.revenue.target, 1050000);
  assert.equal(out.revenue.met, true);
  assert.equal(out.revenue.coveredBranches, 2);
});

test('the chain total can miss its summed money target', () => {
  const blocks = [
    { revenue: { target: 750000, kind: 'money', direction: 'min' } },
    { revenue: { target: 300000, kind: 'money', direction: 'min' } },
  ];
  const out = combinedTargets(blocks, { revenue: 1000000 });
  assert.equal(out.revenue.target, 1050000);
  assert.equal(out.revenue.met, false); // 1,000,000 < 1,050,000, and higher is better
});

test('partial coverage yields no verdict — the total would flatter the chain', () => {
  // The chain total sums BOTH branches' revenue but the target covers one.
  const blocks = [{ revenue: { target: 750000, kind: 'money', direction: 'min' } }, {}];
  const out = combinedTargets(blocks, { revenue: 1100000 });
  assert.equal(out.revenue.partial, true);
  assert.equal(out.revenue.met, undefined);
  assert.equal(out.revenue.target, undefined);
  assert.equal(out.revenue.coveredBranches, 1);
  assert.equal(out.revenue.totalBranches, 2);
});

test('ratio targets that disagree across branches are mixed, never averaged', () => {
  const blocks = [
    { foodCostPct: { target: 28, kind: 'ratio', direction: 'max' } },
    { foodCostPct: { target: 32, kind: 'ratio', direction: 'max' } },
  ];
  const out = combinedTargets(blocks, { foodCostPct: 30 });
  assert.equal(out.foodCostPct.mixed, true);
  assert.equal(out.foodCostPct.target, undefined);
  assert.equal(out.foodCostPct.met, undefined); // 30 sits between 28 and 32 — an average would call this met
});

test('ratio targets that agree across every branch compare directly', () => {
  const blocks = [
    { foodCostPct: { target: 30, kind: 'ratio', direction: 'max' } },
    { foodCostPct: { target: 30, kind: 'ratio', direction: 'max' } },
  ];
  const out = combinedTargets(blocks, { foodCostPct: 28.5 });
  assert.equal(out.foodCostPct.target, 30);
  assert.equal(out.foodCostPct.met, true);
});

test('a max-direction ratio target is missed when the chain actual sits above it', () => {
  const blocks = [
    { foodCostPct: { target: 30, kind: 'ratio', direction: 'max' } },
    { foodCostPct: { target: 30, kind: 'ratio', direction: 'max' } },
  ];
  const out = combinedTargets(blocks, { foodCostPct: 31 });
  assert.equal(out.foodCostPct.target, 30);
  assert.equal(out.foodCostPct.met, false); // 31 > 30, and lower is better
});

test('no branch has a target, so the chain total says nothing at all', () => {
  assert.deepEqual(combinedTargets([{}, {}], { revenue: 100 }), {});
});
