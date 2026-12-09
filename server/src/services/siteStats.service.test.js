import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Order, Restaurant, svc;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'siteStatsTest' });
  Order = (await import('../models/Order.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  svc = await import('./siteStats.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const CUSTOMER = new mongoose.Types.ObjectId();
const OURS = new mongoose.Types.ObjectId();
const FIXTURE = new mongoose.Types.ObjectId();

// Raw inserts: these tests are about what gets counted, not Order's validation.
let seq = 0;
const orders = (restaurantId, statuses) => Order.collection.insertMany(
  // orderNumber is unique per restaurant (an index on the model) — give each one.
  statuses.map((status) => ({ restaurantId, status, orderNumber: `ORD-T${++seq}`, createdAt: new Date() })),
);

beforeEach(async () => {
  svc._resetSiteStatsCache();
  await Order.collection.deleteMany({});
  await Restaurant.collection.deleteMany({});
  // owner.email is unique (an index on the model) — give each tenant one.
  await Restaurant.collection.insertMany([
    { _id: CUSTOMER, name: 'Sip & Kush', owner: { email: 'sk@test.local' } },
    { _id: OURS, name: 'RestroBomb', owner: { email: 'rb@test.local' } },
    { _id: FIXTURE, name: 'E2E Restaurant 1712', owner: { email: 'e2e@test.local' } },
  ]);
});

describe('getSiteStats', () => {
  it('counts customer orders, and served/delivered ones as bills — never our own tenants', async () => {
    await orders(CUSTOMER, ['served', 'delivered', 'received', 'cancelled']);
    await orders(OURS, ['served', 'served']);
    await orders(FIXTURE, ['delivered']);

    const s = await svc.getSiteStats();
    assert.equal(s.ordersProcessed, 4);
    assert.equal(s.billsGenerated, 2);
    assert.ok(s.updatedAt);
    assert.deepEqual(Object.keys(s).sort(), ['billsGenerated', 'ordersProcessed', 'updatedAt'],
      'totals only — nothing per restaurant leaves the endpoint');
  });

  it('serves the cached figure inside the window and recounts after it', async () => {
    await orders(CUSTOMER, ['served']);
    const t0 = 1_000_000;
    assert.equal((await svc.getSiteStats({ now: t0 })).ordersProcessed, 1);

    await orders(CUSTOMER, ['served']);
    assert.equal((await svc.getSiteStats({ now: t0 + svc.CACHE_MS - 1 })).ordersProcessed, 1);
    assert.equal((await svc.getSiteStats({ now: t0 + svc.CACHE_MS })).ordersProcessed, 2);
  });

  it('concurrent callers share one count', async () => {
    await orders(CUSTOMER, ['served']);
    const [a, b] = await Promise.all([svc.getSiteStats(), svc.getSiteStats()]);
    assert.equal(a, b);
  });
});
