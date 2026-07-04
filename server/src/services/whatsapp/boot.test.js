import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import WhatsappAuthState from '../../models/WhatsappAuthState.js';
import { bootWhatsapp } from './boot.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappAuthState.deleteMany({}); });

test('reconnects only instances with persisted creds (creds.me), staggered', async () => {
  await WhatsappAuthState.create({ instanceKey: 'platform', creds: { me: { id: 'a' } }, keys: {} });
  await WhatsappAuthState.create({ instanceKey: 'restaurant_1', creds: { me: { id: 'b' } }, keys: {} });
  await WhatsappAuthState.create({ instanceKey: 'restaurant_2', creds: {} , keys: {} }); // never linked → skip

  const linked = []; const gaps = [];
  const keys = await bootWhatsapp({
    link: async (k) => linked.push(k),
    sleep: async (ms) => gaps.push(ms),
    rng: () => 0.5,
  });

  assert.deepEqual(keys.sort(), ['platform', 'restaurant_1']);
  assert.equal(linked.length, 2);
  assert.equal(gaps.length, 1); // one stagger delay between the two
  assert.ok(gaps[0] >= 3000);
});

test('no-op when nothing linked', async () => {
  const linked = [];
  const keys = await bootWhatsapp({ link: async (k) => linked.push(k), sleep: async () => {} });
  assert.equal(keys.length, 0);
  assert.equal(linked.length, 0);
});
