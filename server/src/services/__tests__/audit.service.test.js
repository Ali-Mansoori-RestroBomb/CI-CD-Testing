import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import ConnectAuditLog from '../../models/ConnectAuditLog.js';
import { auditWrite } from '../audit.service.js';

let mongo;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('auditWrite inserts a log', async () => {
  await auditWrite({ restaurantId: new mongoose.Types.ObjectId(), action: 'read.orders', actorType: 'user' });
  expect(await ConnectAuditLog.countDocuments()).toBe(1);
});

test('auditWrite redacts forbidden keys from metadata', async () => {
  await auditWrite({
    restaurantId: new mongoose.Types.ObjectId(), action: 'auth.login', actorType: 'user',
    metadata: { token: 'SECRET', cookie: 'C', authorization: 'A', password: 'P', secret: 'S', apiKey: 'K', api_key: 'K2', durationMs: 5 }
  });
  const last = await ConnectAuditLog.findOne({ action: 'auth.login' }).sort('-timestamp');
  expect(last.metadata.token).toBeUndefined();
  expect(last.metadata.cookie).toBeUndefined();
  expect(last.metadata.authorization).toBeUndefined();
  expect(last.metadata.password).toBeUndefined();
  expect(last.metadata.secret).toBeUndefined();
  expect(last.metadata.apiKey).toBeUndefined();
  expect(last.metadata.api_key).toBeUndefined();
  expect(last.metadata.durationMs).toBe(5);
});

test('auditWrite swallows DB errors silently (never blocks request path)', async () => {
  // Disconnect mid-test to simulate failure
  await mongoose.disconnect();
  await expect(auditWrite({ action: 'x', actorType: 'system' })).resolves.toBeUndefined();
  // Reconnect for any subsequent tests
  await mongoose.connect(mongo.getUri());
});
