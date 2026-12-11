import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Regression test for the bug where buildInvoiceBuffer's lean projection
// omitted `billing`, so orders[0]?.billing was always undefined at runtime
// and B2B invoices silently rendered as B2C. The unit tests in
// invoice.b2b.test.js bypass this projection by passing `billing` directly,
// so we need an integration test that actually exercises the load path.

describe('buildInvoiceBuffer billing projection', () => {
  let mongoServer, Restaurant, Table, TableSession, Order, buildInvoiceBuffer, pdfContainsText;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ buildInvoiceBuffer } = await import('./table.controller.js'));
    ({ pdfContainsText } = await import('../services/_pdfTestUtil.js'));
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  /** Seed Restaurant + Table + open TableSession + 1 dine-in Order with B2B billing. */
  async function seed({ billing } = {}) {
    const restaurant = await Restaurant.create({
      name: 'GST Test Cafe',
      slug: 'gst-buildinv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      legalName: 'GST Test Cafe Pvt Ltd',
      address: '1 Foo Rd',
      city: 'Mumbai',
      state: 'Maharashtra',
      stateCode: '27',
      pincode: '400001',
      gstin: '27AABCU9603R1ZP',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5 },
    });
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });
    const orderDoc = {
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Tea', price: 50, quantity: 2 }],
      subtotal: 100,
      total: 105,
      payment: { method: 'cash', status: 'paid' },
      // unique externalOrderId dodges sparse-index null-collision behaviour
      externalVendor: 'swiggy',
      externalOrderId: 'fixture-' + Math.random().toString(36).slice(2),
    };
    if (billing) orderDoc.billing = billing;
    const order = await Order.create(orderDoc);
    return { restaurant, table, session, order };
  }

  test('GSTIN + legalName from Order.billing render in invoice PDF', async () => {
    const { restaurant, table } = await seed({
      billing: {
        gstin: '27AAAPL1234C1Z9',
        legalName: 'Acme Pvt Ltd',
        isB2B: true,
      },
    });
    const result = await buildInvoiceBuffer(restaurant._id, table._id, null, null, {});
    assert.ok(result, 'buildInvoiceBuffer should return a result');
    assert.ok(Buffer.isBuffer(result.buffer), 'result.buffer must be a Buffer');
    assert.ok(result.buffer.length > 100, 'PDF buffer should be non-trivial');
    assert.ok(
      pdfContainsText(result.buffer, '27AAAPL1234C1Z9'),
      'B2B GSTIN must appear in PDF (regression: projection was missing `billing`)'
    );
    assert.ok(
      pdfContainsText(result.buffer, 'Acme Pvt Ltd'),
      'B2B legal name must appear in PDF'
    );
  });

  test('Order without billing renders as B2C (no GSTIN block)', async () => {
    const { restaurant, table } = await seed({});
    const result = await buildInvoiceBuffer(restaurant._id, table._id, null, null, {});
    assert.ok(result);
    assert.equal(
      pdfContainsText(result.buffer, 'Customer GSTIN'),
      false,
      'no GSTIN label should appear when billing is absent'
    );
  });
});
