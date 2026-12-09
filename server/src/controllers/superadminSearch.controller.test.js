process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

function tokenFor(role, permissions) {
  return jwt.sign({ id: '000000000000000000000001', role, permissions }, process.env.JWT_SECRET);
}

describe('superadmin global search', () => {
  let mongoServer, app, routedApp, Restaurant, Order, SupportTicket, Lead, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    // authenticate() re-reads Admin.isActive for admin tokens, so the token's admin must exist.
    await (await import('../models/Admin.js')).default.create({ _id: '000000000000000000000001', username: 'fixture', email: 'fixture@rb.com', displayName: 'Fixture', passwordHash: 'h', role: 'support' });
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    Lead = (await import('../models/Lead.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { globalSearch } = await import('./superadminSearch.controller.js');

    // Direct-mount harness: injects req.user straight from the URL/query, bypassing
    // authenticate() and the route's requirePermission gate. Used for the controller's
    // own per-category filtering and query-shape behaviour, which don't depend on the
    // gate at all.
    app = express();
    app.get('/search/:role', (req, res, next) => {
      req.user = { role: req.params.role, permissions: req.query.perms ? req.query.perms.split(',') : [] };
      next();
    }, globalSearch);

    // Real-router harness: mounts the actual superadmin.routes.js router, so the gate
    // tests exercise the real authenticate() + requirePermission(...) chain — including
    // the exact permission list on the /search line — not a stub.
    const superadminRouter = (await import('../routes/superadmin.routes.js')).default;
    routedApp = express();
    routedApp.use('/superadmin', superadminRouter);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    for (let i = 0; i < 8; i++) {
      await Restaurant.create({
        name: `Kebabji ${i}`, slug: `keb-${i}-${Date.now()}`, orderType: 'delivery',
        owner: { name: 'O', email: `k${i}-${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
    }
  });

  test('finds restaurants by name', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.ok(res.body.restaurants.length > 0);
    assert.ok(res.body.restaurants[0].name.includes('Kebabji'));
  });

  test('caps each category at five results', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.equal(res.body.restaurants.length, 5);
  });

  test('an empty query returns empty groups, not everything', async () => {
    const res = await supertest(app).get('/search/root?q=').expect(200);
    assert.deepEqual(res.body.restaurants, []);
  });

  test('treats regex metacharacters as literal text', async () => {
    const res = await supertest(app).get('/search/root?q=' + encodeURIComponent('Kebabji.*')).expect(200);
    assert.deepEqual(res.body.restaurants, []);
  });

  test('omits categories the caller lacks permission for', async () => {
    const res = await supertest(app).get('/search/sales?q=Kebabji&perms=restaurants').expect(200);
    assert.ok(Array.isArray(res.body.restaurants));
    assert.deepEqual(res.body.tickets, []);
  });

  test('chat tickets reach search only for root or support_chat; form tickets for support_queue', async () => {
    await SupportTicket.deleteMany({});
    const rid = new mongoose.Types.ObjectId();
    await SupportTicket.create([
      { restaurantId: rid, channel: 'chat', subject: 'Zebrafish chat', raisedBy: 'o', status: 'open', active: true },
      { restaurantId: rid, channel: 'form', subject: 'Zebrafish form', raisedBy: 'o', status: 'open', active: false },
    ]);
    const subjects = async (url) => (await supertest(app).get(url).expect(200)).body.tickets.map((t) => t.subject).sort();
    assert.deepEqual(await subjects('/search/support?q=Zebrafish&perms=support_queue'), ['Zebrafish form']);
    assert.deepEqual(await subjects('/search/support?q=Zebrafish&perms=support_queue,support_chat'), ['Zebrafish chat', 'Zebrafish form']);
    assert.deepEqual(await subjects('/search/root?q=Zebrafish'), ['Zebrafish chat', 'Zebrafish form']);
  });

  test('restaurant results include the phone field that was searched', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.ok(res.body.restaurants[0].owner?.phone, 'owner.phone must be projected, not just matched on');
  });

  describe('Finding 1 — non-string q does not crash', () => {
    test('an object-shaped q (e.g. ?q[$ne]=) returns empty groups, not a 500', async () => {
      const res = await supertest(app).get('/search/root?q[$ne]=').expect(200);
      assert.deepEqual(res.body, { restaurants: [], orders: [], tickets: [], leads: [] });
    });

    test('an array-valued q (repeated ?q=a&q=b) returns empty groups, not a 500', async () => {
      const res = await supertest(app).get('/search/root?q=a&q=b').expect(200);
      assert.deepEqual(res.body, { restaurants: [], orders: [], tickets: [], leads: [] });
    });
  });

  describe('Finding 2 — tickets searchable by restaurant name and by id', () => {
    let restaurant, otherRestaurant;

    beforeEach(async () => {
      await SupportTicket.deleteMany({});
      restaurant = await Restaurant.create({
        name: 'Zeta Diner', slug: 'zeta-diner-' + Date.now(), orderType: 'delivery',
        owner: { name: 'O', email: `zeta-${Date.now()}@x.com`, phone: '1111111111', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
      otherRestaurant = await Restaurant.create({
        name: 'Unrelated Cafe', slug: 'unrelated-' + Date.now(), orderType: 'delivery',
        owner: { name: 'O', email: `unrel-${Date.now()}@x.com`, phone: '2222222222', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
    });

    test('a ticket is found by its restaurant name even though its subject does not match', async () => {
      const ticket = await SupportTicket.create({
        restaurantId: restaurant._id,
        raisedBy: 'owner@zeta.com',
        category: 'other',
        subject: 'Completely unrelated subject line',
        description: 'd',
      });
      await SupportTicket.create({
        restaurantId: otherRestaurant._id,
        raisedBy: 'owner@unrelated.com',
        category: 'other',
        subject: 'Also unrelated',
        description: 'd',
      });

      const res = await supertest(app).get('/search/root?q=Zeta+Diner').expect(200);
      assert.equal(res.body.tickets.length, 1);
      assert.equal(String(res.body.tickets[0]._id), String(ticket._id));
    });

    test('a ticket is found by its own _id', async () => {
      const ticket = await SupportTicket.create({
        restaurantId: restaurant._id,
        raisedBy: 'owner@zeta.com',
        category: 'other',
        subject: 'Nothing searchable here',
        description: 'd',
      });

      const res = await supertest(app).get('/search/root?q=' + ticket._id.toString()).expect(200);
      assert.equal(res.body.tickets.length, 1);
      assert.equal(String(res.body.tickets[0]._id), String(ticket._id));
    });

    test('a non-ObjectId term never reaches an _id match (no CastError, just no id-based hit)', async () => {
      await SupportTicket.create({
        restaurantId: restaurant._id,
        raisedBy: 'owner@zeta.com',
        category: 'other',
        subject: 'not matching either',
        description: 'd',
      });
      const res = await supertest(app).get('/search/root?q=not-an-object-id').expect(200);
      assert.deepEqual(res.body.tickets, []);
    });

    test('orders are also matchable by a valid ObjectId, in addition to orderNumber', async () => {
      const order = await Order.create({
        restaurantId: restaurant._id,
        orderNumber: 'ORD-9999',
        orderType: 'delivery',
        total: 100,
        status: 'received',
      });
      const res = await supertest(app).get('/search/root?q=' + order._id.toString()).expect(200);
      assert.equal(res.body.orders.length, 1);
      assert.equal(String(res.body.orders[0]._id), String(order._id));
    });

    test('a support_queue-only caller (no restaurants permission) still resolves ticket-by-restaurant-name, without the restaurants category itself appearing', async () => {
      const ticket = await SupportTicket.create({
        restaurantId: restaurant._id,
        channel: 'form', // a support_queue-only caller never sees chat tickets
        raisedBy: 'owner@zeta.com',
        category: 'other',
        subject: 'irrelevant subject',
        description: 'd',
      });
      const res = await supertest(app).get('/search/support?q=Zeta+Diner&perms=support_queue').expect(200);
      assert.equal(res.body.tickets.length, 1);
      assert.equal(String(res.body.tickets[0]._id), String(ticket._id));
      assert.deepEqual(res.body.restaurants, [], 'restaurants category must stay empty without the restaurants permission');
    });
  });

  describe('orders search is index-backed (#53 COLLSCAN)', () => {
    let restaurantA, restaurantB, orderA, orderB;

    beforeEach(async () => {
      await Order.deleteMany({});
      await Order.syncIndexes();
      restaurantA = await Restaurant.create({
        name: 'Alpha Grill', slug: 'alpha-' + Date.now(), orderType: 'delivery',
        owner: { name: 'O', email: `alpha-${Date.now()}@x.com`, phone: '3333333333', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
      restaurantB = await Restaurant.create({
        name: 'Beta Grill', slug: 'beta-' + Date.now(), orderType: 'delivery',
        owner: { name: 'O', email: `beta-${Date.now()}@x.com`, phone: '4444444444', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
      // orderNumber is per-restaurant, so the same number exists in both.
      orderA = await Order.create({ restaurantId: restaurantA._id, orderNumber: 'ORD-0042', orderType: 'delivery', total: 1, status: 'received' });
      orderB = await Order.create({ restaurantId: restaurantB._id, orderNumber: 'ORD-0042', orderType: 'delivery', total: 1, status: 'received' });
    });

    function planStages(explain) {
      const stages = [];
      (function walk(node) {
        if (!node || typeof node !== 'object') return;
        if (node.stage) stages.push(node.stage);
        for (const v of Object.values(node)) walk(v);
      })(explain.queryPlanner.winningPlan);
      return stages;
    }

    test('an orderNumber with no restaurant scope runs no orders query and returns no orders', async () => {
      const res = await supertest(app).get('/search/root?q=ORD-0042').expect(200);
      assert.deepEqual(res.body.orders, []);
    });

    test('an orderNumber scoped to a restaurant returns only that restaurant\'s order', async () => {
      const res = await supertest(app).get(`/search/root?q=ord-004&restaurantId=${restaurantA._id}`).expect(200);
      assert.equal(res.body.orders.length, 1);
      assert.equal(String(res.body.orders[0]._id), String(orderA._id));
    });

    test('an invalid restaurantId is ignored rather than a CastError 500', async () => {
      const res = await supertest(app).get('/search/root?q=ORD-0042&restaurantId=nope').expect(200);
      assert.deepEqual(res.body.orders, []);
    });

    test('an ObjectId still finds the order across restaurants, no scope needed', async () => {
      const res = await supertest(app).get('/search/root?q=' + orderB._id.toString()).expect(200);
      assert.equal(res.body.orders.length, 1);
      assert.equal(String(res.body.orders[0]._id), String(orderB._id));
    });

    test('every query shape the controller builds is an index scan, never a COLLSCAN', async () => {
      const { buildOrderQuery } = await import('./superadminSearch.controller.js');
      const shapes = [
        buildOrderQuery('ord-004', String(restaurantA._id)),
        buildOrderQuery(orderA._id.toString(), null),
        buildOrderQuery(orderA._id.toString(), String(restaurantA._id)),
      ];
      for (const filter of shapes) {
        assert.ok(filter, 'expected a query for this shape');
        const stages = planStages(await Order.find(filter).explain('queryPlanner'));
        assert.ok(!stages.includes('COLLSCAN'), `COLLSCAN for ${JSON.stringify(filter)}: ${stages}`);
      }
      assert.equal(buildOrderQuery('ORD-0042', null), null, 'unscoped orderNumber must build no query');
    });
  });

  describe('Finding 3 — the outer route gate does not lock out an entitled admin', () => {
    test('an admin with only support_queue (no dashboard) can call /superadmin/search and gets 200', async () => {
      const token = tokenFor('support', ['support_queue']);
      const res = await supertest(routedApp)
        .get('/superadmin/search?q=Kebabji')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      assert.deepEqual(res.body.restaurants, [], 'no restaurants permission -> empty, not a leak');
      assert.ok(Array.isArray(res.body.tickets));
    });

    test('an admin with only leads (no dashboard, no support_queue) can call /superadmin/search and gets leads only', async () => {
      const token = tokenFor('sales', ['leads']);
      const res = await supertest(routedApp)
        .get('/superadmin/search?q=Kebabji')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      assert.ok(Array.isArray(res.body.leads));
      assert.deepEqual(res.body.restaurants, []);
      assert.deepEqual(res.body.tickets, []);
    });

    test('an admin with none of the four search-relevant permissions is still refused (403)', async () => {
      const token = tokenFor('support', ['alerts']);
      await supertest(routedApp)
        .get('/superadmin/search?q=Kebabji')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    });

    test('root reaches /superadmin/search and sees restaurants', async () => {
      const token = tokenFor('root', []);
      const res = await supertest(routedApp)
        .get('/superadmin/search?q=Kebabji')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      assert.ok(res.body.restaurants.length > 0);
    });
  });
});
