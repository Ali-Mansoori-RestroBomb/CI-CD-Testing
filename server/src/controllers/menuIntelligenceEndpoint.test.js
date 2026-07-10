import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('menu intelligence endpoints', () => {
  let mongod, Restaurant, MenuItem, Report, ctrl;
  let restaurant, a, b;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.ANTHROPIC_API_KEY = ''; // force templated fallback (no network)
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Report = (await import('../models/MenuIntelligenceReport.js')).default;
    ctrl = await import('./menu.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Report].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({ name: 'C', slug: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2,6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, plan: { tier: 'growth', isActive: true }, segment: 'cafe', settings: {} });
    a = await MenuItem.create({ restaurantId: restaurant._id, name: 'Cappuccino', price: 120, category: 'Hot Beverage', isAvailable: true });
    b = await MenuItem.create({ restaurantId: restaurant._id, name: 'Brownie', price: 90, category: 'Dessert', isAvailable: true });
  });
  const req = (over = {}) => ({ params: { restaurantId: String(restaurant._id) }, query: {}, body: {},
    user: { id: new mongoose.Types.ObjectId(), role: 'owner', restaurantId: String(restaurant._id) }, ...over });

  test('GET computes then serves the SAME stored payload (deterministic)', async () => {
    const r1 = mockRes(); await ctrl.getMenuIntelligence(req(), r1, (e) => { throw e; });
    assert.equal(r1.statusCode, 200);
    const gen1 = (await Report.findOne({ restaurantId: restaurant._id })).generatedAt.getTime();
    const r2 = mockRes(); await ctrl.getMenuIntelligence(req(), r2, (e) => { throw e; });
    const gen2 = (await Report.findOne({ restaurantId: restaurant._id })).generatedAt.getTime();
    assert.equal(gen1, gen2, 'not recomputed within 24h');
  });

  test('manager cannot force refresh', async () => {
    const r = mockRes();
    await ctrl.getMenuIntelligence(req({ query: { refresh: 'true' }, user: { role: 'manager', restaurantId: String(restaurant._id), id: new mongoose.Types.ObjectId() } }), r, (e) => { throw e; });
    assert.equal(r.statusCode, 403);
  });

  test('applyMenuPairing pushes; foreign item → 400; duplicate → no double', async () => {
    const ok = mockRes();
    await ctrl.applyMenuPairing(req({ body: { triggerItemId: String(a._id), suggestItemId: String(b._id) } }), ok, (e) => { throw e; });
    assert.equal(ok.statusCode, 200);
    let doc = await Restaurant.findById(restaurant._id).lean();
    assert.equal(doc.settings.upsell.customPairings.length, 1);
    // duplicate
    const dup = mockRes();
    await ctrl.applyMenuPairing(req({ body: { triggerItemId: String(a._id), suggestItemId: String(b._id) } }), dup, (e) => { throw e; });
    doc = await Restaurant.findById(restaurant._id).lean();
    assert.equal(doc.settings.upsell.customPairings.length, 1, 'no double-append');
    // foreign
    const bad = mockRes();
    await ctrl.applyMenuPairing(req({ body: { triggerItemId: String(a._id), suggestItemId: String(new mongoose.Types.ObjectId()) } }), bad, (e) => { throw e; });
    assert.equal(bad.statusCode, 400);
  });
});
