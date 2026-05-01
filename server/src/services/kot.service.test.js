import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  await import('../models/Order.js');
  await import('../models/Restaurant.js');
  await import('../models/PrintJob.js');
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

describe('KOT schema additions', () => {
  it('Order schema: kotPrints[] defaults to empty array', async () => {
    const Order = mongoose.model('Order');
    const order = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20,
      total: 20,
      status: 'received',
      orderType: 'dine_in',
    });
    assert.deepEqual(order.kotPrints, []);
  });

  it('Order schema: kotPrints[] accepts an entry with full snapshot', async () => {
    const Order = mongoose.model('Order');
    const order = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20,
      total: 20,
      status: 'received',
      orderType: 'dine_in',
    });
    order.kotPrints.push({
      sequence: 1,
      isReprint: false,
      triggeredBy: 'auto-punch',
      itemSnapshot: [{ name: 'Tea', quantity: 1 }],
    });
    await order.save();
    const reloaded = await Order.findById(order._id).lean();
    assert.equal(reloaded.kotPrints.length, 1);
    assert.equal(reloaded.kotPrints[0].sequence, 1);
    assert.equal(reloaded.kotPrints[0].triggeredBy, 'auto-punch');
  });

  it('Restaurant schema: settings.kot.enabled defaults to true', async () => {
    const Restaurant = mongoose.model('Restaurant');
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'owner@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
    });
    assert.equal(r.settings?.kot?.enabled, true);
  });

  it('PrintJob schema: accepts type="kot"', async () => {
    const PrintJob = mongoose.model('PrintJob');
    const job = await PrintJob.create({
      restaurantId: new mongoose.Types.ObjectId(),
      type: 'kot',
      payload: 'ZHVtbXk=',
      label: 'KOT for ORD-0001',
    });
    assert.equal(job.type, 'kot');
  });

  it('legacy restaurant without settings.kot reads as kot-enabled via "=== false" check', async () => {
    // Simulate a doc saved before this commit: no settings.kot key in raw BSON.
    // Bypass Mongoose defaults by writing the raw object via the underlying collection.
    const raw = {
      name: 'Legacy Cafe',
      slug: 'legacy-' + Date.now(),
      plan: { tier: 'starter', isActive: true },
      settings: { currency: 'INR' }, // no `kot` key
    };
    await mongoose.model('Restaurant').collection.insertOne(raw);

    const r = await mongoose.model('Restaurant').findOne({ slug: raw.slug }).lean();
    // The Mongoose default is NOT applied retroactively — the field stays undefined.
    assert.equal(r.settings?.kot, undefined);
    // Consumer pattern: kot is enabled unless explicitly === false.
    const kotDisabled = r.settings?.kot?.enabled === false;
    assert.equal(kotDisabled, false, 'legacy doc must NOT count as disabled');
  });
});
