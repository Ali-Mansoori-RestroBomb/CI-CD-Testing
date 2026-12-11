import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, PO, poMod, Bill, Restaurant, Supplier, receive, purchasing, ledger, invoicePost;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'poTracking' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  poMod = await import('../../models/v2/PurchaseOrder.js');
  PO = poMod.default;
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  receive = await import('./purchaseReceive.controller.js');
  purchasing = await import('./purchasing.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
  invoicePost = await import('../../services/v2/invoicePost.js');
  await Promise.all([PO.init(), Bill.init()]);
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  receive.__setStockApplier(null);
  await Promise.all([Ingredient, StockLog, PO, Bill, Supplier].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', gstin: '27AAACR5055K1Z7', flags: { supplierBillsV2: true }, settings: { inventory: { purchaseGstInCost: true } } });
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const call = async (fn, { params = {}, body = {}, query = {} } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER), name: 'Owner', role: 'owner' } }, res, (e) => { throw e; });
  return res;
};

async function setup() {
  const sup = await Supplier.create({ restaurantId: RID, name: 'Anand Dairy', gstin: '27AAACZ1234A1Z5' });
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50, gstRatePercent: 5, gstRateSource: 'owner' });
  const po = await poMod.createWithNumber({ restaurantId: RID, supplierId: sup._id, status: 'sent', lines: [{ ingredientId: ing._id, name: 'Milk', unit: 'litre', orderedQty: 20, unitCost: 50 }] });
  return { sup, ing, po, lineId: String(po.lines[0]._id) };
}

