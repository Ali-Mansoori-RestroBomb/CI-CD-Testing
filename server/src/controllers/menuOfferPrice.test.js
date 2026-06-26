/**
 * menuOfferPrice.test.js
 *
 * TDD: B3 — verify that getMenuItems (POS) and getPublicMenu (public) attach
 * `offerPrice` per item when an active price_override offer exists, and omit it
 * when there is none.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
 *     src/controllers/menuOfferPrice.test.js
 */

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ── models ────────────────────────────────────────────────────────────────────
import MenuItem from '../models/MenuItem.js';
import Offer from '../models/Offer.js';
import Restaurant from '../models/Restaurant.js';

// ── service under test ────────────────────────────────────────────────────────
import { getActivePriceOverrides, clearPriceOverrideCache } from '../services/offerPrice.service.js';

// ── controllers under test ────────────────────────────────────────────────────
import { listItems } from './menu.controller.js';
import { getPublicMenu } from './public.controller.js';

// ── helpers ───────────────────────────────────────────────────────────────────

/** Build a minimal mock Express response that captures json() calls. */
function mockRes() {
  const r = {
    _status: 200,
    _json: undefined,
    status(code) { r._status = code; return r; },
    json(data) { r._json = data; return r; },
    set() { return r; },
    setHeader() { return r; },
  };
  return r;
}

let mongod;
let restaurantId;
let itemAId;
let itemBId;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'test_menuofferprice' });

  // Create a minimal restaurant document (owner subdoc required)
  const rest = await Restaurant.create({
    name: 'Test Cafe',
    segment: 'cafe',
    plan: { tier: 'growth', isActive: true },
    owner: {
      name: 'Owner',
      email: `owner_${Date.now()}@example.com`,
      phone: '9999999999',
      passwordHash: 'x',
    },
  });
  restaurantId = rest._id;

  // Two menu items
  const [a, b] = await Promise.all([
    MenuItem.create({
      restaurantId,
      name: 'Cappuccino',
      category: 'Coffee',
      price: 180,
      isVeg: true,
    }),
    MenuItem.create({
      restaurantId,
      name: 'Croissant',
      category: 'Bakery',
      price: 120,
      isVeg: true,
    }),
  ]);
  itemAId = a._id;
  itemBId = b._id;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  // Remove any offers left from a previous test
  await Offer.deleteMany({ restaurantId });
  clearPriceOverrideCache();
});

afterEach(() => {
  clearPriceOverrideCache();
});

// ── helper to create a live price_override offer ──────────────────────────────

async function createLiveOverride(priceOverrides) {
  const now = new Date();
  const start = new Date(now.getTime() - 60_000);
  const end   = new Date(now.getTime() + 3_600_000);
  return Offer.create({
    restaurantId,
    label: 'Happy Hour',
    type: 'price_override',
    isActive: true,
    startAt: start,
    endAt: end,
    priceOverrides,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// getActivePriceOverrides resolver smoke test
// ─────────────────────────────────────────────────────────────────────────────

describe('getActivePriceOverrides', () => {
  it('returns empty map when no active override exists', async () => {
    const map = await getActivePriceOverrides(restaurantId);
    assert.equal(map.size, 0);
  });

  it('returns map with the override price for item A', async () => {
    await createLiveOverride([{ itemId: itemAId, newPrice: 150 }]);
    const map = await getActivePriceOverrides(restaurantId);
    assert.equal(map.size, 1);
    assert.equal(map.get(String(itemAId)), 150);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// POS menu — listItems
// ─────────────────────────────────────────────────────────────────────────────

describe('listItems (POS menu)', () => {
  it('includes offerPrice on item A, omits it on item B when only A is overridden', async () => {
    await createLiveOverride([{ itemId: itemAId, newPrice: 150 }]);

    const req = {
      params: { restaurantId: String(restaurantId) },
      query: {},
      user: { restaurantId: String(restaurantId) },
    };
    const res = mockRes();
    const next = (err) => { throw err; };

    await listItems(req, res, next);

    assert.equal(res._status, 200);
    const items = res._json;
    assert.ok(Array.isArray(items), 'response should be an array');

    const itemA = items.find((i) => String(i._id) === String(itemAId));
    const itemB = items.find((i) => String(i._id) === String(itemBId));

    assert.ok(itemA, 'item A should be in response');
    assert.ok(itemB, 'item B should be in response');

    assert.equal(itemA.offerPrice, 150, 'item A should have offerPrice 150');
    assert.equal(itemB.offerPrice, undefined, 'item B should NOT have offerPrice');
  });

  it('omits offerPrice on all items when no active override', async () => {
    const req = {
      params: { restaurantId: String(restaurantId) },
      query: {},
      user: { restaurantId: String(restaurantId) },
    };
    const res = mockRes();
    const next = (err) => { throw err; };

    await listItems(req, res, next);

    const items = res._json;
    for (const item of items) {
      assert.equal(item.offerPrice, undefined, `${item.name} should not have offerPrice`);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Public menu — getPublicMenu
// ─────────────────────────────────────────────────────────────────────────────

describe('getPublicMenu (customer PWA)', () => {
  it('includes offerPrice on item A, omits it on item B when only A is overridden', async () => {
    await createLiveOverride([{ itemId: itemAId, newPrice: 150 }]);

    const req = {
      params: { restaurantId: String(restaurantId) },
      query: {},
      ip: '127.0.0.1',
      body: {},
    };
    const res = mockRes();
    const next = (err) => { throw err; };

    await getPublicMenu(req, res, next);

    assert.equal(res._status, 200);
    const { items } = res._json;
    assert.ok(Array.isArray(items), 'response.items should be an array');

    const itemA = items.find((i) => String(i._id) === String(itemAId));
    const itemB = items.find((i) => String(i._id) === String(itemBId));

    assert.ok(itemA, 'item A should be in response');
    assert.ok(itemB, 'item B should be in response');

    assert.equal(itemA.offerPrice, 150, 'item A should have offerPrice 150');
    assert.equal(itemB.offerPrice, undefined, 'item B should NOT have offerPrice');
  });

  it('omits offerPrice on all items when no active override', async () => {
    const req = {
      params: { restaurantId: String(restaurantId) },
      query: {},
      ip: '127.0.0.1',
      body: {},
    };
    const res = mockRes();
    const next = (err) => { throw err; };

    await getPublicMenu(req, res, next);

    const { items } = res._json;
    for (const item of items) {
      assert.equal(item.offerPrice, undefined, `${item.name} should not have offerPrice`);
    }
  });

  it('offerPrice overlay is computed fresh (not from a menu-level cache)', async () => {
    // First call: no override → no offerPrice
    const req = { params: { restaurantId: String(restaurantId) }, query: {}, ip: '127.0.0.1', body: {} };
    const res1 = mockRes();
    await getPublicMenu(req, res1, (err) => { throw err; });
    const before = res1._json.items.find((i) => String(i._id) === String(itemAId));
    assert.equal(before.offerPrice, undefined, 'no offerPrice before override created');

    // Create override AFTER first call
    await createLiveOverride([{ itemId: itemAId, newPrice: 99 }]);
    clearPriceOverrideCache(); // simulate TTL expiry

    // Second call should pick up the new override
    const res2 = mockRes();
    await getPublicMenu(req, res2, (err) => { throw err; });
    const after = res2._json.items.find((i) => String(i._id) === String(itemAId));
    assert.equal(after.offerPrice, 99, 'offerPrice should appear on next response after override activation');
  });
});
