import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Expense from '../../models/Expense.js';
import { getGroupExpenseReport } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('group expense report sums across branches', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Expense.create([
    { restaurantId: rA._id, type:'expense', amount: 100, paymentMode:'cash', occurredAt: now },
    { restaurantId: rB._id, type:'expense', amount: 40, paymentMode:'upi', occurredAt: now },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupExpenseReport(req, res, (e)=>{throw e;});
  assert.equal(res.body.totals.expense, 140);
  assert.equal(res.body.totals.branchCount, 2);
});
