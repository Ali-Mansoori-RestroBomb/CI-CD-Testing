// server/src/services/voice/dialog/onOrderPunchedRetime.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import OpenQuestion from '../../../models/OpenQuestion.js';
import { createChefQueue } from '../../kitchen/chefQueue.js';
import { createMemoryChefQueueStore } from '../../kitchen/__tests__/memoryChefQueueStore.js';
import { __setChefQueueLoader } from '../../kitchen/chefQueueLoader.js';
import { onOrderPunched, retimeIfWaiting } from './onOrderPunched.js';

const oid = () => String(new mongoose.Types.ObjectId());
const T = Date.UTC(2026, 9, 16, 12, 0, 0);

describe('K2 — re-time a waiting dish at punch', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { __setChefQueueLoader(); await mongoose.disconnect(); await mem.stop(); });

  // A chef c1 whose queue already holds `ahead`, then the punched order `self`.
  async function setup({ ahead = 1, selfItemIds = [], aheadItemIds = [], phase = 'pending', nextAskAt = T + 120_000 } = {}) {
    const restaurantId = oid();
    const chefId = oid();
    const queue = createChefQueue({ store: createMemoryChefQueueStore(), now: () => T });
    for (let i = 0; i < ahead; i += 1) {
      await queue.enqueue({ restaurantId, chefId, orderId: oid(), stationName: 'Tandoor', items: [], itemIds: aheadItemIds });
    }
    const orderId = oid();
    await queue.enqueue({ restaurantId, chefId, orderId, stationName: 'Tandoor', items: [], itemIds: selfItemIds });
    await OpenQuestion.create({
      restaurantId, askedOf: chefId, about: { orderId, stationName: 'Tandoor' },
      expecting: 'item_ready', phase, nextAskAt: new Date(nextAskAt),
    });
    const key = { restaurantId, orderId, stationName: 'Tandoor', chefId };
    const askAt = async () => (await OpenQuestion.findOne({ 'about.orderId': orderId }).lean()).nextAskAt.getTime();
    return { queue, key, askAt };
  }

  it('a dish behind the chef\'s current work is asked about after both are cooked', async () => {
    const { queue, key, askAt } = await setup();
    // In-progress started at T, 60 s ago: 600 − 60 left, then the dish's own 600.
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T + 60_000, prepLookup: async () => new Map() }), true);
    assert.equal(await askAt(), T + 60_000 + (540 + 600) * 1000);
  });

  it('uses the real prep times of the dishes involved', async () => {
    const m20 = oid();
    const m5 = oid();
    const { queue, key, askAt } = await setup({ aheadItemIds: [m20], selfItemIds: [m5] });
    const prepLookup = async (ids) => {
      assert.deepEqual([...new Set(ids)].sort(), [m20, m5].sort());
      return new Map([[m20, 20], [m5, 5]]);
    };
    await retimeIfWaiting(key, queue, { now: () => T, prepLookup });
    assert.equal(await askAt(), T + (1200 + 300) * 1000);
  });

  it('caps the backup estimate at 30 minutes', async () => {
    const { queue, key, askAt } = await setup({ ahead: 5 });
    await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 1800 * 1000);
  });

  it('a chef who was idle (dish started at once) keeps today\'s timing', async () => {
    const { queue, key, askAt } = await setup({ ahead: 0 });
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() }), false);
    assert.equal(await askAt(), T + 120_000);
  });

  it('a question already asked is left alone', async () => {
    const { queue, key, askAt } = await setup({ phase: 'asked' });
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() }), false);
    assert.equal(await askAt(), T + 120_000);
  });

  it('an ask already later than the estimate stands', async () => {
    const { queue, key, askAt } = await setup({ nextAskAt: T + 3_600_000 });
    assert.equal(await retimeIfWaiting(key, queue, { now: () => T, prepLookup: async () => new Map() }), false);
    assert.equal(await askAt(), T + 3_600_000);
  });

  it('no asked chef → nothing to re-time', async () => {
    const { queue, key } = await setup();
    assert.equal(await retimeIfWaiting({ ...key, chefId: null }, queue), false);
  });

  it('a re-time that throws on one station does not stop the next station being asked', async () => {
    const cid = new mongoose.Types.ObjectId();
    const r = await Restaurant.create({
      name: 'K2', slug: `k2-${Date.now()}`, segment: 'restro',
      owner: { name: 'O', email: `k2${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
      flags: { posVoiceSpine: true, posVoiceKitchenQueue: true },
      settings: { kitchen: { stations: [
        { name: 'Tandoor', staffIds: [cid], categories: ['Bread'] },
        { name: 'Desserts', staffIds: [cid], categories: ['Sweet'] },
      ] } },
    });
    const order = {
      _id: new mongoose.Types.ObjectId(), status: 'received', orderType: 'dine_in',
      items: [{ name: 'Naan', category: 'Bread', quantity: 1 }, { name: 'Kulfi', category: 'Sweet', quantity: 1 }],
    };
    const asked = [];
    const queueForCalls = [];
    const getSpine = () => ({ kitchen: { onTicket: async (t) => { asked.push(t.stationName); return { askedOf: String(cid) }; } } });
    __setChefQueueLoader(async () => ({
      enqueue: async () => true,
      queueFor: async (rid, chef) => { queueForCalls.push(chef); throw new Error('queue read exploded'); },
      closeOrder: async () => 0,
    }));
    await onOrderPunched(r._id, order, { getSpine });
    assert.deepEqual(asked.sort(), ['Desserts', 'Tandoor']);
    assert.deepEqual(queueForCalls, [String(cid), String(cid)]);
  });
});
