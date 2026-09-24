import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, PO, Supplier, ctrl;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'purchasingCtrlTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  ctrl = await import('./purchasing.controller.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), PO.deleteMany({}), Supplier.deleteMany({})]);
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
