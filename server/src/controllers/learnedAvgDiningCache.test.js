// getLearnedAvgDiningMinutes downloaded every closed session of the last 30 days
// on every /orders/active-by-table poll (~40k calls/day on prod, p95 383ms) —
// the sibling of waitlistEngine's getSmartAvgDining, which was cached on
// 2026-09-19 while this one was missed. Now cached per restaurant for 5 min.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, TableSession, ctrl;
let finds = 0;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  TableSession = (await import('../models/TableSession.js')).default;
  ctrl = await import('./order.controller.js');
  mongoose.set('debug', (coll, method) => { if (coll === 'tablesessions' && method === 'find') finds += 1; });
});
after(async () => { mongoose.set('debug', false); await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await TableSession.deleteMany({}); ctrl._resetLearnedAvgCache(); finds = 0; });

async function seed(restaurantId, n, minutes) {
  const docs = [];
  for (let i = 0; i < n; i += 1) {
    const start = new Date(Date.now() - (i + 1) * 3600e3);
    docs.push({ restaurantId, tableId: new mongoose.Types.ObjectId(), startedAt: start, endedAt: new Date(start.getTime() + minutes * 60e3) });
  }
  await TableSession.insertMany(docs);
}

describe('getLearnedAvgDiningMinutes cache', () => {
  test('same answer, one DB read per restaurant within the TTL — concurrent callers included', async () => {
    const rid = new mongoose.Types.ObjectId();
    await seed(rid, 12, 40);
    const [a, b] = await Promise.all([ctrl.getLearnedAvgDiningMinutes(rid), ctrl.getLearnedAvgDiningMinutes(rid)]);
    const c = await ctrl.getLearnedAvgDiningMinutes(rid);
    assert.equal(a, 40);
    assert.equal(b, 40);
    assert.equal(c, 40);
    assert.equal(finds, 1, 'three calls, one session scan');
  });

  test('each restaurant is cached separately, and a reset recomputes', async () => {
    const r1 = new mongoose.Types.ObjectId();
    const r2 = new mongoose.Types.ObjectId();
    await seed(r1, 12, 30);
    await seed(r2, 12, 60);
    assert.equal(await ctrl.getLearnedAvgDiningMinutes(r1), 30);
    assert.equal(await ctrl.getLearnedAvgDiningMinutes(r2), 60);
    await seed(r1, 12, 90);
    assert.equal(await ctrl.getLearnedAvgDiningMinutes(r1), 30, 'cached within the TTL');
    ctrl._resetLearnedAvgCache();
    assert.equal(await ctrl.getLearnedAvgDiningMinutes(r1), 60, 'recomputed after expiry: (12x30 + 12x90) / 24');
  });
});
