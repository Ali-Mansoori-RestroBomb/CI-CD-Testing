import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('supportCron', () => {
  let mongoServer, svc, sweep, SupportTicket, Admin, Restaurant, deactivateAdmin;
  const owner = { id: 'owner1', name: 'Rakesh', role: 'owner' };
  const SECRET = 'my-secret-printer-complaint';

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    Admin = (await import('../models/Admin.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    await SupportTicket.syncIndexes();
    svc = await import('./supportChat.service.js');
    svc.setNotifier(() => {});
    ({ runSupportChatSweep: sweep } = await import('./supportCron.js'));
    ({ deactivateAdmin } = await import('../controllers/adminManagement.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([SupportTicket.deleteMany({}), Admin.deleteMany({}), Restaurant.deleteMany({})]);
  });

  const minsAgo = (n) => new Date(Date.now() - n * 60000);
  async function staleChat(name, ageMin = 11) {
    const rid = new mongoose.Types.ObjectId();
    await Restaurant.collection.insertOne({ _id: rid, name });
    const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: SECRET, attachments: [], clientMsgId: `c-${rid}` });
    // raw driver: createdAt is immutable through Mongoose
    await SupportTicket.collection.updateOne({ _id: ticket._id }, { $set: { createdAt: minsAgo(ageMin) } });
    return ticket;
  }

  test('sweep emails once per stale ticket and closes old resolved ones', async () => {
    const sent = [];
    const stale = await staleChat('Spice Hut');
    const asha = await Admin.create({ username: 'asha', email: 'a@rb.com', displayName: 'asha', passwordHash: 'h', role: 'support', permissions: ['support_chat'] });
    const other = await svc.ownerSend({ restaurantId: new mongoose.Types.ObjectId(), user: owner, body: 'q', attachments: [], clientMsgId: 'x' });
    const adm = { id: String(asha._id), name: 'asha', role: 'support' };
    await svc.claim({ ticketId: other.ticket._id, admin: adm });
    await svc.resolve({ ticketId: other.ticket._id, admin: adm });
    await SupportTicket.updateOne({ _id: other.ticket._id }, { $set: { resolvedAt: minsAgo(8 * 1440) } });

    const s = async (m) => sent.push(m);
    assert.deepEqual(await sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: s }), { stale: 1, closed: 1 });
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /unclaimed/i);
    assert.equal(sent[0].to, 'ops@rb.com');
    assert.match(sent[0].text, /Spice Hut/);
    assert.match(sent[0].text, /\/superadmin\/support-chat/);
    assert.ok(!sent[0].text.includes(SECRET), 'chat body must not be emailed');
    assert.ok(!sent[0].text.includes('owner1') && !sent[0].text.includes('Rakesh'), 'owner identity must not be emailed');
    assert.ok(stale._id);
    assert.deepEqual(await sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: s }), { stale: 0, closed: 0 });
    assert.equal(sent.length, 1);
  });

  test('two concurrent sweeps produce one email per stale ticket', async () => {
    for (const n of ['A', 'B', 'C']) await staleChat(n);
    const sent = [];
    const s = async (m) => sent.push(m);
    const [r1, r2] = await Promise.all([
      sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: s }),
      sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: s }),
    ]);
    assert.equal(r1.stale + r2.stale, 3);
    assert.equal(sent.length, 3);
  });

  test('alerting disabled: still claims and emits stale once, sends nothing', async () => {
    const t = await staleChat('Spice Hut');
    const events = [];
    svc.setNotifier((event, payload) => events.push({ event, ...payload }));
    const sent = [];
    try {
      assert.deepEqual(await sweep({ staleMinutes: 10, alertEmail: '', send: async (m) => sent.push(m) }), { stale: 1, closed: 0 });
      assert.deepEqual(await sweep({ staleMinutes: 10, alertEmail: '', send: async (m) => sent.push(m) }), { stale: 0, closed: 0 });
    } finally { svc.setNotifier(() => {}); }
    assert.equal(sent.length, 0);
    assert.ok((await SupportTicket.findById(t._id).lean()).staleAlertedAt);
    assert.equal(events.filter((e) => e.event === 'stale').length, 1);
  });

  test('a failing send is logged, not thrown, and not retried', async () => {
    await staleChat('Spice Hut');
    const orig = console.error; const logged = [];
    console.error = (...a) => logged.push(a.join(' '));
    let calls = 0;
    try {
      const r = await sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: async () => { calls += 1; throw new Error('smtp down'); } });
      assert.equal(r.stale, 1);
      await sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: async () => { calls += 1; } });
    } finally { console.error = orig; }
    assert.equal(calls, 1);
    assert.ok(logged.some((l) => /smtp down/.test(l)));
  });

  test('tickets younger than the threshold are left alone', async () => {
    await staleChat('Fresh', 3);
    const sent = [];
    assert.equal((await sweep({ staleMinutes: 10, alertEmail: 'ops@rb.com', send: async (m) => sent.push(m) })).stale, 0);
    assert.equal(sent.length, 0);
  });

  test('deactivateAdmin returns the admin\'s claimed chats to the pool', async () => {
    const asha = await Admin.create({ username: 'asha', email: 'a@rb.com', displayName: 'asha', passwordHash: 'h', role: 'support', permissions: ['support_chat'] });
    const { ticket } = await svc.ownerSend({ restaurantId: new mongoose.Types.ObjectId(), user: owner, body: 'q', attachments: [], clientMsgId: 'd1' });
    await svc.claim({ ticketId: ticket._id, admin: { id: String(asha._id), name: 'asha', role: 'support' } });
    let body, status = 200, nexted;
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await deactivateAdmin({ params: { id: String(asha._id) }, user: { id: 'root-id' }, audit: async () => {} }, res, (e) => { nexted = e; });
    assert.equal(nexted, undefined);
    assert.deepEqual(body, { success: true });
    assert.equal((await Admin.findById(asha._id).lean()).isActive, false);
    const t = await SupportTicket.findById(ticket._id).lean();
    assert.equal(t.status, 'open');
    assert.equal(t.claimedBy, null);
  });

  test('a failing release does not fail the deactivation', async () => {
    const asha = await Admin.create({ username: 'asha', email: 'a@rb.com', displayName: 'asha', passwordHash: 'h', role: 'support', permissions: ['support_chat'] });
    const { ticket } = await svc.ownerSend({ restaurantId: new mongoose.Types.ObjectId(), user: owner, body: 'q', attachments: [], clientMsgId: 'd2' });
    await svc.claim({ ticketId: ticket._id, admin: { id: String(asha._id), name: 'asha', role: 'support' } });
    const orig = SupportTicket.find; const origErr = console.error;
    SupportTicket.find = () => { throw new Error('db hiccup'); };
    console.error = () => {};
    let body, nexted;
    try {
      await deactivateAdmin({ params: { id: String(asha._id) }, user: { id: 'root-id' }, audit: async () => {} },
        { status() { return this; }, json(b) { body = b; } }, (e) => { nexted = e; });
    } finally { SupportTicket.find = orig; console.error = origErr; }
    assert.equal(nexted, undefined);
    assert.deepEqual(body, { success: true });
    assert.equal((await Admin.findById(asha._id).lean()).isActive, false);
  });
});
