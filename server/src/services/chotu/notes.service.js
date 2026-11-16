// Chotu notes: read side + the three things a person can do to a note.
// Every query carries { restaurantId, staffId }: a note is private to its
// recipient on its outlet, and a miss is indistinguishable from "not yours".
import mongoose from 'mongoose';
import ChotuNote from '../../models/ChotuNote.js';
import ChotuDay from '../../models/ChotuDay.js';
import ChotuGoal from '../../models/ChotuGoal.js';
import { businessDayKey } from '../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));

/** A snooze that has run out reads as unread; stored status is not rewritten. */
export function effectiveStatus(note, now = new Date()) {
  if (note.status === 'snoozed' && (!note.snoozedUntil || new Date(note.snoozedUntil) <= now)) return 'unread';
  return note.status;
}

export function toNoteDto(note, now = new Date()) {
  const n = typeof note.toObject === 'function' ? note.toObject() : note;
  return {
    id: String(n._id),
    kind: n.kind,
    topic: n.topic,
    source: n.source ?? null,
    severity: n.severity,
    title: n.title,
    body: n.body,
    lang: n.lang,
    screen: n.screen ?? null,
    refType: n.refType ?? null,
    refId: n.refId ? String(n.refId) : null,
    deepLink: n.deepLink ?? null,
    businessDay: n.businessDay,
    status: effectiveStatus(n, now),
    createdAt: n.createdAt,
    readAt: n.readAt ?? null,
    snoozedUntil: n.snoozedUntil ?? null,
    doneAt: n.doneAt ?? null,
  };
}

export function unreadFilter(now) {
  return { $or: [{ status: 'unread' }, { status: 'snoozed', snoozedUntil: { $lte: now } }, { status: 'snoozed', snoozedUntil: null }] };
}

const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)_([0-9a-f]{24})$/;

/** Opaque paging cursor: `<createdAt ISO>_<_id hex>`. null when malformed. */
export function parseCursor(c) {
  const m = typeof c === 'string' ? CURSOR_RE.exec(c) : null;
  if (!m) return null;
  const t = new Date(m[1]);
  return Number.isNaN(t.getTime()) ? null : { t, id: new mongoose.Types.ObjectId(m[2]) };
}
const cursorOf = (r) => `${new Date(r.createdAt).toISOString()}_${r._id}`;

export async function listNotes({ restaurantId, staffId, status, topic, before, limit = 30 }, now = new Date()) {
  const lim = Math.min(100, Math.max(1, Math.trunc(Number(limit)) || 30));
  const q = { restaurantId: oid(restaurantId), staffId: oid(staffId) };
  if (topic) q.topic = topic;
  const and = [];
  if (before) {
    const c = parseCursor(before);
    if (!c) throw new Error('invalid cursor');
    and.push({ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.id } }] });
  }
  if (status === 'unread') and.push(unreadFilter(now));
  else if (status === 'snoozed') Object.assign(q, { status: 'snoozed', snoozedUntil: { $gt: now } });
  else if (status) q.status = status;
  if (and.length) q.$and = and;

  const rows = await ChotuNote.find(q).sort({ createdAt: -1, _id: -1 }).limit(lim).lean();
  const notes = rows.map((r) => toNoteDto(r, now));
  const nextBefore = rows.length === lim ? cursorOf(rows[rows.length - 1]) : null;
  return { notes, nextBefore };
}

export async function actOnNote({ restaurantId, staffId, noteId, action, minutes }, now = new Date()) {
  const owner = { _id: oid(noteId), restaurantId: oid(restaurantId), staffId: oid(staffId) };
  let set;
  if (action === 'read') set = { status: 'read', readAt: now, snoozedUntil: null };
  else if (action === 'snooze') set = { status: 'snoozed', snoozedUntil: new Date(+now + minutes * 60000) };
  else if (action === 'done') set = { status: 'done', doneAt: now, snoozedUntil: null };
  else throw new Error(`unknown action: ${action}`);

  let doc = await ChotuNote.findOneAndUpdate({ ...owner, status: { $ne: 'done' } }, { $set: set }, { new: true }).lean();
  if (!doc) doc = await ChotuNote.findOne(owner).lean(); // done (terminal) or not ours
  return doc ? toNoteDto(doc, now) : null;
}

/** The notebook's one payload: today's score, what needs attention, my notes, goals. */
export async function buildToday({ restaurant, staffId, tier }, now = new Date()) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const businessDay = businessDayKey(now, tz, businessDayOffsetMinutes(restaurant));
  const mine = { restaurantId: oid(restaurant._id), staffId: oid(staffId) };
  const unread = unreadFilter(now);

  const [dayDoc, attention, todays, unreadCount, goals] = await Promise.all([
    ChotuDay.findOne({ restaurantId: mine.restaurantId, businessDay }).lean(),
    ChotuNote.find({ ...mine, ...unread, severity: { $in: ['attention', 'urgent'] } })
      .sort({ createdAt: -1, _id: -1 }).limit(3).lean(),
    ChotuNote.find({ ...mine, businessDay }).sort({ createdAt: -1, _id: -1 }).lean(),
    ChotuNote.countDocuments({ ...mine, ...unread }),
    ChotuGoal.find({ restaurantId: mine.restaurantId, status: 'active' }).sort({ createdAt: 1 }).lean(),
  ]);

  const reply = dayDoc?.replies?.find((r) => String(r.staffId) === String(staffId));
  return {
    businessDay,
    tier,
    day: dayDoc ? {
      score: dayDoc.score,
      reasons: (dayDoc.reasons || []).map((r) => ({ key: r.key, text: r.text })),
      myReply: reply ? { value: reply.value, raw: reply.raw, at: reply.at } : null,
    } : null,
    attention: attention.map((n) => toNoteDto(n, now)),
    notes: todays.map((n) => toNoteDto(n, now)),
    unreadCount,
    goals: goals.map((g) => ({
      id: String(g._id), type: g.type, title: g.title, target: g.target ?? null, unit: g.unit ?? null,
      startDay: g.startDay, endDay: g.endDay, progress: g.progress,
    })),
  };
}
