import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChefQueue, outcomeForStatus } from '../chefQueue.js';
import { createMemoryChefQueueStore } from './memoryChefQueueStore.js';

function harness(storeOpts, onPromoted = null) {
  let t = 1_000;
  const store = createMemoryChefQueueStore(storeOpts);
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

const ids = (views) => views.map((v) => v.orderId);

describe('chef queue', () => {
  it('the first ticket is in progress, later ones wait in punch order', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.enqueue(ticket('o3'));
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o1');
    assert.ok(q.inProgress.startedAt instanceof Date);
    assert.deepEqual(ids(q.waiting), ['o2', 'o3']);
    assert.equal(q.waiting[0].startedAt, null);
    assert.deepEqual(q.inProgress.items, [{ name: 'Naan', qty: 2 }]);
    assert.equal(q.inProgress.label, 'Table o1');
  });

  it('closing the in-progress ticket moves the next one up', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), true);
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o2');
    assert.deepEqual(q.waiting, []);
  });

  it('closing a waiting ticket leaves the in-progress one alone', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.closeStation({ orderId: 'o2', stationName: 'Tandoor' }, 'cancelled');
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o1');
    assert.deepEqual(q.waiting, []);
  });

  it('closing one station does not touch the same order at another station', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Desserts', 'c2'));
    await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done');
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress, null);
    assert.equal((await queue.queueFor('r1', 'c2')).inProgress.orderId, 'o1');
  });

  it('closing an order closes every station and moves each chef up', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Desserts', 'c2'));
    await queue.enqueue(ticket('o2', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o3', 'Desserts', 'c2'));
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 2);
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress.orderId, 'o2');
    assert.equal((await queue.queueFor('r1', 'c2')).inProgress.orderId, 'o3');
  });

  it('a cancelled order is cancelled, not done', async () => {
    const { queue, store } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.closeOrder({ orderId: 'o1' }, 'cancelled');
    assert.equal(store.rows[0].state, 'cancelled');
    assert.ok(store.rows[0].closedAt instanceof Date);
  });

  it('one chef on two stations has ONE thing in progress, not one per station', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o1', 'Grill', 'c1'));
    const q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.stationName, 'Tandoor');
    assert.deepEqual(q.waiting.map((w) => w.stationName), ['Grill']);
  });

  it('a ticket announced twice is queued once, and the first chef keeps it', async () => {
    const { queue, store } = harness();
    assert.equal(await queue.enqueue(ticket('o1', 'Tandoor', 'c1')), true);
    assert.equal(await queue.enqueue(ticket('o1', 'Tandoor', 'c2')), false);
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0].chefId, 'c1');
  });

  it('two promotions racing for the same chef leave exactly one in progress', async () => {
    const { queue, store } = harness();
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.enqueue(ticket('o3'));
    // Close o1 behind the queue's back so both promotions see an empty slot.
    store.rows[0].state = 'done';
    await Promise.all([queue.promote('r1', 'c1'), queue.promote('r1', 'c1')]);
    assert.equal(store.rows.filter((r) => r.state === 'in_progress').length, 1);
    assert.equal((await queue.queueFor('r1', 'c1')).inProgress.orderId, 'o2');
  });

  it('losing the race to the unique rule is quiet, not an error', async () => {
    let armed = false;
    const { queue, store, errors } = harness({
      beforeMark: async () => {
        // Another close promotes o3 between our read and our write. Armed only
        // after setup, so the enqueues below promote normally.
        if (armed) { armed = false; store.rows[2].state = 'in_progress'; }
      },
    });
    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));
    await queue.enqueue(ticket('o3'));
    store.rows[0].state = 'done';
    armed = true;
    assert.equal(await queue.promote('r1', 'c1'), null);
    assert.equal(store.rows.filter((r) => r.state === 'in_progress').length, 1);
    assert.deepEqual(errors, []);
  });

  it('a store failure never throws out of a write', async () => {
    const { queue, store, errors } = harness();
    store.insertWaiting = async () => { throw new Error('mongo down'); };
    store.closeOne = async () => { throw new Error('mongo down'); };
    store.closeAllForOrder = async () => { throw new Error('mongo down'); };
    assert.equal(await queue.enqueue(ticket('o1')), false);
    assert.equal(await queue.closeStation({ orderId: 'o1', stationName: 'Tandoor' }, 'done'), false);
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'done'), 0);
    assert.equal(errors.length, 3);
  });

  it('a ticket missing a chef, order or station is not queued', async () => {
    const { queue, store } = harness();
    assert.equal(await queue.enqueue(ticket('o1', 'Tandoor', null)), false);
    assert.equal(await queue.enqueue(ticket(null)), false);
    assert.equal(await queue.enqueue(ticket('o1', '')), false);
    assert.equal(store.rows.length, 0);
  });

  it('closing with an unknown outcome is refused', async () => {
    const { queue, store } = harness();
    await queue.enqueue(ticket('o1'));
    assert.equal(await queue.closeOrder({ orderId: 'o1' }, 'preparing'), 0);
    assert.equal(store.rows[0].state, 'in_progress');
  });

  it('queuesFor lists every chef with open work, optionally narrowed to one', async () => {
    const { queue } = harness();
    await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
    await queue.enqueue(ticket('o2', 'Desserts', 'c2'));
    await queue.enqueue(ticket('o3', 'Tandoor', 'c1'));
    const all = await queue.queuesFor('r1');
    assert.deepEqual(all.map((c) => c.chefId), ['c1', 'c2']);
    assert.deepEqual(ids(all[0].waiting), ['o3']);
    const one = await queue.queuesFor('r1', 'c2');
    assert.deepEqual(one.map((c) => c.chefId), ['c2']);
  });

  it('pauses and resumes the current ticket without promoting the next', async () => {
    const { queue } = harness();

    await queue.enqueue(ticket('o1'));
    await queue.enqueue(ticket('o2'));

    assert.equal(
      await queue.pauseStation({ orderId: 'o1', stationName: 'Tandoor' }),
      true
    );

    let q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o1');
    assert.ok(q.inProgress.pausedAt);
    assert.deepEqual(ids(q.waiting), ['o2']);

    assert.equal(
      await queue.resumeStation({ orderId: 'o1', stationName: 'Tandoor' }),
      true
    );

    q = await queue.queueFor('r1', 'c1');
    assert.equal(q.inProgress.orderId, 'o1');
    assert.equal(q.inProgress.pausedAt, null);
  });

  it('skips the current ticket, promotes the next one with skipped reason, and leaves another chef untouched', async () => {
  const promoted = [];

  const { queue, store } = harness(
    undefined,
    async (entry) => {
      promoted.push(entry);
    },
  );

  // Chef 1 has two tickets in the same station.
  await queue.enqueue(ticket('o1', 'Tandoor', 'c1'));
  await queue.enqueue(ticket('o2', 'Tandoor', 'c1'));

  // Chef 2 is independently handling another station of the same order.
  await queue.enqueue(ticket('o1', 'Desserts', 'c2'));

  assert.equal(
    (await queue.queueFor('r1', 'c1')).inProgress.orderId,
    'o1',
  );

  assert.equal(
    (await queue.queueFor('r1', 'c2')).inProgress.orderId,
    'o1',
  );

  // Skip only Chef 1's current station ticket.
  assert.equal(
    await queue.skipStation({
      orderId: 'o1',
      stationName: 'Tandoor',
    }),
    true,
  );

  const chef1Queue = await queue.queueFor('r1', 'c1');
  const chef2Queue = await queue.queueFor('r1', 'c2');

  // Chef 1's next ticket is promoted.
  assert.equal(chef1Queue.inProgress.orderId, 'o2');
  assert.deepEqual(chef1Queue.waiting, []);

  // Chef 2's station remains untouched.
  assert.equal(chef2Queue.inProgress.orderId, 'o1');

  // The skipped ticket is marked correctly.
  const skipped = store.rows.find(
    (row) => row.orderId === 'o1' && row.chefId === 'c1',
  );
  assert.equal(skipped.state, 'skipped');

  // onPromoted is fire-and-forget; allow its promise callback to settle.
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(promoted.length, 1);
  assert.equal(promoted[0].orderId, 'o2');
  assert.equal(promoted[0].chefId, 'c1');
  assert.equal(promoted[0].promotionReason, 'skipped');
});

  it('does not skip a ticket twice', async () => {
    const { queue } = harness();

    await queue.enqueue(ticket('o1'));

    assert.equal(
      await queue.skipStation({ orderId: 'o1', stationName: 'Tandoor' }),
      true
    );

    assert.equal(
      await queue.skipStation({ orderId: 'o1', stationName: 'Tandoor' }),
      false
    );
  });

});

describe('outcomeForStatus', () => {
  it('maps finished and cancelled statuses, ignores the rest', () => {
    for (const s of ['ready', 'served', 'delivered']) assert.equal(outcomeForStatus(s), 'done');
    for (const s of ['cancelled', 'rejected']) assert.equal(outcomeForStatus(s), 'cancelled');
    for (const s of ['received', 'preparing', 'out_for_delivery', undefined, null]) assert.equal(outcomeForStatus(s), null);
  });
});
