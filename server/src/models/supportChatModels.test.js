import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('support chat models', () => {
  let mongoServer, SupportTicket, SupportMessage;
  const rid = new mongoose.Types.ObjectId();
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SupportTicket = (await import('./SupportTicket.js')).default;
    SupportMessage = (await import('./SupportMessage.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await SupportTicket.deleteMany({}); await SupportMessage.deleteMany({}); });

  const chat = (o = {}) => ({ restaurantId: rid, raisedBy: 'u1', subject: 'Help', channel: 'chat', status: 'open', active: true, ...o });

  test('only one active chat ticket per restaurant', async () => {
    await SupportTicket.create(chat());
    await assert.rejects(SupportTicket.create(chat()), /E11000/);
  });

  test('inactive chat tickets and form tickets do not collide', async () => {
    await SupportTicket.create(chat({ status: 'closed', active: false }));
    await SupportTicket.create(chat({ status: 'closed', active: false }));
    await SupportTicket.create(chat());
    await SupportTicket.create({ ...chat(), channel: 'form', category: 'billing' });
    assert.equal(await SupportTicket.countDocuments(), 4);
  });

  test('chat ticket defaults', async () => {
    const t = await SupportTicket.create(chat());
    assert.equal(t.category, 'uncategorised');
    assert.equal(t.messageCount, 0);
    assert.equal(t.ownerUnread, 0);
    assert.equal(t.adminUnread, 0);
  });

  test('clientMsgId is unique per ticket', async () => {
    const t = await SupportTicket.create(chat());
    const m = { ticketId: t._id, restaurantId: rid, sender: 'owner', body: 'hi', clientMsgId: 'c1' };
    await SupportMessage.create(m);
    await assert.rejects(SupportMessage.create(m), /E11000/);
    await SupportMessage.create({ ...m, clientMsgId: undefined });
    await SupportMessage.create({ ...m, clientMsgId: undefined });
  });
});
