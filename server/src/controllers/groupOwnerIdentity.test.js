import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Session from '../models/Session.js';
import { hashPassword, verifyToken, comparePassword } from '../services/auth.service.js';
import { createOwnerRow } from '../services/groupOwner.service.js';
import { login } from './auth.controller.js';
import { enterBranch, resumeGroup, getGroupMe } from './group.controller.js';
import { changeMyPassword, getTeamMeta } from './groupTeam.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return { code: 200, body: null, cookies: [],
    status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
    cookie(...a) { this.cookies.push(a); return this; }, clearCookie() { return this; } };
}
const run = async (h, req) => { const res = mkRes(); await h({ headers: {}, ip: '1.1.1.1', ...req }, res, (e) => { throw e; }); return res; };

let chain, branchA, branchB, ownerA, ownerB, exec;
beforeEach(async () => {
  await Promise.all([GroupMember, RestaurantGroup, Restaurant, Session].map((m) => m.deleteMany({})));
  branchA = await Restaurant.create({ name: 'A', city: 'Pune', owner: { name: 'o', email: `ra${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
  branchB = await Restaurant.create({ name: 'B', city: 'Pune', owner: { name: 'o', email: `rb${Date.now()}@x.com`, phone: '2', passwordHash: 'h' } });
  chain = await RestaurantGroup.create({ name: 'Chain', branches: [{ restaurantId: branchA._id, access: 'full' }, { restaurantId: branchB._id, access: 'view' }] });
  ownerA = await createOwnerRow({ groupId: chain._id, name: 'Asha', email: 'asha@x.com', phone: '9876500011', passwordHash: await hashPassword('secret123') });
  ownerB = await createOwnerRow({ groupId: chain._id, name: 'Bala', email: 'bala@x.com', passwordHash: await hashPassword('secret456'), title: 'Co-founder' });
  exec = await GroupMember.create({ groupId: chain._id, name: 'Cfo', email: 'cfo@x.com', passwordHash: await hashPassword('secret789'), permissions: ['overview'],
    branches: [{ restaurantId: branchA._id, role: 'custom', access: 'full' }, { restaurantId: branchB._id, role: 'custom', access: 'full' }] });
});

const tokenOf = (res) => verifyToken(res.cookies[0][1]);
const ownerUser = (o) => ({ id: String(o._id), role: 'group_owner', groupId: String(chain._id), chainTier: 'owner', email: o.email });

test('an owner signs in by email and by phone and gets an owner console token for their own row', async () => {
  for (const id of ['asha@x.com', '9876500011']) {
    const res = await run(login, { body: { email: id, password: 'secret123', role: 'owner' } });
    assert.equal(res.code, 200, id);
    assert.equal(res.body.kind, 'group');
    assert.equal(res.body.user.role, 'group_owner');
    const t = tokenOf(res);
    assert.deepEqual([t.id, t.chainTier, t.role, t.groupId], [String(ownerA._id), 'owner', 'group_owner', String(chain._id)]);
    assert.deepEqual(t.groupPerms, []);
  }
});

test('an executive signs in with chainTier member', async () => {
  const t = tokenOf(await run(login, { body: { email: 'cfo@x.com', password: 'secret789' } }));
  assert.deepEqual([t.role, t.chainTier], ['group_member', 'member']);
});

test('a deactivated owner cannot sign in; a deactivated chain refuses both tiers', async () => {
  await GroupMember.updateOne({ _id: ownerB._id }, { $set: { isActive: false } });
  assert.equal((await run(login, { body: { email: 'bala@x.com', password: 'secret456' } })).code, 401);
  await RestaurantGroup.updateOne({ _id: chain._id }, { $set: { isActive: false } });
  for (const [email, password] of [['asha@x.com', 'secret123'], ['cfo@x.com', 'secret789']]) {
    const res = await run(login, { body: { email, password } });
    assert.equal(res.code, 403, email);
    assert.equal(res.body.error, 'Account deactivated.');
  }
});

test('an owner enters a branch as themselves, with the link\'s access, and resumes to the owner console', async () => {
  const entered = await run(enterBranch, { user: ownerUser(ownerA), params: { rid: String(branchB._id) } });
  assert.equal(entered.code, 200);
  const bt = tokenOf(entered);
  assert.deepEqual([bt.id, bt.role, bt.chainTier, bt.groupMemberId, bt.access], [String(ownerA._id), 'owner', 'owner', String(ownerA._id), 'view']);
  assert.ok(await Session.exists({ userId: ownerA._id, userModel: 'Restaurant' }));

  const resumed = await run(resumeGroup, { user: { ...bt } });
  assert.equal(resumed.code, 200);
  const rt = tokenOf(resumed);
  assert.deepEqual([rt.id, rt.role, rt.chainTier], [String(ownerA._id), 'group_owner', 'owner']);
});

test('a deactivated owner cannot enter a branch or resume', async () => {
  const bt = tokenOf(await run(enterBranch, { user: ownerUser(ownerA), params: { rid: String(branchA._id) } }));
  await GroupMember.updateOne({ _id: ownerA._id }, { $set: { isActive: false } });
  assert.equal((await run(enterBranch, { user: ownerUser(ownerA), params: { rid: String(branchA._id) } })).code, 403);
  assert.equal((await run(resumeGroup, { user: bt })).code, 403);
});

test('an executive switching branches from INSIDE a branch gets a member token, never an owner one', async () => {
  const execBranch = { id: String(exec._id), role: 'custom', restaurantId: String(branchA._id), actingAs: 'group',
    groupId: String(chain._id), groupMemberId: String(exec._id), chainTier: 'member' };
  const res = await run(enterBranch, { user: execBranch, params: { rid: String(branchB._id) } });
  assert.equal(res.code, 200);
  const t = tokenOf(res);
  assert.deepEqual([t.role, t.chainTier, t.id], ['custom', 'member', String(exec._id)]);
});

test('a pre-deploy owner branch token (no groupMemberId) cannot resume', async () => {
  const legacy = { id: String(chain._id), role: 'owner', groupId: String(chain._id), actingAs: 'group', restaurantId: String(branchA._id) };
  const res = await run(resumeGroup, { user: legacy });
  assert.equal(res.code, 403);
  assert.match(res.body.error, /Sign in again/);
});

test('getGroupMe reports the tier and the caller\'s own profile', async () => {
  const o = await run(getGroupMe, { user: ownerUser(ownerB) });
  assert.deepEqual([o.body.tier, o.body.member, o.body.me], ['owner', null, { name: 'Bala', title: 'Co-founder' }]);
  const e = await run(getGroupMe, { user: { id: String(exec._id), role: 'group_member', groupId: String(chain._id), chainTier: 'member' } });
  assert.equal(e.body.tier, 'member');
  assert.deepEqual(e.body.member.permissions, ['overview']);
});

test('an owner changes their own password on their own row only', async () => {
  const res = await run(changeMyPassword, { user: ownerUser(ownerA), body: { currentPassword: 'secret123', newPassword: 'changed-99' } });
  assert.equal(res.code, 200);
  assert.ok(await comparePassword('changed-99', (await GroupMember.findById(ownerA._id).lean()).passwordHash));
  assert.ok(await comparePassword('secret456', (await GroupMember.findById(ownerB._id).lean()).passwordHash));
});

test('team meta lists the chain\'s owners without secrets', async () => {
  const res = await run(getTeamMeta, { user: ownerUser(ownerA) });
  assert.deepEqual(res.body.owners.map((o) => o.email), ['asha@x.com', 'bala@x.com']);
  assert.equal(res.body.owners[0].passwordHash, undefined);
  assert.ok(!res.body.owners.some((o) => o.email === 'cfo@x.com'));
});
