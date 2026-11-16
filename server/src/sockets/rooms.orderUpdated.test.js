import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { emitToBoards, setOrderUpdatedHookForTest, closeQueueForUpdate } from './rooms.js';

const io = { to: () => ({ emit: () => {} }) };
const fakeQueue = () => {
  const calls = [];
  return { calls, closeOrder: async (o, outcome) => { calls.push([o.orderId, outcome]); return 1; } };
};

describe('emitToBoards → chef-queue close hook', () => {
  let prev;
  afterEach(() => { if (prev) setOrderUpdatedHookForTest(prev); prev = null; });

  it('every order:updated reaches the hook', () => {
    const seen = [];
    prev = setOrderUpdatedHookForTest((rid, o) => seen.push([rid, o._id]));
    emitToBoards(io, 'r1', 'order:updated', { _id: 'o1', status: 'ready' });
    assert.deepEqual(seen, [['r1', 'o1']]);
  });

  it('order:new and other events do not', () => {
    const seen = [];
    prev = setOrderUpdatedHookForTest(() => seen.push(1));
    emitToBoards(io, 'r1', 'menu:stock_update', {});
    assert.equal(seen.length, 0);
  });
});

describe('closeQueueForUpdate', () => {
  it('ready / served / delivered close as done', async () => {
    for (const status of ['ready', 'served', 'delivered']) {
      const q = fakeQueue();
      await closeQueueForUpdate({ _id: 'o1', status }, q);
      assert.deepEqual(q.calls, [['o1', 'done']], status);
    }
  });

  it('cancelled / rejected close as cancelled', async () => {
    for (const status of ['cancelled', 'rejected']) {
      const q = fakeQueue();
      await closeQueueForUpdate({ _id: 'o1', status }, q);
      assert.deepEqual(q.calls, [['o1', 'cancelled']], status);
    }
  });

  it('a still-cooking status is ignored', async () => {
    const q = fakeQueue();
    await closeQueueForUpdate({ _id: 'o1', status: 'preparing' }, q);
    assert.equal(q.calls.length, 0);
  });

  it('a merge/transfer payload (no _id, no status) is ignored without touching the queue', async () => {
    const q = fakeQueue();
    await closeQueueForUpdate({ sessionId: 's1', sourceTableId: 't1', targetTableId: 't2', type: 'merge' }, q);
    await closeQueueForUpdate(null, q);
    assert.equal(q.calls.length, 0);
  });

  it('an ObjectId-like _id is stringified', async () => {
    const q = fakeQueue();
    await closeQueueForUpdate({ _id: { toString: () => 'abc' }, status: 'ready' }, q);
    assert.deepEqual(q.calls, [['abc', 'done']]);
  });
});
