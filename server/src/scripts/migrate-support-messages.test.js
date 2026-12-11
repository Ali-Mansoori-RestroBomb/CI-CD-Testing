import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, SupportTicket, SupportMessage, migrate;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  SupportTicket = (await import('../models/SupportTicket.js')).default;
  SupportMessage = (await import('../models/SupportMessage.js')).default;
  await SupportTicket.syncIndexes();
  await SupportMessage.syncIndexes();
  ({ migrate } = await import('./migrate-support-messages.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await Promise.all([SupportTicket.deleteMany({}), SupportMessage.deleteMany({})]); });

const msg = (sender, body, minsAgo) => ({ _id: new mongoose.Types.ObjectId(), sender, senderName: sender, body, attachments: ['https://x.test/a.png'], timestamp: new Date(Date.now() - minsAgo * 60000) });

async function seed() {
  const rid = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();
  const base = { restaurantId: rid, raisedBy: 'u1', subject: 's', createdAt: new Date(), updatedAt: new Date() };
  const a = await SupportTicket.collection.insertOne({ ...base, status: 'in_progress', assignedTo: adminId, assignedToName: 'asha', messages: [msg('owner', 'q1', 10), msg('admin', 'a1', 5)] });
  const b = await SupportTicket.collection.insertOne({ ...base, restaurantId: new mongoose.Types.ObjectId(), status: 'awaiting_reply', messages: [msg('admin', 'a2', 9), msg('owner', 'q2', 3)] });
  const c = await SupportTicket.collection.insertOne({ ...base, restaurantId: new mongoose.Types.ObjectId(), status: 'resolved', messages: [] });
  return { a: a.insertedId, b: b.insertedId, c: c.insertedId, adminId };
}

test('migrates embedded messages and statuses; idempotent across two runs; legacy array kept', async () => {
  const { a, b, c, adminId } = await seed();
  const first = await migrate();
  assert.deepEqual(first, { tickets: 3, messages: 4 });
  const second = await migrate();
  assert.deepEqual(second, { tickets: 3, messages: 0 });

  assert.equal(await SupportMessage.countDocuments({}), 4);
  const ta = await SupportTicket.collection.findOne({ _id: a });
  const tb = await SupportTicket.collection.findOne({ _id: b });
  const tc = await SupportTicket.collection.findOne({ _id: c });
  assert.equal(ta.status, 'claimed');
  assert.equal(tb.status, 'open');
  assert.equal(tc.status, 'resolved');
  assert.equal(ta.active, true);
  assert.equal(tb.active, true);
  assert.equal(tc.active, false);
  for (const t of [ta, tb]) { assert.equal(t.messageCount, 2); assert.equal(t.channel, 'form'); }
  assert.equal(tc.messageCount, 0);
  assert.equal(String(ta.claimedBy), String(adminId));
  assert.equal(ta.claimedByName, 'asha');
  assert.equal(tb.claimedBy ?? null, null);
  assert.equal(ta.lastMessageFrom, 'admin');
  assert.equal(ta.lastMessagePreview, 'a1');
  assert.equal(ta.messages.length, 2, 'embedded array is never deleted');

  const rows = await SupportMessage.find({ ticketId: a }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(rows.map((r) => r.body), ['q1', 'a1']);
  assert.equal(rows[0].attachments[0].url, 'https://x.test/a.png');
  assert.equal(rows[0].restaurantId.toString(), ta.restaurantId.toString());
  assert.equal(rows[0].createdAt.getTime(), ta.messages[0].timestamp.getTime());
});

test('migrated form tickets never collide with an active chat ticket on the same restaurant', async () => {
  const { a } = await seed();
  const t = await SupportTicket.collection.findOne({ _id: a });
  await migrate();
  await SupportTicket.create({ restaurantId: t.restaurantId, channel: 'chat', raisedBy: 'u', subject: 'chat', status: 'open', active: true });
  assert.equal(await SupportTicket.countDocuments({ restaurantId: t.restaurantId }), 2);
});

const mkRaw = (over = {}) => SupportTicket.collection.insertOne({
  restaurantId: new mongoose.Types.ObjectId(), raisedBy: 'u1', subject: 's', createdAt: new Date(Date.now() - 3600000), updatedAt: new Date(), ...over,
});

test('(a) post-deploy service ticket (messages: [], real rows) keeps its counter and last-message fields', async () => {
  const svc = await import('../services/supportChat.service.js');
  svc.setNotifier(() => {});
  const rid = new mongoose.Types.ObjectId();
  const { ticket } = await svc.ownerSend({ restaurantId: rid, user: { id: 'u1', name: 'O', role: 'owner' }, body: 'first', clientMsgId: 'a1' });
  await svc.ownerSendToTicket({ restaurantId: rid, ticketId: ticket._id, user: { id: 'u1', name: 'O', role: 'owner' }, body: 'second', clientMsgId: 'a2' });
  const before = await SupportTicket.collection.findOne({ _id: ticket._id });
  assert.equal(before.messageCount, 2);
  await migrate();
  const after = await SupportTicket.collection.findOne({ _id: ticket._id });
  assert.equal(after.messageCount, 2);
  assert.equal(after.channel, 'chat');
  assert.equal(after.status, 'open');
  assert.equal(after.active, true);
  for (const k of ['lastMessageAt', 'lastMessageFrom', 'lastMessagePreview']) assert.deepEqual(after[k], before[k], k);
  assert.equal(await SupportMessage.countDocuments({ ticketId: ticket._id }), 2);
  svc.setNotifier(null);
});

test('(b) a message added after migration survives a re-run: counter = real rows, lastMessageAt = the new one', async () => {
  const svc = await import('../services/supportChat.service.js');
  svc.setNotifier(() => {});
  const { a, b } = await seed();
  await migrate();
  const t = await SupportTicket.collection.findOne({ _id: b });
  await svc.ownerSendToTicket({ restaurantId: t.restaurantId, ticketId: b, user: { id: 'u1', name: 'O', role: 'owner' }, body: 'brand new', clientMsgId: 'n1' });
  const live = await SupportTicket.collection.findOne({ _id: b });
  assert.equal(live.messageCount, 3);
  const res = await migrate();
  assert.equal(res.messages, 0);
  const after = await SupportTicket.collection.findOne({ _id: b });
  assert.equal(after.messageCount, await SupportMessage.countDocuments({ ticketId: b }));
  assert.equal(after.messageCount, 3);
  assert.deepEqual(after.lastMessageAt, live.lastMessageAt);
  assert.equal(after.lastMessagePreview, 'brand new');
  assert.equal((await SupportTicket.collection.findOne({ _id: a })).messageCount, 2);
  svc.setNotifier(null);
});

test('malformed legacy messages: _id-less, mixed attachments, unknown sender; re-run inserts nothing', async () => {
  const when = (m) => new Date(Date.now() - m * 60000);
  const { insertedId } = await mkRaw({
    status: 'open',
    messages: [
      { sender: 'restaurant', senderName: 'R', body: 'one', timestamp: when(10), attachments: ['https://x.test/a.png', { url: 'https://x.test/b.png', kind: 'image' }, { nope: 1 }, 42, 'https://x.test/c.png', 'https://x.test/d.png'] },
      { sender: 'bot', body: '', timestamp: when(5) },
      { sender: 'support', body: 'x'.repeat(2500), timestamp: when(1) },
    ],
  });
  const first = await migrate();
  assert.equal(first.messages, 3);
  const rows = await SupportMessage.find({ ticketId: insertedId }).sort({ createdAt: 1 }).lean();
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.sender), ['owner', 'system', 'admin']);
  assert.deepEqual(rows[0].attachments.map((a) => a.url), ['https://x.test/a.png', 'https://x.test/b.png', 'https://x.test/c.png']);
  assert.ok(rows[0].attachments.every((a) => a.kind === 'image'));
  assert.equal(rows[1].body, '(empty)');
  assert.equal(rows[2].body.length, 2000);
  assert.equal(new Set(rows.map((r) => r.clientMsgId)).size, 3);
  assert.equal((await migrate()).messages, 0);
  assert.equal(await SupportMessage.countDocuments({ ticketId: insertedId }), 3);
  const t = await SupportTicket.collection.findOne({ _id: insertedId });
  assert.equal(t.messageCount, 3);
  assert.equal(t.lastMessageFrom, 'admin');
});

test('rows with no messages field, and in_progress without assignedTo', async () => {
  const { insertedId: none } = await mkRaw({ status: 'open' });
  const { insertedId: ip } = await mkRaw({ status: 'in_progress' });
  await migrate();
  const n = await SupportTicket.collection.findOne({ _id: none });
  assert.equal(n.messageCount, 0);
  assert.equal(n.channel, 'form');
  assert.equal(n.active, true);
  const i = await SupportTicket.collection.findOne({ _id: ip });
  assert.equal(i.status, 'open');
  assert.equal(i.active, true);
  assert.equal(i.claimedBy ?? null, null);
  assert.equal(i.messageCount, 0);
});
