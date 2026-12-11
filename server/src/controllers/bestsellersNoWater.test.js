/**
 * Water is never a bestseller on the PWA (GET /public/restaurants/:rid/bestsellers),
 * for every store. This list is the single source for the PWA's Bestseller strip,
 * badge, "Selling fast", smart bar and kiosk curated row.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('bestsellers exclude drinking water', () => {
  let mongoServer, Restaurant, MenuItem, Order, getBestsellers, rid, n = 0;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ getBestsellers } = await import('./public.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    // a fresh id per test so the controller's 5-minute cache never answers
    const r = await Restaurant.create({ name: `Cafe ${++n}`, slug: `c${Date.now()}${n}`,
      owner: { name: 'O', email: `o${Date.now()}${n}@x.com`, phone: '9000000001', passwordHash: 'x' } });
    rid = r._id;
  });

  const item = (name, category, extra = {}) => MenuItem.create({ restaurantId: rid, name, category, price: 100, isVeg: true, isAvailable: true, ...extra });
  async function sold(menuItem, qty) {
    await Order.collection.insertOne({
      restaurantId: rid, status: 'served', createdAt: new Date(), orderType: 'dine_in',
      items: [{ menuItemId: menuItem._id, name: menuItem.name, quantity: qty, price: 100 }],
    });
  }
  async function call() {
    return new Promise((resolve, reject) => getBestsellers(
      { params: { restaurantId: String(rid) } },
      { json: resolve, status: () => ({ json: resolve }) }, reject));
  }

  test('the top-selling water is left out; real dishes keep their order', async () => {
    const water = await item('Water 500ml', 'Beverages');
    const pizza = await item('Signature Pizza', 'Pizza');
    const fries = await item('Peri Peri Fries', 'Sides');
    await sold(water, 90); await sold(pizza, 40); await sold(fries, 25);
    const { bestsellers } = await call();
    const names = bestsellers.map((b) => b.name);
    assert.ok(!names.includes('Water 500ml'), `water must not appear: ${names}`);
    assert.deepEqual(names.slice(0, 2), ['Signature Pizza', 'Peri Peri Fries']);
  });

  test('the next real drink becomes its category winner, not a gap', async () => {
    // 12 food items fill the global top-10, so Beverages only gets in as a category winner.
    for (let i = 0; i < 12; i++) await sold(await item(`Dish ${i}`, 'Food'), 50 - i);
    await sold(await item('Mineral Water 1 Ltr', 'Beverages'), 80);
    await sold(await item('Cold Coffee', 'Beverages'), 8);
    const { bestsellers } = await call();
    const names = bestsellers.map((b) => b.name);
    assert.ok(names.includes('Cold Coffee'), `Beverages winner should be Cold Coffee: ${names}`);
    assert.ok(!names.includes('Mineral Water 1 Ltr'));
  });

  test('look-alikes still count: watermelon and water-chestnut dishes stay', async () => {
    await sold(await item('Watermelon Mojito', 'Mojito'), 30);
    await sold(await item('Water Chestnut & Corn', 'Dimsums'), 20);
    await sold(await item('Fresh Lime Water', 'Coolers'), 10);
    const names = (await call()).bestsellers.map((b) => b.name);
    for (const n2 of ['Watermelon Mojito', 'Water Chestnut & Corn', 'Fresh Lime Water']) assert.ok(names.includes(n2), `${n2} missing: ${names}`);
  });

  test('a hand-pinned water is not shown either', async () => {
    await item('Bisleri (Water)', 'Beverages', { isManualBestseller: true });
    await item('House Brownie', 'Desserts', { isManualBestseller: true });
    const names = (await call()).bestsellers.map((b) => b.name);
    assert.ok(names.includes('House Brownie'));
    assert.ok(!names.includes('Bisleri (Water)'));
  });
});
