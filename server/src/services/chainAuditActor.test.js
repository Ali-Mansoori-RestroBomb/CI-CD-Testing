// resolveActor across every token shape this codebase mints.
//
// Task 1's review found the service had no assertions on resolveActor's OUTPUT
// for any shape — including the in-branch executive, which has caused three
// separate bugs on this branch (the chain gate switching off, the password
// lookup misrouting, and a near-miss in requireChainOwner). The logic was
// correct by inspection; nothing would have caught a regression to it.

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { resolveActor } from './chainAudit.service.js';
import { createOwnerRow } from './groupOwner.service.js';

let mongod, group, cfo;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  group = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'Owner Name', email: 'o@x.com', phone: '1', passwordHash: 'h' },
  });
  cfo = await GroupMember.create({
    groupId: group._id, email: 'cfo@x.com', passwordHash: 'h', name: 'Asha Nair', title: 'CFO',
  });
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

/** Fresh req each time — resolveActor caches on the request object. */
const req = (user) => ({ user });

describe('resolveActor names the right human', () => {
  test('platform admin — by displayName, not email', async () => {
    const a = await resolveActor(req({ role: 'root', id: String(new mongoose.Types.ObjectId()), displayName: 'Root Admin', email: 'root@rb.com' }));
    assert.equal(a.kind, 'superadmin');
    assert.equal(a.name, 'Root Admin', 'the audit row must name the human, not their inbox');
  });

  test('every platform role counts as superadmin', async () => {
    for (const role of ['root', 'superadmin', 'support', 'sales']) {
      const a = await resolveActor(req({ role, displayName: 'X', id: String(new mongoose.Types.ObjectId()) }));
      assert.equal(a.kind, 'superadmin', `${role} must be recorded as us, not as the customer`);
    }
  });

  test('chain owner in the console — resolved from the group document', async () => {
    const a = await resolveActor(req({ role: 'group_owner', chainTier: 'owner', id: String(group._id), groupId: String(group._id) }));
    assert.equal(a.kind, 'owner');
    assert.equal(a.name, 'Owner Name');
  });

  test('chain owner INSIDE a branch is still the owner', async () => {
    // role is 'owner' and actingAs 'group', with NO groupMemberId.
    const a = await resolveActor(req({ role: 'owner', actingAs: 'group', groupId: String(group._id), restaurantId: 'r1', chainTier: 'owner' }));
    assert.equal(a.kind, 'owner');
    assert.equal(a.name, 'Owner Name');
  });

  test('executive in the console — resolved from their member row', async () => {
    const a = await resolveActor(req({ role: 'group_member', id: String(cfo._id), groupId: String(group._id) }));
    assert.equal(a.kind, 'member');
    assert.equal(a.name, 'Asha Nair');
    assert.equal(a.title, 'CFO');
  });

  test('executive INSIDE a branch — the shape that has broken three times', async () => {
    // Their role is now the BRANCH role, not 'group_member'. A bare role check
    // would call this the owner and attribute the CFO's actions to them.
    const a = await resolveActor(req({
      role: 'custom', groupMemberId: String(cfo._id), id: String(cfo._id),
      actingAs: 'group', groupId: String(group._id), restaurantId: 'r1',
    }));
    assert.equal(a.kind, 'member', 'an executive in a branch must not be recorded as the owner');
    assert.equal(a.name, 'Asha Nair');
    assert.equal(a.title, 'CFO');
  });

  test('a CEO-preset executive in a branch carries role "owner" — still a member', async () => {
    const a = await resolveActor(req({
      role: 'owner', groupMemberId: String(cfo._id), id: String(cfo._id),
      actingAs: 'group', groupId: String(group._id),
    }));
    assert.equal(a.kind, 'member', 'groupMemberId decides, not the role string');
  });

  test('someone in no chain at all is NOT labelled the owner', async () => {
    // A plain restaurant manager, and an unauthenticated request. Nothing can
    // reach this today, but a log that answers "the owner" when it does not
    // know is worse than one that says Unknown.
    const staff = await resolveActor(req({ role: 'manager', email: 'manager@resto.com', restaurantId: 'r1' }));
    assert.equal(staff.id, null);
    assert.equal(staff.title, '');
    assert.notEqual(staff.title, 'Owner');

    const anon = await resolveActor(req(undefined));
    assert.equal(anon.name, 'Unknown');
    assert.equal(anon.id, null);
  });

  test('two owners of one chain resolve to themselves, console and branch alike', async () => {
    const g = await RestaurantGroup.create({ name: 'Two owners' });
    const a = await createOwnerRow({ groupId: g._id, name: 'Asha', email: `asha${Date.now()}@x.com`, passwordHash: 'h' });
    const b = await createOwnerRow({ groupId: g._id, name: 'Bala', email: `bala${Date.now()}@x.com`, passwordHash: 'h', title: 'Co-founder' });
    const console_ = await resolveActor(req({ id: String(a._id), role: 'group_owner', groupId: String(g._id), chainTier: 'owner' }));
    assert.deepEqual([console_.kind, String(console_.id), console_.name, console_.title], ['owner', String(a._id), 'Asha', 'Owner']);
    const branch = await resolveActor(req({ id: String(b._id), role: 'owner', groupId: String(g._id), actingAs: 'group', groupMemberId: String(b._id), chainTier: 'owner' }));
    assert.deepEqual([branch.kind, String(branch.id), branch.name, branch.title], ['owner', String(b._id), 'Bala', 'Co-founder']);
  });

  test('an owner token whose row is missing falls back to the legacy group owner name', async () => {
    const g = await RestaurantGroup.create({ name: 'Legacy', owner: { name: 'Old Owner', email: `old${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
    const actor = await resolveActor(req({ id: String(g._id), role: 'group_owner', groupId: String(g._id), chainTier: 'owner' }));
    assert.deepEqual([actor.kind, String(actor.id), actor.name], ['owner', String(g._id), 'Old Owner']);
  });
});
