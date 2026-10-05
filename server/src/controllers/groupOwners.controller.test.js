import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Session from '../models/Session.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { comparePassword } from '../services/auth.service.js';
import {
  listGroupOwners, createGroupOwner, updateGroupOwner, deactivateGroupOwner,
  reactivateGroupOwner, resetGroupOwnerPassword,
} from './groupOwners.controller.js';
import { createGroup, getGroup, listGroups } from './groupAdmin.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (handler, req) => { const res = mkRes(); let err; await handler(req, res, (e) => { err = e; }); if (err) { res.code = err.status || 500; res.body = { error: err.message }; } return res; };
const admin = { id: String(new mongoose.Types.ObjectId()), role: 'root', displayName: 'Asha' };
const req = (params, body = {}) => ({ user: admin, params, body, headers: {}, ip: '1.1.1.1' });

let chain;
beforeEach(async () => {
  await Promise.all([GroupMember, RestaurantGroup, Session, ChainAuditLog, Restaurant, Staff].map((m) => m.deleteMany({})));
  chain = await RestaurantGroup.create({ name: 'Chain' });
});
const gid = () => String(chain._id);
const addOwner = (body) => run(createGroupOwner, req({ id: gid() }, { password: 'secret123', ...body }));

test('create: owner row with empty access, default title, audit row, no hash in the response', async () => {
  const res = await addOwner({ name: 'Ravi', email: 'Ravi@X.com', phone: '+91 98765 43210' });
  assert.equal(res.code, 201);
  assert.equal(res.body.owner.passwordHash, undefined);
  const row = await GroupMember.findOne({ email: 'ravi@x.com' }).lean();
  assert.equal(row.isOwner, true);
  assert.equal(row.title, 'Owner');
  assert.equal(row.phone, '9876543210');
  assert.deepEqual([row.permissions, row.branches], [[], []]);
  assert.ok(await comparePassword('secret123', row.passwordHash));
  const audit = await ChainAuditLog.findOne({ action: 'owner.created' }).lean();
  assert.equal(audit.actor.kind, 'superadmin');
  assert.equal(audit.target.type, 'owner');
});

test('create: needs an identity and a password; refuses a taken email; 404 for a missing group', async () => {
  assert.equal((await addOwner({ name: 'No id' })).code, 400);
  assert.equal((await run(createGroupOwner, req({ id: gid() }, { email: 'a@x.com', password: 'short' }))).code, 400);
  await GroupMember.create({ groupId: chain._id, email: 'taken@x.com', passwordHash: 'h' });
  const clash = await addOwner({ email: 'taken@x.com' });
  assert.equal(clash.code, 409);
  assert.ok(clash.body.error && clash.body.error !== 'Something went wrong', 'the reason reaches the superadmin via res, not next(err)');
  assert.equal((await run(createGroupOwner, req({ id: String(new mongoose.Types.ObjectId()) }, { email: 'n@x.com', password: 'secret123' }))).code, 404);
});

test('list returns owners only, oldest first, without secrets', async () => {
  await addOwner({ email: 'first@x.com' });
  await addOwner({ email: 'second@x.com' });
  await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'h' });
  const res = await run(listGroupOwners, req({ id: gid() }));
  assert.deepEqual(res.body.owners.map((o) => o.email), ['first@x.com', 'second@x.com']);
  assert.equal(res.body.owners[0].passwordHash, undefined);
});

test('update: edits identity fields only; unchanged email is not a clash; executive id is 404', async () => {
  const { body } = await addOwner({ name: 'Old', email: 'o@x.com' });
  const oid = String(body.owner._id);
  const res = await run(updateGroupOwner, req({ id: gid(), oid }, { name: 'New', email: 'o@x.com', title: 'Co-founder', isOwner: false, permissions: ['finance'] }));
  assert.equal(res.code, 200);
  const row = await GroupMember.findById(oid).lean();
  assert.deepEqual([row.name, row.title, row.isOwner, row.permissions], ['New', 'Co-founder', true, []]);
  const exec = await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'h' });
  assert.equal((await run(updateGroupOwner, req({ id: gid(), oid: String(exec._id) }, { name: 'x' }))).code, 404);
  assert.equal((await run(updateGroupOwner, req({ id: gid(), oid }, { email: '' }))).code, 400, 'removing the only identity is refused');
});

test('deactivate: refuses the last active owner of an active chain and leaves them active', async () => {
  const { body } = await addOwner({ email: 'solo@x.com' });
  const res = await run(deactivateGroupOwner, req({ id: gid(), oid: String(body.owner._id) }));
  assert.equal(res.code, 409);
  assert.equal(res.body.code, 'LAST_OWNER');
  assert.equal(res.body.error, 'A chain needs at least one active owner. Add another owner first, or deactivate the chain.');
  assert.equal((await GroupMember.findById(body.owner._id).lean()).isActive, true);
});

