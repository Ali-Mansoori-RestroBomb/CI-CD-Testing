/**
 * Kiosk self-pay unlock (hotfix 2026-10-25): the owner may pick 'self' / 'both'
 * only where self-pay can actually collect money — Razorpay set up, dine-in pre-pay on.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const ready = () => ({
  plan: { tier: 'growth', isActive: true },
  paymentConfig: {
    onlinePaymentsEnabled: true,
    activeGateway: 'razorpay',
    dineInPaymentMode: 'both',
    razorpay: { keyId: 'rzp_test_x', keySecretEncrypted: 'enc' },
  },
});

describe('kioskSelfPayStatus', () => {
  let kioskSelfPayStatus;
  before(async () => { ({ kioskSelfPayStatus } = await import('./kiosk.controller.js')); });

  test('Razorpay with keys and pre-pay is ready', () => {
    assert.deepEqual(kioskSelfPayStatus(ready()), { ready: true, reason: null });
    const r = ready(); r.paymentConfig.dineInPaymentMode = 'pre_pay';
    assert.equal(kioskSelfPayStatus(r).ready, true);
  });

  test('plan without online payments is not ready', () => {
    const r = ready(); r.plan.tier = 'starter';
    assert.deepEqual(kioskSelfPayStatus(r), { ready: false, reason: 'plan' });
  });

  test('gateway off, non-Razorpay gateway, or missing keys is not ready', () => {
    const off = ready(); off.paymentConfig.onlinePaymentsEnabled = false;
    const phonepe = ready(); phonepe.paymentConfig.activeGateway = 'phonepe';
    const noSecret = ready(); delete noSecret.paymentConfig.razorpay.keySecretEncrypted;
    for (const r of [off, phonepe, noSecret]) {
      assert.deepEqual(kioskSelfPayStatus(r), { ready: false, reason: 'gateway' });
    }
  });

  test('post-pay dine-in is not ready (the kiosk would fall back to counter)', () => {
    const r = ready(); r.paymentConfig.dineInPaymentMode = 'post_pay';
    assert.deepEqual(kioskSelfPayStatus(r), { ready: false, reason: 'post_pay' });
  });
});

describe('PATCH kiosk-settings paymentMode', () => {
  let mongoServer, Restaurant, ctrl, rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ctrl = await import('./kiosk.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Restaurant.deleteMany({});
    rid = new mongoose.Types.ObjectId();
  });

  async function seed(overrides) {
    await Restaurant.collection.insertOne({ _id: rid, name: 'Cafe', slug: `c${rid}`, ...overrides });
  }
  function call(fn, body) {
    return new Promise((resolve, reject) => {
      const res = {
        statusCode: 200,
        status(c) { this.statusCode = c; return this; },
        json(b) { resolve({ status: this.statusCode, body: b }); },
      };
      fn({ user: { restaurantId: String(rid) }, params: { rid: String(rid) }, body }, res, reject);
    });
  }

  test('refuses self when Razorpay is not set up, and leaves the mode unchanged', async () => {
    await seed({ plan: { tier: 'growth', isActive: true }, settings: { kiosk: { paymentMode: 'counter' } } });
    const out = await call(ctrl.updateKioskSettings, { paymentMode: 'self' });
    assert.equal(out.status, 400);
    const r = await Restaurant.findById(rid).lean();
    assert.equal(r.settings.kiosk.paymentMode, 'counter');
  });

  test('accepts both when ready, and GET reports selfPay.ready', async () => {
    await seed({ ...ready(), settings: { kiosk: { paymentMode: 'counter' } } });
    const out = await call(ctrl.updateKioskSettings, { paymentMode: 'both' });
    assert.equal(out.status, 200);
    assert.equal(out.body.kiosk.paymentMode, 'both');
    assert.deepEqual(out.body.selfPay, { ready: true, reason: null });
    const got = await call(ctrl.getKioskSettings, {});
    assert.equal(got.body.selfPay.ready, true);
  });

  test('counter is always accepted', async () => {
    await seed({ plan: { tier: 'starter', isActive: true }, settings: { kiosk: { paymentMode: 'self' } } });
    const out = await call(ctrl.updateKioskSettings, { paymentMode: 'counter' });
    assert.equal(out.status, 200);
    assert.equal(out.body.kiosk.paymentMode, 'counter');
    assert.equal(out.body.selfPay.reason, 'plan');
  });
});
