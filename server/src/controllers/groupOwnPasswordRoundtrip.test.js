// Both chain identities reach POST /group/me/password, and their credentials
// live in different places: an executive is a GroupMember row keyed by their
// own _id, while the chain OWNER is a GroupMember row too (isOwner: true, spec 2026-10-04).
//
// The first implementation looked only in GroupMember, so the owner was 404'd
// off their own account — which the spec explicitly promises them. These are
// round trips against a real database because the bug was entirely in which
// document got loaded; no amount of shape-checking would have found it.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Session from '../models/Session.js';
import { hashPassword, comparePassword } from '../services/auth.service.js';
import { createOwnerRow } from '../services/groupOwner.service.js';
import { changeMyPassword } from './groupTeam.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

test('an executive changes their own password', async () => {
  const gid = new mongoose.Types.ObjectId();
  const m = await GroupMember.create({ groupId: gid, email: 'cfo@x.com', passwordHash: await hashPassword('oldpass123') });
  const res = mkRes();
  await changeMyPassword(
    { user: { id: String(m._id), role: 'group_member', groupId: String(gid) }, body: { currentPassword: 'oldpass123', newPassword: 'newpass123' } },
    res, (e) => { throw e; }
  );
  assert.equal(res.code, 200);
  const after = await GroupMember.findById(m._id);
  assert.equal(await comparePassword('newpass123', after.passwordHash), true);
});

test('the CHAIN OWNER changes their own password', async () => {
  // The token's `id` is the GROUP id, not a GroupMember id. Looking only in
  // GroupMember 404s here.
  const g = await RestaurantGroup.create({ name: 'Chain' });
  const owner = await createOwnerRow({ groupId: g._id, name: 'O', email: 'o@x.com', passwordHash: await hashPassword('ownerpass1') });
  const res = mkRes();
  await changeMyPassword(
    { user: { id: String(owner._id), role: 'group_owner', chainTier: 'owner', groupId: String(g._id) }, body: { currentPassword: 'ownerpass1', newPassword: 'ownerpass2' } },
    res, (e) => { throw e; }
  );
  assert.equal(res.code, 200, `owner was refused: ${JSON.stringify(res.body)}`);
  const after = await GroupMember.findById(owner._id);
  assert.equal(await comparePassword('ownerpass2', after.passwordHash), true);
});

test('an executive INSIDE a branch still reaches their own account', async () => {
  // Their role is now the branch role, so a bare role check would misroute
  // them to the RestaurantGroup lookup and fail.
  const gid = new mongoose.Types.ObjectId();
  const m = await GroupMember.create({ groupId: gid, email: 'rnd@x.com', passwordHash: await hashPassword('rndpass123') });
  const res = mkRes();
  await changeMyPassword(
    { user: { id: String(m._id), role: 'custom', groupMemberId: String(m._id), actingAs: 'group', groupId: String(gid) },
      body: { currentPassword: 'rndpass123', newPassword: 'rndpass456' } },
    res, (e) => { throw e; }
  );
  assert.equal(res.code, 200);
});

test('the wrong current password is refused, for both identities', async () => {
  const gid = new mongoose.Types.ObjectId();
  const m = await GroupMember.create({ groupId: gid, email: 'cmo@x.com', passwordHash: await hashPassword('realpass12') });
  const r1 = mkRes();
  await changeMyPassword(
    { user: { id: String(m._id), role: 'group_member', groupId: String(gid) }, body: { currentPassword: 'wrong', newPassword: 'newpass123' } },
    r1, (e) => { throw e; }
  );
  assert.equal(r1.code, 401);
  // …and the hash is untouched.
  assert.equal(await comparePassword('realpass12', (await GroupMember.findById(m._id)).passwordHash), true);

  const g = await RestaurantGroup.create({ name: 'C2' });
  const owner2 = await createOwnerRow({ groupId: g._id, name: 'O', email: 'o2@x.com', passwordHash: await hashPassword('ownerreal1') });
  const r2 = mkRes();
  await changeMyPassword(
    { user: { id: String(owner2._id), role: 'group_owner', chainTier: 'owner', groupId: String(g._id) }, body: { currentPassword: 'nope', newPassword: 'newpass123' } },
    r2, (e) => { throw e; }
  );
  assert.equal(r2.code, 401);
});

test('other sessions are revoked, the caller\'s own survives', async () => {
  const gid = new mongoose.Types.ObjectId();
  const m = await GroupMember.create({ groupId: gid, email: 'coo@x.com', passwordHash: await hashPassword('coopass123') });
  await Session.create({ userId: m._id, userModel: 'RestaurantGroup', tokenHash: 'mine', isRevoked: false });
  await Session.create({ userId: m._id, userModel: 'RestaurantGroup', tokenHash: 'other', isRevoked: false });

  await changeMyPassword(
    { user: { id: String(m._id), role: 'group_member', groupId: String(gid) }, tokenHash: 'mine',
      body: { currentPassword: 'coopass123', newPassword: 'coopass456' } },
    mkRes(), (e) => { throw e; }
  );
  assert.equal((await Session.findOne({ tokenHash: 'mine' })).isRevoked, false, 'the tab you used must stay signed in');
  assert.equal((await Session.findOne({ tokenHash: 'other' })).isRevoked, true, 'every other device must be signed out');
});
