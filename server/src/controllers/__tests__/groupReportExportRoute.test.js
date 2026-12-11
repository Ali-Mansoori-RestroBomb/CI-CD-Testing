import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { exportGroupReport } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return {
    code: 200,
    headers: {},
    sentBody: null,
    status(c) { this.code = c; return this; },
    json(b) { this.sentBody = b; return this; },
    setHeader(k, v) { this.headers[k] = v; return this; },
    send(b) { this.sentBody = b; return this; },
  };
}

test('exportGroupReport csv for leaderboard includes branch name and date range', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name: 'Bandra Branch', owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' }, settings: { timezone: 'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status: 'served', total: 100, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 100 }] },
  ]);
  const g = await RestaurantGroup.create({ name: 'MyChain', owner: { name: 'G', email: `g${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' }, branches: [{ restaurantId: rA._id, access: 'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, params: { report: 'leaderboard' }, query: { format: 'csv', from: ymd, to: ymd } };
  const res = mkRes();
  await exportGroupReport(req, res, (e) => { throw e; });
  assert.equal(res.headers['Content-Type'], 'text/csv');
  assert.match(res.sentBody, /Bandra Branch/);
  assert.match(res.headers['Content-Disposition'], new RegExp(`chain_leaderboard_${ymd}_${ymd}\\.csv`));
});

test('exportGroupReport rejects unknown report with 400', async () => {
  const req = { user: { role: 'group_owner', groupId: new mongoose.Types.ObjectId().toString() }, params: { report: 'bogus' }, query: {} };
  const res = mkRes();
  await exportGroupReport(req, res, (e) => { throw e; });
  assert.equal(res.code, 400);
});
