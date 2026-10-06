import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import Expense from '../../models/Expense.js';
import SupplierPayment from '../../models/SupplierPayment.js';
import { getGroupCash, buildCashData } from '../groupFinance.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('group cash-flow endpoint returns combined + per-branch for a 1-branch group', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name: 'A', owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' }, settings: { timezone: 'Asia/Kolkata' } });

  await Order.create({ restaurantId: rA._id, status: 'served', total: 500, paymentMethod: 'cash', orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 500 }] });
  await Expense.create({ restaurantId: rA._id, type: 'expense', amount: 100, paymentMode: 'cash', occurredAt: now });
  await Expense.create({ restaurantId: rA._id, type: 'withdrawal', amount: 50, paymentMode: 'cash', occurredAt: now });

  const g = await RestaurantGroup.create({ name: 'C', owner: { name: 'G', email: `g${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' }, branches: [{ restaurantId: rA._id, access: 'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const res = mkRes();
  await getGroupCash({ user: { role: 'group_owner', groupId: String(g._id) }, query: { from: ymd, to: ymd } }, res, (e) => { throw e; });

  assert.equal(res.body.combined.netCash, 350);
  assert.equal(res.body.combined.cashSales, 500);
  assert.equal(res.body.branches.length, 1);
  assert.equal(res.body.branches[0].netCash, 350);
});

test('headOffice defaults to TODAY when from/to are omitted, but counts a wider explicit range', async () => {
  const g = await RestaurantGroup.create({ name: 'HO', owner: { name: 'G', email: `ho${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' }, branches: [] });
  const now = new Date();
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 3600_000);
  // chainSupplierId-less head-office rows are fine here — only groupId/mode/amount matter.
  await SupplierPayment.create({ groupId: g._id, chainSupplierId: new mongoose.Types.ObjectId(), amount: 500, mode: 'cash', paidAt: now });
  await SupplierPayment.create({ groupId: g._id, chainSupplierId: new mongoose.Types.ObjectId(), amount: 300, mode: 'cash', paidAt: threeDaysAgo });

  const todayOnly = await buildCashData(g, {});
  assert.equal(todayOnly.headOffice.cash, 500, 'no from/to -> head office defaults to today only');

  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const wide = await buildCashData(g, { from: ymd(threeDaysAgo), to: ymd(now) });
  assert.equal(wide.headOffice.cash, 800, 'an explicit range spanning both days counts both payments');
});

test('a malformed date 400s the whole request — never reaches headOfficeSupplierOut as Invalid Date', async () => {
  const g = await RestaurantGroup.create({ name: 'BadDate', owner: { name: 'G', email: `bd${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' }, branches: [] });
  await assert.rejects(
    () => buildCashData(g, { from: 'not-a-date', to: 'not-a-date' }),
    (err) => { assert.equal(err.status, 400); return true; },
  );
});
