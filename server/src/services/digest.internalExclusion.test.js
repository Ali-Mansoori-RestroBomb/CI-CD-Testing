import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, Restaurant, generateDigestForRestaurant;
let savedApiKey, savedClaudeKey, savedMinOrders;

before(async () => {
  // force the no-LLM fallback path so this test never calls out to Anthropic
  savedApiKey = process.env.ANTHROPIC_API_KEY;
  savedClaudeKey = process.env.CLAUDE_API_KEY;
  savedMinOrders = process.env.DIGEST_MIN_ORDERS;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.CLAUDE_API_KEY;
  process.env.DIGEST_MIN_ORDERS = '1';

  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  await import('../models/Review.js');
  await import('../models/Recipe.js');
  await import('../models/Ingredient.js');
  ({ generateDigestForRestaurant } = await import('./digest.service.js'));
});
after(async () => {
  await mongoose.disconnect();
  await mem.stop();
  if (savedApiKey !== undefined) process.env.ANTHROPIC_API_KEY = savedApiKey; else delete process.env.ANTHROPIC_API_KEY;
  if (savedClaudeKey !== undefined) process.env.CLAUDE_API_KEY = savedClaudeKey; else delete process.env.CLAUDE_API_KEY;
  if (savedMinOrders !== undefined) process.env.DIGEST_MIN_ORDERS = savedMinOrders; else delete process.env.DIGEST_MIN_ORDERS;
});
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('digest.service internal-punch exclusion (design spec §4)', () => {
  it('excludes internal punches from weekly digest order count and top-dish revenue', async () => {
    const rid = new mongoose.Types.ObjectId();
    // insert directly via the collection to bypass unrelated required-field validation
    // (owner.*) that isn't relevant to this digest-aggregation test
    await mongoose.connection.collection('restaurants').insertOne({
      _id: rid,
      name: 'Test Cafe',
      settings: { timezone: 'Asia/Kolkata' },
      plan: { tier: 'growth', isActive: true },
    });
    const now = new Date();
    // real served order — should count
    await Order.create({
      restaurantId: rid,
      orderType: 'counter',
      total: 500,
      status: 'served',
      createdAt: now,
      items: [{ menuItemId: new mongoose.Types.ObjectId(), name: 'Paneer Tikka', quantity: 2, price: 250 }],
    });
    // bogus internal punch — same real items/prices, total forced to 0 — must be excluded
    await Order.create({
      restaurantId: rid,
      orderType: 'counter',
      total: 0,
      status: 'served',
      createdAt: now,
      internal: { isInternal: true, reason: 'staff_meal' },
      items: [{ menuItemId: new mongoose.Types.ObjectId(), name: 'Paneer Tikka', quantity: 2, price: 250 }],
    });

    const result = await generateDigestForRestaurant(String(rid));
    assert.ok(result, 'digest generation should not fail');
    // no API key configured -> falls back to the deterministic summary text,
    // which is still built from the (now-filtered) orderCount/totalRevenue values.
    assert.match(result.rawText, /^Week in review: 1 orders, ₹500 revenue\./,
      'internal ₹0 punch must not inflate order count or revenue in the digest fallback text');
  });
});
