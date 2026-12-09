// Deactivation had no inverse anywhere. An owner who deactivated the wrong
// person could not undo it without us.
//
// A real round trip against an in-memory Mongo, following the pattern in
// src/controllers/__tests__/groupAdmin.controller.test.js. Asserting only that
// reactivateMember is exported would prove nothing about whether deactivation
// can actually be undone.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import Session from '../models/Session.js';
import { deactivateMember, reactivateMember } from './groupAdmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

const gid = new mongoose.Types.ObjectId();

test('deactivate then reactivate restores the account', async () => {
  const m = await GroupMember.create({ groupId: gid, email: 'cfo@x.com', passwordHash: 'h', title: 'CFO' });
  await Session.create({ userId: m._id, userModel: 'RestaurantGroup', tokenHash: 'th1', isRevoked: false });

  const req = { params: { id: String(gid), mid: String(m._id) } };

  await deactivateMember(req, mkRes(), (e) => { throw e; });
  const after1 = await GroupMember.findById(m._id).lean();
  assert.equal(after1.isActive, false);
  assert.ok(after1.deactivatedAt, 'deactivatedAt should be stamped');
  const sess = await Session.findOne({ userId: m._id }).lean();
  assert.equal(sess.isRevoked, true, 'deactivating must kill live sessions');

  await reactivateMember(req, mkRes(), (e) => { throw e; });
  const after2 = await GroupMember.findById(m._id).lean();
  assert.equal(after2.isActive, true);
  assert.equal(after2.deactivatedAt, null, 'deactivatedAt must be cleared, not left stale');
});

test('reactivating does NOT resurrect revoked sessions', async () => {
  // A revoked session stays revoked. The member signs in again — otherwise a
  // token that was deliberately killed comes back to life.
  const m = await GroupMember.create({ groupId: gid, email: 'cmo@x.com', passwordHash: 'h' });
  await Session.create({ userId: m._id, userModel: 'RestaurantGroup', tokenHash: 'th2', isRevoked: true, revokedAt: new Date() });
  await reactivateMember({ params: { id: String(gid), mid: String(m._id) } }, mkRes(), (e) => { throw e; });
  const sess = await Session.findOne({ userId: m._id, tokenHash: 'th2' }).lean();
  assert.equal(sess.isRevoked, true);
});

test('a member of another chain cannot be reactivated through this group', async () => {
  const other = await GroupMember.create({
    groupId: new mongoose.Types.ObjectId(), email: 'x@y.com', passwordHash: 'h', isActive: false,
  });
  const res = mkRes();
  await reactivateMember({ params: { id: String(gid), mid: String(other._id) } }, res, (e) => { throw e; });
  assert.equal(res.code, 404);
  const still = await GroupMember.findById(other._id).lean();
  assert.equal(still.isActive, false);
});
