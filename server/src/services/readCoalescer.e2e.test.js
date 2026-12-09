// Perf Batch A2, end to end: real Express, the real listOrders and
// getActiveOrdersByTable handlers, real Mongo. The guarantee that matters: a
// write (the punch whose socket event makes every till refetch) is visible to
// the very next read, while repeat reads with no write in between are shared.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, app, Order, Restaurant, _resetReadCoalescer;
let rid;
let otherRid;

describe('coalesced board reads (e2e)', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    const { listOrders, getActiveOrdersByTable } = await import('../controllers/order.controller.js');
    let coalesceRead;
    ({ coalesceRead, _resetReadCoalescer } = await import('./readCoalescer.js'));

    app = express();
    // Stand-in for the auth middleware: the caller's restaurant comes from a header.
    app.use((req, _res, next) => { req.user = { restaurantId: req.get('x-test-rid'), role: 'owner' }; next(); });
    app.get('/:restaurantId/orders', coalesceRead('orders', { ttlMs: 60000 }), listOrders);
    app.get('/:restaurantId/orders/active-by-table', coalesceRead('active-by-table', { ttlMs: 60000 }), getActiveOrdersByTable);
    // eslint-disable-next-line no-unused-vars
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]);
    _resetReadCoalescer({ disabled: false });
    const stamp = Date.now();
    const r = await Restaurant.create({
      name: 'Coalesce Cafe',
      slug: `cc-${stamp}`,
      owner: { name: 'Owner', email: `cc${stamp}@x.test`, phone: '9999999999', passwordHash: 'x' },
    });
    rid = String(r._id);
    otherRid = String(new mongoose.Types.ObjectId());
  });

  const get = (path, asRid = rid) => request(app).get(path).set('x-test-rid', asRid);

  async function punch(extra = {}) {
    return Order.create({
      restaurantId: rid,
      orderType: 'counter',
      items: [{ name: 'Tea', price: 10, quantity: 1 }],
      total: 10,
      status: 'received',
      ...extra,
    });
  }

  test('repeat read is shared; a punch is visible to the very next read', async () => {
    await punch();
    const url = `/${rid}/orders?scope=counter&status=received,preparing,ready,served&limit=50`;
    const a = await get(url);
    assert.equal(a.status, 200);
    assert.equal(a.headers['x-read-cache'], 'miss');
    assert.equal(a.body.orders.length, 1);

    const b = await get(url);
    assert.equal(b.headers['x-read-cache'], 'hit');
    assert.deepEqual(b.body, a.body);

    await punch();
    const c = await get(url);
    assert.equal(c.headers['x-read-cache'], 'miss', 'the write invalidated the shared answer');
    assert.equal(c.body.orders.length, 2);
  });

  test('a status change via findOneAndUpdate is visible to the next read', async () => {
    const o = await punch();
    const url = `/${rid}/orders?scope=counter&status=received&limit=50`;
    assert.equal((await get(url)).body.orders.length, 1);
    await Order.findOneAndUpdate({ _id: o._id }, { $set: { status: 'ready' } });
    const after = await get(url);
    assert.equal(after.body.orders.length, 0);
  });

  test('a shared answer still gets ETag / 304 handling', async () => {
    await punch();
    const url = `/${rid}/orders?scope=counter&limit=50`;
    const a = await get(url);
    assert.ok(a.headers.etag);
    const b = await get(url).set('If-None-Match', a.headers.etag);
    assert.equal(b.status, 304);
    assert.equal(b.headers['x-read-cache'], 'hit');
  });

  test('simultaneous identical reads (the old Spot Map pair) compute once', async () => {
    await punch();
    const url = `/${rid}/orders?scope=counter&limit=50`;
    const [a, b] = await Promise.all([get(url), get(url)]);
    const tags = [a.headers['x-read-cache'], b.headers['x-read-cache']].sort();
    assert.deepEqual(tags, ['joined', 'miss']);
    assert.deepEqual(a.body, b.body);
  });

  test('a caller from another restaurant gets 403, not the cached answer', async () => {
    await punch();
    const url = `/${rid}/orders?scope=counter&limit=50`;
    await get(url);
    const intruder = await get(url, otherRid);
    assert.equal(intruder.status, 403);
    assert.equal(intruder.headers['x-read-cache'], undefined);
  });

  test('active-by-table is shared too, and a punch invalidates it', async () => {
    const url = `/${rid}/orders/active-by-table`;
    const a = await get(url);
    assert.equal(a.status, 200);
    assert.equal(a.headers['x-read-cache'], 'miss');
    assert.equal((await get(url)).headers['x-read-cache'], 'hit');
    await punch();
    assert.equal((await get(url)).headers['x-read-cache'], 'miss');
  });
});
