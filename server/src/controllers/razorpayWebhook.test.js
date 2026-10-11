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
  let gatewayWebhook, verifyPayment, createPaymentOrderEndpoint, updatePaymentConfig, getPaymentConfigOwner, patchMe, getMe, decryptSecret, encryptSecret;
  let seq = 0;
  const SECRET = 'whsec_test_123';
  const KEY_SECRET = 'key_secret_abc';

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ gatewayWebhook, verifyPayment, createPaymentOrderEndpoint } = await import('./payment.controller.js'));
    ({ updatePaymentConfig, getPaymentConfigOwner, patchMe, getMe } = await import('./restaurant.controller.js'));
    ({ decryptSecret, encryptSecret } = await import('../utils/encryption.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Order, PrintJob, TableSession].map((m) => m.deleteMany({})));
  });

  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const next = (e) => { if (e) throw e; };

  async function mkRestaurant(pcExtra = {}) {
    return Restaurant.create({
      name: 'R', owner: { name: 'O', email: `o${++seq}@x.c`, phone: '1', passwordHash: 'h' }, segment: 'cafe',
      settings: { printerType: 'agent' },
      plan: { tier: 'growth', isActive: true },
      paymentConfig: { onlinePaymentsEnabled: true, activeGateway: 'razorpay', razorpay: { keyId: 'rzp_test', keySecretEncrypted: encryptSecret(KEY_SECRET), ...pcExtra } },
    });
  }
  async function mkOrder(r, gwOrderId = 'order_AAA', extra = {}) {
    return Order.create({
      restaurantId: r._id, orderType: 'counter', status: 'payment_pending', orderNumber: `ORD-${++seq}`,
      items: [{ name: 'Tea', quantity: 1, price: 10 }], total: 10,
      payment: { method: 'razorpay', status: 'created', gatewayOrderId: gwOrderId, amount: 1000, currency: 'INR' },
      ...extra,
    });
  }
  function hook(r, event, secret, { sign = true, sig, io = null } = {}) {
    const raw = Buffer.from(JSON.stringify(event));
    const headers = {};
    if (sig !== undefined) headers['x-razorpay-signature'] = sig;
    else if (sign) headers['x-razorpay-signature'] = crypto.createHmac('sha256', secret).update(raw).digest('hex');
    return { req: { params: { gateway: 'razorpay', restaurantId: r._id.toString() }, headers, body: raw, app: { get: () => io } }, res: res() };
  }
  // The controller's processed-id set is module-level, so each test needs its own payment id.
  const nextPay = () => `pay_${++seq}`;
  const captured = (gw = 'order_AAA', pay = nextPay()) => ({ event: 'payment.captured', payload: { payment: { entity: { id: pay, order_id: gw, amount: 1000, currency: 'INR' } } } });
  const orderPaid = (gw = 'order_AAA', pay = nextPay()) => ({ event: 'order.paid', payload: { payment: { entity: { id: pay, order_id: gw, amount: 1000, currency: 'INR' } }, order: { entity: { id: gw } } } });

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
    const ev = { event: 'order.paid', payload: { payment: { entity: { id: 'pay_fallback', amount: 1000, currency: 'INR' } }, order: { entity: { id: 'order_AAA' } } } };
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

  // ── shared paid path: verify / webhook race ───────────────────────────────────
  const mkIo = ({ throws = false } = {}) => {
    const events = [];
    return {
      events,
      to(room) { return { emit: (ev) => { if (throws) throw new Error('io down'); events.push(`${room}|${ev}`); } }; },
      of() { return { to() { return { emit() {} }; } }; },
    };
  };
  const verifyReq = (r, o, pay, io, { gw = 'order_AAA', key = KEY_SECRET } = {}) => ({
    req: {
      params: { restaurantId: r._id.toString() },
      body: {
        orderId: o._id.toString(), gatewayOrderId: gw, gatewayPaymentId: pay,
        gatewaySignature: crypto.createHmac('sha256', key).update(`${gw}|${pay}`).digest('hex'),
      },
      app: { get: () => io },
    },
    res: res(),
  });

  for (const order of ['verify-first', 'webhook-first', 'concurrent']) {
    test(`verify + webhook (${order}) -> exactly one KOT and one order:new`, async () => {
      const r = await mkRestaurant(); await saveSecret(r);
      const o = await mkOrder(r);
      const io = mkIo();
      const v = verifyReq(r, o, nextPay(), io);
      const w = hook(r, captured('order_AAA', nextPay()), SECRET, { io });
      const runV = () => verifyPayment(v.req, v.res, next);
      const runW = () => gatewayWebhook(w.req, w.res, next);
      if (order === 'verify-first') { await runV(); await runW(); }
      else if (order === 'webhook-first') { await runW(); await runV(); }
      else await Promise.all([runV(), runW()]);
      assert.equal(v.res.code, 200, JSON.stringify(v.res.body));
      assert.equal(w.res.code, 200);
      const fresh = await Order.findById(o._id).lean();
      assert.equal(fresh.payment.status, 'paid');
      assert.equal(fresh.status, 'received');
      assert.equal(fresh.kotPrints.length, 1);
      assert.equal(io.events.filter((e) => e.startsWith('restaurant:') && e.endsWith('|order:new')).length, 1);
    });
  }

  test('verify refuses a valid payment for a DIFFERENT gateway order than the order it names', async () => {
    const r = await mkRestaurant();
    const o = await mkOrder(r, 'order_REAL');
    const v = verifyReq(r, o, nextPay(), mkIo(), { gw: 'order_CHEAP' });
    await verifyPayment(v.req, v.res, next);
    assert.equal(v.res.code, 400);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'created');
  });

  test('a failing side effect never un-pays or un-punches, and never skips the others', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r);
    const { req, res: rs } = hook(r, captured(), SECRET, { io: mkIo({ throws: true }) });
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 200);
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.status, 'received');
    assert.equal(fresh.kotPrints.length, 1, 'KOT still printed although the board emit threw');
  });

  test('unexpected error -> 500 and the payment id is NOT recorded, so the retry succeeds', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r);
    const ev = captured('order_AAA', 'pay_retry');
    const bad = hook(r, ev, SECRET);
    bad.req.app = { get: () => { throw new Error('boom'); } };
    const origErr = console.error; console.error = () => {};
    try { await gatewayWebhook(bad.req, bad.res, next); } finally { console.error = origErr; }
    assert.equal(bad.res.code, 500);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'created');
    const good = hook(r, ev, SECRET);
    await gatewayWebhook(good.req, good.res, next);
    assert.equal(good.res.code, 200);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'paid');
  });

  // ── amount / currency ─────────────────────────────────────────────────────────
  for (const [name, patch] of [['amount', { amount: 100 }], ['currency', { currency: 'USD' }]]) {
    test(`${name} mismatch -> not paid, 200 ignored`, async () => {
      const r = await mkRestaurant(); await saveSecret(r);
      const o = await mkOrder(r);
      const ev = captured('order_AAA', nextPay());
      Object.assign(ev.payload.payment.entity, patch);
      const { req, res: rs } = hook(r, ev, SECRET);
      const origErr = console.error; console.error = () => {};
      try { await gatewayWebhook(req, rs, next); } finally { console.error = origErr; }
      assert.equal(rs.code, 200);
      assert.equal(rs.body.reason, 'amount_mismatch');
      const fresh = await Order.findById(o._id).lean();
      assert.equal(fresh.payment.status, 'created');
      assert.equal(fresh.status, 'payment_pending');
    });
  }

  // ── sessions ──────────────────────────────────────────────────────────────────
  async function mkSession(r, payment = {}) {
    return TableSession.create({
      restaurantId: r._id, tableId: new mongoose.Types.ObjectId(),
      payment: { status: 'unpaid', gatewayOrderId: 'sess_AAA', amount: 5000, method: 'razorpay', gatewayOrderCreatedAt: new Date(), ...payment },
    });
  }
  const mkSessOrder = (r, s, createdAt, n) => Order.create({
    restaurantId: r._id, sessionId: s._id, orderType: 'dine_in', status: 'received', orderNumber: `ORD-S${n}`,
    items: [{ name: 'Tea', quantity: 1, price: 10 }], total: 10, createdAt,
  });

  test('session payment marks session paid and only the orders that existed at gateway-order time', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const s = await mkSession(r, { gatewayOrderCreatedAt: new Date(Date.now() - 1000) });
    const early = await mkSessOrder(r, s, new Date(Date.now() - 5000), 1);
    const late = await mkSessOrder(r, s, new Date(), 2);
    const ev = { event: 'payment.captured', payload: { payment: { entity: { id: nextPay(), order_id: 'sess_AAA', amount: 5000, currency: 'INR' } } } };
    const { req, res: rs } = hook(r, ev, SECRET);
    await gatewayWebhook(req, rs, next);
    assert.equal(rs.code, 200);
    assert.equal((await TableSession.findById(s._id).lean()).payment.status, 'paid');
    assert.equal((await Order.findById(early._id).lean()).payment.status, 'paid');
    assert.notEqual((await Order.findById(late._id).lean()).payment.status, 'paid');
  });

  test('session amount mismatch -> not paid', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const s = await mkSession(r);
    const ev = { event: 'payment.captured', payload: { payment: { entity: { id: nextPay(), order_id: 'sess_AAA', amount: 100, currency: 'INR' } } } };
    const { req, res: rs } = hook(r, ev, SECRET);
    const origErr = console.error; console.error = () => {};
    try { await gatewayWebhook(req, rs, next); } finally { console.error = origErr; }
    assert.equal(rs.code, 200);
    assert.equal((await TableSession.findById(s._id).lean()).payment.status, 'unpaid');
  });

  // ── tenancy ───────────────────────────────────────────────────────────────────
  test("cross-tenant: A's URL + A's secret cannot pay B's order", async () => {
    const a = await mkRestaurant(); await saveSecret(a);
    const b = await mkRestaurant();
    const ob = await mkOrder(b, 'order_BBB');
    const sb = await mkSession(b, { gatewayOrderId: 'sess_BBB' });
    for (const [gw, amt] of [['order_BBB', 1000], ['sess_BBB', 5000]]) {
      const ev = { event: 'payment.captured', payload: { payment: { entity: { id: nextPay(), order_id: gw, amount: amt, currency: 'INR' } } } };
      const { req, res: rs } = hook(a, ev, SECRET);
      await gatewayWebhook(req, rs, next);
      assert.equal(rs.code, 200);
    }
    assert.equal((await Order.findById(ob._id).lean()).payment.status, 'created');
    assert.equal((await Order.findById(ob._id).lean()).status, 'payment_pending');
    assert.equal((await TableSession.findById(sb._id).lean()).payment.status, 'unpaid');
  });

  // ── secret hygiene ────────────────────────────────────────────────────────────
  test('saving the encrypted secret removes the legacy plaintext one', async () => {
    const r = await mkRestaurant({ webhookSecret: 'legacy-secret' });
    await saveSecret(r);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.paymentConfig.razorpay.webhookSecret, undefined);
    assert.ok(fresh.paymentConfig.razorpay.webhookSecretEncrypted);
  });

  test('secret with leading/trailing whitespace is rejected (400), nothing saved', async () => {
    const r = await mkRestaurant();
    const rs = await saveSecret(r, ' padded ');
    assert.equal(rs.code, 400);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.paymentConfig.razorpay.webhookSecretEncrypted, undefined);
  });

  test('getMe and patchMe responses carry no secret/encrypted field for any gateway', async () => {
    const r = await mkRestaurant({ webhookSecret: 'legacy-secret', webhookSecretEncrypted: encryptSecret('x') });
    await Restaurant.updateOne({ _id: r._id }, { $set: {
      'paymentConfig.cashfree': { appId: 'cf', secretKeyEncrypted: 'enc-cf' },
      'paymentConfig.phonepe': { clientId: 'pp', clientSecretEncrypted: 'enc-pp', clientVersion: '1' },
      'paymentConfig.paytm': { mid: 'pt', merchantKeyEncrypted: 'enc-pt' },
    } });
    const g = res();
    await getMe({ user: { restaurantId: r._id.toString(), role: 'manager' } }, g, next);
    const p = res();
    await patchMe({ user: { restaurantId: r._id.toString(), role: 'manager' }, body: { paymentConfig: { upiId: 'a@b' } } }, p, next);
    for (const body of [g.body, p.body]) {
      const text = JSON.stringify(body.paymentConfig);
      assert.ok(!/enc-cf|enc-pp|enc-pt|legacy-secret/.test(text), text);
      assert.ok(!/Encrypted|"webhookSecret"|"merchantKey"|salt/i.test(text), text);
      assert.equal(body.paymentConfig.razorpay.keyId, 'rzp_test');
      assert.equal(body.paymentConfig.razorpay.keySecretSet, true);
      assert.equal(body.paymentConfig.razorpay.webhookSecretSet, true);
      assert.equal(body.paymentConfig.cashfree.appId, 'cf');
    }
    assert.equal(p.body.paymentConfig.upiId, 'a@b');
  });

  // ── create-order reuse ────────────────────────────────────────────────────────
  test('an unpaid gateway order is reused only while it still matches the current total', async () => {
    const r = await mkRestaurant();
    const same = await mkOrder(r, 'order_REUSE', { total: 10 });
    const ok = res();
    await createPaymentOrderEndpoint({ params: { restaurantId: r._id.toString() }, body: { orderId: same._id.toString(), amount: 1000 } }, ok, next);
    assert.equal(ok.body.gatewayOrderId, 'order_REUSE');
    // Bill grew to 20 but the stored gateway order is still for 10: must NOT be reused.
    const grown = await mkOrder(r, 'order_STALE', { total: 20 });
    const stale = res();
    await createPaymentOrderEndpoint({ params: { restaurantId: r._id.toString() }, body: { orderId: grown._id.toString(), amount: 1000 } }, stale, next);
    assert.equal(stale.code, 400);
    assert.notEqual(stale.body?.gatewayOrderId, 'order_STALE');
  });

  // ── round 3 ───────────────────────────────────────────────────────────────────
  const quiet = async (fn) => { const e = console.error; const logs = []; console.error = (...a) => logs.push(a.join(' ')); try { await fn(); } finally { console.error = e; } return logs; };

  test('customer-fee-bearer: amount incl. fee is accepted via amount-fee and via order.paid order amount', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o1 = await mkOrder(r, 'order_FEE1');
    const ev1 = captured('order_FEE1', nextPay());
    Object.assign(ev1.payload.payment.entity, { amount: 1100, fee: 100 });
    const a = hook(r, ev1, SECRET);
    await gatewayWebhook(a.req, a.res, next);
    assert.equal((await Order.findById(o1._id).lean()).payment.status, 'paid');

    const o2 = await mkOrder(r, 'order_FEE2');
    const ev2 = orderPaid('order_FEE2', nextPay());
    ev2.payload.payment.entity.amount = 1180;
    ev2.payload.order.entity.amount = 1000;
    const b = hook(r, ev2, SECRET);
    await gatewayWebhook(b.req, b.res, next);
    assert.equal((await Order.findById(o2._id).lean()).payment.status, 'paid');

    const o3 = await mkOrder(r, 'order_FEE3');
    const ev3 = captured('order_FEE3', nextPay());
    Object.assign(ev3.payload.payment.entity, { amount: 1100, fee: 50 });
    const c = hook(r, ev3, SECRET);
    await quiet(() => gatewayWebhook(c.req, c.res, next));
    assert.equal((await Order.findById(o3._id).lean()).payment.status, 'created', 'unrelated fee must not make a wrong amount pass');
  });

  test('session with no gatewayOrderCreatedAt (in flight at deploy) marks all unpaid orders, loudly', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const s = await mkSession(r, { gatewayOrderCreatedAt: undefined });
    const o1 = await mkSessOrder(r, s, new Date(Date.now() - 5000), 11);
    const o2 = await mkSessOrder(r, s, new Date(), 12);
    const ev = { event: 'payment.captured', payload: { payment: { entity: { id: nextPay(), order_id: 'sess_AAA', amount: 5000, currency: 'INR' } } } };
    const { req, res: rs } = hook(r, ev, SECRET);
    const logs = await quiet(() => gatewayWebhook(req, rs, next));
    assert.ok(logs.some((l) => l.includes('no gatewayOrderCreatedAt')));
    assert.equal((await Order.findById(o1._id).lean()).payment.status, 'paid');
    assert.equal((await Order.findById(o2._id).lean()).payment.status, 'paid');
  });

  test('verify with a BAD signature cannot flip a paid order to failed', async () => {
    const r = await mkRestaurant();
    const o = await mkOrder(r);
    await Order.updateOne({ _id: o._id }, { $set: { 'payment.status': 'paid' } });
    const v = verifyReq(r, o, nextPay(), mkIo(), { key: 'wrong-key' });
    await verifyPayment(v.req, v.res, next);
    assert.equal(v.res.code, 400);
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'paid');
    // and an unpaid one still gets marked failed
    const o2 = await mkOrder(r, 'order_BAD');
    const v2 = verifyReq(r, o2, nextPay(), mkIo(), { gw: 'order_BAD', key: 'wrong-key' });
    await verifyPayment(v2.req, v2.res, next);
    assert.equal((await Order.findById(o2._id).lean()).payment.status, 'failed');
  });

  test('verified payment for a superseded gateway order is logged with ids (verify and webhook)', async () => {
    const r = await mkRestaurant(); await saveSecret(r);
    const o = await mkOrder(r, 'order_NEW');
    const v = verifyReq(r, o, 'pay_old_v', mkIo(), { gw: 'order_OLD' });
    const l1 = await quiet(() => verifyPayment(v.req, v.res, next));
    assert.equal(v.res.code, 400);
    assert.ok(l1.some((l) => l.includes(r._id.toString()) && l.includes(o._id.toString()) && l.includes('order_OLD') && l.includes('pay_old_v')), l1.join('|'));
    const w = hook(r, captured('order_OLD', 'pay_old_w'), SECRET);
    const l2 = await quiet(() => gatewayWebhook(w.req, w.res, next));
    assert.equal(w.res.code, 200);
    assert.ok(l2.some((l) => l.includes(r._id.toString()) && l.includes('order_OLD') && l.includes('pay_old_w')), l2.join('|'));
    assert.equal((await Order.findById(o._id).lean()).payment.status, 'created');
  });
});
