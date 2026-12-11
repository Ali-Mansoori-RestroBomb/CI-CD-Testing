// server/src/services/kitchen/__tests__/kdsPlanPredicted.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildKdsPlan } from '../kdsPlan.js';

const NOW = new Date('2026-06-28T12:00:00.000Z').getTime();
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();
const smartCafe = { segment: 'cafe', settings: { takeawayEnabled: true, kds: { mode: 'smart' } } };
const simpleCafe = { segment: 'cafe', settings: { takeawayEnabled: true, kds: { mode: 'normal' } } };

const order = { _id: 'o1', orderNumber: 'ORD-1', orderType: 'counter', status: 'preparing', items: [], createdAt: minsAgo(2), estimatedTime: 15 };

describe('buildKdsPlan predicted ETA', () => {
  it('uses predicted ready in smart mode', () => {
    // predicted ready 5 min from NOW -> remainingMin 5, etaSource predicted
    const predictedReadyById = { o1: { readyAtMs: NOW + 5 * 60000, confidence: 'medium' } };
    const plan = buildKdsPlan({ orders: [order], restaurant: smartCafe, now: NOW, predictedReadyById });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.remainingMin, 5);
    assert.equal(t.etaSource, 'predicted');
    assert.equal(t.etaConfidence, 'medium');
  });

  it('ignores the predicted map in simple mode (static, unchanged)', () => {
    const predictedReadyById = { o1: { readyAtMs: NOW + 5 * 60000, confidence: 'medium' } };
    const plan = buildKdsPlan({ orders: [order], restaurant: simpleCafe, now: NOW, predictedReadyById });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    // static: created 2 min ago, estimatedTime 15 -> remaining 13
    assert.equal(t.remainingMin, 13);
    assert.equal(t.etaSource, 'static');
    assert.equal(t.etaConfidence, null);
  });

  it('falls back to static in smart mode when no prediction for the order', () => {
    const plan = buildKdsPlan({ orders: [order], restaurant: smartCafe, now: NOW, predictedReadyById: {} });
    const t = plan.lanes.find((l) => l.key === 'counter').tickets[0];
    assert.equal(t.etaSource, 'static');
    assert.equal(t.remainingMin, 13);
  });
});
