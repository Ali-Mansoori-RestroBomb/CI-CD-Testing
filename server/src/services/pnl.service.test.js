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

describe('pnl.service — buildPnlPeriod', () => {
  let mongoServer, Order, Restaurant, Expense, ExpenseCategory, buildPnlPeriod;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* ok */ }
    ({ buildPnlPeriod } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), Expense.deleteMany({}), ExpenseCategory.deleteMany({})]); });

  test('computes gross/net profit and ratios', async () => {
    const r = await Restaurant.create({ name: 'T', owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'x' }, settings: { timezone: 'Asia/Kolkata', gstRatePercent: 5 } });
    const rid = r._id;
    await Order.create({ restaurantId: rid, orderNumber: 'O1', status: 'served', orderType: 'counter', createdAt: new Date('2026-04-10T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 1000 }], subtotal: 1000, total: 1050 });
    const cogsCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const labourCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour' });
    const base = { restaurantId: rid, type: 'expense', paymentMode: 'cash', occurredAt: new Date('2026-04-11T08:00:00Z'), approval: { status: 'approved' }, voided: { isVoided: false } };
    await Expense.create({ ...base, amount: 300, category: cogsCat._id });
    await Expense.create({ ...base, amount: 200, category: labourCat._id });
    const p = await buildPnlPeriod(rid, '2026-04-01', '2026-04-30');
    assert.equal(Math.round(p.netSales), 1000);
    assert.equal(Math.round(p.cogs), 300);
    assert.equal(Math.round(p.grossProfit), 700);
    assert.equal(Math.round(p.labour), 200);
    assert.equal(Math.round(p.primeCost), 500);
    assert.equal(Math.round(p.netProfit), 500);
    assert.equal(p.ratios.foodCostPct, 30);
    assert.equal(p.ratios.primeCostPct, 50);
  });

  test('ratios are null for a zero-sales period', async () => {
    const r = await Restaurant.create({ name: 'T2', owner: { name: 'O2', email: `o2${Date.now()}@x.com`, phone: '1111111111', passwordHash: 'y' }, settings: { timezone: 'Asia/Kolkata', gstRatePercent: 5 } });
    const p = await buildPnlPeriod(r._id, '2026-04-01', '2026-04-30');
    assert.equal(p.netSales, 0);
    assert.equal(p.ratios.foodCostPct, null);
  });
});

