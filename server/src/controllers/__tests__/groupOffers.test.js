import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Offer from '../../models/Offer.js';
import { getGroupOffers, createGroupOffers, toggleGroupOffers } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

async function seed() {
  const rA = await Restaurant.create({ name:'A', owner:{ name:'o', email:`a${Date.now()}${Math.random()}@x.com`, phone:'1', passwordHash:'h' } });
  const rB = await Restaurant.create({ name:'B', owner:{ name:'o', email:`b${Date.now()}${Math.random()}@x.com`, phone:'2', passwordHash:'h' } });
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}${Math.random()}@x.com`, phone:'9', passwordHash:'h' }, branches:[{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  return { g, rA, rB };
}

test('create fans out to full branches, skips view-only', async () => {
  const { g, rA, rB } = await seed();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, body:{ label:'10% off', type:'percentage', value:10, startAt:new Date().toISOString(), endAt:new Date(Date.now()+86400e3).toISOString(), restaurantIds:[String(rA._id), String(rB._id)] } };
  const res = mkRes();
  await createGroupOffers(req, res, (e)=>{throw e;});
  assert.equal(res.body.created.length, 1);
  assert.equal(String(res.body.created[0].restaurantId), String(rA._id));
  assert.equal(res.body.skipped.find((s)=>String(s.restaurantId)===String(rB._id)).reason, 'view-only');
  assert.equal(await Offer.countDocuments({ restaurantId: rA._id }), 1);
  assert.equal(await Offer.countDocuments({ restaurantId: rB._id }), 0);
});

test('item-scoped fan-out rejected 400', async () => {
  const { g, rA } = await seed();
  const req = { user:{ role:'group_owner', groupId:String(g._id) }, body:{ label:'x', type:'combo', comboItems:[{itemId:'a'},{itemId:'b'}], comboPrice:1, startAt:new Date().toISOString(), endAt:new Date(Date.now()+1e6).toISOString(), restaurantIds:[String(rA._id)] } };
  const res = mkRes();
  await createGroupOffers(req, res, (e)=>{throw e;});
  assert.equal(res.code, 400);
});

test('getGroupOffers lists per branch; toggle flips isActive', async () => {
  const { g, rA } = await seed();
  const o = await Offer.create({ restaurantId: rA._id, label:'x', type:'percentage', value:5, startAt:new Date(), endAt:new Date(Date.now()+1e6), isActive:true });
  let res = mkRes();
  await getGroupOffers({ user:{ role:'group_owner', groupId:String(g._id) } }, res, (e)=>{throw e;});
  const branchA = res.body.branches.find((b)=>String(b.restaurantId)===String(rA._id));
  assert.equal(branchA.offers.length, 1);
  res = mkRes();
  await toggleGroupOffers({ user:{ role:'group_owner', groupId:String(g._id) }, body:{ pairs:[{ restaurantId:String(rA._id), offerId:String(o._id) }], isActive:false } }, res, (e)=>{throw e;});
  assert.equal(res.body.updated.length, 1);
  assert.equal((await Offer.findById(o._id)).isActive, false);
});
