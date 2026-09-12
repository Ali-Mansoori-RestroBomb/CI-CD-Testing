import test from 'node:test';
import assert from 'node:assert/strict';
import TableSession from './TableSession.js';

// getCurrentShift (shift.controller.js) filters TableSession by exactly
// restaurantId + payment.status + payment.paidAt (range) on every Cash
// Register load and every order-event-triggered refresh. No index covered
// this shape — see docs/superpowers/plans/2026-09-06-cash-register-perf.md.
test('the register lookup (restaurantId + payment.status + payment.paidAt) is indexed', () => {
  const idx = TableSession.schema.indexes().find(([k]) =>
    k.restaurantId === 1 && k['payment.status'] === 1 && k['payment.paidAt'] === 1);
  assert.ok(idx, 'no index on (restaurantId, payment.status, payment.paidAt)');
});
