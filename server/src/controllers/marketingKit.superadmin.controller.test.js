import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    send(d) { this.body = d; return this; },
  };
}
const boom = (e) => { throw e; };

describe('marketingKit.superadmin.controller', () => {
  let mongoServer; let ctrl; let Restaurant; let MenuItem; let rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ctrl = await import('./marketingKit.superadmin.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('createMarketingKit provisions a marketing-tier restaurant with 1y active plan + settings', async () => {
    const res = mockRes();
    await ctrl.createMarketingKit(
      {
        body: {
          owner: { name: 'Kishore', email: 'kit-owner@test.com', phone: '9876540000' },
          restaurant: {
            name: 'Chai Point Demo',
            city: 'Mumbai',
            area: 'Malad West',
            googleReviewUrl: 'https://g.page/r/abc/review',
            googlePlaceId: 'ChIJkit',
            instagramHandle: '@chaipointdemo',
            followRewardText: 'Free cookie',
          },
        },
        user: { role: 'superadmin' },
      },
      res,
      boom
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.emailSent, false);
    assert.ok(res.body.temporaryPassword);
    rid = res.body.restaurant._id;

    const r = await Restaurant.findById(rid).lean();
    assert.equal(r.plan.tier, 'marketing');
    assert.equal(r.plan.isActive, true);
    assert.equal(r.plan.billingInterval, 'yearly');
    assert.ok(new Date(r.plan.currentPeriodEndsAt) > new Date(Date.now() + 300 * 24 * 60 * 60 * 1000));
    assert.equal(r.settings.marketing.instagramHandle, 'chaipointdemo');
    assert.equal(r.settings.marketing.googlePlaceId, 'ChIJkit');
  });

  test('duplicate owner email → 409', async () => {
    const res = mockRes();
    await ctrl.createMarketingKit(
      { body: { owner: { name: 'K', email: 'kit-owner@test.com', phone: '9876540001' }, restaurant: { name: 'Dup' } }, user: { role: 'superadmin' } },
      res,
      boom
    );
    assert.equal(res.statusCode, 409);
  });

  test('readiness reflects menu + config state', async () => {
    const before1 = mockRes();
    await ctrl.getMarketingKitReadiness({ params: { restaurantId: rid } }, before1, boom);
    assert.equal(before1.statusCode, 200);
    assert.equal(before1.body.menuSeeded, false);
    assert.equal(before1.body.googleLinked, true);
    assert.equal(before1.body.instagramSet, true);
    assert.equal(before1.body.ownerPhoneSet, true);

    await MenuItem.create({ restaurantId: rid, name: 'Adrak Chai', category: 'Chai', price: 49 });
    const after1 = mockRes();
    await ctrl.getMarketingKitReadiness({ params: { restaurantId: rid } }, after1, boom);
    assert.equal(after1.body.menuSeeded, true);
    assert.equal(after1.body.menuItemCount, 1);
  });

  test('qr-pdfs returns a PDF buffer', async () => {
    const res = mockRes();
    await ctrl.getMarketingKitQrPdf({ params: { restaurantId: rid } }, res, boom);
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Content-Type'], 'application/pdf');
    assert.ok(Buffer.isBuffer(res.body));
    assert.equal(res.body.subarray(0, 4).toString(), '%PDF');
  });
});
