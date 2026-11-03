import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * #265 Bug 4 (RDY-01), end to end: a KITCHEN login marks an order ready from
 * either surface the tester used — a status tap (KDS / Orders page) and the
 * cafe board's DONE ALL — and the captain who punched it is told, with the
 * table and the dish.
 */
describe('ready from any surface reaches the captain', () => {
  let mongod, app, Restaurant, Staff, Order, Session, signToken, setIO;
  let restaurant, captain, chefToken, sent;

  const fakeIo = () => {
    const room = (r) => ({ emit: (event, payload) => sent.push({ room: r, event, payload }), to: (r2) => room(r2) });
    return { to: room, in: room, of: () => ({ to: room, in: room, emit: () => {} }), emit: () => {} };
  };
  /** announceReady is fire-and-forget after the response; give it a moment. */
  const settle = async (event) => {
    for (let i = 0; i < 50; i++) {
      if (sent.some((s) => s.event === event)) return;
      await new Promise((r) => setTimeout(r, 20));
    }
  };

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
    ({ setIO } = await import('../sockets/io.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { setIO(null); await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, Staff, Order, Session].map((M) => M.deleteMany({})));
    sent = [];
    const io = fakeIo();
    app.set('io', io);
    setIO(io);
    restaurant = await Restaurant.create({
      name: 'Sip Ready',
      slug: 'sr-' + Date.now() + Math.random().toString(36).slice(2, 8),
      segment: 'cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
      // Chotu on: the spine flag (master switch) and the posVoice plan feature.
      plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice: true } },
      flags: { posVoiceSpine: true },
    });
    captain = await Staff.create({ restaurantId: restaurant._id, email: `c${Math.random()}@t.com`, passwordHash: 'x', name: 'Cap', role: 'captain' });
    const chef = await Staff.create({ restaurantId: restaurant._id, email: `k${Math.random()}@t.com`, passwordHash: 'x', name: 'Chef', role: 'kitchen' });
    chefToken = signToken({ id: String(chef._id), role: 'kitchen', restaurantId: String(restaurant._id), email: chef.email });
    await Session.create({ userId: chef._id, userModel: 'Staff', restaurantId: restaurant._id, tokenHash: crypto.createHash('sha256').update(chefToken).digest('hex') });
  });

  const makeOrder = () => Order.create({
    restaurantId: restaurant._id,
    orderNumber: 'ORD-2987',
    orderType: 'dine_in',
    tableType: 'dine_in',
    tableNumber: 10,
    status: 'preparing',
    items: [{ name: 'Omelette', quantity: 1, price: 120 }],
    subtotal: 120,
    total: 120,
    punchedBy: captain._id,
  });

  const notice = () => sent.find((s) => s.event === 'chotu:order_ready');

  test('KDS / Orders page: PATCH status → ready', async () => {
    const o = await makeOrder();
    const res = await request(app)
      .patch(`/api/v1/restaurants/${restaurant._id}/orders/${o._id}/status`)
      .set('Authorization', `Bearer ${chefToken}`)
      .send({ status: 'ready' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await settle('chotu:order_ready');
    const n = notice();
    assert.ok(n, `no ready notice: ${JSON.stringify(sent.map((s) => s.event))}`);
    assert.equal(n.payload.text, 'Table 10 ka Omelette ready hai.');
    assert.equal(n.payload.punchedBy, String(captain._id));
  });

  test('cafe board: DONE ALL → ready, with order:ready like every other surface', async () => {
    const o = await makeOrder();
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/orders/mark-cafe-items-done`)
      .set('Authorization', `Bearer ${chefToken}`)
      .send({ entries: [{ orderId: String(o._id), itemIndex: 0, quantity: 1 }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.readyOrderIds.map(String), [String(o._id)]);
    await settle('chotu:order_ready');
    assert.ok(sent.some((s) => s.event === 'order:ready'), 'dashboard ready alert');
    const n = notice();
    assert.ok(n, `no ready notice: ${JSON.stringify(sent.map((s) => s.event))}`);
    assert.equal(n.payload.text, 'Table 10 ka Omelette ready hai.');
  });
});
