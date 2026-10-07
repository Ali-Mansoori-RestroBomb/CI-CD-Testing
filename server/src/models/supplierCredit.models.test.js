import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Expense from './Expense.js';
import SupplierPayment from './SupplierPayment.js';
import ChainSupplier from './ChainSupplier.js';
import Restaurant from './Restaurant.js';
import { isSupplierCredit, requireSupplierCredit } from '../services/supplierCredit/flag.js';

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Expense, SupplierPayment, ChainSupplier, Restaurant].map((M) => M.deleteMany({}))); });

const rid = () => new mongoose.Types.ObjectId();

test('a credit expense has no credit subdoc until the server writes one', async () => {
  const e = await Expense.create({ restaurantId: rid(), type: 'expense', amount: 500, paymentMode: 'credit' });
  assert.equal(e.credit?.status, undefined);
});

test('SupplierPayment requires exactly one owner scope and positive amount', async () => {
  await assert.rejects(SupplierPayment.create({ amount: 100, mode: 'cash', paidAt: new Date() }), /scope/);
  await assert.rejects(SupplierPayment.create({ restaurantId: rid(), groupId: rid(), amount: 100, mode: 'cash', paidAt: new Date() }), /scope/);
  await assert.rejects(SupplierPayment.create({ restaurantId: rid(), amount: 0, mode: 'cash', paidAt: new Date() }));
  const p = await SupplierPayment.create({ restaurantId: rid(), supplierId: rid(), amount: 100, mode: 'upi', paidAt: new Date() });
  assert.equal(p.cashSource, 'drawer');
  assert.equal(p.unallocated, 0);
  assert.equal(p.voided.isVoided, false);
});

test('ChainSupplier links are unique per outlet supplier within a group', async () => {
  const g = rid(); const s = rid(); const r = rid();
  await ChainSupplier.init();
  await ChainSupplier.create({ groupId: g, name: 'Hyperpure', links: [{ restaurantId: r, supplierId: s }] });
  await assert.rejects(ChainSupplier.create({ groupId: g, name: 'Hyperpure 2', links: [{ restaurantId: r, supplierId: s }] }), /duplicate key/);
});

test('flag helper and middleware', async () => {
  const on = await Restaurant.create({ name: 'On', owner: { name: 'O', email: `on-${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
  const off = await Restaurant.create({ name: 'Off', owner: { name: 'O', email: `off-${Date.now()}@t.com`, phone: '9', passwordHash: 'h' } });
  assert.equal(await isSupplierCredit(on._id), true);
  assert.equal(await isSupplierCredit(off._id), false);
  let status = 200; let nexted = false;
  const res = { status(c) { status = c; return this; }, json() { return this; } };
  await requireSupplierCredit({ params: { restaurantId: String(off._id) } }, res, () => { nexted = true; });
  assert.equal(status, 404); assert.equal(nexted, false);
  await requireSupplierCredit({ params: { restaurantId: String(on._id) } }, res, () => { nexted = true; });
  assert.equal(nexted, true);
});
