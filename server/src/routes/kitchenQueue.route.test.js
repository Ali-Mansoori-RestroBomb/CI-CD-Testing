// server/src/routes/kitchenQueue.route.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

describe('GET /restaurants/:rid/orders/kitchen/queues', () => {
  let mongod, app, Restaurant, Session, ChefQueueEntry, signToken, getChefQueue, __resetChefQueue;
  let restaurant, token;

  async function issueOwnerToken(r) {
    const jwt = signToken({ id: String(r._id), role: 'owner', restaurantId: String(r._id), email: 'o@x.com' });
    await Session.create({ userId: r._id, userModel: 'Restaurant', restaurantId: r._id, tokenHash: crypto.createHash('sha256').update(jwt).digest('hex') });
    return jwt;
  }

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Session = (await import('../models/Session.js')).default;
    ChefQueueEntry = (await import('../models/ChefQueueEntry.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    ({ getChefQueue, __resetChefQueue } = await import('../services/kitchen/chefQueue.instance.js'));
    app = (await import('../app.js')).default;
    await ChefQueueEntry.createIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Session.deleteMany({}), ChefQueueEntry.deleteMany({})]);
    __resetChefQueue();
    restaurant = await Restaurant.create({
      name: 'Queue Diner', slug: 'kq-' + Date.now() + Math.random().toString(36).slice(2, 6), segment: 'restro',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { posVoiceSpine: true, posVoiceKitchenQueue: true },
    });
    token = await issueOwnerToken(restaurant);
  });

  const get = (path) => request(app).get(path).set('Authorization', `Bearer ${token}`);
  const url = (rid = restaurant._id) => `/api/v1/restaurants/${rid}/orders/kitchen/queues`;

  test('shows each chef with what is in progress and what is waiting, by name', async () => {
    const chef = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('staffs').insertOne({ _id: chef, name: 'Raju', restaurantId: restaurant._id });
    const [o1, o2] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: restaurant._id, chefId: chef, orderId: o1, stationName: 'Tandoor', items: [{ name: 'Naan', qty: 4 }], label: 'Table 4' });
    await q.enqueue({ restaurantId: restaurant._id, chefId: chef, orderId: o2, stationName: 'Tandoor', items: [{ name: 'Roti', qty: 2 }], label: 'Table 7' });

    const res = await get(url());
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.chefs.length, 1);
    const [c] = res.body.chefs;
    assert.equal(c.chefId, String(chef));
    assert.equal(c.name, 'Raju');
    assert.equal(c.inProgress.label, 'Table 4');
    assert.deepEqual(c.inProgress.items, [{ name: 'Naan', qty: 4 }]);
    assert.ok(c.inProgress.startedAt);
    assert.deepEqual(c.waiting.map((w) => w.label), ['Table 7']);
    assert.equal(c.waiting[0].startedAt, null);
  });

  test('?chefId narrows to one chef', async () => {
    const [a, b] = [new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId()];
    const q = getChefQueue();
    await q.enqueue({ restaurantId: restaurant._id, chefId: a, orderId: new mongoose.Types.ObjectId(), stationName: 'Tandoor', items: [], label: 'Table 1' });
    await q.enqueue({ restaurantId: restaurant._id, chefId: b, orderId: new mongoose.Types.ObjectId(), stationName: 'Grill', items: [], label: 'Table 2' });
    const res = await get(`${url()}?chefId=${b}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.chefs.map((c) => c.chefId), [String(b)]);
  });

  test('a malformed chefId is a 400, not a cast error', async () => {
    const res = await get(`${url()}?chefId=nope`);
    assert.equal(res.status, 400);
  });

  test('with the flag off the endpoint does not exist', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceKitchenQueue': false } });
    const res = await get(url());
    assert.equal(res.status, 404);
  });

  test("another restaurant's queues are refused", async () => {
    const res = await get(url(new mongoose.Types.ObjectId()));
    assert.equal(res.status, 403);
  });

  test('no token, no queues', async () => {
    const res = await request(app).get(url());
    assert.equal(res.status, 401);
  });
});
