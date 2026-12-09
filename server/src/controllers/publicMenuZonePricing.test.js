/**
 * publicMenuZonePricing — DB-backed integration test (mongodb-memory-server).
 *
 * Verifies that getPublicMenu exposes settings.zonePricing so the Customer PWA
 * can read menu.settings.zonePricing and show the correct zone-adjusted price
 * for inherit-mode items (preview = charge, not preview < charge).
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
 *     src/controllers/publicMenuZonePricing.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// -- helpers -----------------------------------------------------------------

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}

function mockReq(restaurantId) {
  return {
    params: { restaurantId: String(restaurantId) },
    query: {},
    body: {},
  };
}

// -- suite -------------------------------------------------------------------

describe('getPublicMenu — settings.zonePricing exposure', () => {
  let mongoServer;
  let Restaurant, MenuItem, getPublicMenu;
  let restaurantId;

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);

    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ getPublicMenu } = await import('./public.controller.js'));

    // Create a restaurant with AC zone pricing configured
    const r = await Restaurant.create({
      name: 'Zone Price Test Cafe',
      owner: {
        name: 'Test Owner',
        email: 'zone-' + Date.now() + '@test.com',
        phone: '9000000001',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        zonePricing: {
          ac: { type: 'percent', value: 10 },
        },
      },
    });
    restaurantId = r._id;

    // At least one menu item so the response isn't vacuous
    await MenuItem.create({
      restaurantId,
      name: 'Masala Chai',
      category: 'Beverages',
      price: 40,
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('returns settings.zonePricing.ac in the public menu response', async () => {
    const req = mockReq(restaurantId);
    const res = mockRes();
    const next = (err) => { throw err; };

    await getPublicMenu(req, res, next);

    assert.equal(res.statusCode, 200, 'response should be 200');
    const body = res.body;
    assert.ok(body, 'response body must exist');
    assert.ok(body.settings, 'response must have a settings key');
    assert.ok(body.settings.zonePricing, 'settings.zonePricing must be present');
    assert.deepEqual(
      body.settings.zonePricing.ac,
      { type: 'percent', value: 10 },
      'ac zone config should match what was stored'
    );
  });

  it('returns each item\'s zonePrices and zonePricingMode — explicit-mode items need these to resolve the AC-vs-non-AC price on the PWA', async () => {
    // Explicit per-item zone override — no priceVariants, matching Jalaram's real
    // menu shape (item-level zonePrices, no size variants). computeEffectivePrice
    // on the PWA branches on item.zonePricingMode !== undefined to pick the
    // new-model resolver; if the field never arrives it silently falls back to
    // the legacy priceVariants lookup, finds none, and serves the flat base price
    // on every table regardless of AC/non-AC — no error, just the wrong price.
    await MenuItem.create({
      restaurantId,
      name: 'AC Latte',
      category: 'Beverages',
      price: 100,
      zonePricingMode: 'explicit',
      zonePrices: [{ zone: 'ac', price: 130 }],
    });

    const req = mockReq(restaurantId);
    const res = mockRes();
    const next = (err) => { throw err; };

    await getPublicMenu(req, res, next);

    assert.equal(res.statusCode, 200);
    const item = res.body.items.find((i) => i.name === 'AC Latte');
    assert.ok(item, 'AC Latte must be in the response');
    assert.equal(item.zonePricingMode, 'explicit', 'zonePricingMode must reach the PWA');
    assert.ok(Array.isArray(item.zonePrices), 'zonePrices must reach the PWA');
    assert.deepEqual(item.zonePrices[0], { zone: 'ac', price: 130 });
  });

  it('returns settings.zonePricing as undefined when not configured', async () => {
    // Create a restaurant with no zonePricing
    const r2 = await Restaurant.create({
      name: 'No Zone Cafe',
      owner: {
        name: 'Test Owner 2',
        email: 'nozone-' + Date.now() + '@test.com',
        phone: '9000000002',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
    });
    await MenuItem.create({
      restaurantId: r2._id,
      name: 'Plain Coffee',
      category: 'Beverages',
      price: 30,
    });

    const req = mockReq(r2._id);
    const res = mockRes();
    const next = (err) => { throw err; };

    await getPublicMenu(req, res, next);

    assert.equal(res.statusCode, 200);
    const body = res.body;
    assert.ok(body.settings !== undefined, 'settings key should exist even when zonePricing is absent');
    // zonePricing should be absent or undefined — not an error value
    assert.ok(
      body.settings.zonePricing === undefined || body.settings.zonePricing === null,
      'zonePricing should be absent when not configured'
    );
  });
});
