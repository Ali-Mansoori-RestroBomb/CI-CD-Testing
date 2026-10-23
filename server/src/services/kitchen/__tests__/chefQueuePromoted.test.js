import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChefQueue } from '../chefQueue.js';
import { createMemoryChefQueueStore } from './memoryChefQueueStore.js';

const settle = () => new Promise((r) => setImmediate(r));

function harness(onPromoted) {
  let t = 1_000;
  const store = createMemoryChefQueueStore();
  const errors = [];
  const queue = createChefQueue({
    store,
    now: () => (t += 1000),
    log: { error: (...a) => errors.push(a.join(' ')) },
    onPromoted,
  });
  return { store, queue, errors };
}

const ticket = (orderId, stationName = 'Tandoor', chefId = 'c1', extra = {}) => ({
  restaurantId: 'r1', chefId, orderId, stationName,
  items: [{ name: 'Naan', qty: 2 }], label: `Table ${orderId}`, ...extra,
});

describe('K2 — onPromoted', () => {
  it('fires when a close moves the next ticket up, with the full entry', async () => {
    const seen = [];
    const { queue } = harness((e) => { seen.push(e); });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2', 'Tandoor', 'c1', { itemIds: ['m1'] }));
    await settle();
    assert.equal(seen.length, 0);
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), true);
    await settle();
    assert.equal(seen.length, 1);
    const e = seen[0];
    assert.equal(e.orderId, 'o2');
    assert.equal(e.restaurantId, 'r1');
    assert.equal(e.chefId, 'c1');
    assert.equal(e.stationName, 'Tandoor');
    assert.equal(e.label, 'Table o2');
    assert.deepEqual(e.items, [{ name: 'Naan', qty: 2 }]);
    assert.deepEqual(e.itemIds, ['m1']);
    assert.ok(e.startedAt instanceof Date);
  });

  it('does not fire for a ticket that starts the moment it is queued', async () => {
    const seen = [];
    const { queue } = harness((e) => { seen.push(e); });
    await queue.enqueue(ticket('o1'));
    await settle();
    assert.equal(seen.length, 0);
  });

  it('fires when enqueue moves an OLDER waiting ticket up', async () => {
    const seen = [];
    const { store, queue } = harness((e) => { seen.push(e); });
    // A waiting row with nothing in progress (e.g. left by a crash between insert and promote).
    await store.insertWaiting({
      restaurantId: 'r1', chefId: 'c1', orderId: 'o0', stationName: 'Tandoor',
      items: [], itemIds: [], label: null, seq: 1, enqueuedAt: new Date(1),
    });
    await queue.enqueue(ticket('o1'));
    await settle();
    assert.deepEqual(seen.map((e) => e.orderId), ['o0']);
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o0');
  });

  it('a throwing callback does not undo the promotion', async () => {
    const { queue, errors } = harness(() => { throw new Error('boom'); });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), true);
    await settle();
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress.orderId, 'o2');
    assert.ok(errors.some((m) => m.includes('[chef-queue] onPromoted failed: boom')));
  });

  it('a rejecting callback is logged, never unhandled', async () => {
    const { queue, errors } = harness(async () => { throw new Error('later boom'); });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done');
    await settle();
    assert.ok(errors.some((m) => m.includes('[chef-queue] onPromoted failed: later boom')));
  });

  it('a callback that never settles does not hold up the close', async () => {
    const { queue } = harness(() => new Promise(() => {}));
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    const closed = await Promise.race([
      queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'),
      new Promise((r) => setTimeout(() => r('timed out'), 500)),
    ]);
    assert.equal(closed, true);
  });

  it('a close spanning two chefs notifies both', async () => {
    const seen = [];
    const { queue } = harness((e) => { seen.push(e); });
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o2', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Curry', 'c2'));
    await queue.enqueue(ticket('o3', 'Curry', 'c2'));
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 2);
    await settle();
    assert.deepEqual(seen.map((e) => `${e.chefId}:${e.orderId}`).sort(), ['c1:o2', 'c2:o3']);
  });

  it('read views carry itemIds, always as an array', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1', { itemIds: ['m1', 'm2'] }));
    await queue.enqueue(ticket('o2'));
    const q = await queue.queueFor('r1', 'c1');
    assert.deepEqual(q.inProgress.itemIds, ['m1', 'm2']);
    assert.deepEqual(q.waiting[0].itemIds, []);
  });
});
