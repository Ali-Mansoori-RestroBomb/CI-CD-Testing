import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import { verifyToken } from '../../services/auth.service.js';
import { resumeGroup } from '../group.controller.js';
import { createOwnerRow } from '../../services/groupOwner.service.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return { code: 200, body: null,
    status(c){ this.code = c; return this; },
    json(b){ this.body = b; return this; },
    cookie(){ return this; } };
}
async function seed() {
  const rA = await Restaurant.create({ name: 'Branch A', city: 'Mumbai', owner: { name: 'o', email: `a${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
  const g = await RestaurantGroup.create({
    name: 'Chain',
    branches: [{ restaurantId: rA._id, access: 'full' }],
  });
  const o = await createOwnerRow({ groupId: g._id, name: 'G', email: `g${Date.now()}@x.com`, passwordHash: 'h' });
  return { g, rA, o };
}

test('resumeGroup re-mints a group_owner token from a branch session', async () => {
  const { g, o } = await seed();
  const req = {
    user: { role: 'owner', groupId: String(g._id), actingAs: 'group', restaurantId: String(g._id), access: 'full', id: String(o._id), groupMemberId: String(o._id), chainTier: 'owner' },
    headers: {}, ip: '1.1.1.1',
  };
  const res = mkRes();
  await resumeGroup(req, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  assert.equal(res.body.user.role, 'group_owner');
  assert.equal(res.body.user.groupId, String(g._id));
  assert.equal(res.body.user.id, String(o._id));
});

test('resumeGroup 403 when not in a group branch session', async () => {
  const req = { user: { role: 'owner' }, headers: {}, ip: '1.1.1.1' };
  const res = mkRes();
  await resumeGroup(req, res, (e) => { throw e; });
  assert.equal(res.code, 403);
  assert.equal(res.body.error, 'Not in a group branch session.');
});

test('resumeGroup 404 when group no longer exists', async () => {
  const missingId = new mongoose.Types.ObjectId().toString();
  const req = { user: { role: 'owner', groupId: missingId, actingAs: 'group', groupMemberId: String(new mongoose.Types.ObjectId()) }, headers: {}, ip: '1.1.1.1' };
  const res = mkRes();
  await resumeGroup(req, res, (e) => { throw e; });
  assert.equal(res.code, 404);
});
