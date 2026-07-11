import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import { verifyToken } from '../../services/auth.service.js';
import { getGroupMe, enterBranch } from '../group.controller.js';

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
  const rB = await Restaurant.create({ name: 'Branch B', city: 'Pune', owner: { name: 'o', email: `b${Date.now()}@x.com`, phone: '2', passwordHash: 'h' } });
  const g = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'G', email: `g${Date.now()}@x.com`, phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: rA._id, access: 'full' }, { restaurantId: rB._id, access: 'view' }],
  });
  return { g, rA, rB };
}

test('getGroupMe returns branches with access', async () => {
  const { g } = await seed();
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, headers: {} };
  const res = mkRes();
  await getGroupMe(req, res, (e) => { throw e; });
  assert.equal(res.body.branches.length, 2);
  const accessById = Object.fromEntries(res.body.branches.map(b => [b.name, b.access]));
  assert.equal(accessById['Branch A'], 'full');
  assert.equal(accessById['Branch B'], 'view');
});

test('enterBranch mints a scoped owner token with access', async () => {
  const { g, rB } = await seed();
  const req = { user: { role: 'group_owner', groupId: String(g._id), id: String(g._id) }, params: { rid: String(rB._id) }, headers: {}, ip: '1.1.1.1' };
  const res = mkRes();
  await enterBranch(req, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  const payload = verifyToken(res.body.token);
  assert.equal(payload.role, 'owner');
  assert.equal(String(payload.restaurantId), String(rB._id));
  assert.equal(payload.access, 'view');
  assert.equal(payload.actingAs, 'group');
});

test('enterBranch 403 for non-member branch', async () => {
  const { g } = await seed();
  const stranger = await Restaurant.create({ name: 'Other', owner: { name: 'o', email: `z${Date.now()}@x.com`, phone: '3', passwordHash: 'h' } });
  const req = { user: { role: 'group_owner', groupId: String(g._id), id: String(g._id) }, params: { rid: String(stranger._id) }, headers: {}, ip: '1' };
  const res = mkRes();
  await enterBranch(req, res, (e) => { throw e; });
  assert.equal(res.code, 403);
});
