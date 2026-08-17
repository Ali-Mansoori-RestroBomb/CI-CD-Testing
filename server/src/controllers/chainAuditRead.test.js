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
    // The fixtures MUST carry a target.id for this to prove anything. The
    // first version used rows without one, so the query returned 0 whether or
    // not the groupId clause was present — it passed with the isolation
    // removed, which is the one thing a tenancy test must never do.
    const foreignMemberId = new mongoose.Types.ObjectId();
    await ChainAuditLog.create({
      groupId: gidB, action: 'member.updated',
      actor: { kind: 'owner', name: 'B owner' },
      target: { type: 'member', id: foreignMemberId, label: 'Chain B CFO' },
    });
    // Sanity: that row really is findable by this memberId when unscoped.
    assert.equal(await ChainAuditLog.countDocuments({ 'target.id': foreignMemberId }), 1);

    const res = mkRes();
    await listMyHistory(
      { user: { groupId: String(gidA), role: 'group_owner' }, query: { memberId: String(foreignMemberId) } },
      res, (e) => { throw e; }
    );
    assert.equal(res.body.entries.length, 0, "chain A reached chain B's rows through memberId");
  });

  test('the payload carries no RestroBomb internals', async () => {
    // The reason this is a separate collection from the platform AuditLog is
    // that customers read it. `.lean()` with no projection handed the owner
    // `ip` — a support engineer's address on a support row — and `actor.id`,
    // which for the same row is an internal Admin _id.
    await ChainAuditLog.create({
      groupId: gidA, action: 'member.created',
      actor: { kind: 'superadmin', id: new mongoose.Types.ObjectId(), name: 'Root Admin', title: 'root' },
      target: { type: 'member', id: new mongoose.Types.ObjectId(), label: 'Someone' },
      ip: '203.0.113.9',
    });
    const res = mkRes();
    await listMyHistory({ user: { groupId: String(gidA), role: 'group_owner' }, query: {} }, res, (e) => { throw e; });
    const support = res.body.entries.find((e) => e.actor?.kind === 'superadmin');
    assert.ok(support, 'the support row should still be visible');
    assert.equal(support.ip, undefined, 'an engineer IP must not reach the customer');
    assert.equal(support.actor.id, undefined, 'an internal Admin id must not reach the customer');
    assert.equal(support.actor.name, 'Root Admin', 'but the owner must still see WHO acted');
  });

  test('a malformed memberId is a 400, not a 500', async () => {
    const res = mkRes();
    await listMyHistory(
      { user: { groupId: String(gidA), role: 'group_owner' }, query: { memberId: 'not-an-id' } },
      res, (e) => { throw e; }
    );
    assert.equal(res.code, 400);
  });
});