describe('PO tracking', () => {
  it('each receive appends a receipt', async () => {
    const { po, lineId } = await setup();
    await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 8, damaged: 2 }] } });
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 1, lines: [{ lineId, arrived: 10, unitCost: 52 }] } });
    assert.deepEqual(r.body.receipts.map((x) => [x.seq, x.lines[0].arrived, x.lines[0].damaged, x.lines[0].unitCost]), [[0, 8, 2, 50], [1, 10, 0, 52]]);
    assert.equal(String(r.body.receipts[1].by), String(USER));
    // Receipt 0 keeps the price it was received at, even after receipt 1 repriced the line.
    const { invoiceStatusOf } = await import('../../services/v2/poTimeline.js');
    const reloaded = await PO.findById(po._id).lean();
    assert.equal(invoiceStatusOf(reloaded, [{ status: 'posted', totals: { taxable: 920 } }]), 'invoiced'); // 8×50 + 10×52
  });

  it('a stock failure removes the receipt it added', async () => {
    const { po, lineId } = await setup();
    receive.__setStockApplier(async () => { throw new Error('boom'); });
    await assert.rejects(call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 5 }] } }), /boom/);
    const after = await PO.findById(po._id).lean();
    assert.deepEqual(after.receipts, []);
  });

  it('attach a bill on receive: draft bill, linked both ways, stock moved exactly once even after posting', async () => {
    const { ing, po, lineId } = await setup();
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 20 }], bill: { invoiceNumber: 'AD-77', invoiceDate: '2026-10-02' } } });
    const billId = r.body.receipts[0].invoiceId;
    assert.ok(billId);
    const bill = await Bill.findById(billId).lean();
    assert.deepEqual([bill.source, bill.stockPosted, bill.status, bill.invoiceNumber, String(bill.poId), bill.receiptSeq, bill.taxMode],
      ['po_receive', false, 'draft', 'AD-77', String(po._id), 0, 'intra']);
    assert.deepEqual([bill.lines[0].billedQty, bill.lines[0].unitPrice, bill.lines[0].gstRatePercent, bill.lines[0].stockQty, bill.totals.grandTotal], [20, 50, 5, 20, 1050]);
    // The supplier really sells crates of 12 at 600 — a stock-unit PO bill must not overwrite that.
    const SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
    await SupplierItem.create({ restaurantId: RID, supplierId: bill.supplierId, ingredientId: ing._id, purchaseUnit: 'crate', packSize: 12, lastPrice: 600, gstRatePercent: 5 });
    await invoicePost.postInvoice({ restaurantId: String(RID), invoiceId: String(billId), userId: String(USER) });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 20);
    // F1: the receive already wrote the exact PO cost; a PO bill never rewrites it.
    assert.equal(after.cost, 50);
    assert.equal(after.costHistory.filter((h) => h.source === 'invoice').length, 0);
    const si = await SupplierItem.findOne({ ingredientId: ing._id }).lean();
    assert.deepEqual([si.purchaseUnit, si.packSize, si.lastPrice, si.lastPricePerStockUnit, String(si.lastInvoiceId)], ['crate', 12, 600, undefined, String(billId)]);
    const check = await ledger.verifyLedgerInvariant(RID);
    assert.equal(check.ok, true);
  });

  it('a gram item received in packs is billed in packs and posting keeps the exact PO cost', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Spice Co', gstin: '27AAACZ1234A1Z5' });
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Saffron', unit: 'g', cost: 0.034, gstRatePercent: 5, gstRateSource: 'owner' });
    const po = await poMod.createWithNumber({ restaurantId: RID, supplierId: sup._id, status: 'sent', lines: [{ ingredientId: ing._id, name: 'Saffron', unit: 'g', purchaseUnit: 'pack', packSize: 500, orderedQty: 1000, unitCost: 0.034 }] });
    const lineId = String(po.lines[0]._id);
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 1000 }], bill: { invoiceNumber: 'SC-1' } } });
    const billId = r.body.receipts[0].invoiceId;
    const bill = await Bill.findById(billId).lean();
    const l = bill.lines[0];
    assert.deepEqual([l.billedQty, l.billedUnit, l.packSize, l.unitPrice, l.stockQty], [2, 'pack', 500, 17, 1000]);
    await invoicePost.postInvoice({ restaurantId: String(RID), invoiceId: String(billId), userId: String(USER) });
    const after = await Ingredient.findById(ing._id).lean();
    assert.deepEqual([after.stock, after.cost], [1000, 0.034]);
    const SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
    const si = await SupplierItem.findOne({ ingredientId: ing._id }).lean();
    assert.equal(si?.lastPricePerStockUnit, undefined);
    const { invoiceStatusOf } = await import('../../services/v2/poTimeline.js');
    const posted = await Bill.findById(billId).lean();
    assert.equal(invoiceStatusOf(await PO.findById(po._id).lean(), [posted]), 'invoiced');
    assert.equal((await ledger.verifyLedgerInvariant(RID)).ok, true);
  });

  it('a pack size that does not divide the delivery cleanly keeps the stock-unit line', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Spice Co', gstin: '27AAACZ1234A1Z5' });
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Saffron', unit: 'g', cost: 0.5, gstRatePercent: 5, gstRateSource: 'owner' });
    const po = await poMod.createWithNumber({ restaurantId: RID, supplierId: sup._id, status: 'sent', lines: [{ ingredientId: ing._id, name: 'Saffron', unit: 'g', purchaseUnit: 'pack', packSize: 3, orderedQty: 10, unitCost: 0.5 }] });
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId: String(po.lines[0]._id), arrived: 10 }], bill: { invoiceNumber: 'SC-2' } } });
    const l = (await Bill.findById(r.body.receipts[0].invoiceId).lean()).lines[0];
    assert.deepEqual([l.billedQty, l.billedUnit, l.packSize, l.unitPrice, l.stockQty], [10, 'g', 1, 0.5, 10]);
  });

  it('attach a bill is refused when bills are off, before anything moves', async () => {
    const { ing, po, lineId } = await setup();
    await Restaurant.collection.updateOne({ _id: RID }, { $set: { 'flags.supplierBillsV2': false } });
    const r = await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 5 }], bill: { invoiceNumber: 'X' } } });
    assert.deepEqual([r.statusCode, r.body.error], [403, 'Supplier bills are not switched on for this outlet']);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 0);
  });

  it('timeline and supplier filter', async () => {
    const { sup, po, lineId } = await setup();
    await call(receive.receiveOrder, { params: { poId: String(po._id) }, body: { receiveSeq: 0, lines: [{ lineId, arrived: 20 }], bill: { invoiceNumber: 'AD-77' } } });
    const t = await call(purchasing.getTimeline, { params: { poId: String(po._id) } });
    assert.deepEqual(t.body.events.map((e) => e.kind), ['created', 'received', 'bill']);
    assert.equal(t.body.invoiceStatus, 'none'); // the bill is still a draft
    assert.equal(t.body.bills.length, 1);
    const other = await poMod.createWithNumber({ restaurantId: RID, status: 'draft', lines: [] });
    const filtered = await call(purchasing.listOrders, { query: { supplierId: String(sup._id) } });
    assert.deepEqual(filtered.body.orders.map((o) => String(o._id)), [String(po._id)]);
    assert.ok(other);
    const bad = await call(purchasing.listOrders, { query: { supplierId: 'x' } });
    assert.equal(bad.statusCode, 400);
    const missing = await call(purchasing.getTimeline, { params: { poId: String(new mongoose.Types.ObjectId()) } });
    assert.equal(missing.statusCode, 404);
  });
});
