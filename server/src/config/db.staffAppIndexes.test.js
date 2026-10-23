import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// connectDB does not set autoIndex, so mongoose's default (on) applies and the
// older indexes build in the background; the staff app's NEW unique indexes are
// built explicitly and fatally. This pins what it builds (autoIndex off here to
// prove the explicit build is enough).
let mongoServer, STAFF_APP_INDEXED_MODELS, buildStaffAppIndexes;
before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri(), { autoIndex: false });
  ({ STAFF_APP_INDEXED_MODELS, buildStaffAppIndexes } = await import('./db.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

const uniqueKeys = async (model) => (await model.collection.indexes())
  .filter((i) => i.unique).map((i) => Object.keys(i.key).join(','));

test('connectDB builds every staff-app unique index even with autoIndex off', async () => {
  const byName = Object.fromEntries(STAFF_APP_INDEXED_MODELS.map((m) => [m.modelName, m]));
  for (const name of ['OpsReminderLog', 'AdvanceRequest', 'StaffDeviceToken']) {
    assert.ok(byName[name], `${name} is in the startup index list`);
  }
  assert.equal(byName.StaffAdjustment, undefined, 'StaffAdjustment is built index-by-index, not via createIndexes()');
  await buildStaffAppIndexes();
  assert.ok((await uniqueKeys(byName.OpsReminderLog)).includes('itemRef,staffId,kind'));
  const Adj = (await import('../models/StaffAdjustment.js')).default;
  const adjUnique = await uniqueKeys(Adj);
  assert.ok(adjUnique.includes('advanceRequestId'));
  // the older unique indexes are NOT forced at startup (pre-existing duplicates must not crash-loop boot)
  assert.ok(!adjUnique.includes('opsCaseId'));
  assert.ok(!adjUnique.includes('payRunId,staffId,kind'));
  const idx = (await Adj.collection.indexes()).find((i) => i.name === 'advanceRequestId_1');
  assert.deepEqual(idx.partialFilterExpression, { advanceRequestId: { $type: 'objectId' } });
  assert.ok((await uniqueKeys(byName.AdvanceRequest)).includes('staffId'));
  assert.ok((await uniqueKeys(byName.StaffDeviceToken)).includes('token'));
});
