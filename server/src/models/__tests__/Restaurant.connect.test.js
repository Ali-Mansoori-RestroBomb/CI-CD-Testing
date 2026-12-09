import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from '../Restaurant.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

// Restaurant.owner is an embedded subdoc (not a ref) — requires name/email/phone/passwordHash.
const ownerFixture = {
  name: 'Test Owner',
  email: `owner-${Date.now()}@test.com`,
  phone: '9999999999',
  passwordHash: 'hash',
};

test('connect subdoc defaults', async () => {
  const r = await Restaurant.create({ name: 'R', owner: { ...ownerFixture, email: `t1-${Date.now()}@test.com` } });
  expect(r.connect.enabled).toBe(false);
  expect(r.connect.trial.status).toBe('trial');
  expect(r.connect.totalRowsImported).toBe(0);
});

test('connectAgents[] is empty array by default', async () => {
  const r = await Restaurant.create({ name: 'R', owner: { ...ownerFixture, email: `t2-${Date.now()}@test.com` } });
  expect(Array.isArray(r.connectAgents)).toBe(true);
  expect(r.connectAgents.length).toBe(0);
});

test('connect.primaryPhoneNumber is indexed', async () => {
  await Restaurant.syncIndexes();
  const indexes = await Restaurant.collection.indexes();
  expect(indexes.some(i => i.key['connect.primaryPhoneNumber'] === 1)).toBe(true);
});

test('connectAgents.token is indexed (sparse multikey)', async () => {
  await Restaurant.syncIndexes();
  const indexes = await Restaurant.collection.indexes();
  expect(indexes.some(i => i.key['connectAgents.token'] === 1 && i.sparse)).toBe(true);
});
