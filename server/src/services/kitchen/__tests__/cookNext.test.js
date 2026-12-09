import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeCookNext } from '../cookNext.js';

const NOW = new Date('2026-06-29T12:00:00.000Z').getTime();
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();

describe('computeCookNext', () => {
  it('batches identical items appearing in 2+ active orders', () => {
    const orders = [
      { _id: 'o1', status: 'received', createdAt: minsAgo(2), items: [{ menuItemId: 'a', name: 'Americano', quantity: 1 }] },
      { _id: 'o2', status: 'preparing', createdAt: minsAgo(1), items: [{ menuItemId: 'a', name: 'Americano', quantity: 2 }, { menuItemId: 'b', name: 'Toast', quantity: 1 }] },
    ];
    const { batches, byOrderId } = computeCookNext(orders, { now: NOW });
    const am = batches.find((x) => x.menuItemId === 'a');
    assert.ok(am, 'Americano batched');
    assert.equal(am.totalQty, 3);
    assert.deepEqual(am.orderIds.sort(), ['o1', 'o2']);
    assert.equal(byOrderId.o1.batchLabel, '3× Americano');
    // Toast only in one order -> not a batch
    assert.equal(batches.find((x) => x.menuItemId === 'b'), undefined);
  });

  it('flags the most-urgent active order as next (least predicted remaining)', () => {
    const orders = [
      { _id: 'o1', status: 'preparing', createdAt: minsAgo(5), items: [] },
      { _id: 'o2', status: 'received', createdAt: minsAgo(1), items: [] },
    ];
    const predictedReadyById = {
      o1: { readyAtMs: NOW + 10 * 60000 },
      o2: { readyAtMs: NOW + 2 * 60000 }, // sooner -> more urgent
    };
    const { nextOrderId, byOrderId } = computeCookNext(orders, { predictedReadyById, now: NOW });
    assert.equal(nextOrderId, 'o2');
    assert.equal(byOrderId.o2.isNext, true);
    assert.equal(byOrderId.o1.isNext, false);
  });

  it('ignores ready/served orders', () => {
    const orders = [
      { _id: 'o1', status: 'ready', createdAt: minsAgo(1), items: [{ menuItemId: 'a', name: 'Americano', quantity: 1 }] },
    ];
    const { batches, byOrderId } = computeCookNext(orders, { now: NOW });
    assert.equal(batches.length, 0);
    assert.equal(Object.keys(byOrderId).length, 0);
  });

  it('falls back to oldest when no predictions', () => {
    const orders = [
      { _id: 'o1', status: 'received', createdAt: minsAgo(5), items: [] },
      { _id: 'o2', status: 'received', createdAt: minsAgo(1), items: [] },
    ];
    const { nextOrderId } = computeCookNext(orders, { now: NOW });
    assert.equal(nextOrderId, 'o1'); // oldest
  });

  it('returns a ranked sequence and per-order rank', () => {
    const orders = [
      { _id: 'o1', status: 'preparing', createdAt: minsAgo(5), items: [] },
      { _id: 'o2', status: 'received', createdAt: minsAgo(1), items: [] },
      { _id: 'o3', status: 'received', createdAt: minsAgo(3), items: [] },
    ];
    const predictedReadyById = {
      o1: { readyAtMs: NOW + 9 * 60000 },
      o2: { readyAtMs: NOW + 2 * 60000 }, // most urgent -> rank 1
      o3: { readyAtMs: NOW + 5 * 60000 },
    };
    const { sequence, byOrderId, nextOrderId } = computeCookNext(orders, { predictedReadyById, now: NOW });
    assert.deepEqual(sequence, ['o2', 'o3', 'o1']);
    assert.equal(nextOrderId, 'o2');
    assert.equal(byOrderId.o2.rank, 1);
    assert.equal(byOrderId.o3.rank, 2);
    assert.equal(byOrderId.o1.rank, 3);
  });
});
