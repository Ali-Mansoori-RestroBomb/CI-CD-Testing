/**
 * buildOrderItems — the single pricing path shared by a manual punch and a
 * Flash POS token round. Extracted from createManualOrder so a round prices
 * items exactly like the punch that opened the token.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('buildOrderItems', () => {
  let mongoServer, Restaurant, MenuItem, buildOrderItems;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ buildOrderItems } = await import('./orderItems.service.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({})]);
  });

  async function seedRestaurant(settings = {}) {
    return Restaurant.create({
      name: 'Flash Cafe',
      slug: 'flash-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata', ...settings },
    });
  }

  test('prices a plain line and sums the subtotal', async () => {
    const r = await seedRestaurant();
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true, category: 'Beverages' });

    const out = await buildOrderItems({
      restaurant: r.toObject(),
      restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 2 }],
      zone: null,
    });

    assert.equal(out.orderItems.length, 1);
    assert.equal(out.orderItems[0].price, 20);
    assert.equal(out.orderItems[0].quantity, 2);
    assert.equal(out.subtotal, 40);
    assert.equal(out.prepTimes.length, 1);
  });

  test('snapshots taxExempt from the menu item onto the order line', async () => {
    const r = await seedRestaurant();
    const water = await MenuItem.create({ restaurantId: r._id, name: 'Mineral Water', price: 20, isAvailable: true, category: 'Beverages', taxExempt: true });
    const chai = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true, category: 'Beverages' });

    const out = await buildOrderItems({
      restaurant: r.toObject(),
      restaurantId: r._id,
      items: [{ menuItemId: water._id, quantity: 1 }, { menuItemId: chai._id, quantity: 1 }],
      zone: null,
    });

    const byName = Object.fromEntries(out.orderItems.map((i) => [i.name, i]));
    assert.equal(byName['Mineral Water'].taxExempt, true);
    assert.equal(byName['Chai'].taxExempt, false);
  });

  test('adds modifier priceAdjust into the line price', async () => {
    const r = await seedRestaurant();
    const mi = await MenuItem.create({
      restaurantId: r._id,
      name: 'Toastie',
      price: 100,
      isAvailable: true,
      category: 'Food',
      modifierGroups: [{ id: 'g1', name: 'Add', options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30 }] }],
    });

    const out = await buildOrderItems({
      restaurant: r.toObject(),
      restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 1, selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1' }] }],
      zone: null,
    });

    assert.equal(out.orderItems[0].price, 130);
    assert.equal(out.subtotal, 130);
    assert.equal(out.orderItems[0].selectedModifiers.length, 1);
  });

  test('uses the selected price variant', async () => {
    const r = await seedRestaurant();
    const mi = await MenuItem.create({
      restaurantId: r._id,
      name: 'Cold Coffee',
      price: 100,
      isAvailable: true,
      category: 'Beverages',
      priceVariants: [{ key: 'large', label: 'Large', price: 160 }],
    });

    const out = await buildOrderItems({
      restaurant: r.toObject(),
      restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'large', variantLabel: 'Large' }],
      zone: null,
    });

    assert.equal(out.orderItems[0].price, 160);
    assert.equal(out.orderItems[0].variantLabel, 'Large');
  });

  test('throws 400 naming the item when every requested line is unavailable', async () => {
    const r = await seedRestaurant();
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Samosa', price: 30, isAvailable: false, category: 'Food' });

    await assert.rejects(
      () => buildOrderItems({
        restaurant: r.toObject(),
        restaurantId: r._id,
        items: [{ menuItemId: mi._id, quantity: 1 }],
        zone: null,
      }),
      (e) => e.status === 400 && /Samosa/.test(e.message),
    );
  });

  test('allowUnavailable lets a bogus punch through', async () => {
    const r = await seedRestaurant();
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Samosa', price: 30, isAvailable: false, category: 'Food' });

    const out = await buildOrderItems({
      restaurant: r.toObject(),
      restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 1 }],
      zone: null,
      allowUnavailable: true,
    });

    assert.equal(out.orderItems.length, 1);
    assert.equal(out.subtotal, 30);
  });

  test('accepts a pre-fetched menu so the caller keeps its parallel fetch', async () => {
    const r = await seedRestaurant();
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true, category: 'Beverages' });
    const menuItems = await MenuItem.find({ restaurantId: r._id }).lean();

    const out = await buildOrderItems({
      restaurant: r.toObject(),
      restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 3 }],
      menuItems,
      zone: null,
    });

    assert.equal(out.subtotal, 60);
  });
});
