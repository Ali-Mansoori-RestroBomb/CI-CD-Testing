// Spec 2026-10-04 §4.3 — no owner can mint, edit, reset or remove a peer
// through the executive surface, on either the chain or the superadmin path.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Session from '../models/Session.js';
import {
  listMyMembers, createMyMember, updateMyMember, deactivateMyMember,
  reactivateMyMember, resetMyMemberPassword,
} from './groupTeam.controller.js';
import { updateMember, deactivateMember, resetMemberPassword, listMembers, buildMemberPayload, pickProvided } from './groupAdmin.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (handler, req) => { const res = mkRes(); await handler(req, res, (e) => { throw e; }); return res; };

let chain, ownerA, ownerB, exec;
beforeEach(async () => {
  await Promise.all([GroupMember.deleteMany({}), RestaurantGroup.deleteMany({}), Session.deleteMany({})]);
  chain = await RestaurantGroup.create({ name: 'Chain' });
  ownerA = await GroupMember.create({ groupId: chain._id, email: 'a@x.com', passwordHash: 'hash-a', isOwner: true, title: 'Owner' });
  ownerB = await GroupMember.create({ groupId: chain._id, email: 'b@x.com', passwordHash: 'hash-b', isOwner: true, title: 'Owner' });
  exec = await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'hash-c', title: 'CFO' });
  await Session.create({ userId: ownerB._id, userModel: 'RestaurantGroup', tokenHash: 'b-session' });
});

const asOwnerA = (mid, body = {}) => ({
  user: { id: String(ownerA._id), role: 'group_owner', groupId: String(chain._id), chainTier: 'owner', email: 'a@x.com' },
  params: { mid: String(mid) }, body, headers: {}, ip: '1.1.1.1',
});
const asSuperadmin = (mid, body = {}) => ({
  user: { id: String(new mongoose.Types.ObjectId()), role: 'root', displayName: 'Root' },
  params: { id: String(chain._id), mid: String(mid) }, body, headers: {}, ip: '1.1.1.1',
});

test('builder and picker never carry isOwner', () => {
  const payload = buildMemberPayload({ email: 'x@x.com', isOwner: true }, String(chain._id));
  assert.equal('isOwner' in payload, false);
  assert.equal('isOwner' in pickProvided({ isOwner: true, name: 'n' }, payload), false);
});

test('an owner creating a member with isOwner:true gets an executive', async () => {
  const res = await run(createMyMember, asOwnerA('', { email: 'peer@x.com', password: 'secret123', isOwner: true }));
  assert.equal(res.code, 201);
  const row = await GroupMember.findOne({ email: 'peer@x.com' }).lean();
  assert.equal(row.isOwner, false);
});

test('an owner cannot promote an executive through PATCH', async () => {
  await run(updateMyMember, asOwnerA(exec._id, { isOwner: true, name: 'Promoted?' }));
  assert.equal((await GroupMember.findById(exec._id).lean()).isOwner, false);
});

test('owner A cannot touch owner B through any executive handler', async () => {
  for (const [handler, body] of [
    [updateMyMember, { name: 'Hijacked', email: 'evil@x.com' }],
    [deactivateMyMember, {}],
    [reactivateMyMember, {}],
    [resetMyMemberPassword, { password: 'attacker-pass' }],
  ]) {
    const res = await run(handler, asOwnerA(ownerB._id, body));
    assert.equal(res.code, 404, handler.name);
    assert.equal(res.body.error, 'Member not found');
  }
  const b = await GroupMember.findById(ownerB._id).lean();
  assert.equal(b.email, 'b@x.com');
  assert.equal(b.passwordHash, 'hash-b');
  assert.equal(b.isActive, true);
  assert.equal(await Session.countDocuments({ userId: ownerB._id, isRevoked: false }), 1);
});

test('the superadmin executive routes also refuse owner ids', async () => {
  for (const [handler, body] of [[updateMember, { name: 'x' }], [deactivateMember, {}], [resetMemberPassword, { password: 'whatever12' }]]) {
    const res = await run(handler, asSuperadmin(ownerB._id, body));
    assert.equal(res.code, 404, handler.name);
  }
});

test('member lists never include owners', async () => {
  const mine = await run(listMyMembers, asOwnerA(''));
  assert.deepEqual(mine.body.members.map((m) => m.email), ['cfo@x.com']);
  const admin = await run(listMembers, asSuperadmin(''));
  assert.deepEqual(admin.body.members.map((m) => m.email), ['cfo@x.com']);
});
