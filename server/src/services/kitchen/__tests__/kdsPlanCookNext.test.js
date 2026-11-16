import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildKdsPlan } from '../kdsPlan.js';

const NOW = new Date('2026-06-29T12:00:00.000Z').getTime();
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();
const smart = { segment: 'cafe', settings: { takeawayEnabled: true, kds: { mode: 'smart' } } };
const simple = { segment: 'cafe', settings: { takeawayEnabled: true, kds: { mode: 'normal' } } };

const order = { _id: 'o1', orderNumber: 'ORD-1', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1) };
const cookNextById = { o1: { isNext: true, batchLabel: '3× Americano' } };

describe('buildKdsPlan cook-next annotation', () => {
  it('sets isNext + batchLabel in smart mode', () => {
    const plan = buildKdsPlan({ orders: [order], restaurant: smart, now: NOW, cookNextById });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.isNext, true);
    assert.equal(t.batchLabel, '3× Americano');
  });

  it('ignores cook-next in simple mode', () => {
    const plan = buildKdsPlan({ orders: [order], restaurant: simple, now: NOW, cookNextById });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.isNext, false);
    assert.equal(t.batchLabel, null);
  });

  it('defaults to not-next when no annotation', () => {
    const plan = buildKdsPlan({ orders: [order], restaurant: smart, now: NOW });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.isNext, false);
    assert.equal(t.batchLabel, null);
  });

  it('sets queueRank in smart mode and null otherwise', () => {
    const withRank = { o1: { isNext: true, batchLabel: null, rank: 1 } };
    const smartPlan = buildKdsPlan({ orders: [order], restaurant: smart, now: NOW, cookNextById: withRank });
    assert.equal(smartPlan.lanes.find((l) => l.key === 'counter').tickets[0].queueRank, 1);
    const simplePlan = buildKdsPlan({ orders: [order], restaurant: simple, now: NOW, cookNextById: withRank });
    assert.equal(simplePlan.lanes.find((l) => l.key === 'counter').tickets[0].queueRank, null);
  });
});