describe('pnl.service — buildPnlReport compare', () => {
  let mongoServer, Order, Restaurant, buildPnlReport;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* ok */ }
    ({ buildPnlReport } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]); });

  test('previous period is the equal-length window before from', async () => {
    const r = await Restaurant.create({ name: 'T', owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'x' }, settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 } });
    const rid = r._id;
    // current April: 1000 ; previous March: 600
    await Order.create({ restaurantId: rid, orderNumber: 'A', status: 'served', orderType: 'counter', createdAt: new Date('2026-04-10T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 1000 }], subtotal: 1000, total: 1000 });
    await Order.create({ restaurantId: rid, orderNumber: 'B', status: 'served', orderType: 'counter', createdAt: new Date('2026-03-10T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 600 }], subtotal: 600, total: 600 });
    const rep = await buildPnlReport(rid, '2026-04-01', '2026-04-30', { compare: true });
    assert.equal(Math.round(rep.current.netSales), 1000);
    assert.equal(Math.round(rep.previous.netSales), 600);
    assert.equal(Math.round(rep.deltas.netSales), 400);
  });

  test('no compare → previous and deltas are null', async () => {
    const r = await Restaurant.create({ name: 'T2', owner: { name: 'O2', email: `o2${Date.now()}@x.com`, phone: '1111111111', passwordHash: 'y' }, settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 } });
    const rep = await buildPnlReport(r._id, '2026-04-01', '2026-04-30', { compare: false });
    assert.equal(rep.previous, null);
    assert.equal(rep.deltas, null);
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

describe('pnl.service — computeRecipeCogs (v2 ledger, D2/D5)', () => {
  let mongoServer, Restaurant, IngredientV2, RecipeV2, StockLogV2, LegacyStockLog,
    applyStockChange, verifyLedgerInvariant, __clearFlagCache, computeRecipeCogs;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
    StockLogV2 = (await import('../models/v2/StockLog.js')).default;
    LegacyStockLog = (await import('../models/StockLog.js')).default;
    ({ applyStockChange, verifyLedgerInvariant } = await import('./v2/stockLedger.service.js'));
    ({ __clearFlagCache } = await import('./v2/inventoryFlag.js'));
    ({ computeRecipeCogs } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), IngredientV2.deleteMany({}), RecipeV2.deleteMany({}),
      StockLogV2.deleteMany({}), LegacyStockLog.deleteMany({}),
    ]);
    __clearFlagCache();
  });

  function ownerFixture() {
    return { name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`, phone: '9999999999', passwordHash: 'x' };
  }
  async function v2Restaurant() {
    return Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
  }
  // applyStockChange stamps createdAt via schema timestamps — a fixed window
  // wide enough to bracket "now" regardless of when the test runs.
  function window() {
    return { start: new Date(Date.now() - 5 * 60 * 1000), end: new Date(Date.now() + 5 * 60 * 1000) };
  }

  test('(a) order consumption of two ingredients, valued at their stamped price with yield', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40, yieldPercent: 100 });
    const onion = await IngredientV2.create({ restaurantId: rid, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2, unitCost: 40 }], { type: 'consumption', referenceType: 'order' });
    await applyStockChange(rid, [{ ingredientId: onion._id, delta: -1, unitCost: 34 }], { type: 'consumption', referenceType: 'order' });

    const { start, end } = window();
    const r = await computeRecipeCogs(rid, start, end);
    // 2×40 + 1×(34×100/85) = 80 + 40 = 120 (hand-checked).
    assert.equal(r.theoretical, 120);
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(b) an order_cancel give-back nets Sold down; a reconcile consumption adds to it', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40, yieldPercent: 100 });
    const { start, end } = window();

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2, unitCost: 40 }], { type: 'consumption', referenceType: 'order' });
    let r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 80);

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: 1, unitCost: 40 }], { type: 'adjustment', referenceType: 'order_cancel' });
    r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 40, 'give-back of 1kg at 40 drops theoretical by 40');

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -0.5, unitCost: 40 }], { type: 'consumption', referenceType: 'reconcile' });
    r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 60, 'reconcile of -0.5kg at 40 adds 20');
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(c) prep inputs, waste, stock-take adjustments and purchases are not COGS', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40, yieldPercent: 100 });
    const { start, end } = window();

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2, unitCost: 40 }], { type: 'consumption', referenceType: 'preparation' });
    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -1, unitCost: 40 }], { type: 'waste', referenceType: 'waste_log', reason: 'spoilage' });
    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -1, unitCost: 40 }], { type: 'adjustment', referenceType: 'stock_take' });
    await applyStockChange(rid, [{ ingredientId: rice._id, delta: 5, unitCost: 40 }], { type: 'purchase', referenceType: 'purchase_order' });

    const r = await computeRecipeCogs(rid, start, end);
    assert.equal(r, null);
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(d) a migrated row with no stamped price is valued at the cost book\'s usable cost', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 45, yieldPercent: 100 });
    const { start, end } = window();

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2 }], { type: 'consumption', referenceType: 'migration' });
    const row = await StockLogV2.findOne({ ingredientId: rice._id, referenceType: 'migration' });
    await StockLogV2.collection.updateOne({ _id: row._id }, { $unset: { unitCost: '' } });

    const r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 90); // 2kg × cost-book usable cost (45)
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(M1) a migrated row with no stamp is valued at the cost on the period end, not today', async () => {
    const restaurant = await v2Restaurant(); const rid = restaurant._id;
    const { start, end } = window();
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 45, yieldPercent: 100,
      costHistory: [{ cost: 45, at: new Date(start.getTime() - 86_400_000), source: 'edit' }] });
    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2 }], { type: 'consumption', referenceType: 'migration' });
    const row = await StockLogV2.findOne({ ingredientId: rice._id, referenceType: 'migration' });
    await StockLogV2.collection.updateOne({ _id: row._id }, { $unset: { unitCost: '' } });
    // price edit AFTER the period ends
    await IngredientV2.updateOne({ _id: rice._id }, { $set: { cost: 60 },
      $push: { costHistory: { cost: 60, at: new Date(end.getTime() + 60_000), source: 'edit' } } });
    const r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 90); // 2 × 45, not 2 × 60
  });

  test('(M1b) an unstamped row is yield-adjusted after costsAt', async () => {
    const restaurant = await v2Restaurant(); const rid = restaurant._id;
    const { start, end } = window();
    const onion = await IngredientV2.create({ restaurantId: rid, name: 'Onion', unit: 'kg', cost: 30, yieldPercent: 75 });
    await applyStockChange(rid, [{ ingredientId: onion._id, delta: -3 }], { type: 'consumption', referenceType: 'order' });
    await StockLogV2.collection.updateMany({ ingredientId: onion._id }, { $unset: { unitCost: '' } });
    const r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 120); // 3 × 30 / 0.75
  });

  test('(e) a mix stamped unitCost 0 is valued from its production recipe', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const tomato = await IngredientV2.create({ restaurantId: rid, name: 'Tomato', unit: 'kg', cost: 20, yieldPercent: 100 });
    const mix = await IngredientV2.create({ restaurantId: rid, name: 'Tomato Puree', unit: 'kg', kind: 'made', cost: 0, yieldPercent: 100 });
    await RecipeV2.create({
      restaurantId: rid, scope: 'production', match: String(mix._id),
      lines: [{ ingredientId: tomato._id, qty: 1, unit: 'kg' }], yield: 2,
    });
    const { start, end } = window();

    // 1kg tomato @ 20 ÷ yield 2 = 10/kg usable mix cost.
    await applyStockChange(rid, [{ ingredientId: mix._id, delta: -3, unitCost: 0 }], { type: 'consumption', referenceType: 'order' });

    const r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 30); // 3kg × 10
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  test('(f) a v2 outlet with no qualifying rows returns null; legacy StockLog rows are ignored', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const legacyIngredientId = new mongoose.Types.ObjectId();
    await LegacyStockLog.create({ restaurantId: rid, ingredientId: legacyIngredientId, type: 'consumption', quantity: -2, createdAt: new Date() });

    const { start, end } = window();
    const r = await computeRecipeCogs(rid, start, end);
    assert.equal(r, null);
  });

  // (g) a legacy outlet still uses the legacy path — covered by the two
  // existing tests in the "pnl.service — computeRecipeCogs" describe above,
  // which are left untouched and keep passing.

  // Fix round 1, I1(5): a migrated cancel give-back carries top-level
  // referenceType: 'migration' (migrateLedger's idempotency key) and the
  // legacy row's real referenceType on legacyReferenceType. V2_COGS_MATCH
  // must still net it against the sale it reverses.
  test('(h) a migrated cancel give-back (legacyReferenceType order_cancel) nets theoretical COGS down', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40, yieldPercent: 100 });
    const { start, end } = window();

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2, unitCost: 40 }], { type: 'consumption', referenceType: 'order' });
    let r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 80);

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: 1, unitCost: 40 }], { type: 'adjustment', referenceType: 'migration' });
    const row = await StockLogV2.findOne({ ingredientId: rice._id, referenceType: 'migration' });
    await StockLogV2.collection.updateOne({ _id: row._id }, { $set: { legacyReferenceType: 'order_cancel' } });

    r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 40, 'the migrated cancel give-back of 1kg at 40 nets theoretical down by 40');
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });

  // Fix round 2, controller ruling: a migrated prep input carries top-level
  // referenceType: 'migration' too (same as a migrated sale), so without
  // excluding legacyReferenceType: 'preparation' it double-counts — once here,
  // and again when the mix it made is consumed by an order.
  test('(i) a migrated consumption row tagged legacyReferenceType preparation adds nothing; one without it still counts', async () => {
    const restaurant = await v2Restaurant();
    const rid = restaurant._id;
    const rice = await IngredientV2.create({ restaurantId: rid, name: 'Rice', unit: 'kg', cost: 40, yieldPercent: 100 });
    const { start, end } = window();

    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -2, unitCost: 40 }], { type: 'consumption', referenceType: 'migration' });
    const prepRow = await StockLogV2.findOne({ ingredientId: rice._id, referenceType: 'migration' });
    await StockLogV2.collection.updateOne({ _id: prepRow._id }, { $set: { legacyReferenceType: 'preparation' } });

    let r = await computeRecipeCogs(rid, start, end);
    assert.equal(r, null, 'the migrated prep input alone contributes nothing to COGS');

    // An untagged migrated consumption row (no legacyReferenceType at all —
    // never backfilled, or a legacy sale) is unaffected and still counts.
    await applyStockChange(rid, [{ ingredientId: rice._id, delta: -3, unitCost: 40 }], { type: 'consumption', referenceType: 'migration' });

    r = await computeRecipeCogs(rid, start, end);
    assert.equal(r.theoretical, 120, 'the untagged migrated row (3kg @ 40) still counts; the prep row stays excluded');
    assert.equal((await verifyLedgerInvariant(rid)).ok, true);
  });
});
