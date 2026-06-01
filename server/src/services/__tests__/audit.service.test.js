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

test('auditWrite redaction is case + separator insensitive', async () => {
  await auditWrite({
    restaurantId: new mongoose.Types.ObjectId(), action: 'case.test', actorType: 'user',
    metadata: { Token: 'a', TOKEN: 'b', 'Access-Token': 'c', refresh_token: 'd', BearerToken: 'e', 'Set-Cookie': 'f', kept: 'ok' }
  });
  const last = await ConnectAuditLog.findOne({ action: 'case.test' }).sort('-timestamp');
  expect(last.metadata.Token).toBeUndefined();
  expect(last.metadata.TOKEN).toBeUndefined();
  expect(last.metadata['Access-Token']).toBeUndefined();
  expect(last.metadata.refresh_token).toBeUndefined();
  expect(last.metadata.BearerToken).toBeUndefined();
  expect(last.metadata['Set-Cookie']).toBeUndefined();
  expect(last.metadata.kept).toBe('ok');
});

test('auditWrite redaction recurses into nested objects and arrays', async () => {
  await auditWrite({
    restaurantId: new mongoose.Types.ObjectId(), action: 'nested.test', actorType: 'user',
    metadata: {
      user: { id: 'u1', token: 'should-be-stripped', name: 'Sahil' },
      requests: [{ password: 'p1', endpoint: '/x' }, { jwt: 'j1', method: 'GET' }],
      keep: { nested: { value: 42 } },
    },
  });
  const last = await ConnectAuditLog.findOne({ action: 'nested.test' }).sort('-timestamp');
  expect(last.metadata.user.token).toBeUndefined();
  expect(last.metadata.user.id).toBe('u1');
  expect(last.metadata.user.name).toBe('Sahil');
  expect(last.metadata.requests[0].password).toBeUndefined();
  expect(last.metadata.requests[0].endpoint).toBe('/x');
  expect(last.metadata.requests[1].jwt).toBeUndefined();
  expect(last.metadata.requests[1].method).toBe('GET');
  expect(last.metadata.keep.nested.value).toBe(42);
});

test('auditWrite redaction handles circular references without crashing', async () => {
  const meta = { a: 1 };
  meta.self = meta;
  await auditWrite({ restaurantId: new mongoose.Types.ObjectId(), action: 'circ.test', actorType: 'user', metadata: meta });
  const last = await ConnectAuditLog.findOne({ action: 'circ.test' }).sort('-timestamp');
  expect(last.metadata.a).toBe(1);
  expect(last.metadata.self).toBe('[circular]');
});

test('auditWrite swallows DB errors silently (never blocks request path)', async () => {
  // Disconnect mid-test to simulate failure
  await mongoose.disconnect();
  await expect(auditWrite({ action: 'x', actorType: 'system' })).resolves.toBeUndefined();
  // Reconnect for any subsequent tests
  await mongoose.connect(mongo.getUri());
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

test('auditWrite with metadata: null → succeeds, metadata stored as null', async () => {
  await auditWrite({ restaurantId: new mongoose.Types.ObjectId(), action: 'test.null_meta', actorType: 'system', metadata: null });
  const log = await ConnectAuditLog.findOne({ action: 'test.null_meta' });
  expect(log).toBeTruthy();
  expect(log.metadata == null).toBe(true);
});

test('auditWrite with 15-level deep object → depth cap at level 6, deeper levels become "[depth-cap]"', async () => {
  // Build a 15-level deep object: { a: { a: { a: ... } } }
  let deepObj = { leaf: 'value' };
  for (let i = 0; i < 14; i++) deepObj = { child: deepObj };

  await auditWrite({ restaurantId: new mongoose.Types.ObjectId(), action: 'test.deep_meta', actorType: 'system', metadata: deepObj });
  const log = await ConnectAuditLog.findOne({ action: 'test.deep_meta' });
  expect(log).toBeTruthy();

  // Traverse 6 levels: child.child.child.child.child.child should be '[depth-cap]'
  let val = log.metadata;
  for (let i = 0; i < 6; i++) {
    if (val && typeof val === 'object' && val.child !== undefined) {
      val = val.child;
    } else {
      break;
    }
  }
  // At depth 6 we should hit '[depth-cap]'
  expect(val).toBe('[depth-cap]');
});

test('auditWrite with restaurantId: null → still writes, restaurantId stored as null', async () => {
  await auditWrite({ restaurantId: null, action: 'test.null_rid', actorType: 'system' });
  const log = await ConnectAuditLog.findOne({ action: 'test.null_rid' });
  expect(log).toBeTruthy();
  expect(log.restaurantId == null).toBe(true);
});
