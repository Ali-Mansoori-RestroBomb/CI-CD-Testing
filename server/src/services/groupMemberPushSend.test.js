// VAPID keys are read once at push.service import, so the configured-send path
// needs its own file (groupMemberPush.test.js covers the unconfigured one).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import webpush from 'web-push';

let mongoServer, Sub, push;
const realSend = webpush.sendNotification;
const sent = [];
const GA = new mongoose.Types.ObjectId();
const M1 = new mongoose.Types.ObjectId();
const M2 = new mongoose.Types.ObjectId();
const sub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'p', auth: 'a' } });
let nextError = null;

before(async () => {
  const keys = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Sub = (await import('../models/GroupMemberPushSubscription.js')).default;
  push = await import('./push.service.js');
  webpush.sendNotification = async (s) => {
    if (nextError) throw nextError;
    sent.push(s.endpoint); return { statusCode: 201 };
  };
});
after(async () => {
  webpush.sendNotification = realSend;
  await mongoose.disconnect();
  await mongoServer.stop();
});

test('configured send reaches only that member; a 410 prunes the dead endpoint', async () => {
  assert.equal(push.isPushConfigured(), true);
  await push.saveGroupMemberPushSubscription(GA, M1, sub(1));
  await push.saveGroupMemberPushSubscription(GA, M2, sub(2));
  await push.sendPushToGroupMember(M1, { title: 't', body: 'b' });
  assert.deepEqual(sent, [sub(1).endpoint]);

  nextError = Object.assign(new Error('gone'), { statusCode: 410 });
  await push.sendPushToGroupMember(M1, { title: 't', body: 'b' });
  nextError = null;
  assert.equal(await Sub.countDocuments({ memberId: M1 }), 0);
  assert.equal(await Sub.countDocuments({ memberId: M2 }), 1);
});
