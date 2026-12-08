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

test('getNoteForAsk returns the recipient note with only approved facts', async () => {
  const n = await ChotuNote.create(base({
    title: 'Sales insight',
    source: 'brain-insights',
    facts: {
      brainPanel: 'pulse',
      category: 'sales',
      value: 1200,
      secret: 'must not pass',
      internalObject: { token: 'must not pass' },
    },
  }));

  const result = await svc.getNoteForAsk({
    restaurantId: String(rid),
    staffId: String(me),
    noteId: String(n._id),
  });

  assert.equal(result.id, String(n._id));
  assert.equal(result.title, 'Sales insight');
  assert.deepEqual(result.facts, {
    brainPanel: 'pulse',
    category: 'sales',
    value: 1200,
  });
  assert.equal('staffId' in result, false);
  assert.equal('secret' in result.facts, false);
});

test('getNoteForAsk cannot return another staff member or outlet note', async () => {
  const staffNote = await ChotuNote.create(base({
    staffId: other,
    title: 'Private staff note',
    facts: { value: 10 },
  }));
  const outletNote = await ChotuNote.create(base({
    restaurantId: otherRid,
    staffId: other,
    title: 'Other outlet note',
    facts: { value: 20 },
  }));

  assert.equal(await svc.getNoteForAsk({
    restaurantId: String(rid),
    staffId: String(me),
    noteId: String(staffNote._id),
  }), null);

  assert.equal(await svc.getNoteForAsk({
    restaurantId: String(rid),
    staffId: String(me),
    noteId: String(outletNote._id),
  }), null);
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

  test('listNotes pages through notes sharing one createdAt', async () => {
    const same = [];
    for (const [i, t] of [[0, T(1)], [1, T(2)], [2, T(2)], [3, T(2)], [4, T(3)]]) same.push((await seedAt(t, { title: `b${i}` })).title);
    const seen = [];
    let before;
    for (let guard = 0; guard < 10; guard++) {
      const r = await svc.listNotes({ restaurantId: rid, staffId: me, limit: 2, before });
      seen.push(...r.notes);
      if (!r.nextBefore) break;
      before = r.nextBefore;
    }
    assert.equal(seen.length, 5);
    assert.equal(new Set(seen.map((n) => n.id)).size, 5);
    const keys = seen.map((n) => `${new Date(n.createdAt).toISOString()}_${n.id}`);
    assert.deepEqual(keys, [...keys].sort().reverse());
  });

  test('status=unread includes snoozed with null snoozedUntil', async () => {
    await seedAt(T(1), { title: 'odd', status: 'snoozed', snoozedUntil: null });
    const { notes } = await svc.listNotes({ restaurantId: rid, staffId: me, status: 'unread' });
    assert.deepEqual(notes.map((n) => n.title), ['odd']);
  });

  test('read and done clear snoozedUntil', async () => {
    const a = await ChotuNote.create(base());
    await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'snooze', minutes: 30 });
    const r = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: a._id, action: 'read' });
    assert.equal(r.snoozedUntil, null);
    const b = await ChotuNote.create(base());
    await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: b._id, action: 'snooze', minutes: 30 });
    const d = await svc.actOnNote({ restaurantId: rid, staffId: me, noteId: b._id, action: 'done' });
    assert.equal(d.snoozedUntil, null);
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
