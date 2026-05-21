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

  // Legacy fallback: printAgentStatus only (no printAgents[] entries)
  test('legacy: returns agents[] with one entry when only printAgentStatus is set and lastSeenAt within 90s', async () => {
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
    assert.equal(res.body.totalAgents, 1);
    assert.equal(res.body.anyConnected, true);
    const agent = res.body.agents[0];
    assert.equal(agent.connected, true);
    assert.equal(agent.agentId, 'abc');
    assert.equal(agent.version, '1.0.0');
    assert.deepEqual(agent.printerKeys, ['bill', 'kot']);
    assert.equal(agent.deviceLabel, 'Legacy EXE');
  });

  test('legacy: returns agents[] with connected=false if lastSeenAt older than 90s', async () => {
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
    assert.equal(res.body.anyConnected, false);
    assert.equal(res.body.agents[0].connected, false);
    assert.ok(res.body.agents[0].lastSeenAt);
  });

  test('returns empty agents[] and anyConnected=false if never connected', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.body.anyConnected, false);
    assert.equal(res.body.totalAgents, 0);
    assert.deepEqual(res.body.agents, []);
  });

  test('returns agents[] array aggregated from printAgents[] entries', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'R', slug: 'agg-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [
        {
          token: 'tok-1',
          agentId: 'agent-1',
          deviceLabel: 'Counter PC',
          platform: 'windows',
          version: '2.0.1',
          printerKeys: ['bill', 'kot'],
          lastSeenAt: new Date(),
          createdAt: new Date(),
        },
        {
          token: 'tok-2',
          agentId: 'agent-2',
          deviceLabel: 'Tablet',
          platform: 'android',
          version: '1.0.0',
          printerKeys: ['bill'],
          lastSeenAt: new Date(Date.now() - 5 * 60 * 1000), // 5 min ago — stale (>90s)
          createdAt: new Date(),
        },
      ],
    });

    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.agents.length, 2);
    const win = res.body.agents.find((a) => a.platform === 'windows');
    const droid = res.body.agents.find((a) => a.platform === 'android');
    assert.equal(win.connected, true);
    assert.equal(droid.connected, false, 'last seen 5min ago is past 90s stale threshold');
    assert.equal(res.body.anyConnected, true);
    assert.equal(res.body.totalAgents, 2);
  });
});
