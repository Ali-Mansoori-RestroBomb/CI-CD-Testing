import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, svc, ctrl, Bill, Supplier, Ingredient, SupplierItem, Restaurant, billDeps;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'billExtraction' });
  svc = await import('./billExtraction.service.js');
  ctrl = await import('../../controllers/v2/bills.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  ({ billDeps } = await import('./billDeps.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); delete process.env.INVOICE_EXTRACTION_ENABLED; });
beforeEach(async () => {
  process.env.INVOICE_EXTRACTION_ENABLED = 'true';
  await Promise.all([Bill, Supplier, Ingredient, SupplierItem].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', gstin: '27AAACR5055K1Z7', plan: { tier: 'growth' }, flags: { supplierBillsV2: true } });
  billDeps.fetchBytes = async () => Buffer.from('img');
  billDeps.checkBudget = async () => true;
  billDeps.extract = async () => ({ ok: true, model: 'claude-opus-5-5', usage: { inputTokens: 10, outputTokens: 5 }, bill: {
    vendor: 'hyperpure', supplierName: 'Hyperpure', supplierGstin: '27AAACZ1234A1Z5', buyerGstin: null, invoiceNumber: 'HP-1', invoiceDate: '2026-10-01', legible: true,
    lines: [{ description: 'Onion 5 kg', hsn: null, qty: 2, unit: 'bag', mrp: null, rate: 150, discount: null, taxable: 300, gstRate: 0, cgst: null, sgst: null, igst: null, cess: null, total: 300, kind: 'goods' }],
    totals: { taxable: 300, cgst: null, sgst: null, igst: null, cess: null, roundOff: null, grandTotal: 300 }, notes: [],
  } });
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const start = async (billId) => {
  const res = mockRes();
  await ctrl.startBillExtraction({ params: { restaurantId: String(RID), billId: String(billId) }, body: {}, query: {}, user: { restaurantId: String(RID), id: 'u1', role: 'owner' } }, res, (e) => { throw e; });
  return res;
};
const until = async (id, pred) => {
  for (let i = 0; i < 100; i += 1) { const b = await Bill.findById(id).lean(); if (pred(b)) return b; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error('timed out');
};
const uploadBill = (over = {}) => Bill.create({ restaurantId: RID, source: 'upload', files: [{ url: 'https://cdn/x.jpg', key: 'k', contentType: 'image/jpeg' }], ...over });

describe('bill extraction', () => {
  it('reads the bill into review: supplier by GSTIN, line matched, pack from text, totals computed', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Hyperpure', gstin: '27AAACZ1234A1Z5' });
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    const bill = await uploadBill();
    const r = await start(bill._id);
    assert.deepEqual([r.statusCode, r.body], [202, { id: String(bill._id) }]);
    const done = await until(bill._id, (b) => b.status !== 'extracting');
    assert.equal(done.status, 'review');
    assert.deepEqual([String(done.supplierId), done.invoiceNumber, done.invoiceNumberNorm, done.vendorPreset], [String(sup._id), 'HP-1', 'HP1', 'hyperpure']);
    assert.deepEqual([String(done.lines[0].ingredientId), done.lines[0].packSize, done.lines[0].stockQty, done.totals.grandTotal], [String(onion._id), 5, 10, 300]);
    assert.deepEqual([done.extraction.attempts, done.extraction.model, done.extraction.error, done.extraction.usage.inputTokens], [1, 'claude-opus-5-5', null, 10]);
  });

  it('a failed read says why, and can be retried until three attempts', async () => {
    billDeps.extract = async () => ({ ok: false, error: 'unreadable' });
    const bill = await uploadBill();
    await start(bill._id);
    const failed = await until(bill._id, (b) => b.status === 'failed');
    assert.equal(failed.extraction.error, 'The photo is too blurry to read — retake it in good light.');
    await start(bill._id); await until(bill._id, (b) => b.status === 'failed' && b.extraction.attempts === 2);
    await start(bill._id); await until(bill._id, (b) => b.status === 'failed' && b.extraction.attempts === 3);
    const fourth = await start(bill._id);
    assert.deepEqual([fourth.statusCode, fourth.body.error], [409, 'Tried 3 times — enter this bill by hand']);
  });

  it('gates: env off 404, no files 400, budget 429, already read 409', async () => {
    const bill = await uploadBill();
    process.env.INVOICE_EXTRACTION_ENABLED = 'false';
    assert.equal((await start(bill._id)).statusCode, 404);
    process.env.INVOICE_EXTRACTION_ENABLED = 'true';
    const empty = await Bill.create({ restaurantId: RID, source: 'upload' });
    assert.deepEqual((await start(empty._id)).body, { error: 'Add a photo or PDF of the bill first' });
    billDeps.checkBudget = async () => false;
    const limited = await start(bill._id);
    assert.deepEqual([limited.statusCode, limited.body], [429, { error: 'Daily AI limit reached. Try again tomorrow.', code: 'BRAIN_BUDGET' }]);
    const after = await Bill.findById(bill._id).lean();
    assert.deepEqual([after.status, after.extraction.attempts], ['draft', 0]); // the refusal put the claim back
    billDeps.checkBudget = async () => true;
    const typed = await uploadBill({ lines: [{ description: 'typed by hand', billedQty: 1, unitPrice: 1 }] });
    assert.deepEqual((await start(typed._id)).body, { error: 'This bill already has lines — finish it by hand' });
    const huge = await uploadBill({ files: [{ url: 'u', key: 'k', contentType: 'application/pdf', bytes: 21 * 1024 * 1024 }] });
    assert.deepEqual((await start(huge._id)).body, { error: 'These files are too large to read together — upload fewer pages' });
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'review' } });
    assert.equal((await start(bill._id)).statusCode, 409);
  });

  it('a line matched by hand during review gets its pack size worked out on save', async () => {
    const paneer = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'g' });
    const bill = await uploadBill({ status: 'review' });
    const res = mockRes();
    await ctrl.updateBill({ params: { restaurantId: String(RID), billId: String(bill._id) }, query: {}, user: { restaurantId: String(RID), id: 'u1', role: 'owner' },
      body: { lines: [{ ingredientId: String(paneer._id), description: 'Paneer 200g (Pack of 2)', billedQty: 3, billedUnit: 'pkt', unitPrice: 90, gstRatePercent: 5, match: { status: 'matched', by: 'user' } }] } }, res, (e) => { throw e; });
    assert.deepEqual([res.body.bill.lines[0].packSize, res.body.bill.lines[0].stockQty], [400, 1200]);
  });

  it('a user edit made while reading is not overwritten by a late result', async () => {
    let release;
    billDeps.extract = () => new Promise((r) => { release = r; });
    const bill = await uploadBill();
    await start(bill._id);
    await until(bill._id, (b) => b.status === 'extracting');
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'failed' } }); // the sweep got there first
    release({ ok: true, bill: { lines: [], totals: {}, notes: [] }, usage: {} });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await Bill.findById(bill._id).lean()).status, 'failed');
  });

  it('the sweep fails reads stuck for more than ten minutes', async () => {
    const old = await uploadBill({ status: 'extracting', extraction: { startedAt: new Date(Date.now() - 11 * 60000), attempts: 1 } });
    const fresh = await uploadBill({ status: 'extracting', extraction: { startedAt: new Date(), attempts: 1 } });
    assert.equal(await svc.sweepStaleExtractions(), 1);
    const o = await Bill.findById(old._id).lean();
    assert.deepEqual([o.status, o.extraction.error], ['failed', svc.EXTRACTION_MESSAGES.interrupted]);
    assert.equal((await Bill.findById(fresh._id).lean()).status, 'extracting');
  });
});
