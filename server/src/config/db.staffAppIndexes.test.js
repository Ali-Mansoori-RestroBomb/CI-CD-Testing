import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Production runs with autoIndex off, so the staff app's unique indexes exist
// only if connectDB builds them explicitly. This pins the list it builds.
let mongoServer, STAFF_APP_INDEXED_MODELS;
before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri(), { autoIndex: false });
  ({ STAFF_APP_INDEXED_MODELS } = await import('./db.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

const uniqueKeys = async (model) => (await model.collection.indexes())
  .filter((i) => i.unique).map((i) => Object.keys(i.key).join(','));

test('connectDB builds every staff-app unique index even with autoIndex off', async () => {
  const byName = Object.fromEntries(STAFF_APP_INDEXED_MODELS.map((m) => [m.modelName, m]));
  for (const name of ['OpsReminderLog', 'StaffAdjustment', 'AdvanceRequest', 'StaffDeviceToken']) {
    assert.ok(byName[name], `${name} is in the startup index list`);
  }
  await Promise.all(STAFF_APP_INDEXED_MODELS.map((m) => m.createIndexes()));
  assert.ok((await uniqueKeys(byName.OpsReminderLog)).includes('itemRef,staffId,kind'));
  assert.ok((await uniqueKeys(byName.StaffAdjustment)).includes('advanceRequestId'));
  assert.ok((await uniqueKeys(byName.AdvanceRequest)).includes('staffId'));
  assert.ok((await uniqueKeys(byName.StaffDeviceToken)).includes('token'));
});
