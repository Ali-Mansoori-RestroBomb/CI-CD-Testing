import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { setConsent, isOptedIn } from './consent.service.js';
import WhatsappOptIn from '../../models/WhatsappOptIn.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await WhatsappOptIn.deleteMany({}); });

const rid = new mongoose.Types.ObjectId();

test('a phone with no record IS opted in (opt-out model default)', async () => {
  assert.equal(await isOptedIn(rid, '9876543210'), true);
});
test('setConsent in → isOptedIn true; normalizes phone', async () => {
  await setConsent(rid, '09876543210', 'in', 'settle_prompt');
  assert.equal(await isOptedIn(rid, '919876543210'), true);
});
test('opt-out flips isOptedIn to false', async () => {
  await setConsent(rid, '9876543210', 'in', 'x');
  await setConsent(rid, '9876543210', 'out', 'stop_keyword');
  assert.equal(await isOptedIn(rid, '9876543210'), false);
});

// The Marketing Kit stores opt-ins as bare 10 digits; POS/settle stores 91-prefixed.
// A lookup must find the record whichever form either side used.
test('a 10-digit opt-in record is found by a 91-prefixed lookup', async () => {
  const { hasExplicitOptIn } = await import('./consent.service.js');
  await WhatsappOptIn.create({ restaurantId: rid, phone: '9876543210', status: 'in', source: 'marketing_kit' });
  assert.equal(await hasExplicitOptIn(rid, '919876543210'), true);
});
test('an opt-out in either form beats an opt-in in the other', async () => {
  const { hasExplicitOptIn } = await import('./consent.service.js');
  await WhatsappOptIn.create({ restaurantId: rid, phone: '9876543210', status: 'in', source: 'marketing_kit' });
  await setConsent(rid, '9876543210', 'out', 'stop_keyword'); // stored as 919876543210
  assert.equal(await isOptedIn(rid, '9876543210'), false);
  assert.equal(await hasExplicitOptIn(rid, '9876543210'), false);
});
