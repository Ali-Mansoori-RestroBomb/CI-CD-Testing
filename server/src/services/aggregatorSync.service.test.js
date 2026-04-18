import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  await import('../models/Restaurant.js');
  await import('../models/MenuItem.js');
  await import('../models/Order.js');
  await import('../models/AggregatorAlert.js');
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

async function seedRestaurant({ autoAccept = false, swiggyResId = 'RES-SW-1' } = {}) {
  const Restaurant = mongoose.model('Restaurant');
  return Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.co`, phone: '+911', passwordHash: 'x' },
    segment: 'cafe',
    plan: { tier: 'growth', isActive: true, featureOverrides: { aggregatorSync: true } },
    integrations: {
      dyno: { enabled: true, accessTokenEncrypted: 'stub', swiggyResId },
    },
    settings: { aggregator: { autoAccept } },
  });
}

async function seedMenuItem(restaurant, swiggyItemId, overrides = {}) {
  const MenuItem = mongoose.model('MenuItem');
  return MenuItem.create({
    restaurantId: restaurant._id,
    category: 'Mains',
    name: overrides.name || 'Masala Dosa',
    price: 120,
    externalIds: { swiggyItemId },
    ...overrides,
  });
}

describe('aggregatorSync.service.ingestOne', () => {
  it('ingests a swiggy webhook into an Order and creates no alerts when all items matched', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');

    const payload = {
      vendor: 'swiggy',
      orderId: 'SW-1',
      resId: 'RES-SW-1',
      status: 'new',
      data: {
        order_id: 'SW-1',
        customer: { name: 'C', phone: '+919', address: 'A' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
        subtotal: 120, delivery_charge: 20, total: 140,
      },
    };
    const result = await ingestOne(payload, {
      dynoClient: { acceptOrder: async () => ({ ok: true }) },
      ringService: { start: () => {} },
      emit: () => {},
    });

    assert.equal(result.status, 'created');
    const Order = mongoose.model('Order');
    const o = await Order.findOne({ externalOrderId: 'SW-1' });
    assert.ok(o);
    assert.equal(o.source, 'swiggy');
    assert.equal(o.orderType, 'delivery');
    assert.equal(o.status, 'pending_approval');
    assert.equal(o.items.length, 1);
    assert.ok(o.items[0].menuItemId);
  });

  it('dedupes repeat webhooks (idempotent)', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');
    const payload = {
      vendor: 'swiggy', orderId: 'SW-2', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-2',
        customer: { name: 'C' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
      },
    };
    const first = await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    const second = await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    assert.equal(first.status, 'created');
    assert.equal(second.status, 'duplicate');
    const count = await mongoose.model('Order').countDocuments({ externalOrderId: 'SW-2' });
    assert.equal(count, 1);
  });

  it('creates unmapped_item alerts for unknown external IDs', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');

    const payload = {
      vendor: 'swiggy', orderId: 'SW-3', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-3',
        customer: { name: 'C' },
        items: [
          { item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 },
          { item_id: 'sw_unknown', name: 'Mystery Item', quantity: 1, unit_price: 50 },
        ],
      },
    };
    await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    const alerts = await mongoose.model('AggregatorAlert').find({ type: 'unmapped_item' });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].payload.externalItemId, 'sw_unknown');
  });

  it('auto-accepts when settings.aggregator.autoAccept is true', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant({ autoAccept: true });
    await seedMenuItem(r, 'sw_item_101');

    let accepted = false;
    const dynoClient = { acceptOrder: async () => { accepted = true; return { ok: true }; } };

    const payload = {
      vendor: 'swiggy', orderId: 'SW-4', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-4',
        customer: { name: 'C' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
      },
    };
    await ingestOne(payload, { dynoClient, ringService: { start: () => assert.fail('should not ring') }, emit: () => {} });

    const o = await mongoose.model('Order').findOne({ externalOrderId: 'SW-4' });
    assert.equal(o.status, 'received');
    assert.equal(accepted, true);
  });

  it('handles concurrent duplicate webhooks via unique index race', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant();
    await seedMenuItem(r, 'sw_item_101');

    const payload = {
      vendor: 'swiggy', orderId: 'SW-RACE', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-RACE',
        customer: { name: 'C' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
      },
    };
    const deps = { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} };
    const [a, b] = await Promise.all([ingestOne(payload, deps), ingestOne(payload, deps)]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, ['created', 'duplicate']);
    const count = await mongoose.model('Order').countDocuments({ externalOrderId: 'SW-RACE' });
    assert.equal(count, 1);
  });

  it('creates sync_failed alert when auto-accept returns ok:false', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    const r = await seedRestaurant({ autoAccept: true });
    await seedMenuItem(r, 'sw_item_101');

    const dynoClient = { acceptOrder: async () => ({ ok: false, status: 502, body: { msg: 'bad gateway' } }) };
    const payload = {
      vendor: 'swiggy', orderId: 'SW-AA-FAIL', resId: 'RES-SW-1', status: 'new',
      data: {
        order_id: 'SW-AA-FAIL',
        customer: { name: 'C' },
        items: [{ item_id: 'sw_item_101', name: 'Masala Dosa', quantity: 1, unit_price: 120 }],
      },
    };
    await ingestOne(payload, { dynoClient, ringService: { start: () => {} }, emit: () => {} });

    // Let the fire-and-forget promise resolve.
    await new Promise((resolve) => setTimeout(resolve, 20));

    const o = await mongoose.model('Order').findOne({ externalOrderId: 'SW-AA-FAIL' });
    assert.equal(o.status, 'received');
    const alerts = await mongoose.model('AggregatorAlert').find({ type: 'sync_failed' });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].payload.action, 'auto_accept');
    assert.equal(alerts[0].payload.status, 502);
  });

  it('creates orphan_webhook alert when resId is unknown', async () => {
    const { ingestOne } = await import('./aggregatorSync.service.js');
    await seedRestaurant(); // RES-SW-1
    const payload = {
      vendor: 'swiggy', orderId: 'SW-5', resId: 'UNKNOWN', status: 'new',
      data: { order_id: 'SW-5', customer: { name: 'C' }, items: [] },
    };
    const res = await ingestOne(payload, { dynoClient: {}, ringService: { start: () => {} }, emit: () => {} });
    assert.equal(res.status, 'orphan');
    const alerts = await mongoose.model('AggregatorAlert').find({ type: 'orphan_webhook' });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].payload.resId, 'UNKNOWN');
    assert.equal(alerts[0].restaurantId, null);
  });
});
