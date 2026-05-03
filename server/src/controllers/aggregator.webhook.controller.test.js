import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('aggregator.webhook.controller — healthcheck', () => {
  let mongoServer, app;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const router = (await import('../routes/aggregator.webhook.routes.js')).default;
    app = express();
    app.use(express.json());
    app.use('/api/v1/webhooks/aggregator', router);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  test('GET /dyno/status returns up-and-running message (no auth)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get('/api/v1/webhooks/aggregator/dyno/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 200);
    assert.match(res.body.message, /up and running/i);
  });
});
