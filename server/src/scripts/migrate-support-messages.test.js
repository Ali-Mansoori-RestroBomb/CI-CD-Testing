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
