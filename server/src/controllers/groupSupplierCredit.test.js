import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, RestaurantGroup, Supplier, Expense, ChainSupplier, ctrl;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('chain supplier credit', () => {
  let g, r1, r2, s1, s2, local1, local2;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    RestaurantGroup = (await import('../models/RestaurantGroup.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ChainSupplier = (await import('../models/ChainSupplier.js')).default;
    ctrl = await import('./groupSupplierCredit.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, RestaurantGroup, Supplier, Expense, ChainSupplier].map((M) => M.deleteMany({})));
    const mk = (n) => Restaurant.create({ name: n, owner: { name: 'O', email: `${n}${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
    r1 = await mk('Virar'); r2 = await mk('Evershine');
    g = await RestaurantGroup.create({ name: '9T', owner: { name: 'O', email: `g${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, branches: [{ restaurantId: r1._id }, { restaurantId: r2._id }] });
    s1 = await Supplier.create({ restaurantId: r1._id, name: 'Hyperpure' });
    s2 = await Supplier.create({ restaurantId: r2._id, name: ' hyperpure ' });
    local1 = await Supplier.create({ restaurantId: r1._id, name: 'Local vendor' });
    local2 = await Supplier.create({ restaurantId: r2._id, name: 'local vendor' });
    for (const [r, s, amt] of [[r1, s1, 100], [r2, s2, 50]]) await Expense.create({ restaurantId: r._id, supplierId: s._id, type: 'expense', paymentMode: 'credit', amount: amt, credit: { paidAmount: 0, status: 'unpaid' } });
  });
  const req = (extra = {}) => ({ params: extra.params || {}, query: extra.query || {}, body: extra.body || {}, user: { id: String(new mongoose.Types.ObjectId()), groupId: String(g._id), name: 'CFO' } });

  it('suggests same-name suppliers across branches, never auto-links', async () => {
    const r = res(); await ctrl.getSuggestions(req(), r, next);
    const names = r.body.suggestions.map((s) => s.name.toLowerCase()).sort();
    assert.deepEqual(names, ['hyperpure', 'local vendor']);
    assert.equal(await ChainSupplier.countDocuments({}), 0);
  });

  it('link, then pay from head office across both outlets', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }, { restaurantId: String(r2._id), supplierId: String(s2._id) }] } }), c, next);
    assert.equal(c.statusCode, 201);
    const l = res(); await ctrl.listChainSuppliers(req(), l, next);
    const hp = l.body.chainSuppliers[0];
    assert.equal(hp.due, 150);
    assert.equal(l.body.unlinked.length, 0); // local vendors have no dues
    const p = res(); await ctrl.createChainPayment(req({ body: { chainSupplierId: hp.id, amount: 150, mode: 'bank' } }), p, next);
    assert.equal(p.statusCode, 201);
    assert.equal(p.body.recordedBy.via, 'chain');
    assert.equal(await Expense.countDocuments({ 'credit.status': 'paid' }), 2);
  });

  it('refuses linking a supplier from a non-branch or a mismatched outlet', async () => {
    const other = await Restaurant.create({ name: 'X', owner: { name: 'O', email: `x${Date.now()}@t.com`, phone: '9', passwordHash: 'h' } });
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Bad', links: [{ restaurantId: String(other._id), supplierId: String(s1._id) }] } }), c, next);
    assert.equal(c.statusCode, 400);
    const d = res(); await ctrl.createChainSupplier(req({ body: { name: 'Bad', links: [{ restaurantId: String(r2._id), supplierId: String(s1._id) }] } }), d, next);
    assert.equal(d.statusCode, 400);
  });
});
