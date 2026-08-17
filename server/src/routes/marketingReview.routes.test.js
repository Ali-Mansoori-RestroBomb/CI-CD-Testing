import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import express from 'express';
import request from 'supertest';

describe('marketing review generate/submit routes', () => {
  let mongoServer; let app; let rid; let MarketingReview;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const Restaurant = (await import('../models/Restaurant.js')).default;
    MarketingReview = (await import('../models/MarketingReview.js')).default;
    const controller = await import('../controllers/marketingPublic.controller.js');
    controller._setGenerateForTests(async () => ['Mast momos yaar!', 'Great momos, friendly staff.']);
    const marketingRoutes = (await import('./marketingPublic.routes.js')).default;

    app = express();
    app.use(express.json());
    app.use('/api/v1/public', marketingRoutes);
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));

    const r = await Restaurant.create({
      name: 'MK Cafe',
      owner: { name: 'O', email: 'mk-rev@test.com', phone: '9999999992', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: {
        marketing: {
          googleReviewUrl: 'https://g.page/r/abc/review',
          instagramHandle: 'mkcafe',
          dailyGoogleTarget: 2,
        },
      },
    });
    rid = r._id.toString();
  });
  after(async () => {
    const { _closeRedisForTests } = await import('../services/claudeBudget.js');
    await _closeRedisForTests();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  test('generate returns 2 variants + google offer + stores MarketingReview', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['food'], phone: '9876543210', name: 'Asha' });
    assert.equal(res.status, 200);
    assert.equal(res.body.variants.length, 2);
    assert.equal(res.body.offerGoogle, true);
    assert.equal(res.body.googleReviewUrl, 'https://g.page/r/abc/review');
    assert.ok(res.body.customerId);
    const doc = await MarketingReview.findById(res.body.reviewId);
    assert.equal(doc.googleOffered, true);
    assert.ok(doc.ymdIST);
  });

  test('generate 400 without aspects', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: [] });
    assert.equal(res.status, 400);
  });

  test('google offer stops after dailyGoogleTarget (2)', async () => {
    // one more generate → hits target of 2 (first test consumed 1)
    await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['ambience'] });
    const third = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['service'] });
    assert.equal(third.status, 200);
    assert.equal(third.body.offerGoogle, false);
    assert.equal(third.body.googleReviewUrl, null);
  });

  test('submit stores selectedText + googleClicked', async () => {
    const gen = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['food'] });
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/${gen.body.reviewId}/submit`)
      .send({ selectedText: 'Mast momos yaar!', googleClicked: true });
    assert.equal(res.status, 200);
    const doc = await MarketingReview.findById(gen.body.reviewId);
    assert.equal(doc.selectedText, 'Mast momos yaar!');
    assert.equal(doc.googleClicked, true);
  });
});
