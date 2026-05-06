import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /me/print-agent/status', () => {
  let mongoServer, app, Restaurant, getPrintAgentStatus;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    getPrintAgentStatus = (await import('./restaurant.controller.js')).getPrintAgentStatus;

    app = express();
    app.use(express.json());
    app.get('/test/agent-status', (req, res, next) => {
      req.user = { restaurantId: req.query.rid };
      next();
    }, getPrintAgentStatus);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('returns connected=true if lastSeenAt within 90s', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgentStatus: {
        agentId: 'abc', version: '1.0.0', printerKeys: ['bill', 'kot'],
        lastSeenAt: new Date(Date.now() - 30 * 1000),
      },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.connected, true);
    assert.equal(res.body.agentId, 'abc');
    assert.equal(res.body.version, '1.0.0');
    assert.deepEqual(res.body.printerKeys, ['bill', 'kot']);
  });

  test('returns connected=false if lastSeenAt older than 90s', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgentStatus: {
        agentId: 'abc', version: '1.0.0', printerKeys: ['bill'],
        lastSeenAt: new Date(Date.now() - 5 * 60 * 1000),
      },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.body.connected, false);
    assert.ok(res.body.lastSeenAt);
  });

  test('returns connected=false + null fields if never connected', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.body.connected, false);
    assert.equal(res.body.agentId, null);
    assert.equal(res.body.lastSeenAt, null);
  });
});
