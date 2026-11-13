// Web push for chain-console members (utility-bill reminders reach the COO).
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import webpush from 'web-push';

let mongoServer, Sub, push, team, admin, GroupMember;
const realSend = webpush.sendNotification;
let sent = [];
const GA = new mongoose.Types.ObjectId();
const GB = new mongoose.Types.ObjectId();
const M1 = new mongoose.Types.ObjectId();
const M2 = new mongoose.Types.ObjectId();
const sub = (n) => ({ endpoint: `https://push.example.com/${n}`, keys: { p256dh: 'p', auth: 'a' } });

function fakeRes() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}
async function call(handler, req) {
  const res = fakeRes();
  let err;
  await handler(req, res, (e) => { err = e; });
  if (err) throw err;
  return res;
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Sub = (await import('../models/GroupMemberPushSubscription.js')).default;
  await Sub.createIndexes();
  GroupMember = (await import('../models/GroupMember.js')).default;
  push = await import('./push.service.js');
  team = await import('../controllers/groupTeam.controller.js');
  admin = await import('../controllers/groupAdmin.controller.js');
  webpush.sendNotification = async (s) => { sent.push(s.endpoint); return { statusCode: 201 }; };
});
after(async () => {
  webpush.sendNotification = realSend;
  await mongoose.disconnect();
  await mongoServer.stop();
});
beforeEach(async () => { await Sub.deleteMany({}); sent = []; delete process.env.VAPID_PUBLIC_KEY; });

describe('group member push', () => {
  test('subscribing twice with the same endpoint keeps one row', async () => {
    await push.saveGroupMemberPushSubscription(GA, M1, sub(1));
    await push.saveGroupMemberPushSubscription(GA, M1, sub(1));
    assert.equal(await Sub.countDocuments({ memberId: M1 }), 1);
  });

  test('send with push unconfigured does not throw and sends nothing', async () => {
    await push.saveGroupMemberPushSubscription(GA, M1, sub(1));
    await push.sendPushToGroupMember(M1, { title: 't', body: 'b' });
    assert.equal(sent.length, 0);
  });

  test('removeGroupMemberPushSubscriptions: all for a member, or one endpoint', async () => {
    await push.saveGroupMemberPushSubscription(GA, M1, sub(1));
    await push.saveGroupMemberPushSubscription(GA, M1, sub(2));
    await push.saveGroupMemberPushSubscription(GA, M2, sub(1));
    await push.removeGroupMemberPushSubscriptions(M1, sub(1).endpoint);
    assert.equal(await Sub.countDocuments({ memberId: M1 }), 1);
    await push.removeGroupMemberPushSubscriptions(M1);
    assert.equal(await Sub.countDocuments({ memberId: M1 }), 0);
    assert.equal(await Sub.countDocuments({ memberId: M2 }), 1);
  });

  test('route handler: ids come from the token, never the body', async () => {
    const res = await call(team.subscribeMyPush, {
      user: { id: String(M1), groupId: String(GA) },
      body: { subscription: sub(1), groupId: String(GB), memberId: String(M2) },
    });
    assert.equal(res.code, 200);
    const row = await Sub.findOne({});
    assert.equal(String(row.groupId), String(GA));
    assert.equal(String(row.memberId), String(M1));
  });

  test('route handler: groupMemberId (branch token) wins over id', async () => {
    await call(team.subscribeMyPush, { user: { id: String(M2), groupMemberId: String(M1), groupId: String(GA) }, body: { subscription: sub(1) } });
    assert.equal(await Sub.countDocuments({ memberId: M1 }), 1);
  });

  test('route handler: 403 without a member id, 400 on a bad subscription', async () => {
    assert.equal((await call(team.subscribeMyPush, { user: { groupId: String(GA) }, body: { subscription: sub(1) } })).code, 403);
    for (const bad of [null, { endpoint: 'http://x', keys: { p256dh: 'p', auth: 'a' } }, { endpoint: 'https://x', keys: { p256dh: 'p' } }, { endpoint: 5 }]) {
      assert.equal((await call(team.subscribeMyPush, { user: { id: String(M1), groupId: String(GA) }, body: { subscription: bad } })).code, 400);
    }
    assert.equal(await Sub.countDocuments({}), 0);
  });

  test('unsubscribe removes only that member endpoint', async () => {
    await push.saveGroupMemberPushSubscription(GA, M1, sub(1));
    await push.saveGroupMemberPushSubscription(GA, M1, sub(2));
    await push.saveGroupMemberPushSubscription(GA, M2, sub(1));
    const res = await call(team.unsubscribeMyPush, { user: { id: String(M1), groupId: String(GA) }, body: { endpoint: sub(1).endpoint } });
    assert.equal(res.code, 200);
    assert.equal(await Sub.countDocuments({}), 2);
    assert.equal(await Sub.countDocuments({ memberId: M2 }), 1);
  });

  test('deactivating a member removes their subscriptions', async () => {
    const m = await GroupMember.collection.insertOne({
      groupId: GA, name: 'Exec', email: 'e@x.com', role: 'group_executive', isActive: true, createdAt: new Date(),
    });
    await push.saveGroupMemberPushSubscription(GA, m.insertedId, sub(1));
    await push.saveGroupMemberPushSubscription(GA, M2, sub(1));
    const res = await call(admin.deactivateMember, { params: { id: String(GA), mid: String(m.insertedId) }, user: { id: String(M2), groupId: String(GA) }, body: {}, headers: {} });
    assert.equal(res.code, 200, JSON.stringify(res.body));
    assert.equal(await Sub.countDocuments({ memberId: m.insertedId }), 0);
    assert.equal(await Sub.countDocuments({ memberId: M2 }), 1);
  });
});
