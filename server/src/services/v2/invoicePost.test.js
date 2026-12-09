import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Bill, SupplierItem, Restaurant, svc, ledger;
const RID = new mongoose.Types.ObjectId();
const SUP = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'invoicePost' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  svc = await import('./invoicePost.js');
  ledger = await import('./stockLedger.service.js');
  await Promise.all([Bill.init(), SupplierItem.init()]);
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  svc.__setStockApplier(null);
  svc.__setPreClaimHook(null);
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Bill.deleteMany({}), SupplierItem.deleteMany({}), Restaurant.collection.deleteMany({})]);
  await mongoose.connection.collection('suppliers').deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', settings: { inventory: { purchaseGstInCost: true } } });
  await mongoose.connection.collection('suppliers').insertOne({ _id: SUP, restaurantId: RID, name: 'Anand Dairy' });
});

async function invariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, JSON.stringify(r.mismatches));
}

async function setup(overrides = {}) {
  const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
  const bill = await Bill.create({
    restaurantId: RID, supplierId: SUP, invoiceNumber: 'HP-1', invoiceDate: new Date('2026-10-01'), status: 'review', taxMode: 'intra',
    lines: [
      { ingredientId: milk._id, description: 'Amul Taaza 1L x 12', billedQty: 2, billedUnit: 'crate', packSize: 12, stockQty: 24, unitPrice: 600, mrp: 720,
        taxableValue: 1200, gstRatePercent: 5, cgst: 30, sgst: 30, lineTotal: 1260, match: { status: 'matched', by: 'alias' } },
      { description: 'Delivery fee', billedQty: 1, unitPrice: 30, taxableValue: 30, gstRatePercent: 18, cgst: 2.7, sgst: 2.7, lineTotal: 35.4, match: { status: 'ignored' } },
    ],
    ...overrides,
  });
  return { milk, bill };
}

const post = (bill) => svc.postInvoice({ restaurantId: String(RID), invoiceId: String(bill._id), userId: String(USER) });

