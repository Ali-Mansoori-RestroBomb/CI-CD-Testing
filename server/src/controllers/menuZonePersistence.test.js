/**
 * menuZonePersistence.test.js
 *
 * TDD: verify that createItem and updateItem persist zone-pricing fields
 * (zonePricingMode, item-level zonePrices, per-variant zonePrices) that the
 * menu editor sends — the three drop-points that silently stripped AC prices.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
 *     src/controllers/menuZonePersistence.test.js
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ── models & controller loaded after DB connect ───────────────────────────────
let MenuItem;
let createItem;
let updateItem;

// ── helpers ───────────────────────────────────────────────────────────────────

function mockRes() {
  const r = {
    _status: 200,
    _json: undefined,
    status(code) { r._status = code; return r; },
    json(data) { r._json = data; return r; },
  };
  return r;
}

function mockReq(restaurantId, body, params = {}) {
  return {
    params: { restaurantId: String(restaurantId), ...params },
    user: { restaurantId },
    body,
  };
}

// ── suite ─────────────────────────────────────────────────────────────────────

describe('menu zone-pricing persistence (createItem + updateItem)', () => {
  let mongoServer;
  let Restaurant;
  let restaurantId;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);

    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60_000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ createItem, updateItem } = await import('./menu.controller.js'));

    const r = await Restaurant.create({
      name: 'Zone Price Test',
      owner: {
        name: 'Owner',
        email: `zone-${Date.now()}@test.com`,
        phone: '9000000001',
        passwordHash: 'hash',
      },
      plan: { tier: 'growth', isActive: true },
    });
    restaurantId = r._id;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  // ── createItem ──────────────────────────────────────────────────────────────

  it('createItem persists zonePricingMode="explicit", item-level zonePrices, and per-variant zonePrices', async () => {
    const body = {
      name: 'Masala Chai',
      category: 'Beverages',
      price: 40,
      zonePricingMode: 'explicit',
      zonePrices: [{ zone: 'ac', price: 50 }],
      priceVariants: [
        { key: 'small', label: 'Small', price: 100, zonePrices: [{ zone: 'ac', price: 120 }] },
      ],
    };
    const req = mockReq(restaurantId, body);
    const res = mockRes();
    const next = (err) => { throw err; };

    await createItem(req, res, next);

    assert.equal(res._status, 201, 'should return 201');
    const created = res._json;
    assert.ok(created._id, 'should return created item');

    // Re-fetch from DB to confirm persistence (not just what was returned)
    const saved = await MenuItem.findById(created._id).lean();
    assert.equal(saved.zonePricingMode, 'explicit', 'zonePricingMode must be persisted');
    assert.ok(Array.isArray(saved.zonePrices) && saved.zonePrices.length === 1,
      'item-level zonePrices must be saved');
    assert.equal(saved.zonePrices[0].zone, 'ac');
    assert.equal(saved.zonePrices[0].price, 50);
    assert.ok(Array.isArray(saved.priceVariants) && saved.priceVariants.length === 1,
      'priceVariants must be saved');
    const v = saved.priceVariants[0];
    assert.equal(v.key, 'small');
    assert.ok(Array.isArray(v.zonePrices) && v.zonePrices.length === 1,
      'per-variant zonePrices must be saved');
    assert.equal(v.zonePrices[0].zone, 'ac');
    assert.equal(v.zonePrices[0].price, 120);
  });

  it('createItem defaults zonePricingMode to "inherit" when not provided', async () => {
    const body = { name: 'Plain Tea', category: 'Beverages', price: 20 };
    const req = mockReq(restaurantId, body);
    const res = mockRes();
    await createItem(req, res, (err) => { throw err; });

    const saved = await MenuItem.findById(res._json._id).lean();
    assert.equal(saved.zonePricingMode, 'inherit', 'default should be inherit');
    assert.ok(!saved.zonePrices || saved.zonePrices.length === 0,
      'zonePrices should be absent by default');
  });

  // ── updateItem ──────────────────────────────────────────────────────────────

  it('updateItem persists zonePricingMode and per-variant zonePrices when added', async () => {
    // Create a plain item first
    const plain = await MenuItem.create({
      restaurantId,
      name: 'Samosa',
      category: 'Snacks',
      price: 30,
      priceVariants: [{ key: 'half', label: 'Half', price: 30 }],
    });

    const req = mockReq(restaurantId, {
      zonePricingMode: 'explicit',
      priceVariants: [
        { key: 'half', label: 'Half', price: 30, zonePrices: [{ zone: 'ac', price: 40 }] },
      ],
    }, { itemId: String(plain._id) });
    const res = mockRes();
    await updateItem(req, res, (err) => { throw err; });

    assert.equal(res._status, 200);
    const saved = await MenuItem.findById(plain._id).lean();
    assert.equal(saved.zonePricingMode, 'explicit', 'zonePricingMode must persist on update');
    const v = saved.priceVariants?.[0];
    assert.ok(v, 'priceVariants[0] must exist');
    assert.ok(Array.isArray(v.zonePrices) && v.zonePrices.length === 1,
      'per-variant zonePrices must persist on update');
    assert.equal(v.zonePrices[0].zone, 'ac');
    assert.equal(v.zonePrices[0].price, 40);
  });

  it('updateItem persists zonePricingMode="none"', async () => {
    const item = await MenuItem.create({
      restaurantId,
      name: 'Vada Pav',
      category: 'Snacks',
      price: 25,
      zonePricingMode: 'inherit',
    });

    const req = mockReq(restaurantId, { zonePricingMode: 'none' }, { itemId: String(item._id) });
    const res = mockRes();
    await updateItem(req, res, (err) => { throw err; });

    const saved = await MenuItem.findById(item._id).lean();
    assert.equal(saved.zonePricingMode, 'none', 'zonePricingMode "none" must persist');
  });

  it('updateItem clears item-level zonePrices when set to empty array', async () => {
    const item = await MenuItem.create({
      restaurantId,
      name: 'Pakora',
      category: 'Snacks',
      price: 60,
      zonePricingMode: 'explicit',
      zonePrices: [{ zone: 'ac', price: 75 }],
    });

    const req = mockReq(restaurantId, { zonePrices: [] }, { itemId: String(item._id) });
    const res = mockRes();
    await updateItem(req, res, (err) => { throw err; });

    const saved = await MenuItem.findById(item._id).lean();
    assert.ok(!saved.zonePrices || saved.zonePrices.length === 0,
      'zonePrices should be cleared when set to []');
  });

  it('backward-compat: normal item without zone fields saves fine', async () => {
    const body = {
      name: 'Coffee',
      category: 'Beverages',
      price: 60,
      priceVariants: [
        { key: 'small', label: 'Small', price: 60 },
        { key: 'large', label: 'Large', price: 80 },
      ],
    };
    const req = mockReq(restaurantId, body);
    const res = mockRes();
    await createItem(req, res, (err) => { throw err; });

    assert.equal(res._status, 201);
    const saved = await MenuItem.findById(res._json._id).lean();
    assert.equal(saved.name, 'Coffee');
    assert.equal(saved.zonePricingMode, 'inherit');
    assert.ok(Array.isArray(saved.priceVariants) && saved.priceVariants.length === 2);
    // No zonePrices on variants
    for (const v of saved.priceVariants) {
      assert.ok(!v.zonePrices || v.zonePrices.length === 0,
        'variants without zonePrices should have none stored');
    }
  });
});
