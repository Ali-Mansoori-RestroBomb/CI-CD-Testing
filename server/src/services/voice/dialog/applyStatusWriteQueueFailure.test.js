// K1 (#174): a queue that will not load must never stop the order going ready.
// Run: node --experimental-test-module-mocks --test --test-timeout=60000 <this file>
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from '../../../models/Order.js';
import Restaurant from '../../../models/Restaurant.js';

mock.module(new URL('../../kitchen/chefQueue.instance.js', import.meta.url).href, {
  namedExports: { getChefQueue() { throw new Error('queue module exploded'); }, __resetChefQueue() {} },
});
const { applyStatusWrite } = await import('./spine.instance.js');

describe('K1 — applyStatusWrite survives a broken queue', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  it('still flips the order to ready', async () => {
    const r = await Restaurant.create({
      name: 'F', slug: `f-${Date.now()}`, segment: 'restro',
      owner: { name: 'O', email: `f${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
    });
    const order = await Order.create({ restaurantId: r._id, orderType: 'dine_in', status: 'preparing', items: [{ name: 'Naan', quantity: 1, price: 10 }] });
    await applyStatusWrite({ intent: 'done', about: { orderId: order._id, stationName: 'Tandoor' } });
    assert.equal((await Order.findById(order._id).lean()).status, 'ready');
  });
});
