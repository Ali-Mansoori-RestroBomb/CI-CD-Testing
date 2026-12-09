import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { runMigration } from './migrate-service-model.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('backfills serviceModel.mode from segment, skips already-set stores', async () => {
  const qsr = await Restaurant.create({ name: 'Q', slug: `q-${Date.now()}`, owner: { name: 'O', email: `q_${Date.now()}@t.co`, phone: '9990005555', passwordHash: 'x' }, segment: 'qsr' });
  await Restaurant.collection.updateOne({ _id: qsr._id }, { $unset: { 'settings.serviceModel': '' } });
  const preset = await Restaurant.create({ name: 'P', slug: `p-${Date.now()}`, owner: { name: 'O', email: `p_${Date.now()}@t.co`, phone: '9990006666', passwordHash: 'x' }, segment: 'restro', settings: { serviceModel: { mode: 'hybrid' } } });

  const result = await runMigration();

  const qsrAfter = await Restaurant.findById(qsr._id).lean();
  const presetAfter = await Restaurant.findById(preset._id).lean();
  assert.equal(qsrAfter.settings.serviceModel.mode, 'counter_token');
  assert.equal(presetAfter.settings.serviceModel.mode, 'hybrid'); // untouched
  assert.equal(result.migrated, 1);
});
