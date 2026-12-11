import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Offer from '../../models/Offer.js';
import Order from '../../models/Order.js';
import OfferRedemption from '../../models/OfferRedemption.js';
import { getGroupOffersReport } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('offers report aggregates redemptions + discount + revenue per offer', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' }, settings:{ timezone:'Asia/Kolkata' } });
  const off = await Offer.create({ restaurantId: rA._id, label:'10% off', type:'percentage', value:10, code:'TEN', startAt:new Date(Date.now()-1e6), endAt:new Date(Date.now()+1e6), isActive:true });
  const o1 = await Order.create({ restaurantId: rA._id, status:'served', total:180, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:200}] });
  const o2 = await Order.create({ restaurantId: rA._id, status:'served', total:270, orderType:'counter', tableType:'counter', createdAt: now, items:[{name:'x',quantity:1,price:300}] });
  await OfferRedemption.create([
    { restaurantId: rA._id, offerId: off._id, orderId: o1._id, discountAmount: 20, redeemedAt: now },
    { restaurantId: rA._id, offerId: off._id, orderId: o2._id, discountAmount: 30, redeemedAt: now },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone:'Asia/Kolkata' });
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, query:{ from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupOffersReport(req, res, (e)=>{throw e;});
  const c = res.body.combined.find((x)=>x.label==='10% off');
  assert.equal(c.redemptions, 2);
  assert.equal(c.discountGiven, 50);
  assert.equal(c.revenueOnOffer, 450);
});
