// Push subscriptions that fail for good were only removed on 404/410. Anything
// else — e.g. FCM 403 "VapidPkHashMismatch" for a subscription made under old
// keys, or a 400 from a browser push service — was logged and retried on every
// notification, forever ("[push] Staff role send failed … Received unexpected
// response code" in prod, 2026-09-19). Now 400/403 are counted and the
// subscription is removed after repeated rejections spread over a day; a single
// bad day (our own VAPID misconfiguration would 403 EVERY subscription) can't
// wipe everyone's subscriptions.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import webpush from 'web-push';

let mongoServer, Owner, push;
const RID = new mongoose.Types.ObjectId();
const realSend = webpush.sendNotification;
let calls = 0;
let nextError = null;

function rejectWith(statusCode) {
  const e = new Error('Received unexpected response code');
  e.statusCode = statusCode;
  e.body = `status ${statusCode} body`;
  return e;
}

before(async () => {
  const keys = webpush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Owner = (await import('../models/OwnerPushSubscription.js')).default;
  push = await import('./push.service.js');
  webpush.sendNotification = async () => {
    calls += 1;
    if (nextError) throw nextError;
    return { statusCode: 201 };
  };
});
after(async () => {
  webpush.sendNotification = realSend;
  await mongoose.disconnect();
  await mongoServer.stop();
});
beforeEach(async () => {
  await Owner.deleteMany({});
  calls = 0;
  nextError = null;
});

async function mkSub(extra = {}) {
  return Owner.create({
    restaurantId: RID,
    userId: new mongoose.Types.ObjectId(),
    role: 'manager',
    subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${Math.random()}`, keys: { p256dh: 'p', auth: 'a' } },
    ...extra,
  });
}
const send = () => push.sendPushToStaffByRole(RID, ['manager'], { title: 't', body: 'b' });

describe('push failure cleanup', () => {
  test('404/410 still remove the subscription immediately', async () => {
    for (const code of [404, 410]) {
      const s = await mkSub();
      nextError = rejectWith(code);
      await send();
      assert.equal(await Owner.countDocuments({ _id: s._id }), 0, `status ${code}`);
    }
  });

  test('a 403 is counted, not deleted, on first failure', async () => {
    const s = await mkSub();
    nextError = rejectWith(403);
    await send();
    const doc = await Owner.findById(s._id).lean();
    assert.ok(doc, 'still there');
    assert.equal(doc.pushFailure.count, 1);
    assert.equal(doc.pushFailure.lastStatus, 403);
    assert.ok(doc.pushFailure.firstAt);
  });

  test('repeated 403s within a day are NOT deleted (protects against our own misconfiguration)', async () => {
    const s = await mkSub();
    nextError = rejectWith(403);
    for (let i = 0; i < 5; i += 1) await send();
    const doc = await Owner.findById(s._id).lean();
    assert.ok(doc);
    assert.equal(doc.pushFailure.count, 5);
  });

  test('3+ rejections spread over more than a day remove the subscription', async () => {
    const s = await mkSub({ pushFailure: { count: 2, firstAt: new Date(Date.now() - 25 * 3600e3), lastStatus: 400 } });
    nextError = rejectWith(400);
    await send();
    assert.equal(await Owner.countDocuments({ _id: s._id }), 0);
  });

  test('a success after failures clears the counter', async () => {
    const s = await mkSub({ pushFailure: { count: 2, firstAt: new Date(Date.now() - 3600e3), lastStatus: 403 } });
    await send();
    const doc = await Owner.findById(s._id).lean();
    assert.equal(doc.pushFailure, undefined);
  });

  test('transient errors (5xx, 429, network) are neither counted nor deleted', async () => {
    const s = await mkSub();
    for (const code of [500, 503, 429, undefined]) {
      nextError = rejectWith(code);
      await send();
    }
    const doc = await Owner.findById(s._id).lean();
    assert.ok(doc);
    assert.equal(doc.pushFailure, undefined);
  });

  test('a healthy subscription is never written on success', async () => {
    const s = await mkSub();
    const before = (await Owner.findById(s._id).lean()).updatedAt.getTime();
    await new Promise((r) => setTimeout(r, 5));
    await send();
    const afterDoc = await Owner.findById(s._id).lean();
    assert.equal(afterDoc.updatedAt.getTime(), before);
    assert.equal(calls, 1);
  });
});
