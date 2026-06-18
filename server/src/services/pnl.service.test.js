// server/src/services/pnl.service.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('pnl.service — computePnlCosts', () => {
  let mongoServer, Expense, ExpenseCategory, PnlAdjustment, computePnlCosts;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    PnlAdjustment = (await import('../models/PnlAdjustment.js')).default;
    ({ computePnlCosts } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Expense.deleteMany({}), ExpenseCategory.deleteMany({}), PnlAdjustment.deleteMany({})]); });

  test('groups expenses by pnlGroup and folds adjustments', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const labourCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour' });
    const start = new Date('2026-04-01T00:00:00Z'); const end = new Date('2026-05-01T00:00:00Z');
    const base = { restaurantId: rid, type: 'expense', paymentMode: 'cash', occurredAt: new Date('2026-04-10T08:00:00Z'), approval: { status: 'approved' }, voided: { isVoided: false } };
    await Expense.create({ ...base, amount: 1000, category: cat._id });
    await Expense.create({ ...base, amount: 500, category: labourCat._id });
    await PnlAdjustment.create({ restaurantId: rid, occurredAt: new Date('2026-04-15T08:00:00Z'), label: 'Depreciation', amount: 200, pnlGroup: 'operating' });
    const r = await computePnlCosts(rid, start, end);
    assert.equal(r.cogs, 1000);
    assert.equal(r.labour, 500);
    assert.equal(r.operating, 200);
  });

  test('ignores voided, pending, and excluded-group expenses', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cogsCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const exclCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Bank Deposit', kind: 'withdrawal', pnlGroup: 'excluded' });
    const start = new Date('2026-04-01T00:00:00Z'); const end = new Date('2026-05-01T00:00:00Z');
    const when = new Date('2026-04-10T08:00:00Z');
    await Expense.create({ restaurantId: rid, type: 'expense', paymentMode: 'cash', amount: 100, category: cogsCat._id, occurredAt: when, approval: { status: 'approved' }, voided: { isVoided: true } });
    await Expense.create({ restaurantId: rid, type: 'expense', paymentMode: 'cash', amount: 100, category: cogsCat._id, occurredAt: when, approval: { status: 'pending' }, voided: { isVoided: false } });
    await Expense.create({ restaurantId: rid, type: 'withdrawal', paymentMode: 'cash', amount: 9999, category: exclCat._id, occurredAt: when, approval: { status: 'approved' }, voided: { isVoided: false } });
    const r = await computePnlCosts(rid, start, end);
    assert.equal(r.cogs, 0);
    assert.equal(r.operating, 0);
  });
});

describe('pnl.service — computePnlRevenue', () => {
  let mongoServer, Order, Restaurant, TableSession, computePnlRevenue;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* may not exist */ }
    ({ computePnlRevenue } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), TableSession.deleteMany({})]); });

  test('sums net-of-GST revenue for a counter order at 5% GST', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    // taxableValue 100 at gst 5% -> grandTotal 105; netSales should be 100.
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-1', status: 'served', orderType: 'counter',
      createdAt: new Date('2026-04-10T08:00:00Z'),
      items: [{ name: 'Tea', quantity: 1, price: 100 }],
      subtotal: 100, total: 105,
    });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(Math.round(r.netSales), 100);
    assert.equal(Math.round(r.byChannel.counter), 100);
  });

  test('aggregator order contributes gross total to aggregator channel', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-2', status: 'delivered', source: 'swiggy',
      orderType: 'delivery',
      createdAt: new Date('2026-04-11T08:00:00Z'),
      items: [{ name: 'Pizza', quantity: 1, price: 300 }], subtotal: 300, total: 300,
    });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(Math.round(r.byChannel.aggregator), 300);
  });

  test('excludes cancelled orders', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-3', status: 'cancelled', orderType: 'counter', createdAt: new Date('2026-04-12T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 50 }], subtotal: 50, total: 52.5 });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(r.netSales, 0);
  });
});

describe('pnl.service — computeRecipeCogs', () => {
  let mongoServer, StockLog, Ingredient, computeRecipeCogs;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    StockLog = (await import('../models/StockLog.js')).default;
    Ingredient = (await import('../models/Ingredient.js')).default;
    ({ computeRecipeCogs } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([StockLog.deleteMany({}), Ingredient.deleteMany({})]); });

  test('returns null when no consumption logs', async () => {
    const rid = new mongoose.Types.ObjectId();
    const r = await computeRecipeCogs(rid, new Date('2026-04-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'));
    assert.equal(r, null);
  });

  test('sums consumption qty x ingredient cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'kg', currentStock: 10, costPerUnit: 40 });
    await StockLog.create({ restaurantId: rid, ingredientId: ing._id, type: 'consumption', quantity: -2, createdAt: new Date('2026-04-10T08:00:00Z') });
    const r = await computeRecipeCogs(rid, new Date('2026-04-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'));
    assert.equal(r.theoretical, 80);
  });
});
