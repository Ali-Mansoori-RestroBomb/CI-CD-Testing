import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// A valid 64-hex AES-256 key must exist before importing anything that uses encryption.
process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY
  || '0'.repeat(64);

const { default: Restaurant } = await import('../../models/Restaurant.js');
const { getPaymentConfigOwner, updatePaymentConfig } = await import('../restaurant.controller.js');
const { encryptSecret } = await import('../../utils/encryption.js');

let mongo;
let rid;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Pay Cafe',
    owner: { name: 'O', email: `p-${Date.now()}-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
});

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = { restaurantId: rid, role: 'owner' }; next(); });
  a.get('/pc', getPaymentConfigOwner);
  a.put('/pc', updatePaymentConfig);
  return a;
}

test('saves clientId/clientVersion and encrypts clientSecret', async () => {
  const res = await request(app()).put('/pc')
    .send({ activeGateway: 'phonepe', phonepe: { clientId: 'CID', clientVersion: '2', clientSecret: 'shh' } });
  expect(res.status).toBe(200);
  const r = await Restaurant.findById(rid).lean();
  expect(r.paymentConfig.phonepe.clientId).toBe('CID');
  expect(r.paymentConfig.phonepe.clientVersion).toBe('2');
  expect(r.paymentConfig.phonepe.clientSecretEncrypted).toBeTruthy();
  expect(r.paymentConfig.phonepe.clientSecretEncrypted).not.toBe('shh');
});

test('read path exposes clientSecretSet, never the secret', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'paymentConfig.phonepe': { clientId: 'CID', clientVersion: '1', clientSecretEncrypted: encryptSecret('shh') } } });
  const res = await request(app()).get('/pc');
  expect(res.body.phonepe.clientSecretSet).toBe(true);
  expect(res.body.phonepe.clientSecretEncrypted).toBeUndefined();
  expect(res.body.phonepe.clientId).toBe('CID');
  expect(res.body.phonepe.clientVersion).toBe('1');
});
