import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-group-owners', () => {
  let mongod, RestaurantGroup, GroupMember, Session, Staff, Restaurant, m;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    RestaurantGroup = (await import('../models/RestaurantGroup.js')).default;
    GroupMember = (await import('../models/GroupMember.js')).default;
    Session = (await import('../models/Session.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    m = await import('./migrate-group-owners.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await Promise.all([RestaurantGroup, GroupMember, Session, Staff, Restaurant].map((x) => x.deleteMany({}))); });

  // Raw insert: the legacy shape, as it sits in production.
  const legacy = async (extra = {}) => {
    const { insertedId } = await RestaurantGroup.collection.insertOne({
      name: 'Legacy', isActive: true, branches: [], createdAt: new Date(),
      owner: { name: 'Old Owner', email: 'Old@X.com', phone: '+91 98765-43210', passwordHash: 'legacy-hash' },
      ownerLastLoginAt: new Date('2026-09-01'), ...extra,
    });
    return insertedId;
  };

  test('creates one owner row with the copied hash and normalised identity, and revokes group-keyed sessions', async () => {
    const id = await legacy();
    await Session.create({ userId: id, userModel: 'RestaurantGroup', tokenHash: 'old-console' });
    await Session.create({ userId: id, userModel: 'Restaurant', tokenHash: 'old-branch' });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'created');
    assert.equal(results[0].sessionsRevoked, 2);
    const o = await GroupMember.findOne({ groupId: id }).lean();
    assert.deepEqual([o.isOwner, o.email, o.phone, o.passwordHash, o.name, o.title], [true, 'old@x.com', '9876543210', 'legacy-hash', 'Old Owner', 'Owner']);
    assert.equal(o.lastLoginAt.toISOString(), '2026-09-01T00:00:00.000Z');
  });

  test('is idempotent', async () => {
    await legacy();
    await m.runMigration();
    const second = await m.runMigration();
    assert.equal(second.results[0].status, 'exists');
    assert.equal(await GroupMember.countDocuments(), 1);
  });

  test('an email already held by an executive is skipped and reported; other chains still migrate', async () => {
    const clash = await legacy();
    await GroupMember.create({ groupId: new mongoose.Types.ObjectId(), email: 'old@x.com', passwordHash: 'h' });
    await Session.create({ userId: clash, userModel: 'RestaurantGroup', tokenHash: 'clash-session' });
    const ok = await legacy({ owner: { name: 'Fine', email: 'fine@x.com', phone: '9876500002', passwordHash: 'h2' } });
    const { results } = await m.runMigration();
    const byId = Object.fromEntries(results.map((r) => [r.groupId, r]));
    assert.deepEqual([byId[String(clash)].status, byId[String(clash)].reason], ['collision', 'email']);
    assert.equal(byId[String(clash)].sessionsRevoked, 1, 'old sessions die even when the row cannot be made');
    assert.equal(await GroupMember.countDocuments({ groupId: clash }), 0);
    assert.equal(byId[String(ok)].status, 'created');
  });

  test('a phone held elsewhere is dropped, not fatal — the owner still signs in by email', async () => {
    const id = await legacy();
    await Staff.collection.insertOne({ name: 's', phone: '9876543210', restaurantId: new mongoose.Types.ObjectId(), role: 'cashier', passwordHash: 'h' });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'created_without_phone');
    const o = await GroupMember.findOne({ groupId: id }).lean();
    assert.equal(o.phone, undefined);
    assert.equal(o.email, 'old@x.com');
  });

  test('a group with no legacy owner reports no_owner and the check lists it', async () => {
    const id = await legacy({ owner: undefined });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'no_owner');
    assert.deepEqual((await m.findGroupsWithoutActiveOwner()).map((g) => g.groupId), [String(id)]);
  });

  test('drops the legacy unique owner.email index', async () => {
    await RestaurantGroup.collection.createIndex({ 'owner.email': 1 }, { unique: true });
    await legacy();
    const { indexDropped } = await m.runMigration();
    assert.equal(indexDropped, true);
    const idx = await RestaurantGroup.collection.indexes();
    assert.equal(idx.some((i) => i.key['owner.email'] === 1), false);
    assert.equal(await m.dropLegacyOwnerEmailIndex(), false, 'second run finds nothing to drop');
  });

  test('an email equal (different case) to a Restaurant owner blocks creation', async () => {
    const id = await legacy();
    await Restaurant.collection.insertOne({ name: 'R', slug: 'r', owner: { name: 'Existing', email: 'OLD@X.COM', phone: '1234567890', passwordHash: 'h' } });
    await Session.create({ userId: id, userModel: 'RestaurantGroup', tokenHash: 'sess' });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'collision');
    assert.equal(results[0].reason, 'email');
    assert.equal(results[0].sessionsRevoked, 1);
    assert.equal(await GroupMember.countDocuments({ groupId: id }), 0);
  });

  test('an email equal to a Staff email blocks creation', async () => {
    const id = await legacy();
    await Staff.collection.insertOne({ name: 's', email: 'old@x.com', restaurantId: new mongoose.Types.ObjectId(), role: 'cashier', passwordHash: 'h' });
    await Session.create({ userId: id, userModel: 'RestaurantGroup', tokenHash: 'sess' });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'collision');
    assert.equal(results[0].reason, 'email');
    assert.equal(results[0].sessionsRevoked, 1);
    assert.equal(await GroupMember.countDocuments({ groupId: id }), 0);
  });

  test('a phone held by a Restaurant owner is dropped, not fatal', async () => {
    const id = await legacy();
    await Restaurant.collection.insertOne({ name: 'R', slug: 'r', owner: { name: 'Existing', email: 'other@x.com', phone: '9876543210', passwordHash: 'h' } });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'created_without_phone');
    const o = await GroupMember.findOne({ groupId: id }).lean();
    assert.equal(o.phone, undefined);
    assert.equal(o.email, 'old@x.com');
  });

  test('one chain fails while another migrates; error chain revokes sessions and continues', async () => {
    const ok = await legacy({ owner: { name: 'Fine', email: 'fine@x.com', phone: '9876500002', passwordHash: 'h2' } });
    const bad = await legacy({ owner: { name: 'Bad', email: 'bad@x.com', phone: '9876543210', passwordHash: {} } });
    await Session.create({ userId: bad, userModel: 'RestaurantGroup', tokenHash: 'bad-sess' });
    const { results } = await m.runMigration();
    const byId = Object.fromEntries(results.map((r) => [r.groupId, r]));
    assert.equal(byId[String(ok)].status, 'created');
    assert.equal(byId[String(bad)].status, 'error');
    assert(byId[String(bad)].error, 'has error message');
    assert.equal(byId[String(bad)].sessionsRevoked, 1, 'error chain still revokes sessions');
  });
});
