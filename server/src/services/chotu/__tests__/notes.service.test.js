import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ChotuNote, svc;
const rid = new mongoose.Types.ObjectId();
const otherRid = new mongoose.Types.ObjectId();
const me = new mongoose.Types.ObjectId();
const other = new mongoose.Types.ObjectId();
let seq = 0;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  ChotuNote = (await import('../../../models/ChotuNote.js')).default;
  svc = await import('../notes.service.js');
  await ChotuNote.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await ChotuNote.deleteMany({}); seq = 0; });

const base = (o = {}) => ({
  restaurantId: rid, staffId: me, kind: 'alert', topic: 't', body: 'b',
  businessDay: '2026-10-25', dedupeKey: `k${++seq}`, ...o,
});
// Back-dated insert: timestamps would overwrite createdAt via create().
async function seedAt(createdAt, o = {}) {
  const d = new ChotuNote(base(o)).toObject();
  d.createdAt = createdAt; d.updatedAt = createdAt;
  await ChotuNote.collection.insertOne(d);
  return d;
}
const T = (n) => new Date(Date.UTC(2026, 9, 25, 0, n));

describe('notes.service', () => {
  test('effectiveStatus: expired snooze reads as unread; future snooze stays snoozed', () => {
    const now = new Date();
    assert.equal(svc.effectiveStatus({ status: 'snoozed', snoozedUntil: new Date(now - 1000) }, now), 'unread');
    assert.equal(svc.effectiveStatus({ status: 'snoozed', snoozedUntil: new Date(+now + 60000) }, now), 'snoozed');
    assert.equal(svc.effectiveStatus({ status: 'read' }, now), 'read');
  });

  test('toNoteDto omits staffId, dedupeKey, facts, delivered', async () => {
    const n = await ChotuNote.create(base({ facts: { a: 1 } }));
    const dto = svc.toNoteDto(n);
    for (const k of ['staffId', 'dedupeKey', 'facts', 'delivered']) assert.equal(k in dto, false, k);
    assert.equal(dto.id, String(n._id));
    assert.equal(dto.status, 'unread');
  });

  test("listNotes returns only this person's notes on this outlet, newest first", async () => {
    await seedAt(T(1), { title: 'old' });
    await seedAt(T(2), { title: 'new' });
    await seedAt(T(3), { staffId: other });
    await seedAt(T(4), { restaurantId: otherRid });
    const { notes } = await svc.listNotes({ restaurantId: String(rid), staffId: String(me) });
    assert.deepEqual(notes.map((n) => n.title), ['new', 'old']);
  });

  test('listNotes status=unread includes expired snoozes', async () => {
    const now = new Date();
    await seedAt(T(1), { title: 'u' });
    await seedAt(T(2), { title: 'expired', status: 'snoozed', snoozedUntil: new Date(now - 1000) });
    await seedAt(T(3), { title: 'future', status: 'snoozed', snoozedUntil: new Date(+now + 60000) });
    await seedAt(T(4), { title: 'r', status: 'read' });
    const { notes } = await svc.listNotes({ restaurantId: rid, staffId: me, status: 'unread' }, now);
    assert.deepEqual(notes.map((n) => n.title).sort(), ['expired', 'u']);
  });

  test('listNotes pages with before/limit', async () => {
    for (let i = 1; i <= 5; i++) await seedAt(T(i), { title: `n${i}` });
    const a = await svc.listNotes({ restaurantId: rid, staffId: me, limit: 2 });
    assert.deepEqual(a.notes.map((n) => n.title), ['n5', 'n4']);
    assert.ok(a.nextBefore);
    const b = await svc.listNotes({ restaurantId: rid, staffId: me, limit: 2, before: a.nextBefore });
    assert.deepEqual(b.notes.map((n) => n.title), ['n3', 'n2']);
    const c = await svc.listNotes({ restaurantId: rid, staffId: me, limit: 2, before: b.nextBefore });
    assert.deepEqual(c.notes.map((n) => n.title), ['n1']);
    assert.equal(c.nextBefore, null);
  });

  test('actOnNote: read, snooze 30, done set the right fields', async () => {
    const now = new Date('2026-10-25T10:00:00Z');
    const a = await ChotuNote.create(base());
    const r = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'read' }, now);
    assert.equal(r.status, 'read');
    assert.equal(new Date(r.readAt).getTime(), now.getTime());
    const s = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'snooze', minutes: 30 }, now);
    assert.equal(s.status, 'snoozed');
    assert.equal(new Date(s.snoozedUntil).getTime(), now.getTime() + 30 * 60000);
    const d = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'done' }, now);
    assert.equal(d.status, 'done');
    assert.equal(new Date(d.doneAt).getTime(), now.getTime());
  });

  test('done is terminal', async () => {
    const a = await ChotuNote.create(base());
    await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'done' });
    const r = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'read' });
    assert.equal(r.status, 'done');
    const s = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'snooze', minutes: 30 });
    assert.equal(s.status, 'done');
    assert.equal(s.snoozedUntil, null);
  });

  test("returns null for someone else's note", async () => {
    const a = await ChotuNote.create(base({ staffId: other }));
    assert.equal(await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'read' }), null);
  });
});
