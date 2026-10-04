import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Attachment URLs are checked against the public base of the configured object storage
// (read at import), so storage is configured here with a fixed CDN base.
process.env.R2_ACCESS_KEY_ID = 'k'; process.env.R2_SECRET_ACCESS_KEY = 's';
process.env.R2_ENDPOINT = 'https://r2.test'; process.env.R2_BUCKET = 'b'; process.env.R2_PUBLIC_URL = 'https://cdn.test';

describe('supportChat.service', () => {
  let mongoServer, svc, SupportTicket, SupportMessage, Admin;
  const rid = new mongoose.Types.ObjectId();
  const owner = { id: 'owner1', name: 'Rakesh', role: 'owner' };
  let asha, ravi, root;
  const events = [];

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    SupportMessage = (await import('../models/SupportMessage.js')).default;
    Admin = (await import('../models/Admin.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
    svc = await import('./supportChat.service.js');
    svc.setNotifier((event, payload) => events.push({ event, ...payload }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([SupportTicket.deleteMany({}), SupportMessage.deleteMany({}), Admin.deleteMany({})]);
    events.length = 0;
    const mk = (u, role) => Admin.create({ username: u, email: `${u}@rb.com`, displayName: u, passwordHash: 'h', role, permissions: ['support_chat'] });
    const [a, r, ro] = await Promise.all([mk('asha', 'support'), mk('ravi', 'sales'), mk('root', 'root')]);
    asha = { id: String(a._id), name: 'asha', role: 'support' };
    ravi = { id: String(r._id), name: 'ravi', role: 'sales' };
    root = { id: String(ro._id), name: 'root', role: 'root' };
  });

  const send = (body, clientMsgId) => svc.ownerSend({ restaurantId: rid, user: owner, body, attachments: [], clientMsgId });

  test('first owner message creates an open ticket + message; second appends', async () => {
    const a = await send('Printer is not printing KOTs', 'c1');
    assert.equal(a.created, true);
    assert.equal(a.ticket.status, 'open');
    assert.equal(a.ticket.subject, 'Printer is not printing KOTs');
    const b = await send('It worked yesterday', 'c2');
    assert.equal(b.created, false);
    assert.equal(String(b.ticket._id), String(a.ticket._id));
    const t = await SupportTicket.findById(a.ticket._id).lean();
    assert.equal(t.messageCount, 2);
    assert.equal(t.lastMessageFrom, 'owner');
    assert.equal(t.adminUnread, 2);
    assert.deepEqual(events.map((e) => e.event), ['ticket_created', 'message', 'message']);
  });

  test('concurrent first messages land in one ticket', async () => {
    const [x, y] = await Promise.all([send('one', 'a'), send('two', 'b')]);
    assert.equal(String(x.ticket._id), String(y.ticket._id));
    assert.equal(await SupportTicket.countDocuments(), 1);
    assert.equal(await SupportMessage.countDocuments(), 2);
  });

  test('retried send with same clientMsgId is a no-op', async () => {
    await send('hi', 'same');
    const again = await send('hi', 'same');
    assert.equal(await SupportMessage.countDocuments(), 1);
    assert.equal((await SupportTicket.findById(again.ticket._id).lean()).adminUnread, 1);
  });

  test('admin cannot send before claiming; claim is exclusive', async () => {
    const { ticket } = await send('help', 'c');
    await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'hi' }), (e) => e.status === 403);
    const results = await Promise.allSettled([svc.claim({ ticketId: ticket._id, admin: asha }), svc.claim({ ticketId: ticket._id, admin: ravi })]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const bad = results.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(bad[0].reason.status, 409);
    assert.ok(['asha', 'ravi'].includes(bad[0].reason.extra.claimedByName));
  });

  test('claim posts a system message, mirrors assignedTo, sets status claimed', async () => {
    const { ticket } = await send('help', 'c');
    const t = await svc.claim({ ticketId: ticket._id, admin: asha });
    assert.equal(t.status, 'claimed');
    assert.equal(String(t.assignedTo), asha.id);
    const msgs = await svc.listMessages({ ticketId: ticket._id });
    assert.equal(msgs.at(-1).sender, 'system');
    assert.match(msgs.at(-1).body, /asha/);
  });

  test('claimant sends: firstResponseAt set once, ownerUnread increments, adminUnread zeroed by markAdminRead', async () => {
    const { ticket } = await send('help', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'On it', clientMsgId: 'a1' });
    await svc.markAdminRead({ ticketId: ticket._id, admin: asha });
    const t = await SupportTicket.findById(ticket._id).lean();
    assert.ok(t.firstResponseAt);
    assert.equal(t.ownerUnread, 2); // system "joined" + "On it"
    assert.equal(t.adminUnread, 0);
    await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: ravi, body: 'x' }), (e) => e.status === 403);
  });

  test('sales claimant may resolve; owner writing after resolve reopens to same claimant', async () => {
    const { ticket } = await send('billing q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: ravi });
    const r = await svc.resolve({ ticketId: ticket._id, admin: ravi });
    assert.equal(r.status, 'resolved');
    assert.equal(r.active, false);
    const again = await send('one more thing', 'c2');
    assert.equal(String(again.ticket._id), String(ticket._id));
    assert.equal(again.ticket.status, 'claimed');
    assert.equal(String(again.ticket.claimedBy), ravi.id);
    assert.ok(events.some((e) => e.event === 'reopened'));
  });

  test('reopen after claimant deactivated goes to the pool', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: ravi });
    await svc.resolve({ ticketId: ticket._id, admin: ravi });
    await Admin.updateOne({ _id: ravi.id }, { $set: { isActive: false } });
    const again = await send('still broken', 'c2');
    assert.equal(again.ticket.status, 'open');
    assert.equal(again.ticket.claimedBy, null);
  });

  test('resolved older than 7 days: closed, and next message starts a new ticket', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.resolve({ ticketId: ticket._id, admin: asha });
    await SupportTicket.updateOne({ _id: ticket._id }, { $set: { resolvedAt: new Date(Date.now() - 8 * 86400000) } });
    assert.equal(await svc.closeResolvedOlderThan(7), 1);
    const next = await send('new problem', 'n1');
    assert.equal(next.created, true);
    assert.notEqual(String(next.ticket._id), String(ticket._id));
  });

  test('close is conditional: a ticket re-opened between find and update is neither closed nor emitted', async () => {
    const { ticket: a } = await send('q', 'c');
    await svc.claim({ ticketId: a._id, admin: asha });
    await svc.resolve({ ticketId: a._id, admin: asha });
    const rid2 = new mongoose.Types.ObjectId();
    const { ticket: b } = await svc.ownerSend({ restaurantId: rid2, user: owner, body: 'q2', attachments: [], clientMsgId: 'c2' });
    await svc.claim({ ticketId: b._id, admin: asha });
    await svc.resolve({ ticketId: b._id, admin: asha });
    await SupportTicket.updateMany({}, { $set: { resolvedAt: new Date(Date.now() - 8 * 86400000) } });
    events.length = 0;
    const realFind = SupportTicket.find;
    // Deterministic race: after the sweep has read its due list, ticket `a` is re-opened by its owner.
    SupportTicket.find = function (...args) {
      const q = realFind.apply(this, args);
      const realLean = q.lean.bind(q);
      q.lean = async () => {
        const rows = await realLean();
        await SupportTicket.updateOne({ _id: a._id }, { $set: { status: 'claimed', active: true, resolvedAt: null } });
        return rows;
      };
      return q;
    };
    let n;
    try { n = await svc.closeResolvedOlderThan(7); } finally { SupportTicket.find = realFind; }
    assert.equal(n, 1);
    assert.equal((await SupportTicket.findById(a._id).lean()).status, 'claimed');
    assert.equal((await SupportTicket.findById(b._id).lean()).status, 'closed');
    const closed = events.filter((e) => e.event === 'closed');
    assert.equal(closed.length, 1);
    assert.equal(String(closed[0].ticket._id), String(b._id));
  });

  test('release returns to pool; reassign is root-only', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await assert.rejects(svc.release({ ticketId: ticket._id, admin: ravi }), (e) => e.status === 403);
    await assert.rejects(svc.reassign({ ticketId: ticket._id, admin: asha, toAdminId: ravi.id }), (e) => e.status === 403);
    const { ticket: t, previousAdminId } = await svc.reassign({ ticketId: ticket._id, admin: root, toAdminId: ravi.id });
    assert.equal(String(t.claimedBy), ravi.id);
    assert.equal(previousAdminId, asha.id);
    const rel = await svc.release({ ticketId: ticket._id, admin: ravi });
    assert.equal(rel.status, 'open');
    assert.equal(rel.claimedBy, null);
  });

  test('stale scan returns open tickets older than N minutes once', async () => {
    const { ticket } = await send('q', 'c');
    // raw driver: createdAt is immutable through Mongoose
    await SupportTicket.collection.updateOne({ _id: ticket._id }, { $set: { createdAt: new Date(Date.now() - 11 * 60000) } });
    assert.equal((await svc.findStaleOpen(10)).length, 1);
    assert.equal((await svc.findStaleOpen(10)).length, 0);
  });

  test('stale scan ignores tickets older than the 24h lookback (legacy backlog)', async () => {
    const { ticket: old } = await send('old', 'o');
    await SupportTicket.collection.updateOne({ _id: old._id }, { $set: { createdAt: new Date(Date.now() - 3 * 86400000) } });
    await SupportTicket.updateOne({ _id: old._id }, { $set: { active: false } });
    const { ticket: fresh } = await send('fresh', 'f');
    await SupportTicket.collection.updateOne({ _id: fresh._id }, { $set: { createdAt: new Date(Date.now() - 15 * 60000) } });
    const won = await svc.findStaleOpen(10);
    assert.deepEqual(won.map((t) => String(t._id)), [String(fresh._id)]);
    assert.ok(!(await SupportTicket.findById(old._id).lean()).staleAlertedAt);
  });

  // `load` reads the ticket, then the conditional update runs; a reassign landing between the two
  // must make the old claimant's write fail rather than act on the new claimant's ticket.
  async function withStaleRead(ticketId, fn) {
    const snapshot = await SupportTicket.findById(ticketId);
    await svc.reassign({ ticketId, admin: root, toAdminId: ravi.id });
    const orig = SupportTicket.findById;
    SupportTicket.findById = () => { SupportTicket.findById = orig; return Promise.resolve(snapshot); };
    try { return await fn(); } finally { SupportTicket.findById = orig; }
  }

  test('release/resolve by a claimant who lost the ticket in between write nothing', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await assert.rejects(withStaleRead(ticket._id, () => svc.release({ ticketId: ticket._id, admin: asha })), (e) => e.status === 409);
    let t = await SupportTicket.findById(ticket._id).lean();
    assert.equal(t.status, 'claimed');
    assert.equal(String(t.claimedBy), ravi.id);
    await assert.rejects(withStaleRead(ticket._id, () => svc.resolve({ ticketId: ticket._id, admin: asha })).catch((e) => { throw e; }), (e) => e.status === 409 || e.status === 403);
    t = await SupportTicket.findById(ticket._id).lean();
    assert.equal(t.status, 'claimed');
  });

  test('reassign target must hold support_chat (or be root)', async () => {
    const { ticket } = await send('q', 'c');
    const noPerm = await Admin.create({ username: 'np', email: 'np@rb.com', displayName: 'np', passwordHash: 'h', role: 'support', permissions: ['restaurants'] });
    await assert.rejects(svc.reassign({ ticketId: ticket._id, admin: root, toAdminId: String(noPerm._id) }), (e) => e.status === 400);
    assert.equal((await SupportTicket.findById(ticket._id).lean()).status, 'open');
    const r = await svc.reassign({ ticketId: ticket._id, admin: root, toAdminId: root.id });
    assert.equal(r.ticket.status, 'claimed');
  });

  describe('attachment URLs', () => {
    const own = (r, n = 'a') => `https://cdn.test/support/${r}/123e4567-e89b-12d3-a456-42661417400${n}.png`;
    const sendWith = (attachments, restaurantId = rid) => svc.ownerSend({ restaurantId, user: owner, body: 'shot', attachments, clientMsgId: String(Math.random()) });

    test('own upload URLs are accepted and capped at 3', async () => {
      const r = await sendWith([0, 1, 2, 3, 4].map((n) => own(rid, n)));
      assert.equal(r.message.attachments.length, 3);
    });
    test('foreign host, other outlet prefix, traversal and non-upload names are refused', async () => {
      const other = new mongoose.Types.ObjectId();
      for (const bad of [
        'https://evil.test/support/' + rid + '/123e4567-e89b-12d3-a456-426614174000.png',
        own(other),
        `https://cdn.test/support/${rid}/../${other}/123e4567-e89b-12d3-a456-426614174000.png`,
        `https://cdn.test/support/${rid}/x.png`,
        `https://cdn.test/support/${rid}/123e4567-e89b-12d3-a456-426614174000.png?x=1`,
        'javascript:alert(1)',
      ]) {
        await assert.rejects(sendWith([bad]), (e) => e.status === 400, bad);
      }
      assert.equal(await SupportMessage.countDocuments(), 0);
    });
    test('form-ticket screenshots follow the same rule: own uploads kept (max 3), anything else refused and nothing written', async () => {
      const user = { id: String(new mongoose.Types.ObjectId()), name: 'O', role: 'owner' };
      const form = (screenshots) => svc.createFormTicket({ restaurantId: rid, user, category: 'billing', subject: 'S', description: 'D', screenshots });
      const t = await form([0, 1, 2, 3].map((n) => own(rid, n)));
      assert.deepEqual(t.screenshots, [0, 1, 2].map((n) => own(rid, n)));
      assert.deepEqual((await form(undefined)).screenshots, []);
      const before = await SupportTicket.countDocuments();
      for (const bad of ['javascript:alert(1)', 'https://evil.test/x.png', own(new mongoose.Types.ObjectId()), 42]) {
        await assert.rejects(form([bad]), (e) => e.status === 400, String(bad));
      }
      assert.equal(await SupportTicket.countDocuments(), before);
    });
    test('admin attachments must sit under their own ticket path', async () => {
      const { ticket } = await send('q', 'c');
      const { ticket: other } = await svc.ownerSend({ restaurantId: new mongoose.Types.ObjectId(), user: owner, body: 'z', attachments: [], clientMsgId: 'z' });
      await svc.claim({ ticketId: ticket._id, admin: asha });
      const u = (t) => `https://cdn.test/support/ticket-${t._id}/123e4567-e89b-12d3-a456-426614174000.png`;
      await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'x', attachments: [u(other)] }), (e) => e.status === 400);
      const r = await svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'x', attachments: [u(ticket)] });
      assert.equal(r.message.attachments.length, 1);
    });
  });

  test('releaseAllFor returns claimed tickets to the pool', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    assert.equal(await svc.releaseAllFor(asha.id), 1);
    assert.equal((await SupportTicket.findById(ticket._id).lean()).status, 'open');
  });

  test('active always mirrors status', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.resolve({ ticketId: ticket._id, admin: asha });
    const all = await SupportTicket.find().lean();
    for (const t of all) assert.equal(t.active, ['open', 'claimed'].includes(t.status));
  });

  test('context note is admin-only and does not count as owner unread', async () => {
    const r = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'help', clientMsgId: 'x1', context: { route: '/orders', appVersion: '1.2.3', userAgent: 'UA' } });
    const ownerSees = await svc.listMessages({ ticketId: r.ticket._id });
    const adminSees = await svc.listMessages({ ticketId: r.ticket._id, includeAdminOnly: true });
    assert.equal(ownerSees.length, 1);
    assert.equal(adminSees.length, 2);
    assert.match(adminSees[1].body, /\/orders/);
    assert.equal(adminSees[1].visibility, 'admin');
    assert.equal((await SupportTicket.findById(r.ticket._id).lean()).ownerUnread, 0);
  });

  test('body validation', async () => {
    await assert.rejects(send('   ', 'e1'), (e) => e.status === 400);
    await assert.rejects(send('x'.repeat(2001), 'e2'), (e) => e.status === 400);
  });

  test('form tickets coexist with the active chat (outside the one-chat index)', async () => {
    await send('chat', 'c');
    const f = (n) => svc.createFormTicket({ restaurantId: rid, user: owner, category: 'billing', subject: `s${n}`, description: 'd' });
    const [a, b] = await Promise.all([f(1), f(2)]);
    assert.equal(a.channel, 'form');
    assert.equal(b.channel, 'form');
    assert.equal(await SupportTicket.countDocuments({ restaurantId: rid }), 3);
  });

  test('adminSend after the claim was lost writes nothing; saved retry still returns the row', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    const first = await svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'hi', clientMsgId: 'k1' });
    await svc.release({ ticketId: ticket._id, admin: asha });
    const before = await SupportTicket.findById(ticket._id).lean();
    const msgs = await SupportMessage.countDocuments();
    await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'late', clientMsgId: 'k2' }), (e) => e.status === 403);
    const retry = await svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'hi', clientMsgId: 'k1' });
    assert.equal(String(retry.message._id), String(first.message._id));
    assert.equal(await SupportMessage.countDocuments(), msgs);
    const after = await SupportTicket.findById(ticket._id).lean();
    assert.equal(after.ownerUnread, before.ownerUnread);
    assert.equal(after.messageCount, before.messageCount);
  });

  test('release landing between adminSend read and write: message withdrawn, counters untouched', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    const orig = SupportMessage.create.bind(SupportMessage);
    SupportMessage.create = async (...a) => { SupportMessage.create = orig; await svc.release({ ticketId: ticket._id, admin: asha }); return orig(...a); };
    const beforeMsgs = await SupportMessage.countDocuments();
    try {
      await assert.rejects(svc.adminSend({ ticketId: ticket._id, admin: asha, body: 'race', clientMsgId: 'r1' }), (e) => e.status === 409);
    } finally { SupportMessage.create = orig; }
    // only the release's system message was added; the raced admin message is gone
    assert.equal(await SupportMessage.countDocuments({ sender: 'admin' }), 0);
    assert.equal(await SupportMessage.countDocuments(), beforeMsgs + 1);
  });

  test('reassign of a resolved ticket is refused and leaves it resolved', async () => {
    const { ticket } = await send('q', 'c');
    await svc.claim({ ticketId: ticket._id, admin: asha });
    await svc.resolve({ ticketId: ticket._id, admin: asha });
    await assert.rejects(svc.reassign({ ticketId: ticket._id, admin: root, toAdminId: ravi.id }), (e) => e.status === 409);
    const t = await SupportTicket.findById(ticket._id).lean();
    assert.equal(t.status, 'resolved');
    assert.equal(t.active, false);
  });
});
