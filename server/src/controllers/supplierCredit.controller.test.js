import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, Supplier, ctrl;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('supplierCredit.controller', () => {
  let rest, sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    ctrl = await import('./supplierCredit.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true }, settings: { timezone: 'Asia/Kolkata' } });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
    await Expense.create({ restaurantId: rest._id, supplierId: sup._id, type: 'expense', paymentMode: 'credit', amount: 400, credit: { paidAmount: 0, status: 'unpaid' } });
  });
  const req = (extra = {}) => ({ params: { restaurantId: String(rest._id), ...(extra.params || {}) }, query: extra.query || {}, body: extra.body || {}, user: { id: String(new mongoose.Types.ObjectId()), role: 'cashier', name: 'Cash', restaurantId: String(rest._id) } });

  it('dues carry the supplier name', async () => {
    const r = res(); await ctrl.getDues(req(), r, next);
    assert.equal(r.body.suppliers[0].name, 'Vasundhra');
    assert.equal(r.body.suppliers[0].due, 400);
  });

  it('pay → 201, then statement shows it', async () => {
    const r = res(); await ctrl.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 150, mode: 'upi' } }), r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.recordedBy.via, 'outlet');
    const s = res(); await ctrl.getStatement(req({ params: { supplierId: String(sup._id) } }), s, next);
    assert.equal(s.body.closing, 250);
  });

  it('service errors map to status + message', async () => {
    const r = res(); await ctrl.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: -1, mode: 'upi' } }), r, next);
    assert.equal(r.statusCode, 400);
    assert.match(r.body.error, /amount/i);
  });

  it('another outlet cannot read this outlet', async () => {
    const q = req(); q.user.restaurantId = String(new mongoose.Types.ObjectId());
    let err; await ctrl.getDues(q, res(), (e) => { err = e; });
    assert.equal(err.status, 403);
  });
});
