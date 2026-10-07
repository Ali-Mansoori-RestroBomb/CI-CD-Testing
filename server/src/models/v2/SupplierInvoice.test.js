import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Bill, mod, StockLog, Ingredient, PO;
const RID = new mongoose.Types.ObjectId();
const SUP = new mongoose.Types.ObjectId();
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'supplierInvoiceModel' });
  mod = await import('./SupplierInvoice.js');
  Bill = mod.default;
  StockLog = (await import('./StockLog.js')).default;
  Ingredient = (await import('./Ingredient.js')).default;
  PO = (await import('./PurchaseOrder.js')).default;
  await Bill.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Bill.deleteMany({}); });

test('invoice number is normalised for duplicate checks', async () => {
  assert.equal(mod.normaliseInvoiceNumber(' inv-00 12/a '), 'INV0012A');
  assert.equal(mod.normaliseInvoiceNumber(null), '');
  const b = new Bill({ restaurantId: RID, invoiceNumber: 'hp/24-25/991' });
  await b.validate(); // pre('validate') runs on validate/save, not on construction
  assert.equal(b.invoiceNumberNorm, 'HP2425991');
});

test('only one POSTED bill per supplier + number; drafts, voids and blank numbers do not collide', async () => {
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'A-1', status: 'posted' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'A-1', status: 'draft' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'A-1', status: 'voided' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: '', status: 'posted' });
  await Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: '', status: 'posted' });
  await assert.rejects(Bill.create({ restaurantId: RID, supplierId: SUP, invoiceNumber: 'a 1', status: 'posted' }), /E11000/);
});

test('defaults and enums', async () => {
  const b = await Bill.create({ restaurantId: RID });
  assert.equal(b.status, 'draft');
  assert.equal(b.source, 'manual');
  assert.equal(b.stockPosted, true);
  assert.equal(b.editSeq, 0);
  assert.deepEqual(b.lines, []);
  await assert.rejects(Bill.create({ restaurantId: RID, lines: [{ hsnCode: '0401.10' }] }), /HSN code must be 4 to 8 digits/);
  await assert.rejects(Bill.create({ restaurantId: RID, status: 'nope' }), /status/);
  await assert.rejects(Bill.create({ restaurantId: RID, taxMode: 'nope' }), /taxMode/);
  await assert.rejects(Bill.create({ restaurantId: RID, lines: [{ gstRatePercent: 7 }] }), /GST rate/);
});

test('ledger, cost history and PO accept the new values', async () => {
  const ing = new mongoose.Types.ObjectId();
  for (const referenceType of ['supplier_invoice', 'supplier_invoice_void']) {
    assert.equal(new StockLog({ restaurantId: RID, ingredientId: ing, type: 'purchase', quantity: 1, referenceType }).validateSync(), undefined);
  }
  const i = new Ingredient({ restaurantId: RID, name: 'Milk', unit: 'litre', costHistory: [{ cost: 50, at: new Date(), source: 'invoice' }] });
  assert.equal(i.validateSync(), undefined);
  const po = new PO({ restaurantId: RID, poNumber: 'PO-1', receipts: [{ seq: 0, at: new Date(), lines: [{ lineId: ing, arrived: 2, damaged: 0, unitCost: 5 }] }] });
  assert.equal(po.validateSync(), undefined);
  assert.equal(po.receipts[0].invoiceId, null);
});
