/**
 * Kiosk "Pay now" with Razorpay (2026-10-12).
 *
 * - Razorpay gets a status check (GET /v1/orders/:id), so the kiosk's poll and the
 *   give-up path can ask "was this actually paid?" instead of erroring.
 * - POST /payments/abandon resolves a kiosk / counter-QR order the customer gave up
 *   paying for: 'counter' sends it to the kitchen as pay-at-counter cash, 'cancel'
 *   cancels it. Either way it first asks the gateway, so a payment that did land is
 *   never cancelled or turned into a second cash collection.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import crypto from 'node:crypto';

process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY?.length === 64
  ? process.env.PAYMENT_ENCRYPTION_KEY
  : 'a'.repeat(64);

describe('kiosk self-pay (Razorpay)', () => {
  let mongoServer, Restaurant, Order, ctrl, svc, encryptSecret;
  let seq = 0;
  /** What the fake Razorpay API answers for GET /v1/orders/:id and /payments. */
  let rz;
  let fetchCalls;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    ctrl = await import('./payment.controller.js');
    svc = await import('../services/payment.service.js');
    ({ encryptSecret } = await import('../utils/encryption.js'));
  });
  after(async () => { svc.__setFetch(globalThis.fetch); await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Order].map((m) => m.deleteMany({})));
    rz = { order: { id: 'order_RZ1', amount: 17000, amount_paid: 0, status: 'attempted' }, payments: [] };
    fetchCalls = [];
    svc.__setFetch(async (url, opts) => {
      fetchCalls.push({ url, opts });
      if (url.endsWith('/payments')) return { ok: true, json: async () => ({ items: rz.payments }) };
      if (url.includes('/v1/orders/')) return { ok: true, json: async () => rz.order };
      throw new Error(`unexpected url ${url}`);
    });
  });

  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const next = (e) => { if (e) throw e; };
  const app = { get: () => null };
  const call = async (fn, r, body) => { const out = res(); await fn({ params: { restaurantId: String(r._id) }, body, app }, out, next); return out; };

  const mkRestaurant = () => Restaurant.create({
    name: 'R', owner: { name: 'O', email: `k${++seq}@x.c`, phone: '1', passwordHash: 'h' }, segment: 'cafe',
    plan: { tier: 'growth', isActive: true },
    paymentConfig: { onlinePaymentsEnabled: true, activeGateway: 'razorpay', razorpay: { keyId: 'rzp_test_K', keySecretEncrypted: encryptSecret('sek') } },
  });

  const TOKEN = 'kiosk-one-time-token';
  const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

  const mkOrder = (r, over = {}) => Order.create({
    restaurantId: r._id, orderType: 'counter', intake: 'kiosk', status: 'payment_pending', orderNumber: `ORD-${++seq}`,
    items: [{ name: 'Dosa', quantity: 1, price: 170 }], subtotal: 170, total: 170,
    payment: { method: 'razorpay', status: 'created', gatewayOrderId: 'order_RZ1', amount: 17000, currency: 'INR', clientTokenHash: sha(TOKEN) },
    ...over,
  });

  describe('Razorpay status check', () => {
    test('a paid Razorpay order reads COMPLETED with the captured payment id and amount', async () => {
      rz.order = { id: 'order_RZ1', amount: 17000, amount_paid: 17000, status: 'paid' };
      rz.payments = [{ id: 'pay_FAIL', status: 'failed', amount: 17000 }, { id: 'pay_OK', status: 'captured', amount: 17000 }];
      const out = await svc.__razorpay.getStatus({ keyId: 'rzp_test_K', keySecretEncrypted: encryptSecret('sek') }, { gatewayOrderId: 'order_RZ1' });
      assert.equal(out.state, 'COMPLETED');
      assert.equal(out.gatewayPaymentId, 'pay_OK');
      assert.equal(out.amount, 17000);
      // Basic auth with key id + decrypted secret, against Razorpay's API.
      assert.ok(fetchCalls[0].url.startsWith('https://api.razorpay.com/v1/orders/order_RZ1'));
      assert.equal(fetchCalls[0].opts.headers.Authorization, `Basic ${Buffer.from('rzp_test_K:sek').toString('base64')}`);
    });

    test('an attempted (not yet paid) Razorpay order reads PENDING', async () => {
      const out = await svc.__razorpay.getStatus({ keyId: 'rzp_test_K', keySecretEncrypted: encryptSecret('sek') }, { gatewayOrderId: 'order_RZ1' });
      assert.equal(out.state, 'PENDING');
    });

    test('POST /payments/status marks a paid kiosk order paid and sends it to the kitchen', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      rz.order = { id: 'order_RZ1', amount: 17000, amount_paid: 17000, status: 'paid' };
      rz.payments = [{ id: 'pay_OK', status: 'captured', amount: 17000 }];
      const out = await call(ctrl.confirmPaymentStatus, r, { orderId: String(o._id) });
      assert.equal(out.body.status, 'paid');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.payment.status, 'paid');
      assert.equal(after.payment.gatewayPaymentId, 'pay_OK');
      assert.equal(after.status, 'received');
    });

    test('a customer-borne convenience fee (amount_paid above the order amount) still confirms', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      rz.order = { id: 'order_RZ1', amount: 17000, amount_paid: 17400, status: 'paid' };
      rz.payments = [{ id: 'pay_FEE', status: 'captured', amount: 17400 }];
      const out = await call(ctrl.confirmPaymentStatus, r, { orderId: String(o._id) });
      assert.equal(out.body.status, 'paid');
    });

    test('POST /payments/status refuses to mark paid when Razorpay collected a different amount', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      rz.order = { id: 'order_RZ1', amount: 100, amount_paid: 100, status: 'paid' };
      const out = await call(ctrl.confirmPaymentStatus, r, { orderId: String(o._id) });
      assert.equal(out.body.status, 'pending');
      const after = await Order.findById(o._id).lean();
      assert.notEqual(after.payment.status, 'paid');
      assert.equal(after.status, 'payment_pending');
    });
  });

  describe('create-order one-time token', () => {
    test('first creation returns a token and stores only its hash; reuse never returns one', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r, { payment: { method: 'cash', status: 'pending' } });
      const realCreate = svc.__razorpay.createOrder;
      svc.__razorpay.createOrder = async () => ({ gatewayOrderId: 'order_NEW', amount: 17000, currency: 'INR', gatewayPublicKey: 'rzp_test_K' });
      try {
        const first = await call(ctrl.createPaymentOrderEndpoint, r, { orderId: String(o._id), amount: 17000 });
        assert.equal(first.code, 200, JSON.stringify(first.body));
        assert.match(first.body.clientToken, /^[0-9a-f]{32}$/);
        const stored = await Order.findById(o._id).select('+payment.clientTokenHash').lean();
        assert.equal(stored.payment.clientTokenHash, sha(first.body.clientToken));

        // Reuse answers without an amount check, so it must never hand out a token.
        const reuse = await call(ctrl.createPaymentOrderEndpoint, r, { orderId: String(o._id), amount: 100 });
        assert.equal(reuse.body.gatewayOrderId, 'order_NEW');
        assert.equal(reuse.body.clientToken, undefined);

        // A later NEW gateway order (anyone can make the old one non-reusable, e.g. a
        // bad /verify marks it failed) must not mint a replacement token either.
        await Order.updateOne({ _id: o._id }, { $set: { 'payment.status': 'failed' } });
        const again = await call(ctrl.createPaymentOrderEndpoint, r, { orderId: String(o._id), amount: 17000 });
        assert.equal(again.code, 200, JSON.stringify(again.body));
        assert.equal(again.body.clientToken, undefined);
        const still = await Order.findById(o._id).select('+payment.clientTokenHash').lean();
        assert.equal(still.payment.clientTokenHash, sha(first.body.clientToken));
      } finally {
        svc.__razorpay.createOrder = realCreate;
      }
    });
  });

  describe('POST /payments/abandon', () => {
    test("'counter' turns an unpaid kiosk order into pay-at-counter cash and sends it to the kitchen", async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
      assert.equal(out.code, 200, JSON.stringify(out.body));
      assert.equal(out.body.status, 'counter');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'received');
      assert.equal(after.paymentMethod, 'cash');
      assert.equal(after.payment.method, 'cash');
      assert.equal(after.payment.status, 'pending');
    });

    test("'cancel' cancels an unpaid kiosk order", async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.code, 200, JSON.stringify(out.body));
      assert.equal(out.body.status, 'cancelled');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'cancelled');
      assert.equal(after.payment.status, 'failed');
      assert.ok(after.cancelledAt);
    });

    test('a payment that DID land is settled as paid, never cancelled', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      rz.order = { id: 'order_RZ1', amount: 17000, amount_paid: 17000, status: 'paid' };
      rz.payments = [{ id: 'pay_LATE', status: 'captured', amount: 17000 }];
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.body.status, 'paid');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'received');
      assert.equal(after.payment.status, 'paid');
      assert.equal(after.payment.gatewayPaymentId, 'pay_LATE');
    });

    test('gateway says PAID but the amount does not match: never cancelled, staff must check (409)', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      rz.order = { id: 'order_RZ1', amount: 100, amount_paid: 100, status: 'paid' };
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.code, 409);
      assert.equal(out.body.paymentReceived, true);
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'payment_pending');
    });

    test('a verified payment on an order already CANCELLED is recorded but not reported as a successful order', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      const gatewaySignature = crypto.createHmac('sha256', 'sek').update('order_RZ1|pay_LATE2').digest('hex');
      const out = await call(ctrl.verifyPayment, r, { orderId: String(o._id), gatewayOrderId: 'order_RZ1', gatewayPaymentId: 'pay_LATE2', gatewaySignature });
      assert.equal(out.code, 409);
      assert.equal(out.body.orderStatus, 'cancelled');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.payment.status, 'paid');
      assert.equal(after.status, 'cancelled');
    });

    test('an order already paid (webhook won) answers paid and is left alone', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r, { status: 'received', payment: { method: 'razorpay', status: 'paid', gatewayOrderId: 'order_RZ1', amount: 17000, currency: 'INR', clientTokenHash: sha(TOKEN) } });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.body.status, 'paid');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'received');
      assert.equal(after.payment.status, 'paid');
    });

    test('the gateway being unreachable refuses a CANCEL (503): the payment may have landed', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      svc.__setFetch(async () => { throw new Error('network down'); });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.code, 503);
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'payment_pending');
    });

    test('a HANGING gateway is cut off quickly: counter still goes through well inside the kiosk\'s 15 s', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      svc.__setRazorpayTimeout(200);
      // Never answers; only the abort signal ends it.
      svc.__setFetch((url, opts) => new Promise((_, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(opts.signal.reason));
      }));
      try {
        const t0 = Date.now();
        const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
        assert.equal(out.body.status, 'counter');
        assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
        const o2 = await mkOrder(r, { orderNumber: `ORD-${++seq}` });
        const cancel = await call(ctrl.abandonSelfPay, r, { orderId: String(o2._id), action: 'cancel', clientToken: TOKEN });
        assert.equal(cancel.code, 503);
      } finally {
        svc.__setRazorpayTimeout(5000);
      }
    });

    test('the gateway being unreachable does not block pay-at-counter', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      svc.__setFetch(async () => { throw new Error('network down'); });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
      assert.equal(out.body.status, 'counter');
    });

    test('a second give-up on an already-resolved order changes nothing', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.code, 409);
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'received');
    });

    test('a table (qr_dinein) pre-pay order cannot be pushed to the kitchen unpaid', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r, { orderType: 'dine_in', intake: 'qr_dinein' });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
      assert.equal(out.code, 400);
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'payment_pending');
    });

    test('a counter-QR (self_qr) order can be given up too', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r, { intake: 'self_qr' });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: TOKEN });
      assert.equal(out.body.status, 'cancelled');
    });

    test('a caller without the one-time token cannot cancel or re-route the order', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      for (const clientToken of [undefined, '', 'guess', { $ne: null }, 'order_RZ1']) {
        const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken });
        assert.equal(out.code, 403, `token ${JSON.stringify(clientToken)}`);
      }
      const after = await Order.findById(o._id).lean();
      assert.equal(after.status, 'payment_pending');
    });

    test('an order with no token on record cannot be given up by anyone (fail closed)', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r, { payment: { method: 'phonepe', status: 'created', gatewayOrderId: 'order_ORD-1', amount: 17000 } });
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'cancel', clientToken: 'anything' });
      assert.equal(out.code, 403);
    });

    test('the token hash never appears on an order read', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      const read = await Order.findById(o._id).lean();
      assert.equal(read.payment.clientTokenHash, undefined);
    });

    test('an object-shaped orderId is refused before any query', async () => {
      const r = await mkRestaurant();
      const out = await call(ctrl.abandonSelfPay, r, { orderId: { $ne: null }, action: 'cancel' });
      assert.equal(out.code, 400);
    });

    test('an unknown action is refused', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      const out = await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'free', clientToken: TOKEN });
      assert.equal(out.code, 400);
    });

    test('a payment arriving AFTER the switch to counter is recorded as paid online, without a second trip to the kitchen', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
      const kotsBefore = (await Order.findById(o._id).lean()).kotPrints?.length || 0;
      rz.order = { id: 'order_RZ1', amount: 17000, amount_paid: 17000, status: 'paid' };
      rz.payments = [{ id: 'pay_AFTER', status: 'captured', amount: 17000 }];
      const out = await call(ctrl.confirmPaymentStatus, r, { orderId: String(o._id) });
      assert.equal(out.body.status, 'paid');
      const after = await Order.findById(o._id).lean();
      assert.equal(after.payment.status, 'paid');
      assert.equal(after.payment.method, 'razorpay', 'staff must see it was paid online, not owed in cash');
      assert.equal(after.status, 'received');
      assert.equal(after.kotPrints?.length || 0, kotsBefore);
    });

    test('the Razorpay webhook also records the gateway as the method on a late payment', async () => {
      const r = await mkRestaurant();
      const o = await mkOrder(r);
      await call(ctrl.abandonSelfPay, r, { orderId: String(o._id), action: 'counter', clientToken: TOKEN });
      const settled = await ctrl.settleOrderPayment(
        r._id,
        { 'payment.gatewayOrderId': 'order_RZ1', 'payment.amount': { $in: [17000] } },
        ctrl.razorpayPaidSet('pay_HOOK'),
        null,
      );
      assert.equal(settled.claimed, true);
      assert.equal(settled.punched, false);
      const after = await Order.findById(o._id).lean();
      assert.equal(after.payment.method, 'razorpay');
      assert.equal(after.paymentMethod, 'online', 'drawer/reports read paymentMethod: bank money must not count as cash');
      assert.equal(after.payment.gatewayPaymentId, 'pay_HOOK');
    });
  });
});
