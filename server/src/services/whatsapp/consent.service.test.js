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

test('a phone with no record is NOT opted in (hard gate default)', async () => {
  assert.equal(await isOptedIn(rid, '9876543210'), false);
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
