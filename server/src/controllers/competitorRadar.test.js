import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Restaurant, CompetitorCache, competitorRadar;
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: CompetitorCache } = await import('../models/MarketingCompetitorCache.js'));
  ({ competitorRadar } = await import('./marketing.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

describe('competitorRadar', () => {
  it('404s when the restaurant does not exist (ownership is enforced by route middleware)', async () => {
    const res = mockRes();
    await competitorRadar({ params: { restaurantId: String(new mongoose.Types.ObjectId()) }, user: { restaurantId: String(new mongoose.Types.ObjectId()) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 404);
  });

  it('returns a fresh cached payload without recomputing', async () => {
    const r = await Restaurant.create({ name: 'My Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const rid = String(r._id);
    const payload = { available: true, you: { rating: 4.2, count: 100 }, topNearby: [{ name: 'Cafe X', rating: 4.6, count: 300 }], reviewsToOvertake: { competitor: 'Cafe X', reviews: 60 } };
    await CompetitorCache.create({ restaurantId: r._id, payload, fetchedAt: new Date() });

    const res = mockRes();
    await competitorRadar({ params: { restaurantId: rid }, user: { restaurantId: rid } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.available, true);
    assert.equal(res.body.topNearby[0].name, 'Cafe X');
    assert.equal(res.body.reviewsToOvertake.reviews, 60);
  });

  it('degrades to available:false when the venue has no geo', async () => {
    const r = await Restaurant.create({ name: 'No Geo', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const rid = String(r._id);
    const res = mockRes();
    await competitorRadar({ params: { restaurantId: rid }, user: { restaurantId: rid } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.available, false);
  });
});
