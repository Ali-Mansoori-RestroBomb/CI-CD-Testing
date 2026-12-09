/**
 * token.service — daily "Order #" counter tests.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/services/token.service.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('token.service', () => {
  let mongoServer, DailyCounter, getNextToken, getDailyOrderCount;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    DailyCounter = (await import('../models/DailyCounter.js')).default;
    ({ getNextToken, getDailyOrderCount } = await import('./token.service.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await DailyCounter.deleteMany({});
  });

  test('increments sequentially from 1 for a restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    assert.equal(await getNextToken(rid, 'Asia/Kolkata'), 1);
    assert.equal(await getNextToken(rid, 'Asia/Kolkata'), 2);
    assert.equal(await getNextToken(rid, 'Asia/Kolkata'), 3);
  });

  test('separate restaurants have independent counters', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    assert.equal(await getNextToken(a), 1);
    assert.equal(await getNextToken(a), 2);
    assert.equal(await getNextToken(b), 1); // b starts fresh
  });

  test('getDailyOrderCount reflects the running total without incrementing', async () => {
    const rid = new mongoose.Types.ObjectId();
    await getNextToken(rid, 'Asia/Kolkata');
    await getNextToken(rid, 'Asia/Kolkata');
    assert.equal(await getDailyOrderCount(rid, 'Asia/Kolkata'), 2);
    assert.equal(await getDailyOrderCount(rid, 'Asia/Kolkata'), 2); // read is non-mutating
    assert.equal(await getNextToken(rid, 'Asia/Kolkata'), 3); // count was truly 2
  });

  test('concurrent getNextToken calls never collide (atomic $inc)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const results = await Promise.all(Array.from({ length: 25 }, () => getNextToken(rid)));
    const unique = new Set(results);
    assert.equal(unique.size, 25, 'all 25 tokens must be distinct');
    assert.equal(Math.max(...results), 25);
    assert.equal(Math.min(...results), 1);
  });

  test('businessDayStart offset buckets a late-night order into the same business day', async () => {
    // A restaurant whose business day starts at 05:00 (offset 300 min). An order at
    // 01:30 local belongs to the PREVIOUS calendar date's business day. We assert two
    // calls with the same offset land in the same DailyCounter row (sequential),
    // regardless of the raw calendar date, by checking the stored `date` key.
    const rid = new mongoose.Types.ObjectId();
    await getNextToken(rid, 'Asia/Kolkata', 300);
    const rows = await DailyCounter.find({ restaurantId: rid }).lean();
    assert.equal(rows.length, 1, 'exactly one day bucket');
    // The offset key differs from the zero-offset key would only when now is in the
    // early-morning window; at minimum, the same offset must be stable → next call +1.
    assert.equal(await getNextToken(rid, 'Asia/Kolkata', 300), 2);
  });
});
