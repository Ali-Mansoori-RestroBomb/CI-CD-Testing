import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('grant-platform-health', () => {
  let mongoServer, Admin, runGrant;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Admin = (await import('../models/Admin.js')).default;
    runGrant = (await import('./grant-platform-health.js')).runGrant;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Admin.deleteMany({});
  });

  function makeAdmin(username, role, permissions) {
    return Admin.create({
      username, email: `${username}@x.com`, displayName: username,
      passwordHash: 'h', role, permissions,
    });
  }

  async function permsOf(username) {
    return (await Admin.findOne({ username }).lean()).permissions;
  }

  test('dry run (the default) lists dashboard holders and writes nothing', async () => {
    await makeAdmin('asha', 'support', ['dashboard']);
    const result = await runGrant();
    assert.equal(result.applied, false);
    assert.deepEqual(result.candidates.map((c) => c.username), ['asha']);
    assert.deepEqual(await permsOf('asha'), ['dashboard']);
  });

  test('apply grants platform_health to every dashboard holder', async () => {
    await makeAdmin('asha', 'support', ['dashboard']);
    await makeAdmin('ravi', 'sales', ['dashboard', 'leads']);
    const result = await runGrant({ apply: true });
    assert.equal(result.applied, true);
    assert.equal(result.granted, 2);
    assert.deepEqual(await permsOf('asha'), ['dashboard', 'platform_health']);
    assert.deepEqual(await permsOf('ravi'), ['dashboard', 'leads', 'platform_health']);
  });

  test('skips admins without dashboard, admins who already have it, root, and inactive admins', async () => {
    await makeAdmin('noDash', 'support', ['leads']);
    await makeAdmin('already', 'support', ['dashboard', 'platform_health']);
    await makeAdmin('boss', 'root', ['dashboard']);
    const gone = await makeAdmin('gone', 'support', ['dashboard']);
    await Admin.updateOne({ _id: gone._id }, { isActive: false });

    const result = await runGrant({ apply: true });
    assert.deepEqual(result.candidates, []);
    assert.equal(result.granted, 0);
    assert.deepEqual(await permsOf('noDash'), ['leads']);
    assert.deepEqual(await permsOf('boss'), ['dashboard']);
    assert.deepEqual(await permsOf('gone'), ['dashboard']);
  });

  test('--only narrows the grant to the named usernames', async () => {
    await makeAdmin('asha', 'support', ['dashboard']);
    await makeAdmin('ravi', 'sales', ['dashboard']);
    const result = await runGrant({ apply: true, only: ['ravi'] });
    assert.equal(result.granted, 1);
    assert.deepEqual(await permsOf('asha'), ['dashboard']);
    assert.deepEqual(await permsOf('ravi'), ['dashboard', 'platform_health']);
  });

  test('--only naming someone who is not a candidate is reported, not silently dropped', async () => {
    await makeAdmin('asha', 'support', ['dashboard']);
    const result = await runGrant({ apply: true, only: ['asha', 'typo'] });
    assert.deepEqual(result.unmatched, ['typo']);
    assert.equal(result.granted, 1);
  });

  test('running apply twice is a no-op the second time', async () => {
    await makeAdmin('asha', 'support', ['dashboard']);
    await runGrant({ apply: true });
    const second = await runGrant({ apply: true });
    assert.equal(second.granted, 0);
    assert.deepEqual(await permsOf('asha'), ['dashboard', 'platform_health']);
  });
});
