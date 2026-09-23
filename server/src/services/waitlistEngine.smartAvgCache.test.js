// getSmartAvgDining averages 30 days of finished sessions — an answer that moves
// by minutes per day — yet it re-read and re-bucketed ~2,600 sessions on EVERY
// /orders/active-by-table poll from every till (35% of API CPU at lunch,
// 2026-09-19). It is now cached per restaurant for a few minutes.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, TableSession, engine;
let finds = 0;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  TableSession = (await import('../models/TableSession.js')).default;
  engine = await import('./waitlistEngine.js');
  mongoose.set('debug', (coll, method) => { if (coll === 'tablesessions' && method === 'find') finds += 1; });
});
after(async () => { mongoose.set('debug', false); await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await TableSession.deleteMany({});
  engine._resetSmartAvgCache();
  finds = 0;
});

async function seed(restaurantId, n, minutes) {
  const docs = [];
  for (let i = 0; i < n; i += 1) {
    // Same wall-clock time on consecutive days, so every session lands in one
    // size/day-part bucket (a bucket needs >= 5 sessions to produce an average).
    const start = new Date(Date.now() - (i + 1) * 24 * 3600e3);
    docs.push({ restaurantId, tableId: new mongoose.Types.ObjectId(), partySize: 2, startedAt: start, endedAt: new Date(start.getTime() + minutes * 60e3) });
  }
  await TableSession.insertMany(docs);
}

describe('getSmartAvgDining cache', () => {
  test('same answer as before, computed once per restaurant within the TTL', async () => {
    const rid = new mongoose.Types.ObjectId();
    await seed(rid, 12, 40);
    const a = await engine.getSmartAvgDining(rid, 'Asia/Kolkata');
    const b = await engine.getSmartAvgDining(String(rid), 'Asia/Kolkata');
    assert.ok(a && Object.values(a).every((v) => v === 40), JSON.stringify(a));
    assert.deepEqual(b, a);
    assert.equal(finds, 1);
  });

  test('concurrent calls share one computation', async () => {
    const rid = new mongoose.Types.ObjectId();
    await seed(rid, 6, 30);
    const [a, b, c] = await Promise.all([1, 2, 3].map(() => engine.getSmartAvgDining(rid, 'Asia/Kolkata')));
    assert.deepEqual(a, b);
    assert.deepEqual(b, c);
    assert.equal(finds, 1);
  });

  test('restaurants are cached separately', async () => {
    const r1 = new mongoose.Types.ObjectId();
    const r2 = new mongoose.Types.ObjectId();
    await seed(r1, 6, 30);
    await seed(r2, 6, 60);
    const a = await engine.getSmartAvgDining(r1, 'Asia/Kolkata');
    const b = await engine.getSmartAvgDining(r2, 'Asia/Kolkata');
    assert.notDeepEqual(a, b);
    assert.equal(finds, 2);
  });

  test('entries expire after the TTL', async () => {
    engine._resetSmartAvgCache({ ttlMs: 30 });
    const rid = new mongoose.Types.ObjectId();
    await seed(rid, 6, 30);
    await engine.getSmartAvgDining(rid, 'Asia/Kolkata');
    await new Promise((r) => setTimeout(r, 45));
    await engine.getSmartAvgDining(rid, 'Asia/Kolkata');
    assert.equal(finds, 2);
  });

  test('a failed read is not cached', async () => {
    const rid = new mongoose.Types.ObjectId();
    const realFind = TableSession.find;
    TableSession.find = () => ({ select: () => ({ lean: () => Promise.reject(new Error('boom')) }) });
    await assert.rejects(engine.getSmartAvgDining(rid, 'Asia/Kolkata'));
    TableSession.find = realFind;
    await seed(rid, 6, 30);
    assert.ok(await engine.getSmartAvgDining(rid, 'Asia/Kolkata'));
  });
});
