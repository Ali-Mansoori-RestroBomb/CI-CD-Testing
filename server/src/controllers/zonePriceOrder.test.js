/**
 * TDD test: zone×size pricing — server pricing authority (Task 3).
 *
 * Verifies that both createOrder (public) and createManualOrder (staff)
 * resolve each line's price from the ORDER'S TABLE zone, not from what
 * the client sends.  A client at an AC table that sends the Non-AC price
 * must still be charged the AC price.
 *
 * Seeds:
 *   - Restaurant with settings.zonePricing.ac = {type:'percent', value:10}
 *   - AC table  (isAc: true,  tableType: 'dine_in')
 *   - Non-AC table (isAc: false, tableType: 'dine_in')
 *   - Counter table (tableType: 'counter')
 *   - Explicit item: priceVariants=[{key:'small', price:100, zonePrices:[{zone:'ac',price:120}]}], mode:'explicit'
 *   - Inherit item: base 100, no zonePrices, mode:'inherit'
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/controllers/zonePriceOrder.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer;
let publicApp, staffApp;
let Restaurant, Table, MenuItem, TableSession, Order, Offer;
let clearPriceOverrideCache;
let rid, acTable, nonAcTable, counterTable, explicitItem, inheritItem;

/** Build a date N seconds relative to now (used by override tests). */
function rel(seconds) {
  return new Date(Date.now() + seconds * 1000);
}

