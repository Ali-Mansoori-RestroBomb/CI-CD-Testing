/**
 * DB-backed: proves the categories default actually seeds through Mongoose's
 * create() path (schema-level `default:` behaviour, not just the service
 * function in isolation). opsCategory.service.test.js stays pure/DB-free —
 * this file exists so those two concerns don't get tangled into one file.
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test src/models/opsCategories.model.test.js
 */
import { before, after } from 'node:test';
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let OpsProcess;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY },
  });
  await mongoose.connect(mongod.getUri());
  const mod = await import('./OpsProcess.js');
  OpsProcess = mod.default;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

test('a new process seeds the three defaults', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID,
    name: 'Daily operations',
    tasks: [{ label: 'Uniform check', category: 'opening', recurrence: { kind: 'daily' } }],
  });
  assert.deepEqual(p.categories.map((c) => c.key), ['opening', 'during', 'closing']);
});

test('explicit categories are not overwritten by the default', async () => {
  const p = await OpsProcess.create({
    restaurantId: RID,
    name: 'Weekly deep clean',
    categories: [{ key: 'scrub', label: 'Scrub', order: 0 }],
    tasks: [{ label: 'Degrease hood', category: 'scrub', recurrence: { kind: 'daily' } }],
  });
  assert.deepEqual(p.categories.map((c) => c.key), ['scrub']);
});

test('a task with no category is refused', async () => {
  await assert.rejects(() => OpsProcess.create({
    restaurantId: RID, name: 'X',
    tasks: [{ label: 'Orphan', recurrence: { kind: 'daily' } }],
  }));
});
