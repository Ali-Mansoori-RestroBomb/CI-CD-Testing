import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import { createGroup, attachBranch, detachBranch, updateBranchAccess } from '../groupAdmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c){ this.code=c; return this; }, json(b){ this.body=b; return this; } }; }

test('createGroup rejects an email already used by a branch owner', async () => {
  await Restaurant.create({ name: 'X', owner: { name:'o', email:'dup@x.com', phone:'1', passwordHash:'h' } });
  const req = { body: { name: 'C', ownerName: 'G', ownerEmail: 'DUP@x.com', ownerPhone: '9', password: 'secret12' }, user: { id: new mongoose.Types.ObjectId() } };
  const res = mkRes();
  let err;
  await createGroup(req, res, (e) => { err = e; });
  // Answered inline: app.js masks next(err) messages in production.
  assert.equal(err, undefined);
  assert.equal(res.code, 409);
  assert.match(res.body.error, /already/i);
});

test('attach then detach keeps Restaurant.groupId in sync', async () => {
  const r = await Restaurant.create({ name: 'Br', owner: { name:'o', email:`br${Date.now()}@x.com`, phone:'1', passwordHash:'h' } });
  const g = await RestaurantGroup.create({ name: 'C2', owner: { name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' } });

  let res = mkRes();
  await attachBranch({ params: { id: String(g._id) }, body: { restaurantId: String(r._id), access: 'view' } }, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  let rr = await Restaurant.findById(r._id).lean();
  assert.equal(String(rr.groupId), String(g._id));
  let gg = await RestaurantGroup.findById(g._id).lean();
  assert.equal(gg.branches[0].access, 'view');

  res = mkRes();
  await updateBranchAccess({ params: { id: String(g._id), rid: String(r._id) }, body: { access: 'full' } }, res, (e) => { throw e; });
  gg = await RestaurantGroup.findById(g._id).lean();
  assert.equal(gg.branches[0].access, 'full');

  res = mkRes();
  await detachBranch({ params: { id: String(g._id), rid: String(r._id) } }, res, (e) => { throw e; });
  rr = await Restaurant.findById(r._id).lean();
  assert.equal(rr.groupId, null);
});

test('attachBranch rejects a branch already in another group', async () => {
  const r = await Restaurant.create({ name: 'Br2', owner: { name:'o', email:`br2${Date.now()}@x.com`, phone:'1', passwordHash:'h' } });
  const g1 = await RestaurantGroup.create({ name: 'G1', owner: { name:'G', email:`g1${Date.now()}@x.com`, phone:'9', passwordHash:'h' } });
  const g2 = await RestaurantGroup.create({ name: 'G2', owner: { name:'G', email:`g2${Date.now()}@x.com`, phone:'9', passwordHash:'h' } });
  let res = mkRes();
  await attachBranch({ params: { id: String(g1._id) }, body: { restaurantId: String(r._id) } }, res, (e) => { throw e; });
  res = mkRes();
  await attachBranch({ params: { id: String(g2._id) }, body: { restaurantId: String(r._id) } }, res, (e) => { throw e; });
  assert.equal(res.code, 409);
});
