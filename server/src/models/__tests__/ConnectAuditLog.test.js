import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectAuditLog from '../ConnectAuditLog.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('AuditLog creates a row', async () => {
  const l = await ConnectAuditLog.create({ timestamp: new Date(), restaurantId: new mongoose.Types.ObjectId(), actorType: 'user', action: 'read.orders' });
  expect(l.action).toBe('read.orders');
});

test('AuditLog has TTL of 400 days on timestamp', async () => {
  await ConnectAuditLog.syncIndexes();
  const indexes = await ConnectAuditLog.collection.indexes();
  const ttlIdx = indexes.find(i => i.expireAfterSeconds);
  expect(ttlIdx).toBeDefined();
  expect(ttlIdx.expireAfterSeconds).toBe(400 * 24 * 60 * 60);
});
