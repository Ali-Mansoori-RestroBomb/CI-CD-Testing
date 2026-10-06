import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPaise, toRupees, billStatus, planAllocation, AllocationError } from './pure.js';

const bills = [
  { expenseId: 'b2', restaurantId: 'r1', duePaise: 30000, occurredAt: '2026-09-02' },
  { expenseId: 'b1', restaurantId: 'r1', duePaise: 50000, occurredAt: '2026-09-01' },
  { expenseId: 'b3', restaurantId: 'r2', duePaise: 20000, occurredAt: '2026-09-02' },
];

test('paise round-trip and status', () => {
  assert.equal(toPaise(10.005), 1001);
  assert.equal(toRupees(1001), 10.01);
  assert.equal(billStatus(100, 0), 'unpaid');
  assert.equal(billStatus(100, 99.99), 'part_paid');
  assert.equal(billStatus(100, 100), 'paid');
  assert.equal(billStatus(100, 100.004), 'paid');
});

test('lump sum fills oldest first, ties broken by expenseId', () => {
  const r = planAllocation({ amountPaise: 60000, bills });
  assert.deepEqual(r.allocations, [
    { expenseId: 'b1', restaurantId: 'r1', amountPaise: 50000 },
    { expenseId: 'b2', restaurantId: 'r1', amountPaise: 10000 },
  ]);
  assert.equal(r.unallocatedPaise, 0);
});

test('overpayment becomes advance', () => {
  const r = planAllocation({ amountPaise: 120000, bills });
  assert.equal(r.allocations.reduce((s, a) => s + a.amountPaise, 0), 100000);
  assert.equal(r.unallocatedPaise, 20000);
});

test('explicit allocation is honoured, rest is advance', () => {
  const r = planAllocation({ amountPaise: 25000, bills, explicit: [{ expenseId: 'b3', amountPaise: 20000 }] });
  assert.deepEqual(r.allocations, [{ expenseId: 'b3', restaurantId: 'r2', amountPaise: 20000 }]);
  assert.equal(r.unallocatedPaise, 5000);
});

test('explicit errors', () => {
  assert.throws(() => planAllocation({ amountPaise: 100, bills, explicit: [{ expenseId: 'nope', amountPaise: 100 }] }), (e) => e instanceof AllocationError && e.code === 'UNKNOWN_BILL');
  assert.throws(() => planAllocation({ amountPaise: 90000, bills, explicit: [{ expenseId: 'b3', amountPaise: 20001 }] }), (e) => e.code === 'OVER_BILL');
  assert.throws(() => planAllocation({ amountPaise: 100, bills, explicit: [{ expenseId: 'b1', amountPaise: 200 }] }), (e) => e.code === 'OVER_PAYMENT');
  assert.throws(() => planAllocation({ amountPaise: 0, bills }), (e) => e.code === 'BAD_AMOUNT');
  assert.throws(() => planAllocation({ amountPaise: 100, bills, explicit: [{ expenseId: 'b1', amountPaise: 0 }] }), (e) => e.code === 'BAD_AMOUNT');
});

test('bills with nothing due are skipped', () => {
  const r = planAllocation({ amountPaise: 100, bills: [{ expenseId: 'x', restaurantId: 'r', duePaise: 0, occurredAt: '2026-01-01' }] });
  assert.deepEqual(r.allocations, []);
  assert.equal(r.unallocatedPaise, 100);
});

test('duplicate explicit allocations track remaining due per bill', () => {
  // Overpayment to same bill via duplicate lines (30k + 30k = 60k on b1 which owes 50k)
  assert.throws(() => planAllocation({ amountPaise: 70000, bills, explicit: [{ expenseId: 'b1', amountPaise: 30000 }, { expenseId: 'b1', amountPaise: 30000 }] }), (e) => e.code === 'OVER_BILL');
});

test('duplicate explicit allocations within due amount succeed', () => {
  // Two allocations to b1 (20k + 20k = 40k, within b1's 50k due)
  const r = planAllocation({ amountPaise: 40000, bills, explicit: [{ expenseId: 'b1', amountPaise: 20000 }, { expenseId: 'b1', amountPaise: 20000 }] });
  assert.deepEqual(r.allocations, [
    { expenseId: 'b1', restaurantId: 'r1', amountPaise: 20000 },
    { expenseId: 'b1', restaurantId: 'r1', amountPaise: 20000 },
  ]);
  assert.equal(r.unallocatedPaise, 0);
});

test('an empty explicit list is explicit: nothing goes on a bill, all of it is advance', () => {
  const r = planAllocation({ amountPaise: 25000, bills, explicit: [] });
  assert.deepEqual(r.allocations, []);
  assert.equal(r.unallocatedPaise, 25000);
});
