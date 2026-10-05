import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, StockLog, Bill, Supplier, PO;
const RID = new mongoose.Types.ObjectId();
const ING = new mongoose.Types.ObjectId();
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockHistory' });
  ctrl = await import('./stock.controller.js');
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([StockLog, Bill, Supplier, PO].map((m) => m.deleteMany({}))); });

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const history = async (query = {}, ingredientId = ING) => {
  const res = mockRes();
  await ctrl.ingredientHistory({ params: { restaurantId: String(RID), ingredientId: String(ingredientId) }, query, user: { restaurantId: String(RID) } }, res, (e) => { throw e; });
  return res;
};
const log = (fields) => StockLog.collection.insertOne({ restaurantId: RID, ingredientId: ING, unit: 'litre', ...fields });

test('purchase rows name the bill and supplier, with the file', async () => {
  const sup = await Supplier.create({ restaurantId: RID, name: 'Hyperpure' });
  const bill = await Bill.create({ restaurantId: RID, supplierId: sup._id, invoiceNumber: 'INV-123', status: 'posted', files: [{ url: 'https://cdn/x.jpg', key: 'k', contentType: 'image/jpeg' }] });
  const noNumber = await Bill.create({ restaurantId: RID, status: 'voided' });
  const po = await PO.create({ restaurantId: RID, poNumber: 'PO-0007' });
  const poBill = await Bill.create({ restaurantId: RID, poId: po._id, invoiceNumber: 'AD-77', status: 'draft', stockPosted: false, files: [{ url: 'https://cdn/po.jpg', key: 'k2', contentType: 'image/jpeg' }] });
  const t = (m) => new Date(Date.UTC(2026, 9, 1, 10, m));
  await log({ type: 'purchase', quantity: 24, unitCost: 52.5, referenceType: 'supplier_invoice', referenceId: bill._id, createdAt: t(1) });
  await log({ type: 'purchase', quantity: 5, referenceType: 'purchase_order', referenceId: po._id, createdAt: t(2) });
  await log({ type: 'purchase', quantity: -3, referenceType: 'supplier_invoice_void', referenceId: noNumber._id, createdAt: t(3) });
  await log({ type: 'consumption', quantity: -1, referenceType: 'order', createdAt: t(4) });
  await log({ type: 'adjustment', quantity: 2, referenceType: 'manual', createdAt: t(5) });
  const { body } = await history();
  assert.deepEqual(body.rows.map((r) => r.source?.label ?? null), [
    'Added by hand', null, 'Voided bill (no number)', 'PO PO-0007 · Bill AD-77', 'Bill INV-123 · Hyperpure',
  ]);
  const billRow = body.rows.at(-1);
  assert.deepEqual([billRow.source.kind, billRow.source.billId, billRow.source.fileUrl, billRow.unitCost], ['bill', String(bill._id), 'https://cdn/x.jpg', 52.5]);
  assert.deepEqual([body.rows[3].source.poId, body.rows[3].source.billId, body.rows[3].source.fileUrl], [String(po._id), String(poBill._id), 'https://cdn/po.jpg']);
  assert.equal(body.nextCursor, null);
});

test('type and date filters; cursor paging never repeats or skips a row', async () => {
  const base = Date.UTC(2026, 9, 1);
  for (let i = 0; i < 7; i += 1) {
    // Two rows share a timestamp to prove the cursor breaks ties by _id.
    await log({ type: i % 2 ? 'waste' : 'purchase', quantity: i + 1, referenceType: 'manual', createdAt: new Date(base + Math.floor(i / 2) * 86400000) });
  }
  const purchases = await history({ type: 'purchase' });
  assert.ok(purchases.body.rows.every((r) => r.type === 'purchase'));
  // Rows sit at 00:00 UTC = 05:30 IST, so the IST calendar day equals the UTC one here.
  const dated = await history({ from: '2026-10-02', to: '2026-10-02' });
  assert.deepEqual(dated.body.rows.map((r) => r.quantity).sort(), [3, 4]);
  // A row at 20:00 UTC on 1 Oct is 01:30 IST on 2 Oct — it belongs to the 2nd.
  await log({ type: 'purchase', quantity: 99, referenceType: 'manual', createdAt: new Date(Date.UTC(2026, 9, 1, 20)) });
  const ist = await history({ from: '2026-10-02', to: '2026-10-02' });
  assert.ok(ist.body.rows.some((r) => r.quantity === 99));
  const seen = [];
  let cursor;
  do {
    const page = await history({ limit: '2', ...(cursor ? { before: cursor } : {}) });
    seen.push(...page.body.rows.map((r) => r.quantity));
    cursor = page.body.nextCursor;
  } while (cursor);
  assert.deepEqual(seen.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 99]);
});

test('bad inputs are 400s, not 500s', async () => {
  assert.equal((await history({}, 'nope')).statusCode, 400);
  assert.equal((await history({ type: 'teleport' })).statusCode, 400);
  assert.equal((await history({ before: 'garbage' })).statusCode, 400);
  assert.equal((await history({ from: 'yesterday' })).statusCode, 400);
});
