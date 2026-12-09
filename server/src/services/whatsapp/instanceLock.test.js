import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('whatsapp instanceLock', () => {
  let mongod, WhatsappInstance, lock;
  const A = 'proc-A';
  const B = 'proc-B';
  const KEY = 'restaurant_abc';

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    WhatsappInstance = (await import('../../models/WhatsappInstance.js')).default;
    lock = await import('./instanceLock.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await WhatsappInstance.deleteMany({}); });

  test('A acquires; B fails while A lease is fresh', async () => {
    const t0 = 1_000_000;
    assert.equal(await lock.acquireInstanceLease(KEY, A, { now: t0 }), true, 'A acquires');
    assert.equal(await lock.acquireInstanceLease(KEY, B, { now: t0 + 1000 }), false, 'B blocked while A fresh');
    const doc = await WhatsappInstance.findOne({ instanceKey: KEY }).lean();
    assert.equal(doc.ownerToken, A);
  });

  test('re-acquire by the same owner succeeds (renew)', async () => {
    const t0 = 1_000_000;
    await lock.acquireInstanceLease(KEY, A, { now: t0 });
    assert.equal(await lock.acquireInstanceLease(KEY, A, { now: t0 + 5000 }), true, 'A re-acquires');
  });

  test('B takes over after A lease goes stale (past TTL)', async () => {
    const t0 = 1_000_000;
    await lock.acquireInstanceLease(KEY, A, { now: t0 });
    // still fresh 30s later
    assert.equal(await lock.acquireInstanceLease(KEY, B, { now: t0 + 30_000 }), false);
    // stale after TTL (default 60s)
    assert.equal(await lock.acquireInstanceLease(KEY, B, { now: t0 + 70_000 }), true, 'B takes over stale lease');
    const doc = await WhatsappInstance.findOne({ instanceKey: KEY }).lean();
    assert.equal(doc.ownerToken, B);
  });

  test('renewLeases only extends rows owned by the caller', async () => {
    const t0 = 1_000_000;
    await lock.acquireInstanceLease(KEY, A, { now: t0 });
    await lock.acquireInstanceLease('platform', B, { now: t0 });
    await lock.renewLeases([KEY, 'platform'], A, t0 + 40_000);
    const a = await WhatsappInstance.findOne({ instanceKey: KEY }).lean();
    const p = await WhatsappInstance.findOne({ instanceKey: 'platform' }).lean();
    assert.equal(new Date(a.ownerHeartbeatAt).getTime(), t0 + 40_000, "A's row renewed");
    assert.equal(new Date(p.ownerHeartbeatAt).getTime(), t0, "B's row NOT renewed by A");
  });

  test('release frees the lease so B can acquire immediately', async () => {
    const t0 = 1_000_000;
    await lock.acquireInstanceLease(KEY, A, { now: t0 });
    await lock.releaseInstanceLease(KEY, A);
    assert.equal(await lock.acquireInstanceLease(KEY, B, { now: t0 + 1000 }), true, 'B acquires after release');
  });

  test('release by a non-owner does nothing', async () => {
    const t0 = 1_000_000;
    await lock.acquireInstanceLease(KEY, A, { now: t0 });
    await lock.releaseInstanceLease(KEY, B); // B doesn't own it
    const doc = await WhatsappInstance.findOne({ instanceKey: KEY }).lean();
    assert.equal(doc.ownerToken, A, 'still owned by A');
  });
});
