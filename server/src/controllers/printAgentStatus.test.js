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

  /**
   * Hub readiness.
   *
   * Jalaram's hub was broken for weeks while every signal here said healthy: a
   * connected agent, a fresh snapshot, a designation, the flag on. It had no
   * dashboard bundle, so during an outage it could serve nothing at all — and there
   * was no way to see that short of reading the counter PC's own console.
   *
   * These tests pin the distinction that was missing: connected is not ready.
   */
  describe('hub readiness', () => {
    const mk = async (over = {}) => Restaurant.create({
      name: 'Hub', slug: 'hub-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'hub-1', port: 7180 },
      printAgents: [{
        token: 'tok-' + Math.random(), agentId: 'hub-1', platform: 'windows',
        lastSeenAt: new Date(), createdAt: new Date(),
        snapshotVersion: 'snap-1', bundleVersion: 'bundle-1',
        ...over,
      }],
    });
    const get = async (r) => {
      const supertest = (await import('supertest')).default;
      return supertest(app).get('/test/agent-status').query({ rid: String(r._id) });
    };

    test('a hub with BOTH halves is ready', async () => {
      const res = await get(await mk());
      const a = res.body.agents[0];
      assert.equal(a.isHub, true);
      assert.equal(a.bundleVersion, 'bundle-1');
      assert.equal(a.hubReady, true);
      assert.equal(res.body.hub.ready, true);
    });

    test('NO BUNDLE is not ready — the exact state that hid at Jalaram for weeks', async () => {
      // Connected, designated, flag on, snapshot fresh... and unable to serve a page.
      const res = await get(await mk({ bundleVersion: null }));
      const a = res.body.agents[0];
      assert.equal(a.connected, true, 'it really does look healthy on every other signal');
      assert.equal(a.snapshotVersion, 'snap-1');
      assert.equal(a.bundleVersion, null);
      assert.equal(a.hubReady, false, 'a hub with no dashboard cannot serve one');
      assert.equal(res.body.hub.ready, false);
    });

    test('no snapshot is not ready either — a dashboard with no shop data is no use', async () => {
      const res = await get(await mk({ snapshotVersion: null }));
      assert.equal(res.body.agents[0].hubReady, false);
    });

    test('an offline agent is not ready however good its disk looks', async () => {
      const res = await get(await mk({ lastSeenAt: new Date(Date.now() - 10 * 60 * 1000) }));
      assert.equal(res.body.agents[0].hubReady, false);
    });

    test('both halves present but the FLAG is off — not ready', async () => {
      const r = await mk();
      await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.offlineHub': false } });
      const res = await get(r);
      assert.equal(res.body.hub.enabled, false);
      assert.equal(res.body.agents[0].hubReady, false);
    });

    test('a plain print agent gets hubReady null, never a false alarm', async () => {
      // A till printer is not supposed to hold a bundle. Reporting "not ready" for it
      // would train everyone to ignore the field.
      const r = await mk();
      await Restaurant.updateOne({ _id: r._id }, {
        $push: {
          printAgents: {
            token: 'tok-plain', agentId: 'plain-1', platform: 'android',
            lastSeenAt: new Date(), createdAt: new Date(),
          },
        },
      });
      const res = await get(r);
      const plain = res.body.agents.find((a) => a.agentId === 'plain-1');
      assert.equal(plain.isHub, false);
      assert.equal(plain.hubReady, null);
      assert.equal(res.body.hub.ready, true, 'the real hub is still ready');
    });
  });
});
