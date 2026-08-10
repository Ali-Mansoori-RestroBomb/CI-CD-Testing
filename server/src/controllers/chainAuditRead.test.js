// The history is the record of who holds power, so it belongs to the person
// who grants it. Owner-only, and NOT a permission — no tick may reveal it.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainAuditLog from '../models/ChainAuditLog.js';
import { listMyHistory } from './groupTeam.controller.js';
import { canAccessGroupPath, ALL_GROUP_PERMISSION_KEYS, OWNER_ONLY_MODULE, groupModuleForPath } from '../config/groupModules.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

const gidA = new mongoose.Types.ObjectId();
const gidB = new mongoose.Types.ObjectId();

beforeEach(async () => {
  await ChainAuditLog.deleteMany({});
  const base = { actor: { kind: 'owner', name: 'O' }, target: { type: 'member' } };
  await ChainAuditLog.create({ ...base, groupId: gidA, action: 'member.created' });
  await ChainAuditLog.create({ ...base, groupId: gidB, action: 'member.deactivated' });
});

describe('owner-only, by both gates', () => {
  test('no tick list opens it — not even every key at once', () => {
    for (const m of ['GET']) {
      assert.equal(canAccessGroupPath(ALL_GROUP_PERMISSION_KEYS, '/group/history', m), false);
    }
  });

  test('it maps to the owner-only sentinel, so the drift guard sees it', () => {
    assert.equal(groupModuleForPath('/group/history'), OWNER_ONLY_MODULE);
  });
});

describe('reading is scoped to your own chain', () => {
  test('chain A sees only chain A', async () => {
    const res = mkRes();
    await listMyHistory({ user: { groupId: String(gidA), role: 'group_owner' }, query: {} }, res, (e) => { throw e; });
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].action, 'member.created');
  });

  test('a memberId filter cannot widen the scope', async () => {
    // The filter narrows within your chain; it must never reach outside it.
    const foreign = await ChainAuditLog.findOne({ groupId: gidB }).lean();
    const res = mkRes();
    await listMyHistory(
      { user: { groupId: String(gidA), role: 'group_owner' }, query: { memberId: String(foreign._id) } },
      res, (e) => { throw e; }
    );
    assert.equal(res.body.entries.length, 0);
  });
});
