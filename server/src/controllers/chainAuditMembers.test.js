// These handlers are shared by the superadmin routes and the chain-owner
// routes, so one writer covers both surfaces — and resolveActor is what makes
// the rows tell them apart. An owner must be able to see that WE changed
// something on their chain, or a support fix looks like it came from nowhere.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import { createMember, updateMember, deactivateMember } from './groupAdmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let group;
beforeEach(async () => {
  await Promise.all([GroupMember.deleteMany({}), ChainAuditLog.deleteMany({}), RestaurantGroup.deleteMany({})]);
  group = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'Owner Name', email: 'o@x.com', phone: '1', passwordHash: 'h' },
  });
});

const asOwner = (extra = {}) => ({
  user: { id: String(group._id), role: 'group_owner', chainTier: 'owner', groupId: String(group._id) },
  params: { id: String(group._id) }, body: {}, ...extra,
});

describe('member management is recorded', () => {
  test('creating a member records who created them, by name', async () => {
    await createMember(asOwner({ body: { name: 'Asha', title: 'CFO', email: 'a@x.com', password: 'password1', preset: 'cfo' } }), mkRes(), (e) => { throw e; });
    const rows = await ChainAuditLog.find({ groupId: group._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, 'member.created');
    assert.equal(rows[0].actor.kind, 'owner');
    assert.equal(rows[0].actor.name, 'Owner Name');
    assert.match(rows[0].target.label, /Asha/);
  });

  test('a SUPERADMIN doing the same is recorded as superadmin', async () => {
    // The owner must be able to tell our support action apart from their own.
    await createMember({
      user: { id: new mongoose.Types.ObjectId().toString(), role: 'root', displayName: 'Root Admin' },
      params: { id: String(group._id) },
      body: { name: 'Vik', email: 'v@x.com', password: 'password1' },
    }, mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ groupId: group._id }).lean();
    assert.equal(row.actor.kind, 'superadmin');
    assert.equal(row.actor.name, 'Root Admin');
  });

  test('an edit records the DIFF, not the whole list', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'c@x.com', passwordHash: 'h', permissions: ['overview', 'finance', 'finance:approve'] });
    await updateMember(asOwner({ params: { id: String(group._id), mid: String(m._id) }, body: { permissions: ['overview', 'finance'] } }), mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ action: 'member.updated' }).lean();
    assert.deepEqual(row.changes.removed, ['finance:approve']);
    assert.deepEqual(row.changes.added, []);
  });

  test('a rename records NO access change', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'd@x.com', passwordHash: 'h', permissions: ['overview'] });
    await updateMember(asOwner({ params: { id: String(group._id), mid: String(m._id) }, body: { name: 'New Name' } }), mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ action: 'member.updated' }).lean();
    assert.equal(row.changes?.added, undefined, 'a rename must not read as an access change');
    assert.equal(row.changes?.removed, undefined);
  });

  test('deactivation is recorded', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'e@x.com', passwordHash: 'h' });
    await deactivateMember(asOwner({ params: { id: String(group._id), mid: String(m._id) } }), mkRes(), (e) => { throw e; });
    assert.ok(await ChainAuditLog.findOne({ action: 'member.deactivated' }));
  });

  test('a failed action writes NO row', async () => {
    // Nothing happened, so the timeline must not claim it did.
    const other = await GroupMember.create({ groupId: new mongoose.Types.ObjectId(), email: 'f@x.com', passwordHash: 'h' });
    await deactivateMember(asOwner({ params: { id: String(group._id), mid: String(other._id) } }), mkRes(), (e) => { throw e; });
    assert.equal(await ChainAuditLog.countDocuments({}), 0);
  });
});
