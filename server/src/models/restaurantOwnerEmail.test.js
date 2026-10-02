import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant.owner.email optional', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    await Restaurant.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  const base = (slug, owner = {}) => ({
    name: 'R', slug, owner: { name: 'O', phone: '9876543210', passwordHash: 'h', ...owner },
    plan: { tier: 'starter' },
  });

  test('two stores without email both save', async () => {
    await Restaurant.create(base('a1'));
    await Restaurant.create(base('a2'));
    assert.equal(await Restaurant.countDocuments(), 2);
  });

  test('empty-string email is stored as absent', async () => {
    await Restaurant.create(base('b1', { email: '' }));
    await Restaurant.create(base('b2', { email: '   ' }));
    const docs = await Restaurant.find().lean();
    assert.ok(docs.every((d) => d.owner.email === undefined));
  });

  test('duplicate real email still refused', async () => {
    await Restaurant.create(base('c1', { email: 'x@y.com' }));
    await assert.rejects(Restaurant.create(base('c2', { email: 'x@y.com' })), /E11000/);
  });

  test('new owner/onboarding fields default sensibly', async () => {
    const r = await Restaurant.create(base('d1'));
    assert.equal(r.owner.mustChangePassword, false);
    assert.equal(r.onboarding.firstOwnerLoginAt, undefined);
  });
});
