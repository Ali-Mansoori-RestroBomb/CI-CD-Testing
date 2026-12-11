import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeAlerts } from '../alerts.js';

const NOW = new Date('2026-06-29T12:00:00.000Z').getTime();
const mk = (id, status = 'received', items = []) => ({ _id: id, status, items, createdAt: new Date(NOW).toISOString() });

describe('computeAlerts', () => {
  it('raises an overload alert when the queue is deep', () => {
    const orders = Array.from({ length: 6 }, (_, i) => mk(`o${i}`));
    const alerts = computeAlerts(orders, { now: NOW });
    assert.ok(alerts.find((a) => a.type === 'overload'));
  });

  it('raises an overdue alert when predicted-late orders cluster', () => {
    const orders = [mk('o1', 'preparing'), mk('o2', 'preparing')];
    const predictedReadyById = { o1: { readyAtMs: NOW - 60000 }, o2: { readyAtMs: NOW - 30000 } };
    const alerts = computeAlerts(orders, { predictedReadyById, now: NOW });
    const a = alerts.find((x) => x.type === 'overdue');
    assert.ok(a);
    assert.equal(a.severity, 'urgent');
  });

  it('raises a hot-item alert when one item floods the queue', () => {
    const orders = [
      mk('o1', 'received', [{ menuItemId: 'a', name: 'Americano', quantity: 3 }]),
      mk('o2', 'preparing', [{ menuItemId: 'a', name: 'Americano', quantity: 3 }]),
    ];
    const alerts = computeAlerts(orders, { now: NOW });
    const a = alerts.find((x) => x.type === 'hotitem');
    assert.ok(a);
    assert.match(a.message, /Americano/);
  });

  it('is quiet below thresholds', () => {
    const orders = [mk('o1', 'preparing', [{ menuItemId: 'a', name: 'Americano', quantity: 1 }])];
    assert.deepEqual(computeAlerts(orders, { now: NOW }), []);
  });

  it('ignores ready/served orders', () => {
    const orders = Array.from({ length: 8 }, (_, i) => mk(`o${i}`, 'ready'));
    assert.deepEqual(computeAlerts(orders, { now: NOW }), []);
  });
});
