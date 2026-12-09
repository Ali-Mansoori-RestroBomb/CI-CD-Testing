import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, Bill, Supplier, Ingredient, Restaurant, StockLog;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'billsController' });
  ctrl = await import('./bills.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  await Bill.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Bill, Supplier, Ingredient, StockLog].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', gstin: '27AAACR5055K1Z7', flags: { supplierBillsV2: true } });
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const run = async (fn, { params = {}, body = {}, query = {}, role = 'owner' } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER), role } }, res, (e) => { throw e; });
  return res;
};

async function fixtures() {
  const local = await Supplier.create({ restaurantId: RID, name: 'Anand Dairy', gstin: '27AAACZ1234A1Z5' });
  const outOfState = await Supplier.create({ restaurantId: RID, name: 'Hyperpure KA', gstin: '29AAACZ1234A1Z1' });
  const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
  return { local, outOfState, milk };
}

describe('bills controller', () => {
  it('create: computes lines and totals, picks the tax split from the GSTINs, warns on duplicates', async () => {
    const { local, outOfState, milk } = await fixtures();
    const line = { ingredientId: String(milk._id), description: 'Milk 1L', billedQty: 10, packSize: 1, unitPrice: 50, gstRatePercent: 5, junk: 'x' };
    const a = await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceNumber: 'A-1', invoiceDate: '2026-10-01', lines: [line] } });
    assert.equal(a.statusCode, 201);
    assert.equal(a.body.bill.taxMode, 'intra');
    assert.deepEqual([a.body.bill.lines[0].cgst, a.body.bill.lines[0].stockQty, a.body.bill.totals.grandTotal], [12.5, 10, 525]);
    assert.equal(a.body.bill.lines[0].junk, undefined);
    assert.equal(a.body.bill.lines[0].match.status, 'matched');
    assert.equal(a.body.bill.status, 'draft');
    const b = await run(ctrl.createBill, { body: { supplierId: String(outOfState._id), lines: [line] } });
    assert.equal(b.body.bill.taxMode, 'inter');
    await run(ctrl.postBill, { params: { billId: String(a.body.bill._id) } });
    const dup = await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceNumber: 'a1', lines: [] } });
    assert.ok(dup.body.warnings.includes('Bill a1 from this supplier is already posted'));
  });

  it('create: a line with no ingredient is unmatched; an explicit taxMode wins; bad supplier is 400', async () => {
    const { local } = await fixtures();
    const r = await run(ctrl.createBill, { body: { supplierId: String(local._id), taxMode: 'unregistered', lines: [{ description: 'Mystery', billedQty: 1, unitPrice: 5 }] } });
    assert.equal(r.body.bill.lines[0].match.status, 'unmatched');
    assert.equal(r.body.bill.taxMode, 'unregistered');
    const other = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Elsewhere' });
    const bad = await run(ctrl.createBill, { body: { supplierId: String(other._id) } });
    assert.deepEqual([bad.statusCode, bad.body.error], [400, 'Supplier not found']);
    const hsn = await run(ctrl.createBill, { body: { lines: [
      { description: 'a', billedQty: 1, unitPrice: 1, hsnCode: '0401.10' },
      { description: 'b', billedQty: 1, unitPrice: 1, hsnCode: '12' },
    ] } });
    assert.deepEqual(hsn.body.bill.lines.map((l) => l.hsnCode), ['040110', null]);
  });

  it('create: a bad line comes back as a 400 naming the line', async () => {
    const res = await run(ctrl.createBill, { body: { lines: [{ billedQty: 1.23456, unitPrice: 1 }] } });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'Line 1: Quantity can have at most 3 decimals');
  });

  it('patch: recomputes, keeps the number key in sync, moves failed → review, refuses posted', async () => {
    const { local, milk } = await fixtures();
    const { body: { bill } } = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'failed' } });
    const r = await run(ctrl.updateBill, { params: { billId: String(bill._id) }, body: { invoiceNumber: 'x/9', lines: [{ ingredientId: String(milk._id), billedQty: 2, unitPrice: 10, gstRatePercent: 0 }] } });
    assert.deepEqual([r.body.bill.status, r.body.bill.invoiceNumberNorm, r.body.bill.totals.grandTotal, r.body.bill.editSeq], ['review', 'X9', 20, 1]);
    await run(ctrl.postBill, { params: { billId: String(bill._id) } });
    const again = await run(ctrl.updateBill, { params: { billId: String(bill._id) }, body: { notes: 'late' } });
    assert.deepEqual([again.statusCode, again.body.error], [409, 'This bill can no longer be edited']);
  });

  it('patch: a failed bill stays failed when the edit leaves no lines (Try again stays available)', async () => {
    const { local } = await fixtures();
    const { body: { bill } } = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
    await Bill.updateOne({ _id: bill._id }, { $set: { status: 'failed' } });
    const r = await run(ctrl.updateBill, { params: { billId: String(bill._id) }, body: { invoiceNumber: 'Z-1' } });
    assert.deepEqual([r.statusCode, r.body.bill.status, r.body.bill.invoiceNumber], [200, 'failed', 'Z-1']);
    const r2 = await run(ctrl.updateBill, { params: { billId: String(bill._id) }, body: { lines: [] } });
    assert.equal(r2.body.bill.status, 'failed');
  });

  it('create/patch warn when a recent PO from the supplier was received without a bill', async () => {
    const { local, outOfState, milk } = await fixtures();
    const poMod = await import('../../models/v2/PurchaseOrder.js');
    const PO = poMod.default;
    await PO.deleteMany({});
    const line = { ingredientId: milk._id, name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 50 };
    const recent = await poMod.createWithNumber({ restaurantId: RID, supplierId: local._id, status: 'received', lines: [line],
      receipts: [{ seq: 0, at: new Date('2026-10-03T06:00:00Z'), lines: [], invoiceId: null }] });
    // Billed receipt, old receipt, other supplier, other restaurant: no warning.
    await poMod.createWithNumber({ restaurantId: RID, supplierId: local._id, status: 'received', lines: [line],
      receipts: [{ seq: 0, at: new Date(), lines: [], invoiceId: new mongoose.Types.ObjectId() }] });
    await poMod.createWithNumber({ restaurantId: RID, supplierId: local._id, status: 'received', lines: [line],
      // 20 days before the pinned "now" below — a real-clock offset would drift into the 14-day window.
      receipts: [{ seq: 0, at: new Date('2026-09-15T10:00:00Z'), lines: [], invoiceId: null }] });
    await poMod.createWithNumber({ restaurantId: RID, supplierId: outOfState._id, status: 'received', lines: [line],
      receipts: [{ seq: 0, at: new Date(), lines: [], invoiceId: null }] });
    await poMod.createWithNumber({ restaurantId: new mongoose.Types.ObjectId(), supplierId: local._id, status: 'received', lines: [line],
      receipts: [{ seq: 0, at: new Date(), lines: [], invoiceId: null }] });
    const msg = `${recent.poNumber} from this supplier was received on 2026-10-03 without a bill — that delivery already added stock. Open the order and attach this bill there instead of posting it here.`;
    const now = Date.now;
    Date.now = () => new Date('2026-10-05T10:00:00Z').getTime();
    try {
      const c = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
      assert.deepEqual(c.body.warnings.filter((w) => w.includes('without a bill')), [msg]);
      const u = await run(ctrl.updateBill, { params: { billId: String(c.body.bill._id) }, body: { notes: 'n' } });
      assert.deepEqual(u.body.warnings.filter((w) => w.includes('without a bill')), [msg]);
      const none = await run(ctrl.createBill, { body: { lines: [] } });
      assert.equal(none.body.warnings.filter((w) => w.includes('without a bill')).length, 0);
      const po = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
      await Bill.updateOne({ _id: po.body.bill._id }, { $set: { source: 'po_receive' } });
      const pu = await run(ctrl.updateBill, { params: { billId: String(po.body.bill._id) }, body: { notes: 'n' } });
      assert.equal(pu.body.warnings.filter((w) => w.includes('without a bill')).length, 0);
    } finally { Date.now = now; }
  });

  it('post and void map service errors to status codes; void reads the role from the session', async () => {
    const { local, milk } = await fixtures();
    const { body: { bill } } = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [{ ingredientId: String(milk._id), billedQty: 3, unitPrice: 10, gstRatePercent: 0 }] } });
    const p = await run(ctrl.postBill, { params: { billId: String(bill._id) } });
    assert.equal(p.body.bill.status, 'posted');
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 3);
    const denied = await run(ctrl.voidBill, { params: { billId: String(bill._id) }, body: { reason: 'oops' }, role: 'cashier' });
    assert.equal(denied.statusCode, 403);
    const ok = await run(ctrl.voidBill, { params: { billId: String(bill._id) }, body: { reason: 'oops' }, role: 'manager' });
    assert.equal(ok.body.bill.status, 'voided');
    const got = await run(ctrl.getBill, { params: { billId: String(bill._id) } });
    assert.deepEqual([got.body.supplierName, got.body.ingredients.map((i) => [i.name, i.unit])], ['Anand Dairy', [['Milk', 'litre']]]);
    const missing = await run(ctrl.getBill, { params: { billId: String(new mongoose.Types.ObjectId()) } });
    assert.equal(missing.statusCode, 404);
  });

  it('list: filters by supplier, status list and bill date; carries supplier names', async () => {
    const { local, outOfState } = await fixtures();
    await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceDate: '2026-10-01' } });
    await run(ctrl.createBill, { body: { supplierId: String(outOfState._id), invoiceDate: '2026-09-01' } });
    const all = await run(ctrl.listBills);
    assert.equal(all.body.bills.length, 2);
    const one = await run(ctrl.listBills, { query: { supplierId: String(local._id) } });
    assert.deepEqual(one.body.bills.map((b) => b.supplierName), ['Anand Dairy']);
    const dated = await run(ctrl.listBills, { query: { from: '2026-09-15', to: '2026-10-01' } });
    assert.equal(dated.body.bills.length, 1);
    const drafts = await run(ctrl.listBills, { query: { status: 'draft,review' } });
    assert.equal(drafts.body.bills.length, 2);
    assert.equal(drafts.body.bills[0].lineCount, 0);
  });

  it('config reports whether extraction is on', async () => {
    process.env.INVOICE_EXTRACTION_ENABLED = 'true';
    assert.deepEqual((await run(ctrl.billsConfig)).body, { extractionEnabled: true, maxFiles: 5 });
    delete process.env.INVOICE_EXTRACTION_ENABLED;
    assert.equal((await run(ctrl.billsConfig)).body.extractionEnabled, false);
  });

  it('routes are mounted behind the bills flag', async () => {
    const router = (await import('../../routes/v2/stock.routes.js')).default;
    const paths = router.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
    for (const p of ['get /bills/config', 'get /bills', 'post /bills', 'get /bills/:billId', 'patch /bills/:billId', 'post /bills/:billId/post', 'post /bills/:billId/void']) {
      assert.ok(paths.includes(p), p);
    }
    const post = router.stack.find((l) => l.route?.path === '/bills' && l.route.methods.post);
    assert.ok(post.route.stack.some((s) => s.handle.name === 'requireSupplierBillsV2'));
  });

  it('list and read carry the computed payment status of a posted bill', async () => {
    const { local, milk } = await fixtures();
    const line = { ingredientId: String(milk._id), description: 'Milk', billedQty: 10, packSize: 1, unitPrice: 50, gstRatePercent: 5 };
    const a = await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceNumber: 'P-1', invoiceDate: '2026-09-01', lines: [line] } });
    const draft = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
    await run(ctrl.postBill, { params: { billId: String(a.body.bill._id) } });
    const Expense = (await import('../../models/Expense.js')).default;
    await Expense.create({ restaurantId: RID, type: 'expense', amount: 200, paymentMode: 'upi', supplierId: local._id, approval: { status: 'approved' } });
    const list = await run(ctrl.listBills, {});
    const byId = new Map(list.body.bills.map((b) => [String(b._id), b]));
    assert.deepEqual(byId.get(String(a.body.bill._id)).payment, { status: 'partial', paid: 200, outstanding: 325 });
    assert.equal(byId.get(String(draft.body.bill._id)).payment, null);
    const one = await run(ctrl.getBill, { params: { billId: String(a.body.bill._id) } });
    assert.equal(one.body.bill.payment.status, 'partial');
    await Expense.deleteMany({});
  });
});
