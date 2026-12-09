/**
 * Who may ring an OPEN ITEM — a line with a typed name and a typed price and no
 * menu item behind it.
 *
 * Narrower than the punch itself on purpose: requirePosPunch admits supervisor,
 * cashier and captain, and a type-your-own-price field is how a POS gets robbed
 * (ring ₹500 of food as "Misc 50", pocket the difference). Owner and manager
 * unless the outlet widens it in settings.fastPos.openItemRoles.
 *
 * That list is read from the DATABASE on every punch rather than from the
 * staff member's token, which is what lets an owner widen it without anyone
 * logging out — unlike `role` and `modulePerms`, which are signed into the JWT.
 * These tests pin that, because moving the check onto the token would look
 * harmless and would quietly break same-shift changes.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('open items — which roles may ring one', () => {
  let mongoServer, app, Restaurant, MenuItem, Order;
  /** Mutated per-request so one app can act as any role. */
  let actingRole = 'owner';

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post('/test/:restaurantId/orders/manual', (req, _res, next) => {
      req.user = { id: 'u1', role: actingRole, restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, createManualOrder);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    actingRole = 'owner';
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
  });

  async function seed(openItemRoles) {
    const restaurant = await Restaurant.create({
      name: 'Open Item Cafe',
      slug: 'oi-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      flags: { spotMapOrdering: true, openItems: true },
      settings: {
        gstRatePercent: 0, timezone: 'Asia/Kolkata', fastOrderMode: 'both',
        ...(openItemRoles ? { fastPos: { openItemRoles } } : {}),
      },
    });
    await MenuItem.create({
      restaurantId: restaurant._id, name: 'Espresso', price: 80, isAvailable: true, category: 'Beverages',
    });
    return restaurant;
  }

  const punchOpenItem = async (restaurant) => {
    const { default: supertest } = await import('supertest');
    return supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        isTakeaway: true,
        items: [{ isOpenItem: true, name: 'Misc', price: 50, quantity: 1 }],
      });
  };

  describe('unset — the safe default', () => {
    test('owner may', async () => {
      const r = await seed(null);
      actingRole = 'owner';
      assert.equal((await punchOpenItem(r)).status, 201);
    });

    test('manager may', async () => {
      const r = await seed(null);
      actingRole = 'manager';
      assert.equal((await punchOpenItem(r)).status, 201);
    });

    test('captain may NOT — the live Jalaram refusal', async () => {
      const r = await seed(null);
      actingRole = 'captain';
      const res = await punchOpenItem(r);
      assert.equal(res.status, 403);
      assert.match(res.body.error, /role cannot add open items/i);
    });

    test('cashier may NOT either, though a cashier can punch normally', async () => {
      const r = await seed(null);
      actingRole = 'cashier';
      assert.equal((await punchOpenItem(r)).status, 403);
    });
  });

  describe('widened by the outlet', () => {
    test('a captain may once captain is on the list', async () => {
      const r = await seed(['owner', 'manager', 'captain']);
      actingRole = 'captain';
      const res = await punchOpenItem(r);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const order = await Order.findById(res.body._id).lean();
      assert.equal(order.items[0].name, 'Misc');
      assert.equal(order.items[0].price, 50);
    });

    test('a role left off the widened list is still refused', async () => {
      const r = await seed(['owner', 'manager', 'captain']);
      actingRole = 'cashier';
      assert.equal((await punchOpenItem(r)).status, 403);
    });

    test('the list REPLACES the default, so it can narrow as well as widen', async () => {
      const r = await seed(['owner']);
      actingRole = 'manager';
      assert.equal((await punchOpenItem(r)).status, 403, 'manager is not implied once a list is set');
    });
  });

  test('widening it mid-shift needs no new token — the list is read per punch', async () => {
    const r = await seed(null);
    actingRole = 'captain';
    assert.equal((await punchOpenItem(r)).status, 403, 'refused to begin with');

    // The owner widens it. Nothing about the captain's session changes: same
    // role, same token, no re-login — exactly how this was rolled out live.
    await Restaurant.updateOne(
      { _id: r._id },
      { $set: { 'settings.fastPos.openItemRoles': ['owner', 'manager', 'captain'] } },
    );

    assert.equal((await punchOpenItem(r)).status, 201, 'allowed on the very next punch');
  });

  test('an ordinary menu line is untouched by any of this', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seed(null);
    const item = await MenuItem.findOne({ restaurantId: r._id }).lean();
    actingRole = 'captain';
    const res = await supertest(app)
      .post(`/test/${r._id}/orders/manual`)
      .send({ orderType: 'counter', isTakeaway: true, items: [{ menuItemId: String(item._id), quantity: 1 }] });
    assert.equal(res.status, 201, 'a captain punching from the menu is never gated by open-item rules');
  });
});
