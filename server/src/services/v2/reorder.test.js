import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Supplier, PO, reorder, ledger;
const RID = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-24T12:00:00Z');

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'reorderTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
  reorder = await import('./reorder.js');
  ledger = await import('./stockLedger.service.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Supplier.deleteMany({}), PO.deleteMany({})]);
});

describe('suggestQuantity (pure)', () => {
  it('(a) above par after lead time → nothing', () => {
    assert.equal(reorder.suggestQuantity({ stock: 10, par: 5, avgDaily: 1, leadTimeDays: 2, packSize: 1 }), null);
  });

  it('(b) below par after lead time → whole purchase units reaching par + one lead time', () => {
    // projected = 4 − 1×2 = 2 < 5. Target on arrival = 5 + 1×2 = 7. Need 7 − 2 = 5 → 3 packs of 2 = 6.
    assert.deepEqual(
      reorder.suggestQuantity({ stock: 4, par: 5, avgDaily: 1, leadTimeDays: 2, packSize: 2 }),
      { qty: 6, packs: 3, projected: 2 },
    );
  });

  it('(c) a 9.6 kg sack is never suggested as 7.3 kg', () => {
    const s = reorder.suggestQuantity({ stock: 1, par: 8, avgDaily: 0.15, leadTimeDays: 2, packSize: 9.6 });
    assert.equal(s.packs, 1);
    assert.equal(s.qty, 9.6);
  });

  it('(d) no par set → nothing, however low the stock', () => {
    assert.equal(reorder.suggestQuantity({ stock: -3, par: 0, avgDaily: 5, leadTimeDays: 1, packSize: 1 }), null);
  });

  it('(e) projected below zero is treated as empty on arrival, not as a debt to refill', () => {
    // stock 1, 3/day, lead 2 → projected −5 → 0 on arrival. Need par 4 + 6 = 10.
    assert.deepEqual(
      reorder.suggestQuantity({ stock: 1, par: 4, avgDaily: 3, leadTimeDays: 2, packSize: null }),
      { qty: 10, packs: null, projected: -5 },
    );
  });

  it('(f) no pack size → rounded up to 3 decimals', () => {
    assert.equal(reorder.suggestQuantity({ stock: 0, par: 1.2345, avgDaily: 0, leadTimeDays: 0, packSize: null }).qty, 1.235);
  });
});

describe('buildSuggestions', () => {
  const make = (f) => Ingredient.create({ restaurantId: RID, unit: 'kg', stock: 0, ...f });

  it('(a) groups by supplier and puts the no-supplier group last, unsendable', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand Dairy', phone: '9876543210', leadTimeDays: 1 });
    await make({ name: 'Milk', par: 10, supplierId: sup._id, cost: 60 });
    await make({ name: 'Curd', par: 4, supplierId: sup._id });
    await make({ name: 'Onion', par: 5 });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.deepEqual(groups.map((g) => [g.supplierName, g.sendable, g.lines.map((l) => l.name)]), [
      ['Anand Dairy', true, ['Curd', 'Milk']],
      [null, false, ['Onion']],
    ]);
    assert.equal(groups[0].lines[1].unitCost, 60);
  });

  it('(b) a supplier with neither phone nor email is still listed, sendable only by hand', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Market guy' });
    await make({ name: 'Coriander', par: 1, supplierId: sup._id });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups[0].supplierName, 'Market guy');
    assert.equal(groups[0].sendable, true, 'the share sheet always works; sendable only means a supplier exists');
    assert.equal(groups[0].phone, null);
  });

  it('(c) mixes and inactive ingredients are never suggested', async () => {
    await make({ name: 'Batter', kind: 'made', par: 5 });
    await make({ name: 'Old syrup', isActive: false, par: 5 });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups.length, 0);
  });

  it('(d) usage comes from the ledger: a fast mover above par today is still suggested', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'S', leadTimeDays: 3 });
    const ing = await make({ name: 'Paneer', par: 2, supplierId: sup._id });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 60 }], { type: 'purchase' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -54 }], { type: 'consumption', referenceType: 'order' });
    // stock 6, avg 54/30 = 1.8/day, lead 3 → projected 0.6 < par 2 → suggested
    const { groups } = await reorder.buildSuggestions(RID, { now: new Date() });
    assert.equal(groups[0].lines[0].name, 'Paneer');
    assert.ok(groups[0].lines[0].qty > 0);
  });

  it('(e) a supplier id that no longer exists behaves like no supplier', async () => {
    await make({ name: 'Ghee', par: 2, supplierId: new mongoose.Types.ObjectId() });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups[0].supplierId, null);
    assert.equal(groups[0].sendable, false);
  });
  const openPo = (ing, fields) => PO.create({
    restaurantId: RID, poNumber: `PO-${Math.random().toString(36).slice(2, 8)}`, status: 'draft',
    lines: [{ ingredientId: ing._id, name: ing.name, unit: 'kg', orderedQty: 0, ...fields.line }],
    ...fields.po,
  });

  it('(f) stock already on an open order counts: a draft covering the gap means no suggestion', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'S', leadTimeDays: 1 });
    const ing = await make({ name: 'Rice', par: 10, supplierId: sup._id });
    await openPo(ing, { line: { orderedQty: 12 } });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups.length, 0, 'the draft already covers par; suggesting it again makes a duplicate draft');
  });

  it('(g) partly covered: suggests only the rest; received, cancelled and other outlets do not count', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'S', leadTimeDays: 0 });
    const ing = await make({ name: 'Rice', par: 10, supplierId: sup._id });
    await openPo(ing, { po: { status: 'partial' }, line: { orderedQty: 6, receivedQty: 2 } }); // 4 still coming
    await openPo(ing, { po: { status: 'sent' }, line: { orderedQty: 3, receivedQty: 5 } }); // over-delivered: 0, never negative
    await openPo(ing, { po: { status: 'received' }, line: { orderedQty: 50 } });
    await openPo(ing, { po: { status: 'cancelled' }, line: { orderedQty: 50 } });
    await openPo(ing, { po: { restaurantId: new mongoose.Types.ObjectId() }, line: { orderedQty: 50 } });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    // stock 0 + 4 on order, no usage, lead 0 → need 10 − 4 = 6
    assert.equal(groups[0].lines[0].qty, 6);
    assert.equal(groups[0].lines[0].onOrder, 4);
    assert.equal(groups[0].lines[0].stock, 0, 'stock is still what is on the shelf');
  });
});
