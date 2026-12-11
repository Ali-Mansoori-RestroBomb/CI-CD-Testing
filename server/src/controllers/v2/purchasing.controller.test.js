import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, PO, Supplier, StockLog, ledger, ctrl;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'purchasingCtrlTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  ledger = await import('../../services/v2/stockLedger.service.js');
  ctrl = await import('./purchasing.controller.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), PO.deleteMany({}), Supplier.deleteMany({}), StockLog.deleteMany({})]);
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (params = {}, body = {}, query = {}) => ({
  params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER) },
});
const run = async (fn, r) => { const res = mockRes(); await fn(r, res, (e) => { throw e; }); return res; };
const make = (f) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...f });

describe('createOrder', () => {
  it('(a) snapshots name/unit/pack from the ingredient and totals the order', async () => {
    const rice = await make({ name: 'Rice', packSize: 25, purchaseUnit: 'bag' });
    const res = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: rice._id, orderedQty: 50, unitCost: 40 }] }));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.poNumber, 'PO-0001');
    assert.deepEqual(
      { name: res.body.lines[0].name, unit: res.body.lines[0].unit, packSize: res.body.lines[0].packSize, purchaseUnit: res.body.lines[0].purchaseUnit },
      { name: 'Rice', unit: 'kg', packSize: 25, purchaseUnit: 'bag' },
    );
    assert.equal(res.body.totalAmount, 2000);
  });

  it('(b) refuses an ingredient from another outlet as if it did not exist', async () => {
    const foreign = await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'X', unit: 'kg' });
    const res = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: foreign._id, orderedQty: 1 }] }));
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not found/i);
    assert.equal(await PO.countDocuments(), 0);
  });

  it('(c) refuses an empty order, a zero line, a negative cost and a duplicated ingredient', async () => {
    const a = await make({ name: 'A' });
    for (const lines of [
      [],
      [{ ingredientId: a._id, orderedQty: 0 }],
      [{ ingredientId: a._id, orderedQty: 1, unitCost: -1 }],
      [{ ingredientId: a._id, orderedQty: 1 }, { ingredientId: a._id, orderedQty: 2 }],
    ]) {
      const res = await run(ctrl.createOrder, req({}, { lines }));
      assert.equal(res.statusCode, 400, JSON.stringify(lines));
    }
  });

  it('(d) a supplier from another outlet is refused', async () => {
    const a = await make({ name: 'A' });
    const sup = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs' });
    const res = await run(ctrl.createOrder, req({}, { supplierId: sup._id, lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    assert.equal(res.statusCode, 400);
  });

  it('(e) a mix (kind made) cannot be ordered: it is produced, not bought', async () => {
    const mix = await make({ name: 'Batter', kind: 'made' });
    const res = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: mix._id, orderedQty: 1 }] }));
    assert.equal(res.statusCode, 400);
  });
});

describe('updateOrder / cancelOrder', () => {
  it('(a) a draft can be edited; a sent order cannot', async () => {
    const a = await make({ name: 'A' });
    const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1, unitCost: 10 }] }));
    const id = made.body._id;
    const ok = await run(ctrl.updateOrder, req({ poId: id }, { lines: [{ ingredientId: a._id, orderedQty: 3, unitCost: 10 }] }));
    assert.equal(ok.body.lines[0].orderedQty, 3);
    assert.equal(ok.body.totalAmount, 30);
    assert.equal(ok.body.receiveSeq, 1, 'an edit bumps receiveSeq so a receive that read the old lines is refused');
    await PO.updateOne({ _id: id }, { $set: { status: 'sent' } });
    const refused = await run(ctrl.updateOrder, req({ poId: id }, { notes: 'x' }));
    assert.equal(refused.statusCode, 409);
  });

  it('(b) cancel works from draft and sent, never from partial', async () => {
    const a = await make({ name: 'A' });
    const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await PO.updateOne({ _id: made.body._id }, { $set: { status: 'partial' } });
    const res = await run(ctrl.cancelOrder, req({ poId: made.body._id }));
    assert.equal(res.statusCode, 409);
    await PO.updateOne({ _id: made.body._id }, { $set: { status: 'sent' } });
    const ok = await run(ctrl.cancelOrder, req({ poId: made.body._id }));
    assert.equal(ok.body.status, 'cancelled');
  });

  it('(c) the partial-cancel refusal names the action that exists', async () => {
    const a = await make({ name: 'A' });
    const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await PO.updateOne({ _id: made.body._id }, { $set: { status: 'partial' } });
    const res = await run(ctrl.cancelOrder, req({ poId: made.body._id }));
    assert.match(res.body.error, /Close — nothing more coming/);
  });
});

