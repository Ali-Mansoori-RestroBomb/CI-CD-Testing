import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Every report in this file counts only SETTLED orders (payment.status='paid'),
// landing on the business day the bill's TOKEN belongs to — see settledMatch in
// ../utils/orderRollup.js. Fixtures settle at the same moment they're punched
// (paidAt = createdAt) unless a test is specifically about that distinction.
const paid = (paidAt) => ({ status: 'paid', paidAt });

// Fixtures backdate createdAt, so they must carry a matching tokenMintedAt or they
// land on whatever day the suite happens to run. tokenNumber has to be set alongside
// it: the Order pre-save hook mints a token when none is given, and stamps
// tokenMintedAt with the real clock as it does. Anything a row sets explicitly wins.
// Resolved off mongoose rather than closing over a describe-scoped `Order`, so the
// several suites in this file can all share it.
let __tok = 0;
const mkOrders = (rows) => mongoose.model('Order').create(
  (Array.isArray(rows) ? rows : [rows]).map((o) => ({
    tokenNumber: ++__tok, tokenMintedAt: o.createdAt, ...o,
  })),
);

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
    // 3 live + settled orders + 1 cancelled
    await mkOrders([
      { restaurantId: rid, orderNumber: 'ORD-0001', orderType: 'dine_in', source: 'direct', status: 'served', paymentMethod: 'cash', subtotal: 200, total: 210, charges: [{ name: 'Service', amount: 10 }], createdAt: base, payment: paid(base),
        items: [{ menuItemId: latte._id, name: 'Latte', quantity: 2, price: 100, variantLabel: 'Hot', selectedModifiers: [{ label: 'Oat milk', priceAdjust: 10 }] }] },
      { restaurantId: rid, orderNumber: 'ORD-0002', orderType: 'delivery', source: 'swiggy', status: 'delivered', paymentMethod: 'online', subtotal: 100, total: 90, manualDiscount: { amount: 10 }, discountAmount: 10, createdAt: base, payment: paid(base),
        items: [{ menuItemId: latte._id, name: 'Latte', quantity: 1, price: 100, variantLabel: 'Iced' }] },
      { restaurantId: rid, orderNumber: 'ORD-0003', orderType: 'counter', source: 'direct', status: 'served', paymentMethod: 'upi', subtotal: 40, total: 40, createdAt: base, payment: paid(base),
        items: [{ menuItemId: samosa._id, name: 'Samosa', quantity: 2, price: 20 }] },
      { restaurantId: rid, orderNumber: 'ORD-0004', orderType: 'dine_in', status: 'cancelled', total: 500, createdAt: base, items: [{ name: 'X', quantity: 1, price: 500 }] },
    ]);
  });

  test('summary: net/item/discount/charges + payment + channel + cancelled', async () => {
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.orders, 3);
    assert.equal(s.netSales, 340);      // 210 + 90 + 40
    assert.equal(s.itemSales, 340);     // 200 + 100 + 40
    assert.equal(s.discounts, 10);      // discountAmount — the canonical field
    assert.equal(s.charges, 10);        // service charge
    assert.equal(s.cancelled, 1);
    assert.equal(s.cancelledAmount, 500);
    assert.equal(s.byPayment.cash, 210);
    assert.equal(s.byPayment.online, 90);
    assert.equal(s.byPayment.upi, 40);
    assert.equal(s.byChannel.dine_in.revenue, 210);
    assert.equal(s.byChannel.delivery.revenue, 90);
  });

  test('a running (unsettled) order contributes nothing to the summary', async () => {
    await mkOrders({
      restaurantId: rid, orderNumber: 'ORD-0006', orderType: 'counter', status: 'served',
      subtotal: 999, total: 999, createdAt: new Date('2026-07-05T07:00:00.000Z'),
      items: [{ name: 'Unsettled', quantity: 1, price: 999 }],
      // No payment.status — still running.
    });
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.orders, 3, 'unchanged — the running order does not count');
    assert.equal(s.netSales, 340, 'unchanged');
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

  test('trend + hourly bucket by settlement time and return series', async () => {
    const { series } = await svc.salesTrend(rid, start, end, 'Asia/Kolkata', 'day');
    assert.equal(series.reduce((a, b) => a + b.netSales, 0), 340);
    const { hourly } = await svc.salesHourly(rid, start, end, 'Asia/Kolkata');
    assert.equal(hourly.reduce((a, b) => a + b.netSales, 0), 340);
  });

  describe('a bill straddling midnight counts on the day its TOKEN belongs to', () => {
    // A bill's revenue must land on the same day as the number printed on it.
    // Live on Jalaram: six tables carried over from the previous night kept
    // yesterday's numbers (#206-#211) but settled after midnight — dating purely
    // by payment.paidAt filed ₹9,779 under today while every list still showed
    // them as yesterday's, so the owner's tally of today's tokens could never
    // reconcile with the dashboard.
    const boundary = new Date('2026-07-10T00:00:00.000Z');
    const paidAt = new Date(boundary.getTime() + 30 * 60000); // 00:30, after midnight
    const oldDay = [new Date(boundary.getTime() - 6 * 3600e3), boundary];
    const newDay = [boundary, new Date(boundary.getTime() + 6 * 3600e3)];

    /** Both rounds share tokenMintedAt — reserveRoundNumbering cascades it. */
    const seed = (tokenNumber, tokenMintedAt) => {
      const sessionId = new mongoose.Types.ObjectId();
      return mkOrders([
        {
          restaurantId: rid, sessionId, orderNumber: 'S-1', orderType: 'dine_in', tableType: 'dine_in',
          status: 'served', paymentMethod: 'cash', subtotal: 300, total: 300,
          items: [{ name: 'Thali', quantity: 1, price: 300 }], tokenNumber, tokenMintedAt,
          createdAt: new Date(boundary.getTime() - 20 * 60000), // 20 min before the boundary
          payment: { status: 'paid', method: 'cash', paidAt },
        },
        {
          restaurantId: rid, sessionId, orderNumber: 'S-1-2', orderType: 'dine_in', tableType: 'dine_in',
          status: 'served', paymentMethod: 'cash', subtotal: 100, total: 100,
          items: [{ name: 'Roti', quantity: 4, price: 25 }], tokenNumber, tokenMintedAt,
          createdAt: new Date(boundary.getTime() + 15 * 60000), // 15 min after the boundary
          payment: { status: 'paid', method: 'cash', paidAt }, // settled together, same moment
        },
      ]);
    };

    test('RENUMBERED into the new day → counts on the new day, as ONE bill', async () => {
      // The rollover cron swept it just after midnight: fresh token #1.
      await seed(1, new Date(boundary.getTime() + 60000));

      const s = await svc.salesSummary(rid, ...newDay, 'Asia/Kolkata');
      assert.equal(s.orders, 1, 'one bill, not fragmented into an orphan round');
      assert.equal(s.netSales, 400, 'both rounds worth of revenue');
      assert.equal(s.byPayment.cash, 400);
      assert.equal(s.byChannel.dine_in.orders, 1, 'byChannel is bill-level too');

      const old = await svc.salesSummary(rid, ...oldDay, 'Asia/Kolkata');
      assert.equal(old.orders, 0, 'renumbered away from the old day');
    });

    test('KEPT the old day\'s token → stays on the old day, despite settling after midnight', async () => {
      await seed(207, new Date(boundary.getTime() - 20 * 60000));

      const s = await svc.salesSummary(rid, ...newDay, 'Asia/Kolkata');
      assert.equal(s.orders, 0, 'its number says the old day, so its revenue must not land on the new one');
      assert.equal(s.netSales, 0);

      const old = await svc.salesSummary(rid, ...oldDay, 'Asia/Kolkata');
      assert.equal(old.orders, 1, 'counts where its number says it belongs');
      assert.equal(old.netSales, 400);
    });

    test('no tokenMintedAt at all (legacy) → still dates by settlement, so history does not move', async () => {
      await seed(88, null);

      const s = await svc.salesSummary(rid, ...newDay, 'Asia/Kolkata');
      assert.equal(s.orders, 1, 'falls back to payment.paidAt, exactly as before');
      assert.equal(s.netSales, 400);
    });
  });

  describe('voided items stay out of item/category reports', () => {
    beforeEach(async () => {
      // A settled order where the Latte line was later voided (post-settle void keeps
      // quantity, only billAdjustment.voided flags it) — the Samosa line stays live.
      const at = new Date('2026-07-06T06:00:00.000Z');
      await mkOrders({
        restaurantId: rid, orderNumber: 'ORD-0005', orderType: 'counter', source: 'direct',
        status: 'served', paymentMethod: 'cash', subtotal: 40, total: 40,
        createdAt: at, payment: paid(at),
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

describe('salesReport.service — GST collected', () => {
  let mongod, Restaurant, Order, svc, gstSvc;
  let rid, start, end, base;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./salesReport.service.js');
    gstSvc = await import('./gstCollected.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({ name: 'GST Cafe', owner: { name: 'O', email: 'g@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe', settings: { gstRatePercent: 5 } });
    rid = r._id;
    base = new Date('2026-07-05T06:00:00.000Z');
    start = new Date('2026-07-01T00:00:00.000Z');
    end = new Date('2026-07-31T00:00:00.000Z');
  });

  test('bills each order: charges are taxed, delivery is not', async () => {
    await mkOrders([
      // plain: 300 + 5% = 315 → 15 tax
      { restaurantId: rid, orderNumber: 'G-1', orderType: 'counter', status: 'served', paymentMethod: 'cash',
        subtotal: 300, total: 315, createdAt: base, payment: paid(base), items: [{ name: 'A', quantity: 1, price: 300 }] },
      // charge inside the base: taxable 110 → 5.50 tax, 0.50 round-off, total 116
      { restaurantId: rid, orderNumber: 'G-2', orderType: 'counter', status: 'served', paymentMethod: 'cash',
        subtotal: 100, charges: [{ name: 'Container', amount: 10 }], roundOff: 0.5, total: 116, createdAt: base, payment: paid(base),
        items: [{ name: 'B', quantity: 1, price: 100 }] },
      // delivery outside the base: taxable 100 → 5 tax, +40 delivery = 145
      { restaurantId: rid, orderNumber: 'G-3', orderType: 'delivery', status: 'delivered', paymentMethod: 'online',
        subtotal: 100, deliveryCharge: 40, total: 145, createdAt: base, payment: paid(base), items: [{ name: 'C', quantity: 1, price: 100 }] },
      // cancelled — must not contribute
      { restaurantId: rid, orderNumber: 'G-4', orderType: 'counter', status: 'cancelled',
        subtotal: 500, total: 525, createdAt: base, items: [{ name: 'D', quantity: 1, price: 500 }] },
    ]);
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.gstCollected, 25.5, '15 + 5.50 + 5');
  });

  test('an outlet with no GST rate reports zero', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.gstRatePercent': 0 } });
    await mkOrders({ restaurantId: rid, orderNumber: 'G-9', orderType: 'counter', status: 'served',
      paymentMethod: 'cash', subtotal: 300, total: 315, createdAt: base, payment: paid(base), items: [{ name: 'A', quantity: 1, price: 300 }] });
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.gstCollected, 0);
  });

  test('re-applies the CURRENT rate, so a pre-GST bill is restated', async () => {
    // Deliberate trade-off, and the same one /reports/gst already makes: the figure
    // is billed from the items at today's rate rather than inferred from the stored
    // total. It reconciles with the bills a CA files from, at the cost of restating
    // past periods if the owner edits the GST %.
    await mkOrders({ restaurantId: rid, orderNumber: 'G-5', orderType: 'counter', status: 'served',
      paymentMethod: 'cash', subtotal: 300, total: 300, createdAt: base, payment: paid(base), items: [{ name: 'A', quantity: 1, price: 300 }] });
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.gstCollected, 15, '5% of 300 — billed, not read off the stored total');
  });

  test('agrees with the biller the drawer uses', async () => {
    const rows = [
      { restaurantId: rid, orderNumber: 'G-6', orderType: 'counter', status: 'served', paymentMethod: 'cash',
        subtotal: 95, total: 99.75, createdAt: base, payment: paid(base), items: [{ name: 'A', quantity: 1, price: 95 }] },
      { restaurantId: rid, orderNumber: 'G-7', orderType: 'counter', status: 'served', paymentMethod: 'cash',
        subtotal: 300, manualDiscount: { amount: 100 }, total: 210, createdAt: base, payment: paid(base), items: [{ name: 'B', quantity: 1, price: 300 }] },
    ];
    await mkOrders(rows);
    const expected = await gstSvc.sumGstCollected(await Order.find({ restaurantId: rid }).lean(), 5);
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.gstCollected, Math.round(expected * 100) / 100);
  });
});

describe('salesReport.service — discounts read the canonical field', () => {
  let mongod, Restaurant, Order, svc, rid, start, end, base;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./salesReport.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({ name: 'D', owner: { name: 'O', email: 'd@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    rid = r._id;
    base = new Date('2026-07-05T06:00:00.000Z');
    start = new Date('2026-07-01T00:00:00.000Z');
    end = new Date('2026-07-31T00:00:00.000Z');
  });

  test('counts offer and combo discounts, which the old field name missed entirely', async () => {
    await mkOrders([
      { restaurantId: rid, orderNumber: 'X-1', orderType: 'counter', status: 'served', subtotal: 200,
        total: 150, discountAmount: 50, appliedOffer: { discountAmount: 50 }, createdAt: base, payment: paid(base),
        items: [{ name: 'A', quantity: 1, price: 200 }] },
      { restaurantId: rid, orderNumber: 'X-2', orderType: 'counter', status: 'served', subtotal: 200,
        total: 170, discountAmount: 30, appliedCombos: [{ discountAmount: 30 }], createdAt: base, payment: paid(base),
        items: [{ name: 'B', quantity: 1, price: 200 }] },
    ]);
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.discounts, 80, 'offer 50 + combo 30 — both were reported as 0 before');
  });

  test('a stale manualDiscount bigger than the bill cannot inflate the figure', async () => {
    // The live Shreenath row: ₹423 manualDiscount on a ₹20 item that gave ₹5 off.
    await mkOrders({ restaurantId: rid, orderNumber: 'X-3', orderType: 'counter', status: 'served',
      subtotal: 20, total: 15, discountAmount: 5, manualDiscount: { amount: 423 }, createdAt: base, payment: paid(base),
      items: [{ name: 'C', quantity: 1, price: 20 }] });
    const s = await svc.salesSummary(rid, start, end, 'Asia/Kolkata');
    assert.equal(s.discounts, 5, 'what was actually forgone, not the stale field');
  });
});
