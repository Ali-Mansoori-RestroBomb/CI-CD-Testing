import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, RestaurantGroup, Supplier, Expense, ChainSupplier, ChainAuditLog, SupplierPayment, ctrl;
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
    ChainAuditLog = (await import('../models/ChainAuditLog.js')).default;
    SupplierPayment = (await import('../models/SupplierPayment.js')).default;
    ctrl = await import('./groupSupplierCredit.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, RestaurantGroup, Supplier, Expense, ChainSupplier, ChainAuditLog, SupplierPayment].map((M) => M.deleteMany({})));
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

  it('refuses a head-office payment whose bills include a branch that has supplier credit switched off', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }, { restaurantId: String(r2._id), supplierId: String(s2._id) }] } }), c, next);
    const chainSupplierId = c.body._id ? String(c.body._id) : String(c.body.id);
    // The link was made while r2 had the flag on; flip it off afterwards without
    // touching the link — exactly the drift the controller must catch.
    await Restaurant.updateOne({ _id: r2._id }, { $set: { 'flags.supplierCredit': false } });

    const pv = res(); await ctrl.previewChainPayment(req({ body: { chainSupplierId, amount: 150, mode: 'bank' } }), pv, next);
    assert.equal(pv.statusCode, 400);

    const p = res(); await ctrl.createChainPayment(req({ body: { chainSupplierId, amount: 150, mode: 'bank' } }), p, next);
    assert.equal(p.statusCode, 400);
    assert.equal(await SupplierPayment.countDocuments({}), 0); // refused before anything was written
  });

  it('previewChainPayment refuses a malformed or missing chainSupplierId, same as createChainPayment', async () => {
    const pv = res(); await ctrl.previewChainPayment(req({ body: { amount: 10, mode: 'cash' } }), pv, next);
    assert.equal(pv.statusCode, 400);
  });

  it('voiding a head-office payment records an audit row and credits a real actor', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }, { restaurantId: String(r2._id), supplierId: String(s2._id) }] } }), c, next);
    const l = res(); await ctrl.listChainSuppliers(req(), l, next);
    const hp = l.body.chainSuppliers[0];
    const p = res(); await ctrl.createChainPayment(req({ body: { chainSupplierId: hp.id, amount: 150, mode: 'bank' } }), p, next);
    assert.equal(p.statusCode, 201);

    const voidReq = req({ params: { id: p.body._id }, body: { reason: 'wrong amount' } });
    const v = res(); await ctrl.voidChainPayment(voidReq, v, next);
    assert.equal(v.body.voided.isVoided, true);
    assert.equal(String(v.body.voided.by), voidReq.user.id);

    const row = await ChainAuditLog.findOne({ action: 'finance.supplier_payment_voided' }).lean();
    assert.ok(row, 'expected an audit row for the void');
    assert.equal(row.target.type, 'supplier_payment');
    assert.equal(String(row.target.id), String(p.body._id));

    // Undoing the payment returns both bills to unpaid.
    assert.equal(await Expense.countDocuments({ 'credit.status': 'paid' }), 0);
  });

  it('updating a chain supplier records an audit row', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }] } }), c, next);
    const id = String(c.body._id);
    const u = res(); await ctrl.updateChainSupplier(req({ params: { id }, body: { name: 'Hyperpure Foods' } }), u, next);
    assert.equal(u.body.name, 'Hyperpure Foods');
    const row = await ChainAuditLog.findOne({ action: 'finance.chain_supplier_updated' }).lean();
    assert.ok(row, 'expected an audit row for the update');
    assert.equal(row.target.type, 'chain_supplier');
  });
  it('says whether any branch has supplier credit on (enabledOnly probe)', async () => {
    const r = res(); await ctrl.listChainSuppliers(req({ query: { enabledOnly: '1' } }), r, next);
    assert.deepEqual(r.body, { enabled: true });
    await Restaurant.updateMany({}, { $set: { 'flags.supplierCredit': false } });
    const off = res(); await ctrl.listChainSuppliers(req({ query: { enabledOnly: '1' } }), off, next);
    assert.deepEqual(off.body, { enabled: false });
    const full = res(); await ctrl.listChainSuppliers(req(), full, next);
    assert.equal(full.body.enabled, false);
  });
  const link2 = () => ({ name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }, { restaurantId: String(r2._id), supplierId: String(s2._id) }] });

  it('refuses to void a head-office payment that reached a view-only branch', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: link2() }), c, next);
    const p = res(); await ctrl.createChainPayment(req({ body: { chainSupplierId: String(c.body._id), amount: 150, mode: 'bank' } }), p, next);
    assert.equal(p.statusCode, 201);
    await RestaurantGroup.updateOne({ _id: g._id, 'branches.restaurantId': r2._id }, { $set: { 'branches.$.access': 'view' } });
    const v = res(); await ctrl.voidChainPayment(req({ params: { id: String(p.body._id) }, body: { reason: 'x' } }), v, next);
    assert.equal(v.statusCode, 403);
    assert.equal((await SupplierPayment.findById(p.body._id).lean()).voided?.isVoided, false);
  });

  it('edit: unlink one outlet, rename; links not re-validated against the flag when kept', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: link2() }), c, next);
    const id = String(c.body._id);
    await Restaurant.updateOne({ _id: r2._id }, { $set: { 'flags.supplierCredit': false } });
    // Keep r2's existing link (flag now off), drop r1's: allowed, it's not a new link.
    const u = res(); await ctrl.updateChainSupplier(req({ params: { id }, body: { name: 'HP', links: [{ restaurantId: String(r2._id), supplierId: String(s2._id) }] } }), u, next);
    assert.equal(u.statusCode, 200);
    assert.equal(u.body.name, 'HP');
    assert.deepEqual(u.body.links.map((l) => String(l.supplierId)), [String(s2._id)]);
    // Unlinking everything without deactivating is refused.
    const e = res(); await ctrl.updateChainSupplier(req({ params: { id }, body: { links: [] } }), e, next);
    assert.equal(e.statusCode, 400);
  });

  it('deactivating clears its links so the same outlet supplier can be linked again', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: link2() }), c, next);
    const d = res(); await ctrl.updateChainSupplier(req({ params: { id: String(c.body._id) }, body: { isActive: false } }), d, next);
    assert.equal(d.statusCode, 200);
    assert.equal(d.body.isActive, false);
    assert.deepEqual(d.body.links, []);
    const again = res(); await ctrl.createChainSupplier(req({ body: link2() }), again, next);
    assert.equal(again.statusCode, 201);
    const l = res(); await ctrl.listChainSuppliers(req(), l, next);
    assert.equal(l.body.chainSuppliers.length, 1);
  });

  it('suggestions also list every unlinked outlet supplier per branch, for linking by hand', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }] } }), c, next);
    const r = res(); await ctrl.getSuggestions(req(), r, next);
    const byBranch = Object.fromEntries(r.body.available.map((b) => [b.branchName, b.suppliers.map((x) => x.name.trim().toLowerCase()).sort()]));
    assert.deepEqual(byBranch, { Virar: ['local vendor'], Evershine: ['hyperpure', 'local vendor'] });
    // A hand-picked link of differently-named suppliers is accepted.
    const m = res(); await ctrl.createChainSupplier(req({ body: { name: 'Locals', links: [{ restaurantId: String(r1._id), supplierId: String(local1._id) }, { restaurantId: String(r2._id), supplierId: String(s2._id) }] } }), m, next);
    assert.equal(m.statusCode, 201);
  });
});
