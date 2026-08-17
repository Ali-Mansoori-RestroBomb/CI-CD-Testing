import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import express from 'express';
import request from 'supertest';

describe('marketing public routes', () => {
  let mongoServer; let app; let Restaurant; let Customer; let rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Customer = (await import('../models/Customer.js')).default;
    const Voucher = (await import('../models/Voucher.js')).default;
    await Voucher.syncIndexes();
    const marketingRoutes = (await import('./marketingPublic.routes.js')).default;

    app = express();
    app.use(express.json());
    app.use('/api/v1/public', marketingRoutes);
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));

    const r = await Restaurant.create({
      name: 'MK Cafe',
      owner: { name: 'O', email: 'mk-routes@test.com', phone: '9999999990', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: {
        marketing: {
          googleReviewUrl: 'https://g.page/r/abc/review',
          instagramHandle: 'mkcafe',
          followRewardText: 'Free cookie',
          todaySpecial: { text: 'Chai + bun @ 49', updatedAt: new Date() },
        },
      },
    });
    rid = r._id.toString();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('GET config returns public marketing info, no googleReviewUrl', async () => {
    const res = await request(app).get(`/api/v1/public/restaurants/${rid}/marketing/config`);
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'MK Cafe');
    assert.equal(res.body.instagramHandle, 'mkcafe');
    assert.equal(res.body.todaySpecial.text, 'Chai + bun @ 49');
    assert.equal(res.body.googleReviewUrl, undefined);
  });

  test('config 403 for a tier without marketingKit', async () => {
    const r2 = await Restaurant.create({
      name: 'No Kit',
      owner: { name: 'O', email: 'mk-nokit@test.com', phone: '9999999991', passwordHash: 'x' },
      plan: { tier: 'custom' },
    });
    const res = await request(app).get(`/api/v1/public/restaurants/${r2._id}/marketing/config`);
    assert.equal(res.status, 403);
  });

  test('POST scan upserts customer and records scan', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/scan`)
      .send({ phone: '98765 43210', name: 'Asha', surface: 'review', whatsappOptIn: true });
    assert.equal(res.status, 200);
    assert.ok(res.body.customerId);
    const c = await Customer.findOne({ restaurantId: rid, phone: '9876543210' });
    assert.equal(c.name, 'Asha');
  });

  test('POST scan rejects bad surface', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/scan`)
      .send({ surface: 'homepage' });
    assert.equal(res.status, 400);
  });

  test('follow claim issues voucher once, then 409', async () => {
    const first = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/follow/claim`)
      .send({ phone: '9876543210', name: 'Asha' });
    assert.equal(first.status, 201);
    assert.match(first.body.code, /^[A-Z2-9]{6}$/);
    assert.equal(first.body.rewardText, 'Free cookie');

    const second = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/follow/claim`)
      .send({ phone: '9876543210' });
    assert.equal(second.status, 409);
    // The 409 must still hand back the existing code so the customer can redeem it.
    assert.equal(second.body.code, first.body.code);
    assert.equal(second.body.rewardText, 'Free cookie');
    assert.equal(second.body.redeemed, false);
  });

  test('GET vouchers lists active vouchers for phone', async () => {
    const res = await request(app).get(`/api/v1/public/restaurants/${rid}/marketing/vouchers?phone=9876543210`);
    assert.equal(res.status, 200);
    assert.equal(res.body.vouchers.length, 1);
    assert.equal(res.body.vouchers[0].source, 'follow');
  });
});