describe('closeOrder', () => {
  const assertInvariant = async () => {
    const r = await ledger.verifyLedgerInvariant(RID);
    assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
  };

  it('(a) partial → received: sets receivedAt, bumps receiveSeq, moves no stock', async () => {
    const a = await make({ name: 'A', stock: 0 });
    const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 10, unitCost: 5 }] }));
    await PO.updateOne({ _id: made.body._id }, { $set: { status: 'partial', receiveSeq: 2, 'lines.0.receivedQty': 6 } });
    const res = await run(ctrl.closeOrder, req({ poId: made.body._id }));
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, 'received');
    assert.ok(res.body.receivedAt);
    assert.equal(res.body.receiveSeq, 3, 'a stale ReceiveSheet quoting the old seq is refused');
    assert.equal(res.body.lines[0].receivedQty, 6, 'what arrived stays what arrived');
    assert.equal(await StockLog.countDocuments(), 0);
    assert.equal((await Ingredient.findById(a._id)).stock, 0);
    await assertInvariant();
  });

  it('(b) any other status is refused with 409 and left as it was', async () => {
    const a = await make({ name: 'A' });
    for (const status of ['draft', 'sent', 'received', 'cancelled']) {
      const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
      await PO.updateOne({ _id: made.body._id }, { $set: { status } });
      const res = await run(ctrl.closeOrder, req({ poId: made.body._id }));
      assert.equal(res.statusCode, 409, status);
      const after = await PO.findById(made.body._id).lean();
      assert.equal(after.status, status);
      assert.equal(after.receiveSeq, 0);
    }
    assert.equal(await StockLog.countDocuments(), 0);
    await assertInvariant();
  });

  it('(c) another outlet\'s PO, or a bad id, is 404', async () => {
    const foreign = await PO.create({ restaurantId: new mongoose.Types.ObjectId(), poNumber: 'PO-0001', status: 'partial', lines: [] });
    assert.equal((await run(ctrl.closeOrder, req({ poId: foreign._id }))).statusCode, 404);
    assert.equal((await PO.findById(foreign._id).lean()).status, 'partial');
    assert.equal((await run(ctrl.closeOrder, req({ poId: 'nope' }))).statusCode, 404);
  });
});

describe('listOrders / getSuggestions', () => {
  it('(a) newest first; ?status=open filters to draft/sent/partial', async () => {
    const a = await make({ name: 'A' });
    const one = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await PO.updateOne({ _id: one.body._id }, { $set: { status: 'received' } });
    const all = await run(ctrl.listOrders, req());
    assert.deepEqual(all.body.orders.map((o) => o.poNumber), ['PO-0002', 'PO-0001']);
    const open = await run(ctrl.listOrders, req({}, {}, { status: 'open' }));
    assert.deepEqual(open.body.orders.map((o) => o.poNumber), ['PO-0002']);
  });

  it('(b) suggestions pass through buildSuggestions', async () => {
    await make({ name: 'Onion', par: 5, stock: 0 });
    const res = await run(ctrl.getSuggestions, req());
    assert.equal(res.body.groups[0].lines[0].name, 'Onion');
  });
});

describe('send / mark-sent / confirm', () => {
  const draftFor = async (supplier) => {
    const a = await make({ name: 'Milk', unit: 'litre' });
    const made = await run(ctrl.createOrder, req({}, { supplierId: supplier?._id, lines: [{ ingredientId: a._id, orderedQty: 10 }] }));
    return made.body._id;
  };

  it('(a) with no template configured, send returns links and leaves the PO a draft', async () => {
    delete process.env.META_WA_PO_TEMPLATE;
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand', phone: '9876543210' });
    const id = await draftFor(sup);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'whatsapp' }));
    assert.equal(res.body.delivered, false);
    assert.match(res.body.waLink, /^https:\/\/wa\.me\/919876543210\?text=/);
    assert.equal((await PO.findById(id)).status, 'draft');
  });

  it('(b) a failed template send is 502 and the PO stays draft with sentVia null', async () => {
    process.env.META_WA_PO_TEMPLATE = 'purchase_order';
    ctrl.__setWhatsAppSender(async () => false);
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand', phone: '9876543210' });
    const id = await draftFor(sup);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'whatsapp' }));
    assert.equal(res.statusCode, 502);
    const po = await PO.findById(id);
    assert.deepEqual([po.status, po.sentVia], ['draft', null]);
    ctrl.__setWhatsAppSender(null);
    delete process.env.META_WA_PO_TEMPLATE;
  });

  it('(c) a successful template send marks it sent via whatsapp', async () => {
    process.env.META_WA_PO_TEMPLATE = 'purchase_order';
    ctrl.__setWhatsAppSender(async () => true);
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand', phone: '9876543210' });
    const id = await draftFor(sup);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'whatsapp' }));
    assert.equal(res.body.delivered, true);
    const po = await PO.findById(id);
    assert.deepEqual([po.status, po.sentVia], ['sent', 'whatsapp']);
    ctrl.__setWhatsAppSender(null);
    delete process.env.META_WA_PO_TEMPLATE;
  });

  it('(d) no supplier: send still returns the text for a share sheet, and no links', async () => {
    const id = await draftFor(null);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'manual' }));
    assert.equal(res.body.delivered, false);
    assert.equal(res.body.waLink, null);
    assert.match(res.body.text, /Milk — 10 litre/);
  });

  it('(e) mark-sent only from draft; confirm only once sent', async () => {
    const id = await draftFor(null);
    const early = await run(ctrl.confirmOrder, req({ poId: id }, { expectedDeliveryAt: '2026-09-26' }));
    assert.equal(early.statusCode, 409);
    const sent = await run(ctrl.markSent, req({ poId: id }, { via: 'manual' }));
    assert.deepEqual([sent.body.status, sent.body.sentVia], ['sent', 'manual']);
    const again = await run(ctrl.markSent, req({ poId: id }, { via: 'manual' }));
    assert.equal(again.statusCode, 409);
    const conf = await run(ctrl.confirmOrder, req({ poId: id }, { expectedDeliveryAt: '2026-09-26' }));
    assert.ok(conf.body.confirmedAt);
    assert.equal(new Date(conf.body.expectedDeliveryAt).toISOString().slice(0, 10), '2026-09-26');
  });

  it('(f) confirm refuses a date that does not parse', async () => {
    const id = await draftFor(null);
    await run(ctrl.markSent, req({ poId: id }, { via: 'manual' }));
    const res = await run(ctrl.confirmOrder, req({ poId: id }, { expectedDeliveryAt: 'soon' }));
    assert.equal(res.statusCode, 400);
  });
});
