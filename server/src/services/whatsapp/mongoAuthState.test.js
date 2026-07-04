import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';
import { useMongoAuthState, clearMongoAuthState } from './mongoAuthState.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappAuthState.deleteMany({}); });

test('fresh instance returns creds and empty keys; saveCreds persists', async () => {
  const { state, saveCreds } = await useMongoAuthState('k1');
  assert.ok(state.creds); // initAuthCreds shape
  await saveCreds();
  assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k1' }), 1);
});

test('keys.set then keys.get round-trips a value', async () => {
  const { state } = await useMongoAuthState('k2');
  await state.keys.set({ 'app-state-sync-key': { id1: { keyData: 'abc' } } });
  const got = await state.keys.get('app-state-sync-key', ['id1']);
  assert.deepEqual(got.id1, { keyData: 'abc' });
});

test('clear removes the persisted state', async () => {
  const { saveCreds } = await useMongoAuthState('k3');
  await saveCreds();
  await clearMongoAuthState('k3');
  assert.equal(await WhatsappAuthState.countDocuments({ instanceKey: 'k3' }), 0);
});
