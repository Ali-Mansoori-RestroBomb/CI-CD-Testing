import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runBackfill } from '../backfillPrepStats.js';

describe('runBackfill', () => {
  it('records orders with a positive actual prep time and skips the rest', async () => {
    const calls = [];
    const record = async (rid, order, actualSec) => { calls.push({ rid, id: order._id, actualSec }); };
    const orders = [
      { _id: 'o1', preparingAt: new Date('2026-06-28T12:00:00Z'), readyAt: new Date('2026-06-28T12:05:00Z'), items: [] }, // 300s
      { _id: 'o2', readyAt: new Date('2026-06-28T12:05:00Z'), items: [] }, // no preparingAt -> skip
      { _id: 'o3', preparingAt: new Date('2026-06-28T12:10:00Z'), readyAt: new Date('2026-06-28T12:10:00Z'), items: [] }, // 0s -> skip
    ];
    const res = await runBackfill({ restaurantId: 'r1', orders, seedSecFor: () => 600, record });
    assert.deepEqual(res, { recorded: 1, skipped: 2 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].rid, 'r1');
    assert.equal(calls[0].actualSec, 300);
  });

  it('handles an empty/missing order list', async () => {
    const res = await runBackfill({ restaurantId: 'r1', orders: undefined, seedSecFor: () => 600, record: async () => {} });
    assert.deepEqual(res, { recorded: 0, skipped: 0 });
  });
});
