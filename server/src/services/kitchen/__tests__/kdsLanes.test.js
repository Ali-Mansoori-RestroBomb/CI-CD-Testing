import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FULFILLMENT, laneForOrder, resolveActiveLanes } from '../kdsLanes.js';

describe('laneForOrder', () => {
  it('routes aggregator orders to the delivery lane', () => {
    assert.equal(laneForOrder({ source: 'swiggy', orderType: 'dine_in' }), FULFILLMENT.DELIVERY);
    assert.equal(laneForOrder({ source: 'zomato', orderType: 'counter' }), FULFILLMENT.DELIVERY);
  });
  it('routes room orders to the room lane regardless of orderType', () => {
    assert.equal(laneForOrder({ tableType: 'room', orderType: 'dine_in' }), FULFILLMENT.ROOM);
  });
  it('routes counter and delivery by orderType', () => {
    assert.equal(laneForOrder({ orderType: 'counter' }), FULFILLMENT.COUNTER);
    assert.equal(laneForOrder({ orderType: 'delivery' }), FULFILLMENT.DELIVERY);
  });
  it('defaults to dine-in', () => {
    assert.equal(laneForOrder({ orderType: 'dine_in' }), FULFILLMENT.DINE_IN);
    assert.equal(laneForOrder({}), FULFILLMENT.DINE_IN);
  });
});

describe('resolveActiveLanes', () => {
  it('cafe with tables shows counter (primary) and dine-in', () => {
    const r = { segment: 'cafe', settings: { takeawayEnabled: true } };
    const { lanes, primaryKey } = resolveActiveLanes(r);
    const keys = lanes.map((l) => l.key);
    assert.deepEqual(keys, ['counter', 'dine_in']);
    assert.equal(primaryKey, 'counter');
  });
  it('restro with takeaway shows dine-in (primary) and counter', () => {
    const r = { segment: 'restro', settings: { takeawayEnabled: true } };
    const { lanes, primaryKey } = resolveActiveLanes(r);
    assert.deepEqual(lanes.map((l) => l.key), ['counter', 'dine_in']);
    assert.equal(primaryKey, 'dine_in');
  });
  it('cloud kitchen shows delivery only', () => {
    const r = { segment: 'cloud_kitchen', settings: { deliveryEnabled: true } };
    const { lanes, primaryKey } = resolveActiveLanes(r);
    assert.deepEqual(lanes.map((l) => l.key), ['delivery']);
    assert.equal(primaryKey, 'delivery');
  });
  it('plain restro defaults to a single dine-in lane', () => {
    const { lanes, primaryKey } = resolveActiveLanes({ segment: 'restro', settings: {} });
    assert.deepEqual(lanes.map((l) => l.key), ['dine_in']);
    assert.equal(primaryKey, 'dine_in');
  });
  it('includes room lane when room service is on', () => {
    const r = { segment: 'restro', settings: { roomServiceEnabled: true } };
    assert.ok(resolveActiveLanes(r).lanes.some((l) => l.key === 'room'));
  });
});