describe('postInvoice', () => {
  it('moves stock once at landed cost, updates cost, remembers the item, links the ledger to the bill', async () => {
    const { milk, bill } = await setup();
    const { bill: posted } = await post(bill);
    assert.equal(posted.status, 'posted');
    assert.equal(posted.gstInCost, true);
    const ing = await Ingredient.findById(milk._id).lean();
    assert.equal(ing.stock, 24);
    assert.equal(ing.cost, 52.5);                       // (1200 + 60) / 24
    assert.equal(ing.costHistory.at(-1).source, 'invoice');
    assert.equal(ing.gstRatePercent, 5);                 // was null → takes the bill's rate
    assert.equal(ing.gstRateSource, 'invoice');
    const logs = await StockLog.find({ ingredientId: milk._id }).lean();
    assert.equal(logs.length, 1);
    assert.deepEqual([logs[0].referenceType, String(logs[0].referenceId), logs[0].unitCost], ['supplier_invoice', String(bill._id), 52.5]);
    assert.equal(logs[0].note, 'Bill HP-1 from Anand Dairy');
    const si = await SupplierItem.findOne({ supplierId: SUP, ingredientId: milk._id }).lean();
    assert.deepEqual([si.lastPrice, si.packSize, si.mrp, si.gstRatePercent, si.lastPricePerStockUnit, si.purchaseUnit], [600, 12, 720, 5, 50, 'crate']);
    assert.ok(si.aliases.includes('amul taaza 1l x 12'));
    assert.equal(String(si.lastInvoiceId), String(bill._id));
    await invariant();
  });

  it('a memory failure warns without claiming stock moved when the bill moves no stock (M3)', async () => {
    const orig = SupplierItem.updateOne;
    SupplierItem.updateOne = async () => { throw new Error('memory down'); };
    try {
      const { bill } = await setup({ source: 'po_receive', stockPosted: false });
      const r = await post(bill);
      assert.deepEqual(r.warnings, ['Prices could not be updated for 1 item(s). Edit those items to fix their cost.']);
      const b2 = await setup({ invoiceNumber: 'HP-2' });
      const r2 = await post(b2.bill);
      assert.deepEqual(r2.warnings, ['Stock was added, but prices could not be updated for 1 item(s). Edit those items to fix their cost.']);
    } finally { SupplierItem.updateOne = orig; }
    await invariant();
  });

  it('GST stays out of cost when the outlet claims input credit', async () => {
    await Restaurant.collection.updateOne({ _id: RID }, { $set: { 'settings.inventory.purchaseGstInCost': false } });
    const { milk, bill } = await setup();
    await post(bill);
    assert.equal((await Ingredient.findById(milk._id).lean()).cost, 50);
    await invariant();
  });

  it('never overwrites an owner-set GST rate', async () => {
    const { milk, bill } = await setup();
    await Ingredient.updateOne({ _id: milk._id }, { $set: { gstRatePercent: 0, gstRateSource: 'owner' } });
    await post(bill);
    const ing = await Ingredient.findById(milk._id).lean();
    assert.deepEqual([ing.gstRatePercent, ing.gstRateSource], [0, 'owner']);
    await invariant();
  });

  it('two posts at once move stock once', async () => {
    const { milk, bill } = await setup();
    const results = await Promise.allSettled([post(bill), post(bill)]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 24);
    await invariant();
  });

  it('refuses a duplicate printed number from the same supplier', async () => {
    const { bill } = await setup();
    await post(bill);
    const { bill: again } = await setup({ invoiceNumber: 'hp 1' });
    await assert.rejects(post(again), (e) => e.status === 409 && e.message === 'Bill hp 1 from this supplier is already posted' && e.existingId === String(bill._id));
    await invariant();
  });

  it('validation: supplier, matched lines, positive quantities', async () => {
    const { bill } = await setup({ supplierId: null });
    await assert.rejects(post(bill), (e) => e.status === 400 && e.message === 'Pick the supplier for this bill');
    const b2 = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', lines: [{ description: 'x', billedQty: 1, stockQty: 1, match: { status: 'unmatched' } }] });
    await assert.rejects(post(b2), (e) => e.status === 400 && e.message === 'Line 1: pick an ingredient or ignore the line');
    const milk = await Ingredient.findOne({ name: 'Milk' });
    const b3 = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', lines: [{ ingredientId: milk._id, billedQty: 0, stockQty: 0 }] });
    await assert.rejects(post(b3), (e) => e.status === 400 && e.message === 'Line 1: quantity must be above 0');
    const b4 = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', lines: [] });
    await assert.rejects(post(b4), (e) => e.status === 400 && /no lines/.test(e.message));
  });

  it('an edit that lands between validation and the claim stops the post', async () => {
    const { milk, bill } = await setup();
    svc.__setPreClaimHook(async () => { await Bill.updateOne({ _id: bill._id }, { $inc: { editSeq: 1 }, $set: { 'lines.0.stockQty': 999 } }); });
    await assert.rejects(post(bill), (e) => e.status === 409 && e.message === 'This bill changed — reopen it');
    assert.equal((await Bill.findById(bill._id).lean()).status, 'review');
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 0);
  });

  it('every line description is learned, and each ingredient gets its own cost', async () => {
    const { milk } = await setup();
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 30 });
    const b = await Bill.create({ restaurantId: RID, supplierId: SUP, status: 'review', taxMode: 'intra', lines: [
      { ingredientId: milk._id, description: 'Milk 1L pouch', billedQty: 1, packSize: 1, stockQty: 1, unitPrice: 50, taxableValue: 50, gstRatePercent: 0, lineTotal: 50 },
      { ingredientId: milk._id, description: 'Milk 500ml pouch', billedQty: 2, packSize: 0.5, stockQty: 1, unitPrice: 26, taxableValue: 52, gstRatePercent: 0, lineTotal: 52 },
      { ingredientId: onion._id, description: 'Onion', billedQty: 5, packSize: 1, stockQty: 5, unitPrice: 32, taxableValue: 160, gstRatePercent: 0, lineTotal: 160 },
    ] });
    await post(b);
    const si = await SupplierItem.findOne({ ingredientId: milk._id }).lean();
    assert.ok(si.aliases.includes('milk 1l pouch') && si.aliases.includes('milk 500ml pouch'));
    assert.equal((await Ingredient.findById(onion._id).lean()).cost, 32);
    await invariant();
  });

  it('a stock failure puts the bill back the way it was', async () => {
    const { milk, bill } = await setup();
    svc.__setStockApplier(async () => { throw new Error('ledger down'); });
    await assert.rejects(post(bill), /ledger down/);
    const after = await Bill.findById(bill._id).lean();
    assert.deepEqual([after.status, after.postedAt], ['review', null]);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 0);
  });

  it('stockPosted:false (PO receive bill) updates memory but neither cost nor stock (F1: the receive wrote the exact cost)', async () => {
    const { milk, bill } = await setup({ stockPosted: false, source: 'po_receive' });
    await post(bill);
    const ing = await Ingredient.findById(milk._id).lean();
    assert.deepEqual([ing.stock, ing.cost, ing.costHistory.length], [0, 50, 0]);
    assert.equal(await StockLog.countDocuments({}), 0);
    const si = await SupplierItem.findOne({ supplierId: SUP, ingredientId: milk._id }).lean();
    assert.deepEqual([si.lastPricePerStockUnit, si.mrp, si.gstRatePercent, String(si.lastInvoiceId)], [undefined, 720, 5, String(bill._id)]);
  });

  it('a cross-tenant id is not found', async () => {
    const { bill } = await setup();
    await assert.rejects(svc.postInvoice({ restaurantId: String(new mongoose.Types.ObjectId()), invoiceId: String(bill._id), userId: String(USER) }), (e) => e.status === 404);
  });
});

describe('voidInvoice', () => {
  const doVoid = (bill, extra = {}) => svc.voidInvoice({ restaurantId: String(RID), invoiceId: String(bill._id), userId: String(USER), role: 'owner', reason: 'Wrong supplier', ...extra });

  it('reverses the stock with void rows and keeps the bill', async () => {
    const { milk, bill } = await setup();
    await post(bill);
    const { bill: voided } = await doVoid(bill);
    assert.deepEqual([voided.status, voided.voidReason], ['voided', 'Wrong supplier']);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 0);
    const rows = await StockLog.find({ referenceType: 'supplier_invoice_void' }).lean();
    assert.deepEqual(rows.map((r) => [r.type, r.quantity]), [['purchase', -24]]);
    await invariant();
    // A voided number can be posted again.
    const { bill: redo } = await setup();
    await post(redo);
    await invariant();
  });

  it('owner/manager only, reason required, posted only', async () => {
    const { bill } = await setup();
    await assert.rejects(doVoid(bill), (e) => e.status === 409);
    await post(bill);
    await assert.rejects(doVoid(bill, { role: 'cashier' }), (e) => e.status === 403 && e.message === 'Only an owner or manager can void a bill');
    await assert.rejects(doVoid(bill, { reason: '  ' }), (e) => e.status === 400 && e.message === 'Give a reason to void this bill');
    await doVoid(bill, { role: 'manager' });
    await assert.rejects(doVoid(bill), (e) => e.status === 409);
    await invariant();
  });
});
