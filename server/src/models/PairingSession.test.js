import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('PairingSession', () => {
  let mongoServer, PairingSession;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    PairingSession = (await import('./PairingSession.js')).default;
    // syncIndexes must run so the unique index exists before the duplicate-key test.
    // Without it, MongoMemoryServer can race and yield a silent false positive.
    await PairingSession.syncIndexes();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await PairingSession.deleteMany({});
  });

  function future(ms = 600_000) { return new Date(Date.now() + ms); }

  test('creates with required fields and defaults status=pending', async () => {
    const s = await PairingSession.create({
      restaurantId: new mongoose.Types.ObjectId(),
      shortCode: 'F2K9XQ',
      agentToken: 'tok-abc',
      expiresAt: future(),
    });
    assert.equal(s.status, 'pending');
    assert.equal(s.shortCode, 'F2K9XQ');
    assert.ok(s.createdAt);
  });

  test('rejects invalid status enum', async () => {
    await assert.rejects(
      () => PairingSession.create({
        restaurantId: new mongoose.Types.ObjectId(),
        shortCode: 'F2K9XR',
        agentToken: 't',
        expiresAt: future(),
        status: 'bogus',
      }),
      /status/
    );
  });

  test('shortCode is unique among pending sessions', async () => {
    const rid = new mongoose.Types.ObjectId();
    await PairingSession.create({
      restaurantId: rid, shortCode: 'F2K9XS', agentToken: 't1', expiresAt: future(),
    });
    await assert.rejects(
      () => PairingSession.create({
        restaurantId: rid, shortCode: 'F2K9XS', agentToken: 't2', expiresAt: future(),
      }),
      /duplicate/
    );
  });

  test('claimed session does not block a new pending session reusing the shortCode', async () => {
    const rid = new mongoose.Types.ObjectId();
    await PairingSession.create({
      restaurantId: rid,
      shortCode: 'RECYCL',
      agentToken: 't-old',
      status: 'claimed',
      claimedAt: new Date(),
      claimedByAgentId: 'agent-old',
      claimedByPlatform: 'windows',
      expiresAt: future(),
    });
    // Should succeed — partial-filter unique index only covers pending status.
    const fresh = await PairingSession.create({
      restaurantId: rid, shortCode: 'RECYCL', agentToken: 't-new', expiresAt: future(),
    });
    assert.equal(fresh.status, 'pending');
    assert.equal(fresh.agentToken, 't-new');
  });
});
