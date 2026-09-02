// Tenant isolation for the chain-owner Team surface.
//
// The review of Tasks 2-3 confirmed this holds by building the reproduction by
// hand — chain A's token paired with chain B's member id, across every adapted
// handler. It held, but nothing in the suite pinned it, so the next refactor
// could break it silently. This file turns that one-off verification into a
// standing one.
//
// The guarantee: the group id comes from the TOKEN, never the URL. Every
// handler constrains on it, so a chain owner cannot read, edit, deactivate,
// reactivate or reset the password of anyone outside their own chain.

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import {
  listMyMembers, updateMyMember, deactivateMyMember,
  reactivateMyMember, resetMyMemberPassword, getTeamMeta,
} from './groupTeam.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let chainA, chainB, victim;

beforeEach(async () => {
  await Promise.all([GroupMember.deleteMany({}), RestaurantGroup.deleteMany({})]);
  chainA = await RestaurantGroup.create({ name: 'Chain A', owner: { name: 'A', email: 'a@x.com', phone: '1', passwordHash: 'h' } });
  chainB = await RestaurantGroup.create({ name: 'Chain B', owner: { name: 'B', email: 'b@x.com', phone: '2', passwordHash: 'h' } });
  // Chain B's CFO — the account chain A's owner must never be able to touch.
  victim = await GroupMember.create({
    groupId: chainB._id, email: 'cfo@b.com', passwordHash: 'original-hash',
    title: 'CFO', permissions: ['overview', 'finance'], isActive: true,
  });
});

/** A request as chain A's owner, aimed at whatever id is passed. */
const asChainA = (mid, body = {}) => ({
  user: { id: String(chainA._id), role: 'group_owner', groupId: String(chainA._id) },
  params: { mid: String(mid) },
  body,
});

test('listing returns only this chain\'s members', async () => {
  await GroupMember.create({ groupId: chainA._id, email: 'own@a.com', passwordHash: 'h' });
  const res = mkRes();
  await listMyMembers(asChainA(victim._id), res, (e) => { throw e; });
  const emails = (res.body.members || []).map((m) => m.email);
  assert.deepEqual(emails, ['own@a.com']);
  assert.equal(emails.includes('cfo@b.com'), false, 'another chain\'s member leaked into the list');
});

test('editing another chain\'s member is refused and changes nothing', async () => {
  const res = mkRes();
  await updateMyMember(asChainA(victim._id, { title: 'PWNED', permissions: [] }), res, (e) => { throw e; });
  assert.equal(res.code, 404);
  const after = await GroupMember.findById(victim._id).lean();
  assert.equal(after.title, 'CFO');
  assert.deepEqual(after.permissions, ['overview', 'finance']);
});

test('deactivating another chain\'s member is refused', async () => {
  const res = mkRes();
  await deactivateMyMember(asChainA(victim._id), res, (e) => { throw e; });
  assert.equal(res.code, 404);
  assert.equal((await GroupMember.findById(victim._id).lean()).isActive, true);
});

test('reactivating another chain\'s member is refused', async () => {
  await GroupMember.updateOne({ _id: victim._id }, { $set: { isActive: false, deactivatedAt: new Date() } });
  const res = mkRes();
  await reactivateMyMember(asChainA(victim._id), res, (e) => { throw e; });
  assert.equal(res.code, 404);
  assert.equal((await GroupMember.findById(victim._id).lean()).isActive, false);
});

test('resetting another chain\'s member password is refused, and the hash survives', async () => {
  // This handler had no dedicated coverage anywhere before now, and the new
  // self-serve route made it reachable from a second surface.
  const res = mkRes();
  await resetMyMemberPassword(asChainA(victim._id, { password: 'attacker123' }), res, (e) => { throw e; });
  assert.equal(res.code, 404);
  assert.equal((await GroupMember.findById(victim._id).lean()).passwordHash, 'original-hash');
});

test('the editor metadata describes only this chain', async () => {
  const res = mkRes();
  await getTeamMeta(asChainA(victim._id), res, (e) => { throw e; });
  assert.ok(res.body.presets, 'presets should be returned');
  assert.deepEqual(res.body.branches, [], 'chain A has no branches; chain B\'s must not appear');
});

test('a forged params.id cannot redirect the query', async () => {
  // Express never populates :id on these routes — there is no such segment —
  // but groupScopedReq overwrites it from the token regardless. This pins that
  // defence rather than relying on the route shape staying as it is.
  const req = asChainA(victim._id);
  req.params.id = String(chainB._id);
  const res = mkRes();
  await updateMyMember({ ...req, body: { title: 'PWNED' } }, res, (e) => { throw e; });
  assert.equal(res.code, 404);
  assert.equal((await GroupMember.findById(victim._id).lean()).title, 'CFO');
});
