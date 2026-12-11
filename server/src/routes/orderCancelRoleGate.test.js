import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * A captain runs the floor (Room service queue), not the books. Cancelling a
 * whole order or voiding a line is a manager-level call — owner, manager,
 * supervisor and cashier keep it; captain does not.
 */
describe('order cancel — captain excluded', () => {
  let mongod, app, Restaurant, Staff, Order, Session, signToken;
  let restaurant;

  async function issueStaffToken(role) {
    const staff = await Staff.create({
      restaurantId: restaurant._id,
      email: `${role}-${Math.random().toString(36).slice(2)}@test.com`,
      passwordHash: 'unused-in-this-test',
      name: role,
      role,
    });
    const jwt = signToken({ id: String(staff._id), role, restaurantId: String(restaurant._id), email: staff.email });
    await Session.create({
      userId: staff._id,
      userModel: 'Staff',
      restaurantId: restaurant._id,
      tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
    });
    return jwt;
  }

  const makeOrder = () => Order.create({
    restaurantId: restaurant._id,
    orderType: 'dine_in',
    tableType: 'dine_in',
    status: 'received',
    items: [{ name: 'Chai', quantity: 2, price: 20 }],
    subtotal: 40,
    total: 40,
  });

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Order = (await import('../models/Order.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });

  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, Staff, Order, Session].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Cancel Gate Cafe',
      slug: 'cancel-gate-' + Date.now() + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
  });

  test('captain gets 403 cancelling a whole order', async () => {
    const order = await makeOrder();
    const captainToken = await issueStaffToken('captain');
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/cancel`)
      .set('Authorization', `Bearer ${captainToken}`)
      .send({ reason: 'test' });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    const unchanged = await Order.findById(order._id).lean();
    assert.equal(unchanged.status, 'received', 'captain must not be able to cancel the order');
  });

  test('captain gets 403 voiding a single item', async () => {
    const order = await makeOrder();
    const itemId = order.items[0]._id;
    const captainToken = await issueStaffToken('captain');
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/items/${itemId}/cancel`)
      .set('Authorization', `Bearer ${captainToken}`)
      .send({ reason: 'test' });
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  for (const role of ['owner', 'manager', 'supervisor', 'cashier']) {
    test(`${role} can still cancel a whole order`, async () => {
      const order = await makeOrder();
      const token = role === 'owner'
        ? signToken({ id: String(restaurant._id), role: 'owner', restaurantId: String(restaurant._id), email: restaurant.owner.email })
        : await issueStaffToken(role);
      if (role === 'owner') {
        await Session.create({
          userId: restaurant._id,
          userModel: 'Restaurant',
          restaurantId: restaurant._id,
          tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
        });
      }
      const res = await request(app)
        .post(`/api/v1/restaurants/${restaurant._id}/orders/${order._id}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'test' });
      assert.equal(res.status, 200, `${role} should still be able to cancel — got ${res.status}: ${JSON.stringify(res.body)}`);
    });
  }
});
