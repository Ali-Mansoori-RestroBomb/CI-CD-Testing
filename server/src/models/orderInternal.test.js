import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('./Order.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('Order.internal', () => {
  it('defaults isInternal false', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O1', orderType: 'counter', items: [] });
    assert.equal(o.internal.isInternal, false);
  });
  it('accepts an internal punch with reason + staff + values', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O2', orderType: 'counter', items: [],
      internal: { isInternal: true, reason: 'staff_meal', staffId: new mongoose.Types.ObjectId(), staffName: 'Ramesh', costValue: 40, menuValue: 90 },
    });
    assert.equal(o.internal.reason, 'staff_meal');
    assert.equal(o.internal.menuValue, 90);
  });
  it('rejects an out-of-enum reason', async () => {
    await assert.rejects(Order.create({
      restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O3', orderType: 'counter', items: [],
      internal: { isInternal: true, reason: 'bogus_value' },
    }));
  });
});
