import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Regression test for the live bug: buildInvoiceBuffer's lean projection
 * omitted `tokenNumber`, so the classic-template thermal bill printed
 * "Bill No.: ORD-0490" (the internal order id) instead of the daily token —
 * silently, same failure shape as the earlier missing-`billing` bug this file
 * sits next to. Widening the fix surfaced customerName, orderType and
 * tableNumber missing from the same select too; all four are pinned here.
 */
describe('buildInvoiceBuffer order projection — tokenNumber and friends', () => {
  let mongoServer, Restaurant, Table, TableSession, Order, buildInvoiceBuffer, buildEscPosSessionInvoice;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ buildInvoiceBuffer } = await import('./table.controller.js'));
    ({ buildEscPosSessionInvoice } = await import('../services/printer.service.js'));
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

  async function seed() {
    const restaurant = await Restaurant.create({
      name: 'Jalaram-shaped test outlet',
      slug: 'token-buildinv-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'dine_in',
      owner: {
        name: 'Owner', email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000', passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 5, billLayout: { template: 'classic' } },
    });
    const table = await Table.create({
      restaurantId: restaurant._id, tableNumber: 7,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, startedAt: new Date(),
    });
    const order = await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', status: 'served', tableNumber: 7, customerName: 'Ravi',
      tokenNumber: 22, orderNumber: 'ORD-0490',
      items: [{ name: 'Vada Sambhar', price: 100, quantity: 1 }],
      subtotal: 100, total: 105,
    });
    return { restaurant, table, session, order };
  }

  test('buildInvoiceBuffer returns the order WITH tokenNumber, customerName, orderType, tableNumber', async () => {
    const { restaurant, table } = await seed();
    const result = await buildInvoiceBuffer(restaurant._id, table._id, null, null, {});
    assert.ok(result, 'buildInvoiceBuffer should return a result');
    const o = result.orders[0];
    assert.equal(o.tokenNumber, 22, 'tokenNumber dropped by the select — this is the exact bug');
    assert.equal(o.customerName, 'Ravi');
    assert.equal(o.orderType, 'dine_in');
    assert.equal(o.tableNumber, 7);
  });

  test('the printed classic bill shows the daily token as Bill No., not ORD-XXXX', async () => {
    const { restaurant, table } = await seed();
    const result = await buildInvoiceBuffer(restaurant._id, table._id, null, null, {});
    const buf = buildEscPosSessionInvoice({
      restaurant: result.restaurant,
      table: result.table,
      orders: result.orders,
      gstBreakdown: result.gstBreakdown,
      invoiceNumber: result.invoiceNumber,
      paymentInfo: result.paymentInfo,
      billSummary: result.billSummary,
    });
    const txt = buf.toString('utf8');
    assert.match(txt, /Bill No\.: 22/, `expected "Bill No.: 22" in printed bill, got:\n${txt}`);
    assert.doesNotMatch(txt, /Bill No\.: ORD-0490/, 'must not fall back to the internal order id');
  });
});
