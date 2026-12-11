import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from './GroupMember.js';
import RestaurantGroup from './RestaurantGroup.js';
import ChainAuditLog from './ChainAuditLog.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([GroupMember.deleteMany({}), RestaurantGroup.deleteMany({})]); });

const gid = () => new mongoose.Types.ObjectId();

test('isOwner defaults to false', async () => {
  const m = await GroupMember.create({ groupId: gid(), email: 'a@x.com', passwordHash: 'h' });
  assert.equal(m.isOwner, false);
});

test('isOwner can be set at creation', async () => {
  const m = await GroupMember.create({ groupId: gid(), email: 'o@x.com', passwordHash: 'h', isOwner: true });
  assert.equal(m.isOwner, true);
});

test('isOwner cannot be flipped by updateOne, findOneAndUpdate or save', async () => {
  const exec = await GroupMember.create({ groupId: gid(), email: 'e@x.com', passwordHash: 'h' });
  await GroupMember.updateOne({ _id: exec._id }, { $set: { isOwner: true } });
  await GroupMember.findOneAndUpdate({ _id: exec._id }, { $set: { isOwner: true } });
  const doc = await GroupMember.findById(exec._id);
  doc.isOwner = true;
  await doc.save();
  assert.equal((await GroupMember.findById(exec._id).lean()).isOwner, false);

  const owner = await GroupMember.create({ groupId: gid(), email: 'o2@x.com', passwordHash: 'h', isOwner: true });
  await GroupMember.updateOne({ _id: owner._id }, { $set: { isOwner: false } });
  assert.equal((await GroupMember.findById(owner._id).lean()).isOwner, true);
});

test('a group can be created without the legacy embedded owner, twice', async () => {
  await RestaurantGroup.syncIndexes();
  await RestaurantGroup.create({ name: 'One' });
  await RestaurantGroup.create({ name: 'Two' });
  assert.equal(await RestaurantGroup.countDocuments(), 2);
});

test('the audit log accepts owner actions and the owner target type', async () => {
  const row = new ChainAuditLog({
    groupId: gid(), actor: { kind: 'superadmin', name: 'Asha' },
    action: 'owner.created', target: { type: 'owner', id: gid(), label: 'Ravi (Owner)' },
  });
  await row.validate();
  for (const action of ['owner.updated', 'owner.deactivated', 'owner.reactivated', 'owner.password_reset']) {
    row.action = action;
    await row.validate();
  }
});
