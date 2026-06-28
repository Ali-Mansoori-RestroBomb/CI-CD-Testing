import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildKdsPlan } from '../kdsPlan.js';

const NOW = new Date('2026-06-28T12:00:00.000Z').getTime();
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();

const restaurant = { segment: 'cafe', settings: { takeawayEnabled: true } };

describe('buildKdsPlan', () => {
  it('buckets orders into their fulfillment lanes', () => {
    const orders = [
      { _id: 'a', orderNumber: 'ORD-1', tokenNumber: 5, orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1) },
      { _id: 'b', orderNumber: 'ORD-2', tableNumber: 4, orderType: 'dine_in', status: 'preparing', items: [], createdAt: minsAgo(2) },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const counter = plan.lanes.find((l) => l.key === 'counter');
    const dine = plan.lanes.find((l) => l.key === 'dine_in');
    assert.equal(counter.count, 1);
    assert.equal(counter.tickets[0].tokenNumber, 5);
    assert.equal(dine.count, 1);
    assert.equal(dine.tickets[0].tableNumber, 4);
  });

  it('marks the primary lane', () => {
    const plan = buildKdsPlan({ orders: [], restaurant, now: NOW });
    assert.equal(plan.primaryKey, 'counter');
    assert.equal(plan.lanes.find((l) => l.key === 'counter').isPrimary, true);
    assert.equal(plan.lanes.find((l) => l.key === 'dine_in').isPrimary, false);
  });

  it('computes SLA: green when fresh, amber near due, red when overdue', () => {
    const orders = [
      { _id: 'g', orderNumber: 'ORD-G', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1), estimatedTime: 15 },
      { _id: 'a', orderNumber: 'ORD-A', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(12), estimatedTime: 15 },
      { _id: 'r', orderNumber: 'ORD-R', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(30), estimatedTime: 15 },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const byId = Object.fromEntries(plan.lanes.find((l) => l.key === 'counter').tickets.map((t) => [t.id, t]));
    assert.equal(byId.g.sla, 'green');
    assert.equal(byId.a.sla, 'amber');
    assert.equal(byId.r.sla, 'red');
  });

  it('sorts a lane overdue-first, then least-remaining, then oldest', () => {
    const orders = [
      { _id: 'fresh', orderNumber: '1', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1), estimatedTime: 15 },
      { _id: 'overdue', orderNumber: '2', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(40), estimatedTime: 15 },
      { _id: 'soon', orderNumber: '3', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(12), estimatedTime: 15 },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const ids = plan.lanes.find((l) => l.key === 'counter').tickets.map((t) => t.id);
    assert.deepEqual(ids, ['overdue', 'soon', 'fresh']);
  });

  it('still surfaces orders whose lane is not in the active set (no lost tickets)', () => {
    const orders = [
      { _id: 'd', orderNumber: 'ORD-D', orderType: 'delivery', status: 'preparing', items: [], createdAt: minsAgo(3) },
    ];
    // cafe with takeaway only — delivery is NOT an active lane, but the order must still show
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const delivery = plan.lanes.find((l) => l.key === 'delivery');
    assert.ok(delivery, 'delivery lane appended because it has tickets');
    assert.equal(delivery.count, 1);
  });

  it('maps items to {name, quantity} only', () => {
    const orders = [
      { _id: 'x', orderNumber: 'ORD-X', orderType: 'counter', status: 'received', createdAt: minsAgo(1),
        items: [{ name: 'Masala Dosa', quantity: 2, menuItemId: 'm1', price: 80 }] },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    assert.deepEqual(plan.lanes.find((l) => l.key === 'counter').tickets[0].items, [{ name: 'Masala Dosa', quantity: 2 }]);
  });
});
