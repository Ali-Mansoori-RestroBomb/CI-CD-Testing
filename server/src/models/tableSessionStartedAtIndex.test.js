// PERF-011: "sessions started in a window" must be an index range scan, not a
// fetch of every session the restaurant has ever had.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, TableSession;
before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  TableSession = (await import('./TableSession.js')).default;
  await TableSession.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

test('a startedAt window for one restaurant examines only the sessions in it', async () => {
  const restaurantId = new mongoose.Types.ObjectId();
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  // 200 old sessions, 5 today.
  const docs = [];
  for (let i = 0; i < 200; i += 1) docs.push({ restaurantId, tableId: new mongoose.Types.ObjectId(), startedAt: new Date(now - (10 + i) * day), endedAt: new Date(now - (10 + i) * day + 3600e3) });
  for (let i = 0; i < 5; i += 1) docs.push({ restaurantId, tableId: new mongoose.Types.ObjectId(), startedAt: new Date(now - i * 3600e3), endedAt: new Date(now - i * 3600e3 + 1800e3) });
  await TableSession.insertMany(docs);

  const explain = await TableSession.find({ restaurantId, startedAt: { $gte: new Date(now - day), $lt: new Date(now + 1) } })
    .explain('executionStats');
  const stats = explain.executionStats;
  assert.equal(stats.nReturned, 5);
  assert.equal(stats.totalDocsExamined, 5, `examined ${stats.totalDocsExamined} docs for 5 results`);
});