test('deactivate: allowed with a second owner — revokes sessions, audits; then the remaining one is protected', async () => {
  const a = (await addOwner({ email: 'a@x.com' })).body.owner;
  const b = (await addOwner({ email: 'b@x.com' })).body.owner;
  await Session.create({ userId: a._id, userModel: 'RestaurantGroup', tokenHash: 'ta' });
  const first = await run(deactivateGroupOwner, req({ id: gid(), oid: String(a._id) }));
  assert.equal(first.code, 200);
  assert.equal(await Session.countDocuments({ userId: a._id, isRevoked: false }), 0);
  assert.ok(await ChainAuditLog.exists({ action: 'owner.deactivated' }));
  const second = await run(deactivateGroupOwner, req({ id: gid(), oid: String(b._id) }));
  assert.equal(second.code, 409, 'the sequential half of a race leaves one owner standing');
  assert.equal((await GroupMember.findById(b._id).lean()).isActive, true);
});

test('deactivate: re-deactivating an already-inactive owner still revokes live sessions', async () => {
  const a = (await addOwner({ email: 'a@x.com' })).body.owner;
  await addOwner({ email: 'b@x.com' });
  assert.equal((await run(deactivateGroupOwner, req({ id: gid(), oid: String(a._id) }))).code, 200);
  await Session.create({ userId: a._id, userModel: 'RestaurantGroup', tokenHash: 'late' }); // a failed first revoke
  assert.equal(await Session.countDocuments({ userId: a._id, isRevoked: false }), 1);
  assert.equal((await run(deactivateGroupOwner, req({ id: gid(), oid: String(a._id) }))).code, 200);
  assert.equal(await Session.countDocuments({ userId: a._id, isRevoked: false }), 0);
});

test('deactivate: the last owner of an INACTIVE chain may go', async () => {
  const { body } = await addOwner({ email: 'solo@x.com' });
  await RestaurantGroup.updateOne({ _id: chain._id }, { $set: { isActive: false } });
  assert.equal((await run(deactivateGroupOwner, req({ id: gid(), oid: String(body.owner._id) }))).code, 200);
});

test('reactivate restores the account but not sessions; reset-password revokes sessions', async () => {
  const a = (await addOwner({ email: 'a@x.com' })).body.owner;
  await addOwner({ email: 'b@x.com' });
  await run(deactivateGroupOwner, req({ id: gid(), oid: String(a._id) }));
  const r = await run(reactivateGroupOwner, req({ id: gid(), oid: String(a._id) }));
  assert.equal(r.code, 200);
  assert.equal((await GroupMember.findById(a._id).lean()).isActive, true);
  await Session.create({ userId: a._id, userModel: 'RestaurantGroup', tokenHash: 'ta2' });
  const p = await run(resetGroupOwnerPassword, req({ id: gid(), oid: String(a._id) }, { password: 'brand-new-1' }));
  assert.equal(p.code, 200);
  assert.ok(await comparePassword('brand-new-1', (await GroupMember.findById(a._id).lean()).passwordHash));
  assert.equal(await Session.countDocuments({ userId: a._id, isRevoked: false }), 0);
  assert.ok(await ChainAuditLog.exists({ action: 'owner.password_reset' }));
  assert.ok(await ChainAuditLog.exists({ action: 'owner.reactivated' }));
});

test('createGroup creates the first owner row and no embedded owner; getGroup and listGroups show owners', async () => {
  const res = await run(createGroup, req({}, { name: 'New Chain', ownerName: 'Meera', ownerEmail: 'Meera@X.com', ownerPhone: '9876500000', password: 'secret123' }));
  assert.equal(res.code, 201);
  const g = await RestaurantGroup.findById(res.body.id).lean();
  assert.equal(g.owner?.email, undefined);
  const owner = await GroupMember.findOne({ groupId: g._id, isOwner: true }).lean();
  assert.equal(owner.email, 'meera@x.com');
  const detail = await run(getGroup, req({ id: String(g._id) }));
  assert.deepEqual(detail.body.owners.map((o) => o.email), ['meera@x.com']);
  assert.equal(detail.body.owner, undefined);
  const list = await run(listGroups, req({}));
  const row = list.body.groups.find((x) => x.id === String(g._id));
  assert.deepEqual([row.ownerEmail, row.ownerCount], ['meera@x.com', 1]);
});

test('createGroup refuses an identity already used by an executive, and leaves no group behind', async () => {
  await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'h' });
  const before = await RestaurantGroup.countDocuments();
  const res = await run(createGroup, req({}, { name: 'Dup', ownerName: 'X', ownerEmail: 'cfo@x.com', ownerPhone: '9876500001', password: 'secret123' }));
  assert.equal(res.code, 409);
  assert.equal(await RestaurantGroup.countDocuments(), before);
});
