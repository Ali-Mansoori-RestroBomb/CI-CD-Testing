import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY?.length === 64
  ? process.env.PAYMENT_ENCRYPTION_KEY
  : 'a'.repeat(64);

describe('Razorpay webhook secret + events', () => {
  let mongoServer, Restaurant, Order, PrintJob, TableSession;
  let gatewayWebhook, updatePaymentConfig, getPaymentConfigOwner, decryptSecret;
  const SECRET = 'whsec_test_123';

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ gatewayWebhook } = await import('./payment.controller.js'));
    ({ updatePaymentConfig, getPaymentConfigOwner } = await import('./restaurant.controller.js'));
    ({ decryptSecret } = await import('../utils/encryption.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Order, PrintJob, TableSession].map((m) => m.deleteMany({})));
  });

  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const next = (e) => { if (e) throw e; };

  async function mkRestaurant(pcExtra = {}) {
    return Restaurant.create({
      name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe',
      settings: { printerType: 'agent' },
      paymentConfig: { razorpay: { keyId: 'rzp_test', ...pcExtra } },
    });
  }
  async function mkOrder(r, gwOrderId = 'order_AAA') {
    return Order.create({
      restaurantId: r._id, orderType: 'counter', status: 'payment_pending', orderNumber: 'ORD-1',
      items: [{ name: 'Tea', quantity: 1, price: 10 }], total: 10,
      payment: { method: 'razorpay', status: 'created', gatewayOrderId: gwOrderId },
    });
  }
  function hook(r, event, secret, { sign = true, sig } = {}) {
    const raw = Buffer.from(JSON.stringify(event));
    const headers = {};
    if (sig !== undefined) headers['x-razorpay-signature'] = sig;
    else if (sign) headers['x-razorpay-signature'] = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    return { req: { params: { gateway: 'razorpay', restaurantId: r._id.toString() }, headers, body: raw, app: { get: () => null } }, res: res() };
  }
  // The controller's processed-id set is module-level, so each test needs its own payment id.
  let seq = 0;
  const nextPay = () => `pay_${++seq}`;
  const captured = (gw = 'order_AAA', pay = nextPay()) => ({ event: 'payment.captured', payload: { payment: { entity: { id: pay, order_id: gw } } } });
  const orderPaid = (gw = 'order_AAA', pay = nextPay()) => ({ event: 'order.paid', payload: { payment: { entity: { id: pay, order_id: gw } }, order: { entity: { id: gw } } } });

  async function saveSecret(r, secret = SECRET) {
    const rs = res();
    await updatePaymentConfig({ user: { restaurantId: r._id.toString() }, body: { razorpay: { webhookSecret: secret } } }, rs, next);
    return rs;
  }

  test('save encrypts the webhook secret and never returns it', async () => {
    const r = await mkRestaurant();
    const rs = await saveSecret(r);
    assert.equal(rs.body.razorpay.webhookSecretSet, true);
    assert.ok(!JSON.stringify(rs.body).includes(SECRET));
    const fresh = await Restaurant.findById(r._id).lean();
    const enc = fresh.paymentConfig.razorpay.webhookSecretEncrypted;
    assert.ok(enc && enc !== SECRET);
    assert.equal(decryptSecret(enc), SECRET);
    const g = res();
    await getPaymentConfigOwner({ user: { restaurantId: r._id.toString() } }, g, next);
    assert.equal(g.body.razorpay.webhookSecretSet, true);
    assert.ok(!JSON.stringify(g.body).includes(SECRET));
    assert.ok(!JSON.stringify(g.body).includes(enc));
  });

  test('GET /restaurants/me never returns webhook secrets (encrypted or legacy)', async () => {
    const r = await mkRestaurant({ webhookSecret: 'legacy-secret' }); await saveSecret(r);
    const { getMe } = await import('./restaurant.controller.js');
    const g = res();
    await getMe({ user: { restaurantId: r._id.toString(), role: 'manager' } }, g, next);
    const rz = g.body.paymentConfig.razorpay;
    assert.equal(rz.webhookSecret, undefined);
    assert.equal(rz.webhookSecretEncrypted, undefined);
    assert.ok(!JSON.stringify(g.body).includes('legacy-secret'));
  });

  test('blank webhookSecret keeps the existing one; webhookSecretSet false when none', async () => {
    const r = await mkRestaurant();
    const g0 = res();
    await getPaymentConfigOwner({ user: { restaurantId: r._id.toString() } }, g0, next);
    assert.equal(g0.body.razorpay.webhookSecretSet, false);
    await saveSecret(r);
    await updatePaymentConfig({ user: { restaurantId: r._id.toString() }, body: { razorpay: { keyId: 'k', webhookSecret: '' } } }, res(), next);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(decryptSecret(fresh.paymentConfig.razorpay.webhookSecretEncrypted), SECRET);
  });

  for (const [name, mk] of [['payment.captured', captured], ['order.paid', orderPaid]]) {
    test(`${name} with valid signature marks order paid and punches it`, async () => {
      const r = await mkRestaurant(); await saveSecret(r);
      const o = await mkOrder(r);
      const { req, res: rs } = hook(r, mk(), SECRET);
      await gatewayWebhook(req, rs, next);
      assert.equal(rs.code, 200);
      const fresh = await Order.findById(o._id).lean();
      assert.equal(fresh.payment.status, 'paid');
      assert.ok(fresh.payment.gatewayPaymentId.startsWith('pay_'));
      assert.equal(fresh.status, 'received');
    });
  }

  test('order.paid falls back to payload.order.entity.id when payment entity lacks order_id', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r);
    const ev = { event: 'order.paid', payload: { payment: { entity: { id: 'pay_9' } }, order: { entity: { id: 'order_AAA' } } } };
    const { req, res: rs } = hook(r, ev, SECRET);
    await gatewayWebhook(req, rs, next);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'paid');
  });

  test('wrong signature -> 400, order unchanged', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r);
    const { req, res: rs } = hook(r, captured(), 'not-the-secret');
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 400);
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.payment.status, 'created');
    assert.equal(fresh.status, 'payment_pending');
  });

  test('no secret configured -> 400', async () => {
    const r = await mkRestaurant();
    const o = await mkOrder(r);
    const { req, res: rs } = hook(r, captured(), SECRET);
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 400);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'created');
  });

  test('missing signature header -> 400', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const { req, res: rs } = hook(r, captured(), SECRET, { sign: false });
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 400);
  });

  test('duplicate delivery (captured then order.paid) stays paid, no second KOT', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r);
    const same = captured('order_AAA', 'pay_dup');
    for (const ev of [same, same, orderPaid('order_AAA', 'pay_dup2')]) {
      const { req, res: rs } = hook(r, ev, SECRET);
      await gatewayWebhook(req, rs, next);
      assert.equal(rs.code, 200);
    }
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.payment.status, 'paid');
    assert.equal(fresh.status, 'received');
    assert.equal(fresh.kotPrints.length, 1);
    const kotJobs = await PrintJob.countDocuments({ restaurantId: r._id, printerKey: 'kot' });
    assert.ok(kotJobs <= 1, `expected at most one KOT job, got ${kotJobs}`);
  });

  test('duplicate order.paid with fresh payment id (set miss) is still a no-op', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r);
    for (const pay of ['pay_a2', 'pay_b2']) {
      const { req, res: rs } = hook(r, orderPaid('order_AAA', pay), SECRET);
      await gatewayWebhook(req, rs, next);
    }
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.payment.gatewayPaymentId, 'pay_a2');
    assert.equal(fresh.kotPrints.length, 1);
  });

  test('legacy plaintext webhookSecret still verifies', async () => {
    const r = await mkRestaurant({ webhookSecret: 'legacy-secret' });
    const o = await mkOrder(r);
    const { req, res: rs } = hook(r, captured('order_AAA', 'pay_L'), 'legacy-secret');
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 200);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'paid');
  });

  test('encrypted secret wins over legacy plaintext', async () => {
    const r = await mkRestaurant({ webhookSecret: 'legacy-secret' }); await saveSecret(r);
    const o = await mkOrder(r);
    const bad = hook(r, captured('order_AAA', 'pay_X'), 'legacy-secret');
    await gatewayWebhook(bad.req, bad.res, next);
    assert.equal(bad.res.code, 400);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'created');
  });

  test('unknown event -> 200 ignored', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const { req, res: rs } = hook(r, { event: 'refund.created', payload: {} }, SECRET);
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 200);
    assert.deepEqual(rs.body, { status: 'ignored' });
  });
});