describe('zone×size pricing — server pricing authority', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'test-secret-long-enough-for-jwt-signing-32chars';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant  = (await import('../models/Restaurant.js')).default;
    Table       = (await import('../models/Table.js')).default;
    MenuItem    = (await import('../models/MenuItem.js')).default;
    TableSession= (await import('../models/TableSession.js')).default;
    Order       = (await import('../models/Order.js')).default;
    Offer       = (await import('../models/Offer.js')).default;
    ({ clearPriceOverrideCache } = await import('../services/offerPrice.service.js'));
    await Order.init();

    const { createOrder }       = await import('./order.controller.js');
    const { createManualOrder } = await import('./order.controller.js');

    // Public (customer) endpoint
    publicApp = express();
    publicApp.use(express.json());
    publicApp.post('/test/orders', (req, _res, next) => {
      req.app.set('io', null);
      next();
    }, createOrder);
    publicApp.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: err.message || 'Internal error' });
    });

    // Staff endpoint
    staffApp = express();
    staffApp.use(express.json());
    staffApp.post('/test/:restaurantId/orders/manual', (req, _res, next) => {
      req.user = { id: 'staff-1', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, createManualOrder);
    staffApp.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: err.message || 'Internal error' });
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    clearPriceOverrideCache();
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      MenuItem.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
      Offer.deleteMany({}),
    ]);

    // Create restaurant with global AC markup (used by inherit items)
    const restaurant = await Restaurant.create({
      name: 'Zone Pricing Test',
      slug: 'zone-test-' + Date.now(),
      owner: {
        name: 'Owner',
        email: `owner-${Date.now()}@test.com`,
        phone: '9999999999',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        timezone: 'Asia/Kolkata',
        gstRatePercent: 0,
        zonePricing: { ac: { type: 'percent', value: 10 } },
      },
    });
    rid = restaurant._id.toString();

    acTable = await Table.create({
      restaurantId: rid,
      tableNumber: 1,
      label: 'AC Table 1',
      tableType: 'dine_in',
      isAc: true,
      isActive: true,
      qrToken: `ac-table-${Date.now()}`,
    });

    nonAcTable = await Table.create({
      restaurantId: rid,
      tableNumber: 2,
      label: 'Non-AC Table 2',
      tableType: 'dine_in',
      isAc: false,
      isActive: true,
      qrToken: `nonac-table-${Date.now()}`,
    });

    counterTable = await Table.create({
      restaurantId: rid,
      tableNumber: 0,
      label: 'Counter Pickup',
      tableType: 'counter',
      isAc: false,
      isActive: true,
      qrToken: `counter-${rid}-${Date.now()}`,
    });

    // Explicit item: variant 'small' base=100, AC=120
    explicitItem = await MenuItem.create({
      restaurantId: rid,
      name: 'Explicit Tea',
      price: 100,
      isAvailable: true,
      category: 'Beverages',
      zonePricingMode: 'explicit',
      priceVariants: [
        {
          key: 'small',
          label: 'Small',
          price: 100,
          zonePrices: [{ zone: 'ac', price: 120 }],
        },
      ],
    });

    // Inherit item: base=100, no explicit zonePrices → uses restaurant's global markup
    inheritItem = await MenuItem.create({
      restaurantId: rid,
      name: 'Inherit Coffee',
      price: 100,
      isAvailable: true,
      category: 'Beverages',
      zonePricingMode: 'inherit',
    });
  });

  // ── createOrder (public) ────────────────────────────────────────────────────

  it('createOrder: explicit variant at AC table → 120 (not the base 100)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp)
      .post('/test/orders')
      .send({
        restaurantId: rid,
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: explicitItem._id.toString(), quantity: 1, variantKey: 'small', price: 100 }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    assert.equal(line.price, 120, `AC table explicit variant should be 120, got ${line.price}`);
  });

  it('createOrder: explicit variant at Non-AC table → 100 (base)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp)
      .post('/test/orders')
      .send({
        restaurantId: rid,
        tableId: nonAcTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: explicitItem._id.toString(), quantity: 1, variantKey: 'small', price: 100 }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    assert.equal(line.price, 100, `Non-AC table should be 100, got ${line.price}`);
  });

  it('createOrder: inherit item at AC table with 10% global markup → 110', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp)
      .post('/test/orders')
      .send({
        restaurantId: rid,
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: inheritItem._id.toString(), quantity: 1, price: 100 }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    assert.equal(line.price, 110, `Inherit item at AC table should be 110, got ${line.price}`);
  });

  it('createOrder: client sends price:100 for AC-table explicit-small order → still charged 120 (no undercharge)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp)
      .post('/test/orders')
      .send({
        restaurantId: rid,
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: explicitItem._id.toString(), quantity: 1, variantKey: 'small', price: 100 }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // Server must use 120 from the table's zone, NOT 100 from the client payload
    assert.equal(line.price, 120, `Server must govern price: expected 120, got ${line.price}`);
    const order = await Order.findById(res.body._id).lean();
    assert.equal(order.items[0].price, 120, 'Persisted price must be 120');
  });

  // ── createManualOrder (staff / counter) ────────────────────────────────────

  it('createManualOrder: counter order → base price 100 (no zone)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: explicitItem._id.toString(), quantity: 1, variantKey: 'small' }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    assert.equal(line.price, 100, `Counter order (no zone) should be base 100, got ${line.price}`);
  });

  it('createManualOrder: AC-table dine-in → 120', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: explicitItem._id.toString(), quantity: 1, variantKey: 'small' }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    assert.equal(line.price, 120, `Staff AC-table order should be 120, got ${line.price}`);
  });

  it('createManualOrder: add-ons are added on top of the zone price', async () => {
    const { default: supertest } = await import('supertest');
    // Give the explicit item a modifier group
    const itemWithAddon = await MenuItem.create({
      restaurantId: rid,
      name: 'Zone Addon Tea',
      price: 100,
      isAvailable: true,
      category: 'Beverages',
      zonePricingMode: 'explicit',
      priceVariants: [{ key: 'small', label: 'Small', price: 100, zonePrices: [{ zone: 'ac', price: 120 }] }],
      modifierGroups: [
        {
          id: 'mg1',
          name: 'Extras',
          options: [{ id: 'opt1', label: 'Sugar', priceAdjust: 5 }],
        },
      ],
    });

    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [
          {
            menuItemId: itemWithAddon._id.toString(),
            quantity: 1,
            variantKey: 'small',
            selectedModifiers: [{ modifierGroupId: 'mg1', optionId: 'opt1', label: 'Sugar' }],
          },
        ],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // 120 (AC zone) + 5 (add-on) = 125
    assert.equal(line.price, 125, `Zone price (120) + add-on (5) should be 125, got ${line.price}`);
  });

  // ── T3 review minors ──────────────────────────────────────────────────────

  it('override beats zone: active price_override (₹90) wins over explicit AC zone price (₹120)', async () => {
    // Precedence: zone-resolved base (120 for AC) → override replaces (90) → + modifiers (0).
    // The stored line must be 90, not the zone price 120 or the item base 100.
    const { default: supertest } = await import('supertest');

    await Offer.create({
      restaurantId: rid,
      label: 'Flash Sale',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: explicitItem._id, newPrice: 90 }],
    });

    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: explicitItem._id.toString(), quantity: 1, variantKey: 'small' }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // Override (90) supersedes the zone price (120) — override is always the final base before modifiers.
    assert.equal(line.price, 90, `Override (90) must beat AC zone price (120), got ${line.price}`);
    assert.notEqual(line.price, 120, 'Zone price 120 must be replaced by the active override');
    assert.notEqual(line.price, 100, 'Item base 100 must not be returned when override is active');
  });

  // ── Fix-1 lock: override must only ever REDUCE the price ──────────────────

  it('Fix-1: override between zones — Non-AC table: override(120) > base(100) → not applied, charged 100', async () => {
    // Item: explicit mode; Non-AC base=100, AC explicit=132. Override=120.
    // At Non-AC table: price=100; 120 is NOT < 100 → override must NOT apply → charged 100.
    const { default: supertest } = await import('supertest');

    const betweenItem = await MenuItem.create({
      restaurantId: rid,
      name: 'Between-zones Tea',
      price: 100,
      isAvailable: true,
      category: 'Beverages',
      zonePricingMode: 'explicit',
      priceVariants: [
        {
          key: 'reg',
          label: 'Regular',
          price: 100,
          zonePrices: [{ zone: 'ac', price: 132 }],
        },
      ],
    });

    await Offer.create({
      restaurantId: rid,
      label: 'Between-zone flash',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: betweenItem._id, newPrice: 120 }],
    });

    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: nonAcTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: betweenItem._id.toString(), quantity: 1, variantKey: 'reg' }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // Override 120 is NOT < Non-AC base 100 → must NOT be applied → 100
    assert.equal(line.price, 100, `Override(120) > base(100) → must not apply at Non-AC; got ${line.price}`);
  });

  it('Fix-1: override between zones — AC table: override(120) < AC(132) → applied, charged 120', async () => {
    // Same item + override as above; AC table: price=132; 120 < 132 → override wins → 120.
    const { default: supertest } = await import('supertest');

    const betweenItem = await MenuItem.create({
      restaurantId: rid,
      name: 'Between-zones Tea AC',
      price: 100,
      isAvailable: true,
      category: 'Beverages',
      zonePricingMode: 'explicit',
      priceVariants: [
        {
          key: 'reg',
          label: 'Regular',
          price: 100,
          zonePrices: [{ zone: 'ac', price: 132 }],
        },
      ],
    });

    await Offer.create({
      restaurantId: rid,
      label: 'Between-zone flash AC',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: betweenItem._id, newPrice: 120 }],
    });

    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: betweenItem._id.toString(), quantity: 1, variantKey: 'reg' }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // Override 120 < AC price 132 → override wins
    assert.equal(line.price, 120, `Override(120) < AC(132) → must apply at AC table; got ${line.price}`);
  });

  // ── Fix-2 lock: server legacy dual-path (no global markup on ac/non_ac variants) ──

  it('Fix-2: legacy item (ac/non_ac variants, no zonePricingMode) + global 10% markup: AC order charged variant price 120, NOT 132', async () => {
    // A legacy (un-migrated) item inserted directly, bypassing Mongoose schema defaults.
    // It has priceVariants with ac/non_ac keys and NO zonePricingMode in the DB.
    // The display uses the selected variant price (120) with no markup.
    // The server must mirror that — not apply the global 10% markup (which would give 132).
    const { default: supertest } = await import('supertest');

    const legacyId = new mongoose.Types.ObjectId();
    await MenuItem.collection.insertOne({
      _id: legacyId,
      restaurantId: new (await import('mongoose')).default.Types.ObjectId(rid),
      name: 'Legacy Chai',
      category: 'Beverages',
      price: 100,
      isAvailable: true,
      variantType: 'zone',
      priceVariants: [
        { key: 'ac',     label: 'AC',     price: 120 },
        { key: 'non_ac', label: 'Non-AC', price: 100 },
      ],
      // intentionally NO zonePricingMode — simulates pre-migration document
    });

    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [{ menuItemId: legacyId.toString(), quantity: 1, variantKey: 'ac' }],
      });

    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // Legacy dual-path: use variantRow.price=120 directly, no 10% global markup (132 would be wrong)
    assert.equal(line.price, 120, `Legacy AC variant must be 120 (no markup), not 132; got ${line.price}`);
    assert.notEqual(line.price, 132, 'Global markup must NOT be applied to legacy ac/non_ac variant items');
  });

  it('invalid variantKey falls back to item-level zone price (no crash, no wrong variant)', async () => {
    // When the client sends a variantKey that does not exist on the item,
    // the server falls back to the item-level price row (menuItem itself).
    // For an explicit-mode item the item-level row has no zonePrices of its own,
    // so resolveZonePrice returns the item base (100). No error is thrown.
    const { default: supertest } = await import('supertest');

    const res = await supertest(staffApp)
      .post(`/test/${rid}/orders/manual`)
      .send({
        tableId: acTable._id.toString(),
        orderType: 'dine_in',
        items: [
          {
            menuItemId: explicitItem._id.toString(),
            quantity: 1,
            variantKey: 'nonexistent-variant-xyz', // does not exist on the item
          },
        ],
      });

    // Must succeed (no 4xx / 5xx from an unknown variantKey)
    assert.equal(res.status, 201, `Expected 201 on invalid variantKey, got ${res.status}: ${JSON.stringify(res.body)}`);
    const line = res.body.items[0];
    // Fallback: item-level explicit mode has no top-level zonePrices → resolves to base 100
    assert.equal(line.price, 100, `Invalid variantKey must fall back to item-level base (100), got ${line.price}`);
  });
});
