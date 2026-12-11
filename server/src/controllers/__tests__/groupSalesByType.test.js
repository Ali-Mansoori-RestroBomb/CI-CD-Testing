import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupSalesReportByType } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

async function seedTwoBranches() {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', city:'Mumbai', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name:'B', city:'Pune', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status:'served', total:300, paymentMethod:'cash', orderType:'counter', tableType:'counter', createdAt: now, payment: { status: 'paid', method: 'cash', paidAt: now }, items:[{ name:'Tea', quantity:2, price:150 }] },
    { restaurantId: rB._id, status:'served', total:200, paymentMethod:'upi', orderType:'counter', tableType:'counter', createdAt: now, payment: { status: 'paid', method: 'upi', paidAt: now }, items:[{ name:'Tea', quantity:1, price:200 }] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  return { g, ymd };
}

test('sales summary type merges two branches', async () => {
  const { g, ymd } = await seedTwoBranches();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, params:{ type:'summary' }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupSalesReportByType(req, res, (e)=>{throw e;});
  assert.equal(res.body.type, 'summary');
  assert.equal(res.body.combined.netSales, 500);
  assert.equal(res.body.combined.orders, 2);
  assert.equal(res.body.branches.length, 2);
});

test('sales items type merges by name', async () => {
  const { g, ymd } = await seedTwoBranches();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, params:{ type:'items' }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupSalesReportByType(req, res, (e)=>{throw e;});
  const tea = res.body.combined.items.find((i)=>i.name==='Tea');
  assert.equal(tea.qty, 3);
});

test('unknown type → 400', async () => {
  const { g } = await seedTwoBranches();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, params:{ type:'nope' }, query:{} };
  const res = mkRes();
  await getGroupSalesReportByType(req, res, (e)=>{throw e;});
  assert.equal(res.code, 400);
});
