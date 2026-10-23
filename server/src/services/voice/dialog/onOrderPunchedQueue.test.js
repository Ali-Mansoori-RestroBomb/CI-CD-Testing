// server/src/services/voice/dialog/onOrderPunchedQueue.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import Order from '../../../models/Order.js';
import { loadPunchConfig, enqueueAsked, settleIfAlreadyClosed } from './onOrderPunched.js';

const fakeQueue = () => {
  const calls = [];
  return {
    calls,
    enqueue: async (t) => { calls.push(['enqueue', t]); return true; },
    closeOrder: async (o, outcome) => { calls.push(['closeOrder', o, outcome]); return 1; },
  };
};

describe('K1 — queue on punch', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  let n = 0;
  const makeRestaurant = (flags = {}) => Restaurant.create({
    name: `KQ ${++n}`, slug: `kq-${Date.now()}-${n}`, segment: 'restro',
    owner: { name: 'O', email: `kq${n}-${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
    flags,
  });

  it('queueOn needs both the spine and the queue flag', async () => {
    assert.equal((await loadPunchConfig((await makeRestaurant({ posVoiceSpine: true }))._id)).queueOn, false);
    assert.equal((await loadPunchConfig((await makeRestaurant({ posVoiceKitchenQueue: true }))._id)).queueOn, false);
    const both = await loadPunchConfig((await makeRestaurant({ posVoiceSpine: true, posVoiceKitchenQueue: true }))._id);
    assert.equal(both.spineOn, true);
    assert.equal(both.queueOn, true);
  });

  it('queues the ticket on the chef Chotu asked', async () => {
    const q = fakeQueue();
    const ticket = { stationName: 'Tandoor', itemIds: ['i1'], items: [{ name: 'Naan', qty: 2 }] };
    assert.equal(await enqueueAsked({ restaurantId: 'r1', orderId: 'o1', ticket, label: 'Table 4', askedOf: 'c1' }, q), true);
    assert.deepEqual(q.calls, [['enqueue', {
      restaurantId: 'r1', chefId: 'c1', orderId: 'o1', stationName: 'Tandoor',
      items: [{ name: 'Naan', qty: 2 }], itemIds: ['i1'], label: 'Table 4',
    }]]);
  });

  it('nobody asked → nothing queued', async () => {
    const q = fakeQueue();
    assert.equal(await enqueueAsked({ restaurantId: 'r1', orderId: 'o1', ticket: { stationName: 'Tandoor', items: [] }, askedOf: null }, q), false);
    assert.equal(q.calls.length, 0);
  });

  it('an order the KDS already finished while we queued it is closed straight away', async () => {
    const r = await makeRestaurant();
    const order = await Order.create({ restaurantId: r._id, orderType: 'dine_in', status: 'ready', items: [{ name: 'Naan', quantity: 1, price: 10 }] });
    const q = fakeQueue();
    assert.equal(await settleIfAlreadyClosed(order._id, q), 1);
    assert.deepEqual(q.calls, [['closeOrder', { orderId: String(order._id) }, 'done']]);
  });

  it('an order still cooking is left alone', async () => {
    const r = await makeRestaurant();
    const order = await Order.create({ restaurantId: r._id, orderType: 'dine_in', status: 'received', items: [{ name: 'Naan', quantity: 1, price: 10 }] });
    const q = fakeQueue();
    assert.equal(await settleIfAlreadyClosed(order._id, q), 0);
    assert.equal(q.calls.length, 0);
  });
});
