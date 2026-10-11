/**
 * POST /restaurants/:rid/payments/create-order is PUBLIC (the customer PWA calls it with no
 * login). Security review 2026-10-11: it could (1) overwrite a PAID order's/session's payment
 * state back to 'created', and (2) for a table session it trusted the client-sent amount, so a
 * ₹1 gateway order could later settle the whole table. These pin both shut.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY?.length === 64
  ? process.env.PAYMENT_ENCRYPTION_KEY
  : 'a'.repeat(64);

describe('create-order guards', () => {
  let mongoServer, Restaurant, Order, TableSession, createPaymentOrderEndpoint, encryptSecret, computeSessionBill;
  let seq = 0;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ createPaymentOrderEndpoint } = await import('./payment.controller.js'));
    ({ encryptSecret } = await import('../utils/encryption.js'));
    ({ computeSessionBill } = await import('../services/sessionBill.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant, Order, TableSession].map((m) => m.deleteMany({}))); });

  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const next = (e) => { if (e) throw e; };
  const call = async (r, body) => { const out = res(); await createPaymentOrderEndpoint({ params: { restaurantId: String(r._id) }, body }, out, next); return out; };

  const mkRestaurant = (gst = 5) => Restaurant.create({
    name: 'R', owner: { name: 'O', email: `g${++seq}@x.c`, phone: '1', passwordHash: 'h' }, segment: 'cafe',
    settings: { gstRatePercent: gst },
    plan: { tier: 'growth', isActive: true },
    paymentConfig: { onlinePaymentsEnabled: true, activeGateway: 'razorpay', razorpay: { keyId: 'rzp_test', keySecretEncrypted: encryptSecret('k') } },
  });

  async function mkSession(r, { payment } = {}) {
    const tableId = new mongoose.Types.ObjectId();
    const s = await TableSession.create({ restaurantId: r._id, tableId, ...(payment ? { payment } : {}) });
    for (const total of [100, 50]) {
      await Order.create({
        restaurantId: r._id, tableId, sessionId: s._id, orderType: 'dine_in', status: 'received', orderNumber: `ORD-${++seq}`,
        items: [{ name: 'Dosa', quantity: 1, price: total }], subtotal: total, total,
      });
    }
    const orders = await Order.find({ sessionId: s._id }).lean();
    const expectedPaise = Math.round(computeSessionBill(s.toObject(), orders, r.settings.gstRatePercent).grandTotal * 100);
    return { s, expectedPaise };
  }

  test('a PAID order is refused (409) and its payment state is untouched', async () => {
    const r = await mkRestaurant();
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', status: 'received', orderNumber: `ORD-${++seq}`,
      items: [{ name: 'Tea', quantity: 1, price: 10 }], total: 10,
      payment: { method: 'razorpay', status: 'paid', gatewayOrderId: 'order_PAID', gatewayPaymentId: 'pay_1', amount: 1000, currency: 'INR' },
    });
    const out = await call(r, { orderId: String(o._id), amount: 1000 });
    assert.equal(out.code, 409);
    const after = await Order.findById(o._id).lean();
    assert.equal(after.payment.status, 'paid');
    assert.equal(after.payment.gatewayOrderId, 'order_PAID');
    assert.equal(after.payment.gatewayPaymentId, 'pay_1');
  });

  test('a PAID table session is refused (409) and its payment state is untouched', async () => {
    const r = await mkRestaurant();
    const { s, expectedPaise } = await mkSession(r, { payment: { status: 'paid', gatewayOrderId: 'order_SPAID', gatewayPaymentId: 'pay_s', amount: 15750 } });
    const out = await call(r, { sessionId: String(s._id), amount: expectedPaise });
    assert.equal(out.code, 409);
    const after = await TableSession.findById(s._id).lean();
    assert.equal(after.payment.status, 'paid');
    assert.equal(after.payment.gatewayOrderId, 'order_SPAID');
  });

  test('a table session amount that is not the server-computed bill is refused (400), nothing written', async () => {
    const r = await mkRestaurant();
    const { s, expectedPaise } = await mkSession(r);
    for (const amount of [100, expectedPaise - 1, expectedPaise + 100]) {
      const out = await call(r, { sessionId: String(s._id), amount });
      assert.equal(out.code, 400, `amount ${amount}`);
    }
    const after = await TableSession.findById(s._id).lean();
    assert.equal(after.payment?.gatewayOrderId, undefined);
  });

  test('the exact server-computed bill is accepted (reuses a still-valid gateway order without calling the gateway)', async () => {
    const r = await mkRestaurant();
    const { s, expectedPaise } = await mkSession(r);
    await TableSession.updateOne({ _id: s._id }, { $set: { 'payment.gatewayOrderId': 'order_SESS', 'payment.amount': expectedPaise, 'payment.gatewayOrderCreatedAt': new Date() } });
    const out = await call(r, { sessionId: String(s._id), amount: expectedPaise });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    assert.equal(out.body.gatewayOrderId, 'order_SESS');
    assert.equal(out.body.amount, expectedPaise);
  });

  test('a stored gateway order for an OLD session total is not reused once the bill changed', async () => {
    const r = await mkRestaurant();
    const { s, expectedPaise } = await mkSession(r);
    // Stored gateway order covers less than the current bill, and the client asks for that stale amount.
    await TableSession.updateOne({ _id: s._id }, { $set: { 'payment.gatewayOrderId': 'order_OLD', 'payment.amount': 100 } });
    const out = await call(r, { sessionId: String(s._id), amount: 100 });
    assert.equal(out.code, 400);
    assert.notEqual(out.body?.gatewayOrderId, 'order_OLD');
    assert.ok(expectedPaise > 100);
  });

  test('reuse re-points the coverage cutoff at the newest order in the CURRENT bill', async () => {
    const r = await mkRestaurant();
    const { s, expectedPaise } = await mkSession(r);
    const old = new Date(Date.now() - 3600_000);
    await TableSession.updateOne({ _id: s._id }, { $set: { 'payment.gatewayOrderId': 'order_SESS', 'payment.amount': expectedPaise, 'payment.gatewayOrderCreatedAt': old } });
    const out = await call(r, { sessionId: String(s._id), amount: expectedPaise });
    assert.equal(out.code, 200, JSON.stringify(out.body));
    const newest = (await Order.find({ sessionId: s._id }).sort({ createdAt: -1 }).limit(1).lean())[0].createdAt;
    const after = await TableSession.findById(s._id).lean();
    assert.equal(after.payment.gatewayOrderCreatedAt.getTime(), newest.getTime());
  });
});
