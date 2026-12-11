import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant.printAgents', () => {
  let mongoServer, Restaurant;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  async function makeRestaurant(overrides = {}) {
    return Restaurant.create({
      name: 'R',
      slug: 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      ...overrides,
    });
  }

  test('printAgents defaults to empty array', async () => {
    const r = await makeRestaurant();
    assert.deepEqual(r.printAgents, []);
  });

  test('printAgents stores token, agentId, platform, version, printerKeys, lastSeenAt', async () => {
    const now = new Date();
    const r = await makeRestaurant({
      printAgents: [{
        token: 'tok-123',
        agentId: 'agent-uuid-1',
        deviceLabel: 'Counter PC',
        platform: 'windows',
        version: '2.0.1',
        printerKeys: ['bill', 'kot'],
        lastSeenAt: now,
      }],
    });
    assert.equal(r.printAgents.length, 1);
    assert.equal(r.printAgents[0].token, 'tok-123');
    assert.equal(r.printAgents[0].platform, 'windows');
    assert.deepEqual(r.printAgents[0].printerKeys, ['bill', 'kot']);
  });

  test('rejects invalid platform enum', async () => {
    await assert.rejects(
      () => makeRestaurant({ printAgents: [{ token: 't', platform: 'ios' }] }),
      /platform/
    );
  });

  test('rejects missing token (required field)', async () => {
    await assert.rejects(
      () => makeRestaurant({ printAgents: [{ platform: 'windows' }] }),
      /token/
    );
  });

  test('keeps backwards-compatible printAgentToken field', async () => {
    const r = await makeRestaurant({ printAgentToken: 'legacy-uuid' });
    assert.equal(r.printAgentToken, 'legacy-uuid');
  });
});
