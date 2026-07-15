import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('salesReport.service', () => {
  let mongod, Restaurant, MenuItem, Order, svc;
  let rid, latte, samosa, start, end;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./salesReport.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    rid = r._id;
    latte = await MenuItem.create({ restaurantId: rid, name: 'Latte', price: 100, category: 'Drinks', isAvailable: true });
    samosa = await MenuItem.create({ restaurantId: rid, name: 'Samosa', price: 20, category: 'Snacks', isAvailable: false }); // 86'd
    const base = new Date('2026-07-05T06:00:00.000Z'); // inside window
    start = new Date('2026-07-01T00:00:00.000Z');
    end = new Date('2026-07-31T00:00:00.000Z');
    // 3 live orders + 1 cancelled
    await Order.create([
      { restaurantId: rid, orderNumber: 'ORD-0001', orderType: 'dine_in', source: 'direct', status: 'served', paymentMethod: 'cash', subtotal: 200, total: 210, charges: [{ name: 'Service', amount: 10 }], createdAt: base,
        items: [{ menuItemId: latte._id, name: 'Latte', quantity: 2, price: 100, variantLabel: 'Hot', selectedModifiers: [{ label: 'Oat milk', priceAdjust: 10 }] }] },
      { restaurantId: rid, orderNumber: 'ORD-0002', orderType: 'delivery', source: 'swiggy', status: 'delivered', paymentMethod: 'online', subtotal: 100, total: 90, manualDiscount: { amount: 10 }, createdAt: base,
        items: [{ menuItemId: latte._id, name: 'Latte', quantity: 1, price: 100, variantLabel: 'Iced' }] },
      { restaurantId: rid, orderNumber: 'ORD-0003', orderType: 'counter', source: 'direct', status: 'served', paymentMethod: 'upi', subtotal: 40, total: 40, createdAt: base,
        items: [{ menuItemId: samosa._id, name: 'Samosa', quantity: 2, price: 20 }] },
      { restaurantId: rid, orderNumber: 'ORD-0004', orderType: 'dine_in', status: 'cancelled', total: 500, createdAt: base, items: [{ name: 'X', quantity: 1, price: 500 }] },
    ]);
  });

  test('summary: net/item/discount/charges + payment + channel + cancelled', async () => {
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.orders, 3);
    assert.equal(s.netSales, 340);      // 210 + 90 + 40
    assert.equal(s.itemSales, 340);     // 200 + 100 + 40
    assert.equal(s.discounts, 10);      // manualDiscount 10
    assert.equal(s.charges, 10);        // service charge
    assert.equal(s.cancelled, 1);
    assert.equal(s.cancelledAmount, 500);
    assert.equal(s.byPayment.cash, 210);
    assert.equal(s.byPayment.online, 90);
    assert.equal(s.byPayment.upi, 40);
    assert.equal(s.byChannel.dine_in.revenue, 210);
    assert.equal(s.byChannel.delivery.revenue, 90);
  });

  test('items: grouped by name with nested variants + add-ons + 86 list', async () => {
    const { items, eightySix } = await svc.salesItems(rid, start, end);
    assert.equal(items[0].name, 'Latte'); // 300 revenue, top
    const latte = items.find((i) => i.name === 'Latte');
    assert.equal(latte.qty, 3);
    assert.equal(latte.revenue, 300);
    assert.ok(latte.variants.some((v) => v.variant === 'Hot' && v.qty === 2), 'Hot variant');
    assert.ok(latte.variants.some((v) => v.variant === 'Iced'), 'Iced variant');
    assert.ok(latte.addons.some((a) => a.label === 'Oat milk' && a.revenue === 20), 'Oat milk add-on (2×10)');
    const samosa = items.find((i) => i.name === 'Samosa');
    assert.equal(samosa.variants.length, 0); // no real variant → not expandable
    assert.equal(samosa.addons.length, 0);
    assert.ok(eightySix.some((x) => x.name === 'Samosa'));
  });

  test('category rollup via menuitem lookup + nested items', async () => {
    const { categories } = await svc.salesByCategory(rid, start, end);
    const drinks = categories.find((c) => c.category === 'Drinks');
    const snacks = categories.find((c) => c.category === 'Snacks');
    assert.equal(drinks.revenue, 300);
    assert.equal(snacks.revenue, 40);
    // drill-down: category → items → (variants + add-ons)
    const latte = drinks.items.find((i) => i.name === 'Latte');
    assert.equal(latte.revenue, 300);
    assert.ok(latte.variants.some((v) => v.variant === 'Hot'));
    assert.ok(latte.addons.some((a) => a.label === 'Oat milk'));
    assert.ok(snacks.items.some((i) => i.name === 'Samosa' && i.qty === 2));
  });

  test('payments + channels breakdown', async () => {
    const { payments } = await svc.salesPayments(rid, start, end);
    assert.equal(payments.find((p) => p.method === 'cash').revenue, 210);
    const { byChannel, bySource } = await svc.salesChannels(rid, start, end);
    assert.equal(byChannel.find((c) => c.channel === 'delivery').revenue, 90);
    assert.equal(bySource.find((s) => s.source === 'swiggy').revenue, 90);
  });

  test('trend + hourly return series', async () => {
    const { series } = await svc.salesTrend(rid, start, end, 'Asia/Kolkata', 'day');
    assert.equal(series.reduce((a, b) => a + b.netSales, 0), 340);
    const { hourly } = await svc.salesHourly(rid, start, end, 'Asia/Kolkata');
    assert.equal(hourly.reduce((a, b) => a + b.netSales, 0), 340);
  });

  describe('voided items stay out of item/category reports', () => {
    beforeEach(async () => {
      // A settled order where the Latte line was later voided (post-settle void keeps
      // quantity, only billAdjustment.voided flags it) — the Samosa line stays live.
      await Order.create({
        restaurantId: rid, orderNumber: 'ORD-0005', orderType: 'counter', source: 'direct',
        status: 'served', paymentMethod: 'cash', subtotal: 40, total: 40,
        createdAt: new Date('2026-07-06T06:00:00.000Z'),
        items: [
          { menuItemId: latte._id, name: 'Latte', quantity: 5, price: 100, variantLabel: 'Hot',
            billAdjustment: { voided: true, reason: 'cancelled', originalQty: 5, originalPrice: 100 } },
          { menuItemId: samosa._id, name: 'Samosa', quantity: 2, price: 20 },
        ],
      });
    });

    test('items report does not count the voided line', async () => {
      const { items } = await svc.salesItems(rid, start, end);
      const l = items.find((i) => i.name === 'Latte');
      assert.equal(l.qty, 3, 'still the 3 from the live orders — not +5 voided');
      assert.equal(l.revenue, 300);
      const s = items.find((i) => i.name === 'Samosa');
      assert.equal(s.qty, 4, 'live Samosa lines still count (2 + 2)');
    });

    test('category report does not count the voided line', async () => {
      const { categories } = await svc.salesByCategory(rid, start, end);
      const drinks = categories.find((c) => c.category === 'Drinks');
      assert.equal(drinks.qty, 3);
      assert.equal(drinks.revenue, 300);
      const snacks = categories.find((c) => c.category === 'Snacks');
      assert.equal(snacks.revenue, 80);
    });
  });
});
