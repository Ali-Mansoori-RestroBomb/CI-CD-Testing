import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('rotateDynoToken', () => {
  let mongoServer, app, Restaurant;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    const { rotateDynoToken } = await import('./superadmin.controller.js');
    app = express();
    app.use(express.json());
    app.post('/test/:rid/rotate', rotateDynoToken);
  });
  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });
  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('issues a token URL and stores tokenSecret', async () => {
    const { default: supertest } = await import('supertest');
    const r = await Restaurant.create({
      name: 'T',
      slug: 't-' + Date.now(),
      orderType: 'delivery',
      owner: {
        name: 'O',
        email: 'o' + Math.random() + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
    });
    const res = await supertest(app).post(`/test/${r._id}/rotate`);
    assert.equal(res.status, 200);
    assert.match(
      res.body.tokenUrl,
      /\/api\/v1\/webhooks\/aggregator\/dyno\/[A-Za-z0-9_-]+\/orders$/
    );
    const reloaded = await Restaurant.findById(r._id);
    assert.ok(reloaded.integrations.dyno.tokenSecret);
    assert.ok(reloaded.integrations.dyno.tokenIssuedAt instanceof Date);
    assert.equal(reloaded.integrations.dyno.tokenLastUsedAt, null);
  });

  test('non-existent restaurant → 404', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).post(`/test/${new mongoose.Types.ObjectId()}/rotate`);
    assert.equal(res.status, 404);
  });
});
