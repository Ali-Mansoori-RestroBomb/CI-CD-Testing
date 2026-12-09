import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import Expense from '../../models/Expense.js';
import SupplierPayment from '../../models/SupplierPayment.js';
import CashEnvelope from '../../models/CashEnvelope.js';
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

test('buildCashData: envelope balance is per-branch flag-gated, null for the flag-off branch, summed into combined', async () => {
  const rOn = await Restaurant.create({
    name: 'EnvelopeOn',
    owner: { name: 'o', email: `eon${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
    flags: { cashEnvelope: true, dailyReportBankOut: true },
  });
  const rOff = await Restaurant.create({
    name: 'EnvelopeOff',
    owner: { name: 'o', email: `eoff${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
    flags: { cashEnvelope: false, dailyReportBankOut: false },
  });
  await CashEnvelope.create({ restaurantId: rOn._id, startedAt: new Date(Date.now() - 86400e3), openingBalance: 500 });

  const g = await RestaurantGroup.create({
    name: 'EnvGroup',
    owner: { name: 'G', email: `eg${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: rOn._id, access: 'full' }, { restaurantId: rOff._id, access: 'full' }],
  });

  const data = await buildCashData(g, {});
  const onRow = data.branches.find((b) => b.restaurantId === String(rOn._id));
  const offRow = data.branches.find((b) => b.restaurantId === String(rOff._id));

  assert.equal(onRow.envelopeBalance, 500, 'flag-on started branch reports its opening balance as the envelope balance');
  assert.equal(offRow.envelopeBalance, null, 'flag-off branch never calls getEnvelope and reports null');
  assert.equal(data.combined.envelopeBalance, 500, 'combined is the sum of the non-null branch values');
});

test('buildCashData: combined.envelopeBalance is null when every branch is null', async () => {
  const r = await Restaurant.create({
    name: 'NoEnvelope',
    owner: { name: 'o', email: `ne${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
  });
  const g = await RestaurantGroup.create({
    name: 'NoEnvGroup',
    owner: { name: 'G', email: `neg${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: r._id, access: 'full' }],
  });
  const data = await buildCashData(g, {});
  assert.equal(data.branches[0].envelopeBalance, null);
  assert.equal(data.combined.envelopeBalance, null);
});
