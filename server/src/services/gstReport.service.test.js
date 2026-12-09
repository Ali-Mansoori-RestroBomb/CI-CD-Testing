import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('gstReport.service — buildGstReportData', () => {
  let mongoServer;
  let Order, Restaurant, TableSession;
  let buildGstReportData, renderGstReportCsv, renderGstReportPdf, seedRestaurantForGstTest;
  let pdfContainsText;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    await Order.init();
    // The Order model declares a compound `unique: true, sparse: true` index on
    // (restaurantId, externalVendor, externalOrderId) for aggregator dedupe.
    // Because `restaurantId` is always present, MongoDB's compound-sparse rule
    // ends up indexing every doc with `(rid, null, null)` — so seeding multiple
    // non-aggregator orders for the same restaurant collides. The dedupe path
    // is not under test here, so drop the index for this suite.
    try {
      await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1');
    } catch (_) { /* index may not exist on first connect */ }
    ({ buildGstReportData, renderGstReportCsv, renderGstReportPdf } = await import('./gstReport.service.js'));
    ({ seedRestaurantForGstTest } = await import('./_gstReport.test.helpers.js'));
    ({ pdfContainsText } = await import('./_pdfTestUtil.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}),
      Restaurant.deleteMany({}),
      TableSession.deleteMany({}),
    ]);
  });

  test('groups dine-in orders by tableSession (one bill per session)', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ sessionsWithMultipleOrders: 2 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    // 2 sessions × 3 orders each = 6 orders → must collapse to 2 bills
    assert.equal(data.directSales.b2c.bills, 2);
  });

  test('counter orders are one bill per order', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 5 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.equal(data.directSales.b2c.bills, 5);
  });

  test('B2B orders go to b2b section, not b2c', async () => {
    const { restaurant } = await seedRestaurantForGstTest({
      counterOrders: 3,
      b2bCounterOrders: 2,
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.equal(data.directSales.b2c.bills, 3);
    assert.equal(data.directSales.b2b.bills, 2);
    assert.equal(data.directSales.total.bills, 5);
    assert.equal(data.directSalesRows.b2b.length, 2);
    assert.equal(data.directSalesRows.b2b[0].billing.gstin, '27AAAPL1234C1Z9');
  });

  test('aggregator orders go to aggregator section, excluded from direct sales', async () => {
    const { restaurant } = await seedRestaurantForGstTest({
      counterOrders: 2,
      swiggyOrders: 4,
      zomatoOrders: 1,
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.equal(data.directSales.b2c.bills, 2);
    const swiggy = data.aggregator.find((a) => a.vendor === 'swiggy');
    const zomato = data.aggregator.find((a) => a.vendor === 'zomato');
    assert.ok(swiggy, 'swiggy bucket present');
    assert.ok(zomato, 'zomato bucket present');
    assert.equal(swiggy.bills, 4);
    assert.equal(zomato.bills, 1);
    assert.equal(data.aggregatorRows.length, 5);
  });

  test('cancelled orders excluded from direct sales, counted in cancelledVoided', async () => {
    const { restaurant } = await seedRestaurantForGstTest({
      counterOrders: 3,
      cancelledOrders: 2,
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.equal(data.directSales.b2c.bills, 3);
    assert.equal(data.cancelledVoided.cancelledOrders.count, 2);
    assert.ok(data.cancelledVoided.cancelledOrders.value > 0);
  });

  test('tax math matches sessionBill.service for one bill', async () => {
    const { restaurant, expectedTaxableValue, expectedCgst, expectedSgst } =
      await seedRestaurantForGstTest({
        counterOrders: 1,
        orderSubtotal: 1000,
        gstRatePercent: 5,
      });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.equal(data.directSales.b2c.taxable, expectedTaxableValue);
    assert.equal(data.directSales.b2c.cgst, expectedCgst);
    assert.equal(data.directSales.b2c.sgst, expectedSgst);
    assert.equal(data.directSales.b2c.totalTax, expectedCgst + expectedSgst);
    assert.equal(
      data.directSales.b2c.grandTotal,
      expectedTaxableValue + expectedCgst + expectedSgst,
    );
  });

  test('empty period returns zeros', async () => {
    const { restaurant } = await seedRestaurantForGstTest({});
    const data = await buildGstReportData(restaurant._id, '2099-01-01', '2099-01-31');
    assert.equal(data.directSales.b2c.bills, 0);
    assert.equal(data.directSales.b2b.bills, 0);
    assert.equal(data.directSales.total.bills, 0);
    assert.equal(data.directSales.total.taxable, 0);
    assert.equal(data.aggregator.length, 0);
    assert.equal(data.cancelledVoided.cancelledOrders.count, 0);
  });

  test('warnings is an array (rate-change tracking is future work)', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 1 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.ok(Array.isArray(data.warnings));
  });

  test('seedRestaurantForGstTest respects opts.createdAt', async () => {
    const customDate = new Date('2026-05-15T12:00:00.000Z');
    const { orders } = await seedRestaurantForGstTest({
      counterOrders: 1,
      createdAt: customDate,
    });
    assert.equal(orders.length, 1);
    assert.equal(orders[0].createdAt.toISOString(), customDate.toISOString());
  });

  test('toYmd is INCLUSIVE — order at 23:30 on toYmd day is included', async () => {
    const { restaurant } = await seedRestaurantForGstTest({});
    // Seed one counter order at April 30, 23:30 IST = April 30, 18:00:00 UTC.
    // If toYmd were treated as exclusive, this order would be missed by a
    // from=2026-04-01&to=2026-04-30 request.
    await Order.create({
      restaurantId: restaurant._id,
      orderType: 'counter',
      source: 'direct',
      status: 'served',
      customerName: 'Boundary Walk-in',
      items: [{ name: 'Boundary Item', price: 100, quantity: 1 }],
      subtotal: 100,
      total: 100,
      paymentMethod: 'cash',
      payment: { method: 'cash', status: 'paid' },
      billing: { isB2B: false, gstin: null, legalName: null },
      createdAt: new Date('2026-04-30T18:00:00.000Z'), // 23:30 IST on Apr 30
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    assert.equal(
      data.directSales.b2c.bills,
      1,
      'order at 23:30 on toYmd boundary must be included',
    );
  });

  test('CSV header contains restaurant + period', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 1 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const csv = renderGstReportCsv(data);
    assert.ok(csv.includes('Period,2026-04-01 to 2026-04-30'));
    assert.ok(csv.includes('GSTIN'));
    assert.ok(csv.includes('RestroBomb GST Report'));
  });

  test('CSV has all five section markers', async () => {
    const { restaurant } = await seedRestaurantForGstTest({
      counterOrders: 2,
      b2bCounterOrders: 1,
      swiggyOrders: 1,
      cancelledOrders: 1,
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const csv = renderGstReportCsv(data);
    assert.ok(csv.includes('== Summary =='));
    assert.ok(csv.includes('== Direct Sales B2C =='));
    assert.ok(csv.includes('== Direct Sales B2B =='));
    assert.ok(csv.includes('== Aggregator (Informational) =='));
    assert.ok(csv.includes('== Cancelled / Voided (Informational) =='));
  });

  test('CSV escapes commas and quotes in customer names', async () => {
    // Seed a single counter order with a customerName containing comma + quote, then verify CSV escaping.
    const { restaurant } = await seedRestaurantForGstTest({});
    await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'ESC-1',
      items: [{ name: 'Item', price: 100, quantity: 1 }],
      subtotal: 100,
      total: 100,
      orderType: 'counter',
      source: 'direct',
      status: 'served',
      customerName: 'Smith, John "Buddy"',
      paymentMethod: 'cash',
      payment: { method: 'cash', status: 'paid' },
      billing: { isB2B: false, gstin: null, legalName: null },
      createdAt: new Date('2026-04-15T10:00:00.000Z'),
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const csv = renderGstReportCsv(data);
    assert.ok(csv.includes('"Smith, John ""Buddy"""'), 'comma + quotes should be CSV-escaped');
  });

  test('CSV B2B section includes Customer GSTIN + Customer Legal Name columns', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ b2bCounterOrders: 1 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const csv = renderGstReportCsv(data);
    assert.ok(csv.includes('Customer GSTIN'), 'B2B section header must include Customer GSTIN');
    assert.ok(csv.includes('Customer Legal Name'), 'B2B section header must include Customer Legal Name');
  });

  test('CSV date/time formatted in restaurant timezone', async () => {
    const { restaurant } = await seedRestaurantForGstTest({});
    // Order at 18:00 UTC = 23:30 IST on 2026-04-30.
    // The TZ-naive impl would have rendered 2026-04-30,18:00 (UTC).
    // The TZ-aware impl renders 2026-04-30,23:30 (IST).
    await Order.create({
      restaurantId: restaurant._id,
      orderNumber: 'TZ-1',
      items: [{ name: 'Item', price: 100, quantity: 1 }],
      subtotal: 100,
      total: 100,
      orderType: 'counter',
      source: 'direct',
      status: 'served',
      customerName: 'TZ Test',
      paymentMethod: 'cash',
      payment: { method: 'cash', status: 'paid' },
      billing: { isB2B: false, gstin: null, legalName: null },
      createdAt: new Date('2026-04-30T18:00:00.000Z'),
    });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const csv = renderGstReportCsv(data);
    assert.ok(csv.includes('2026-04-30,23:30'), 'Date/time must be in restaurant TZ (IST)');
  });

  test('PDF renderer returns a non-empty PDF buffer with %PDF- header', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 3, b2bCounterOrders: 1 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const buf = await renderGstReportPdf(data);
    assert.ok(Buffer.isBuffer(buf));
    assert.ok(buf.length > 500);
    assert.ok(buf.toString('latin1').startsWith('%PDF-'));
  });

  test('PDF includes restaurant legal name and GSTIN', async () => {
    const { restaurant } = await seedRestaurantForGstTest({ counterOrders: 1 });
    const data = await buildGstReportData(restaurant._id, '2026-04-01', '2026-04-30');
    const buf = await renderGstReportPdf(data);
    assert.ok(pdfContainsText(buf, data.restaurant.legalName), 'PDF must include restaurant legal name');
    assert.ok(pdfContainsText(buf, data.restaurant.gstin), 'PDF must include restaurant GSTIN');
  });

  test('PDF detail tables capped at 5000 rows total with truncation footer', async () => {
    // Construct a synthetic data object directly (don't seed 5001 docs into Mongo).
    const data = {
      period: { from: '2026-04-01', to: '2026-04-30', timezone: 'Asia/Kolkata' },
      restaurant: { legalName: 'X', gstin: '27AAAPL1234C1Z9', address: 'A', stateCode: 'GJ' },
      directSales: {
        b2c: { bills: 6000, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 },
        b2b: { bills: 0, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 },
        total: { bills: 6000, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 },
      },
      directSalesRows: {
        b2c: Array.from({ length: 6000 }, (_, i) => ({
          billNo: `B-${i}`,
          date: new Date(),
          channel: 'counter',
          customerName: '',
          billing: { isB2B: false },
          taxable: 0,
          cgst: 0,
          sgst: 0,
          totalTax: 0,
          grandTotal: 0,
          paymentMethod: 'cash',
        })),
        b2b: [],
      },
      aggregator: [],
      aggregatorRows: [],
      cancelledVoided: { cancelledOrders: { count: 0, value: 0 }, voidedLines: { count: 0, valueReduction: 0 } },
      warnings: [],
      generatedAt: new Date(),
    };
    const buf = await renderGstReportPdf(data);
    assert.ok(pdfContainsText(buf, '1000 more bills truncated'), 'truncation footer must mention 1000 more bills');
  });
});
