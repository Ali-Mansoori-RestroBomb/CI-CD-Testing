import { test, before, after } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappInstance from './WhatsappInstance.js';
import WhatsappSendLog from './WhatsappSendLog.js';
import WhatsappAuthState from './WhatsappAuthState.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('WhatsappInstance defaults + unique instanceKey', async () => {
  const i = await WhatsappInstance.create({ instanceKey: 'platform', purpose: 'platform', phone: '9190000' });
  assert.equal(i.status, 'connecting');
  assert.equal(i.healthScore, 100);
  await assert.rejects(() => WhatsappInstance.create({ instanceKey: 'platform', purpose: 'platform' }));
});

test('WhatsappSendLog records a send', async () => {
  const l = await WhatsappSendLog.create({ instanceKey: 'platform', to: '9199', kind: 'text', status: 'sent' });
  assert.equal(l.kind, 'text');
});

test('WhatsappAuthState stores creds/keys blobs', async () => {
  const a = await WhatsappAuthState.create({ instanceKey: 'k1', creds: { me: { id: 'x' } }, keys: {} });
  assert.equal(a.creds.me.id, 'x');
});
