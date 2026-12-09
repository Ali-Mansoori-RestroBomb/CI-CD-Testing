import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-print-agents', () => {
  let mongoServer, Restaurant, runMigration;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    runMigration = (await import('./migrate-print-agents.js')).runMigration;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  async function makeRestaurant(extra = {}) {
    return Restaurant.collection.insertOne({
      name: 'R', slug: 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [],
      ...extra,
    });
  }

  test('migrates printAgentToken to printAgents[0] with platform=windows', async () => {
    const { insertedId } = await makeRestaurant({ printAgentToken: 'legacy-uuid-1' });
    const result = await runMigration();
    assert.equal(result.migrated, 1);
    const r = await Restaurant.collection.findOne({ _id: insertedId });
    assert.equal(r.printAgents.length, 1);
    assert.equal(r.printAgents[0].token, 'legacy-uuid-1');
    assert.equal(r.printAgents[0].platform, 'windows');
    assert.equal(r.printAgents[0].deviceLabel, 'Migrated EXE');
  });

  test('skips restaurants without printAgentToken', async () => {
    await makeRestaurant({ printAgentToken: null });
    const result = await runMigration();
    assert.equal(result.migrated, 0);
  });

  test('skips restaurants where printAgents[] already contains the token', async () => {
    await makeRestaurant({
      printAgentToken: 'already-migrated',
      printAgents: [{ token: 'already-migrated', platform: 'windows', createdAt: new Date() }],
    });
    const result = await runMigration();
    assert.equal(result.migrated, 0);
  });

  test('is idempotent — second run is a no-op', async () => {
    await makeRestaurant({ printAgentToken: 'idempotent-tok' });
    const first = await runMigration();
    const second = await runMigration();
    assert.equal(first.migrated, 1);
    assert.equal(second.migrated, 0);
  });

  test('preserves an explicitly-empty printerKeys array (not coerced to undefined)', async () => {
    const { insertedId } = await makeRestaurant({
      printAgentToken: 'empty-keys-tok',
      printAgentStatus: { agentId: 'a', version: '1', printerKeys: [], lastSeenAt: new Date() },
    });
    await runMigration();
    const r = await Restaurant.collection.findOne({ _id: insertedId });
    assert.ok(Array.isArray(r.printAgents[0].printerKeys));
    assert.equal(r.printAgents[0].printerKeys.length, 0);
  });
});
