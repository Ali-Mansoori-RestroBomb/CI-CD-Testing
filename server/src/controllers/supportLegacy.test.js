import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);

// Owner side: the real legacy router + real auth chain. Admin side: the real
// support-queue controller behind a stubbed req.user (the permission gate is not
// what is under test here) with the real audit helper.
describe('legacy support paths delegate to the chat service', () => {
  let mongoServer, app, supertest, svc, signToken;
  let Session, Restaurant, SupportTicket, SupportMessage;
  let ridA, ridB, ownerA, ownerB, managerA, asha, ravi, root;
  let currentAdmin;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const express = (await import('express')).default;
    supertest = (await import('supertest')).default;
    Session = (await import('../models/Session.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    SupportMessage = (await import('../models/SupportMessage.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
    ({ signToken } = await import('../services/auth.service.js'));
    svc = await import('../services/supportChat.service.js');
    svc.setNotifier(() => {});
    const ownerRoutes = (await import('../routes/supportTicket.routes.js')).default;
    const queue = await import('./supportQueue.controller.js');
    const { injectAuditHelper } = await import('../middleware/adminAudit.middleware.js');
    app = express();
    app.use(express.json());
    app.use('/api/v1/restaurants', ownerRoutes);
    const q = express.Router();
    q.use((req, _res, next) => { req.user = currentAdmin; next(); });
    q.use(injectAuditHelper);
    q.get('/', queue.getSupportQueue);
    q.get('/tickets/:id', queue.getTicketDetail);
    q.patch('/tickets/:id', queue.updateTicket);
    q.post('/tickets/:id/reply', queue.adminReplyToTicket);
    app.use('/queue', q);
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  });
  after(async () => { svc.setNotifier(null); await mongoose.disconnect(); await mongoServer.stop(); });

  const mkRestaurant = (name) => Restaurant.create({ name, owner: { name: 'O', phone: '9' + Math.floor(Math.random() * 1e9), passwordHash: 'h' } });
  const tokenFor = async (role, restaurantId) => {
    const id = String(new mongoose.Types.ObjectId());
    const token = signToken({ id, email: `${id}@x.com`, name: 'Rakesh', role, restaurantId: String(restaurantId) });
    await Session.create({ userId: id, userModel: 'Staff', restaurantId, tokenHash: createHash('sha256').update(token).digest('hex') });
    return { Authorization: `Bearer ${token}`, id };
  };
  const mkAdmin = (name, role) => ({ id: String(new mongoose.Types.ObjectId()), displayName: name, name, role, permissions: ['support_queue'] });

  beforeEach(async () => {
    await Promise.all([SupportTicket, SupportMessage, Session, Restaurant].map((m) => m.deleteMany({})));
    const [a, b] = await Promise.all([mkRestaurant('A'), mkRestaurant('B')]);
    ridA = String(a._id); ridB = String(b._id);
    ownerA = await tokenFor('owner', a._id);
    managerA = await tokenFor('manager', a._id);
    ownerB = await tokenFor('owner', b._id);
    asha = mkAdmin('asha', 'support'); ravi = mkAdmin('ravi', 'sales'); root = mkAdmin('boss', 'root');
    currentAdmin = asha;
  });

  const createForm = (rid, auth, extra = {}) => supertest(app).post(`/api/v1/restaurants/${rid}/support/tickets`).set(auth)
    .send({ category: 'billing', subject: 'GST', description: 'Invoice wrong', ...extra });
  const adm = (a) => { currentAdmin = a; return a; };

  // ---- owner side ----
  test('owner form create: channel form, open, one SupportMessage; no embedded messages written', async () => {
    const r = await createForm(ridA, ownerA);
    assert.equal(r.status, 201);
    const t = await SupportTicket.findById(r.body._id).lean();
    assert.equal(t.channel, 'form');
    assert.equal(t.status, 'open');
    assert.equal(t.messages.length, 0);
    const msgs = await SupportMessage.find({ ticketId: t._id }).lean();
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].body, 'Invoice wrong');
    assert.equal(msgs[0].sender, 'owner');
  });

  test('two form tickets and one active chat ticket coexist for the same store', async () => {
    assert.equal((await createForm(ridA, ownerA)).status, 201);
    assert.equal((await createForm(ridA, ownerA, { subject: 'Second' })).status, 201);
    await svc.ownerSend({ restaurantId: ridA, user: { id: ownerA.id, name: 'O', role: 'owner' }, body: 'hello chat', clientMsgId: 'c1' });
    assert.equal(await SupportTicket.countDocuments({ restaurantId: ridA, channel: 'form' }), 2);
    assert.equal(await SupportTicket.countDocuments({ restaurantId: ridA, channel: 'chat', active: true }), 1);
  });

  test('create validates required fields (400)', async () => {
    const r = await supertest(app).post(`/api/v1/restaurants/${ridA}/support/tickets`).set(ownerA).send({ category: 'billing' });
    assert.equal(r.status, 400);
  });

  test('owner getTicket returns SupportMessage rows in legacy shape, with no admin-only data', async () => {
    const { body: created } = await createForm(ridA, ownerA);
    await svc.claim({ ticketId: created._id, admin: { id: asha.id, name: 'asha', role: 'support' } });
    await svc.adminSend({ ticketId: created._id, admin: { id: asha.id, name: 'asha', role: 'support' }, body: 'on it' });
    await SupportMessage.create({ ticketId: created._id, restaurantId: ridA, sender: 'system', senderName: 'RestroBomb', body: 'SECRET-CONTEXT', visibility: 'admin' });
    await SupportTicket.updateOne({ _id: created._id }, { $push: { internalNotes: { body: 'SECRET-NOTE', addedByName: 'asha' } } });

    const r = await supertest(app).get(`/api/v1/restaurants/${ridA}/support/tickets/${created._id}`).set(ownerA);
    assert.equal(r.status, 200);
    const m0 = r.body.messages[0];
    for (const k of ['sender', 'senderName', 'body', 'timestamp']) assert.ok(m0[k], k);
    assert.equal(m0.sender, 'owner');
    assert.ok(r.body.messages.some((m) => m.sender === 'admin' && m.body === 'on it'));
    const raw = JSON.stringify(r.body);
    assert.ok(!raw.includes('SECRET-CONTEXT'));
    assert.ok(!raw.includes('SECRET-NOTE'));
    assert.ok(!raw.includes(asha.id), 'admin id must not leak');
    for (const m of r.body.messages) {
      assert.equal(m.senderId, undefined);
      assert.equal(m.visibility, undefined);
      assert.equal(m.ticketId, undefined);
    }
    assert.equal(r.body.internalNotes, undefined);
  });

  test('owner reply goes through the service and returns the thread', async () => {
    const { body: created } = await createForm(ridA, ownerA);
    const r = await supertest(app).post(`/api/v1/restaurants/${ridA}/support/tickets/${created._id}/reply`).set(managerA).send({ body: 'more info' });
    assert.equal(r.status, 200);
    assert.equal(r.body.messages.length, 2);
    assert.equal(r.body.messages[1].body, 'more info');
    assert.equal((await SupportTicket.findById(created._id).lean()).adminUnread, 2);
    const empty = await supertest(app).post(`/api/v1/restaurants/${ridA}/support/tickets/${created._id}/reply`).set(ownerA).send({ body: '  ' });
    assert.equal(empty.status, 400);
  });

  test('cross-tenant: owner of A gets 403 on every route under store B', async () => {
    const { body: tb } = await createForm(ridB, ownerB);
    const base = `/api/v1/restaurants/${ridB}/support/tickets`;
    const calls = [
      supertest(app).post(base).set(ownerA).send({ category: 'billing', subject: 's', description: 'd' }),
      supertest(app).get(base).set(ownerA),
      supertest(app).get(`${base}/${tb._id}`).set(ownerA),
      supertest(app).post(`${base}/${tb._id}/reply`).set(ownerA).send({ body: 'x' }),
      supertest(app).post(`${base}/${tb._id}/satisfaction`).set(ownerA).send({ rating: 5 }),
    ];
    for (const c of await Promise.all(calls)) assert.equal(c.status, 403);
    assert.equal(await SupportTicket.countDocuments({ restaurantId: ridB }), 1);
    assert.equal(await SupportMessage.countDocuments({ ticketId: tb._id }), 1);
  });

  test('malformed ids give 400 (per-route validateObjectId actually fires)', async () => {
    assert.equal((await supertest(app).get('/api/v1/restaurants/nope/support/tickets').set(ownerA)).status, 400);
    assert.equal((await supertest(app).get(`/api/v1/restaurants/${ridA}/support/tickets/nope`).set(ownerA)).status, 400);
  });

  test('a ticket id from another store under my own store gives 404 (get, reply, satisfaction)', async () => {
    const { body: tb } = await createForm(ridB, ownerB);
    await SupportTicket.updateOne({ _id: tb._id }, { $set: { status: 'resolved', active: false } });
    const base = `/api/v1/restaurants/${ridA}/support/tickets/${tb._id}`;
    assert.equal((await supertest(app).get(base).set(ownerA)).status, 404);
    assert.equal((await supertest(app).post(`${base}/reply`).set(ownerA).send({ body: 'x' })).status, 404);
    assert.equal((await supertest(app).post(`${base}/satisfaction`).set(ownerA).send({ rating: 4 })).status, 404);
    assert.equal(await SupportMessage.countDocuments({ ticketId: tb._id }), 1);
    assert.equal((await SupportTicket.findById(tb._id).lean()).satisfaction?.rating, undefined);
  });

  test('listTickets hasUnread follows ownerUnread, not legacy statuses', async () => {
    const { body: t } = await createForm(ridA, ownerA);
    let r = await supertest(app).get(`/api/v1/restaurants/${ridA}/support/tickets`).set(ownerA);
    assert.equal(r.body[0].hasUnread, false);
    await svc.claim({ ticketId: t._id, admin: { id: asha.id, name: 'asha', role: 'support' } });
    r = await supertest(app).get(`/api/v1/restaurants/${ridA}/support/tickets`).set(ownerA);
    assert.equal(r.body[0].hasUnread, true);
  });

  // ---- admin side ----
  test('support-queue updateTicket: 409 + supportChatUrl for status/assignment, priority allowed, nothing written on refusal', async () => {
    const { body: t } = await createForm(ridA, ownerA);
    for (const body of [{ status: 'resolved' }, { assignedTo: asha.id, assignedToName: 'asha' }, { status: 'claimed', priority: 'urgent' }]) {
      const r = await supertest(app).patch(`/queue/tickets/${t._id}`).send(body);
      assert.equal(r.status, 409);
      assert.equal(r.body.supportChatUrl, `/superadmin/support-chat?ticket=${t._id}`);
      assert.ok(r.body.error);
    }
    let cur = await SupportTicket.findById(t._id).lean();
    assert.equal(cur.status, 'open');
    assert.equal(cur.priority, 'normal');
    assert.equal(cur.assignedTo, undefined);
    const ok = await supertest(app).patch(`/queue/tickets/${t._id}`).send({ priority: 'urgent' });
    assert.equal(ok.status, 200);
    cur = await SupportTicket.findById(t._id).lean();
    assert.equal(cur.priority, 'urgent');
    assert.equal(cur.status, 'open');
    assert.equal((await supertest(app).patch(`/queue/tickets/${new mongoose.Types.ObjectId()}`).send({ priority: 'urgent' })).status, 404);
  });

  test('support-queue adminReply: claims if open then sends; 403 if claimed by someone else; root may send', async () => {
    const { body: t } = await createForm(ridA, ownerA);
    adm(asha);
    const r = await supertest(app).post(`/queue/tickets/${t._id}/reply`).send({ body: 'hello owner' });
    assert.equal(r.status, 200);
    let cur = await SupportTicket.findById(t._id).lean();
    assert.equal(cur.status, 'claimed');
    assert.equal(String(cur.claimedBy), asha.id);
    const msgs = await SupportMessage.find({ ticketId: t._id, sender: 'admin' }).lean();
    assert.equal(msgs.length, 1);
    assert.equal(msgs[0].body, 'hello owner');
    assert.equal(cur.messages.length, 0);

    // asha again: already claimed by her, no re-claim needed
    assert.equal((await supertest(app).post(`/queue/tickets/${t._id}/reply`).send({ body: 'second' })).status, 200);

    adm(ravi);
    const denied = await supertest(app).post(`/queue/tickets/${t._id}/reply`).send({ body: 'sneaky' });
    assert.equal(denied.status, 403);
    assert.equal(await SupportMessage.countDocuments({ ticketId: t._id, body: 'sneaky' }), 0);
    cur = await SupportTicket.findById(t._id).lean();
    assert.equal(String(cur.claimedBy), asha.id);

    adm(root);
    assert.equal((await supertest(app).post(`/queue/tickets/${t._id}/reply`).send({ body: 'root says hi' })).status, 200);
    assert.equal((await supertest(app).post(`/queue/tickets/${t._id}/reply`).send({ body: '' })).status, 400);
  });

  test('support-queue adminReply on a CHAT ticket: 409 + supportChatUrl, never claims (support_queue admin without support_chat)', async () => {
    const { ticket } = await svc.ownerSend({ restaurantId: ridA, user: { id: ownerA.id, name: 'O', role: 'owner' }, body: 'chat q', clientMsgId: 'ch1' });
    for (const who of [asha, root]) {
      adm(who);
      const r = await supertest(app).post(`/queue/tickets/${ticket._id}/reply`).send({ body: 'bypass' });
      assert.equal(r.status, 409);
      assert.match(r.body.supportChatUrl, /^\/superadmin\/support-chat/);
    }
    const cur = await SupportTicket.findById(ticket._id).lean();
    assert.equal(cur.status, 'open');
    assert.equal(cur.claimedBy, null);
    assert.equal(await SupportMessage.countDocuments({ ticketId: ticket._id, sender: 'admin' }), 0);
  });

  test('support-queue detail on a claimed CHAT stays summary-only for others after resolve and close; claimant and root read', async () => {
    const { ticket } = await svc.ownerSend({ restaurantId: ridA, user: { id: ownerA.id, name: 'O', role: 'owner' }, body: 'CHAT-SECRET', clientMsgId: 'ch2' });
    const a = { id: asha.id, name: 'asha', role: 'support' };
    asha.permissions = ['support_queue', 'support_chat']; // only a support_chat admin can have claimed it
    ravi.permissions = ['support_queue', 'support_chat']; // hidden as a non-claimant, not for lack of the permission
    await svc.claim({ ticketId: ticket._id, admin: a });
    await svc.resolve({ ticketId: ticket._id, admin: a });
    for (const status of ['resolved', 'closed']) {
      await SupportTicket.updateOne({ _id: ticket._id }, { $set: { status, active: false } });
      adm(ravi);
      let r = await supertest(app).get(`/queue/tickets/${ticket._id}`);
      assert.equal(r.status, 200);
      assert.equal(r.body.messages, undefined, status);
      assert.ok(!JSON.stringify(r.body).includes('CHAT-SECRET'));
      adm(asha);
      r = await supertest(app).get(`/queue/tickets/${ticket._id}`);
      assert.ok(r.body.messages.some((m) => m.body === 'CHAT-SECRET'));
      adm(root);
      assert.ok((await supertest(app).get(`/queue/tickets/${ticket._id}`)).body.messages.length >= 1);
    }
  });

  test('support-queue on an UNCLAIMED chat: support_queue-only admin gets summary in detail and list; support_chat admin and root read', async () => {
    const { ticket } = await svc.ownerSend({ restaurantId: ridA, user: { id: ownerA.id, name: 'O', role: 'owner' }, body: 'OPEN-CHAT-SECRET', clientMsgId: 'ch3' });
    adm(asha); // permissions: ['support_queue']
    let r = await supertest(app).get(`/queue/tickets/${ticket._id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.messages, undefined);
    assert.equal(r.body.channel, 'chat');
    assert.ok(!JSON.stringify(r.body).includes('OPEN-CHAT-SECRET'));
    r = await supertest(app).get('/queue?type=ticket');
    assert.equal(r.body.length, 1);
    assert.ok(!JSON.stringify(r.body).includes('OPEN-CHAT-SECRET'), 'list carries no subject/description either');

    adm({ ...ravi, permissions: ['support_queue', 'support_chat'] });
    r = await supertest(app).get(`/queue/tickets/${ticket._id}`);
    assert.ok(r.body.messages.some((m) => m.body === 'OPEN-CHAT-SECRET'));
    adm(root);
    assert.ok((await supertest(app).get(`/queue/tickets/${ticket._id}`)).body.messages.length >= 1);
  });

  test('support-queue ticket detail: claimant and root see the thread; others get the summary only', async () => {
    const { body: t } = await createForm(ridA, ownerA, { description: 'PRIVATE-BODY' });
    await svc.claim({ ticketId: t._id, admin: { id: asha.id, name: 'asha', role: 'support' } });
    await SupportTicket.updateOne({ _id: t._id }, { $push: { internalNotes: { body: 'PRIVATE-NOTE', addedByName: 'asha' } } });

    adm(asha);
    let r = await supertest(app).get(`/queue/tickets/${t._id}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.messages.some((m) => m.body === 'PRIVATE-BODY'));
    assert.equal(r.body.messages[0].timestamp !== undefined, true);

    adm(root);
    r = await supertest(app).get(`/queue/tickets/${t._id}`);
    assert.ok(r.body.messages.length >= 1);

    adm(ravi);
    r = await supertest(app).get(`/queue/tickets/${t._id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.claimedByName, 'asha');
    assert.equal(r.body.status, 'claimed');
    assert.equal(r.body.messages, undefined);
    const raw = JSON.stringify(r.body);
    assert.ok(!raw.includes('PRIVATE-BODY'));
    assert.ok(!raw.includes('PRIVATE-NOTE'));
    assert.ok(!raw.includes('Invoice') && !raw.includes('GST'), 'subject/preview hidden');
  });

  test('support-queue list: others\' claimed tickets carry no subject/description/preview', async () => {
    const { body: t } = await createForm(ridA, ownerA, { description: 'PRIVATE-BODY', subject: 'PRIVATE-SUBJ' });
    adm(ravi);
    let r = await supertest(app).get('/queue?type=ticket');
    assert.ok(JSON.stringify(r.body).includes('PRIVATE-SUBJ'), 'open ticket stays visible in the pool');
    await svc.claim({ ticketId: t._id, admin: { id: asha.id, name: 'asha', role: 'support' } });
    r = await supertest(app).get('/queue?type=ticket');
    assert.equal(r.body.length, 1);
    const raw = JSON.stringify(r.body);
    assert.ok(!raw.includes('PRIVATE-BODY'));
    assert.ok(!raw.includes('PRIVATE-SUBJ'));
    adm(asha);
    r = await supertest(app).get('/queue?type=ticket');
    assert.ok(JSON.stringify(r.body).includes('PRIVATE-SUBJ'));
  });

  test('getSupportQueue maps in_progress / escalated_or_awaiting to claimed; resolved to resolved+closed; default open+claimed', async () => {
    const { body: tOpen } = await createForm(ridA, ownerA, { subject: 'open one' });
    const { body: tClaimed } = await createForm(ridA, ownerA, { subject: 'claimed one' });
    const { body: tRes } = await createForm(ridA, ownerA, { subject: 'resolved one' });
    const { body: tClosed } = await createForm(ridA, ownerA, { subject: 'closed one' });
    const a = { id: asha.id, name: 'asha', role: 'support' };
    await svc.claim({ ticketId: tClaimed._id, admin: a });
    await svc.claim({ ticketId: tRes._id, admin: a });
    await svc.resolve({ ticketId: tRes._id, admin: a });
    await SupportTicket.updateOne({ _id: tClosed._id }, { $set: { status: 'closed', active: false } });
    adm(root);
    const ids = async (qs) => (await supertest(app).get(`/queue?type=ticket${qs}`)).body.map((x) => x._id).sort();
    const sorted = (...xs) => xs.map((x) => x._id).sort();
    assert.deepEqual(await ids('&status=in_progress'), sorted(tClaimed));
    assert.deepEqual(await ids('&status=escalated_or_awaiting'), sorted(tClaimed));
    assert.deepEqual(await ids('&status=open'), sorted(tOpen));
    assert.deepEqual(await ids('&status=resolved'), sorted(tRes, tClosed));
    assert.deepEqual(await ids(''), sorted(tOpen, tClaimed));
  });
});
