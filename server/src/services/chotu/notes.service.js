// Chotu notes: read side + the three things a person can do to a note.
// Every query carries { restaurantId, staffId }: a note is private to its
// recipient on its outlet, and a miss is indistinguishable from "not yours".
import mongoose from 'mongoose';
import ChotuNote from '../../models/ChotuNote.js';
import ChotuDay from '../../models/ChotuDay.js';
import ChotuGoal from '../../models/ChotuGoal.js';
import { businessDayKey } from '../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';
import { isScreen, screenOf, topicsFor } from './screens.js';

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

// Only these source-defined primitive facts may enter an Ask Chotu context.
const ASK_FACT_KEYS = new Set([
  'brainPanel', 'category',
  'target', 'value', 'remaining', 'daysTotal', 'daysElapsed', 'daysLeft',
  'perDay', 'expected', 'state', 'goalId',
  'kind', 'name', 'discounted', 'discountTotal', 'bills', 'share',
  'cancelled', 'removed', 'variance', 'closedByName',
  'ingredient', 'have', 'par', 'unit',
  'trialDays', 'trialEndsAt',
  'walkaways', 'coversLost', 'cost', 'basis', 'avgBill',
  'avgPartySize', 'quoteErrorMinutes',
  'streak', 'netSales', 'weekdayMedian', 'over', 'runnerUp',
]);

function askSafeFacts(facts) {
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return {};

  return Object.fromEntries(
    Object.entries(facts)
      .filter(([key]) => ASK_FACT_KEYS.has(key))
      .filter(([, value]) =>
        value === null ||
        typeof value === 'string' ||
        (typeof value === 'number' && Number.isFinite(value)) ||
        typeof value === 'boolean' ||
        value instanceof Date
      )
      .map(([key, value]) => [
        key,
        value instanceof Date ? value.toISOString()
          : typeof value === 'string' ? value.slice(0, 200)
          : value,
      ])
  );
}

/**
 * Ask-only lookup. A note is available only to its recipient on its outlet.
 * Unlike the normal Notebook DTO, this returns a curated subset of facts.
 */
export async function getNoteForAsk({ restaurantId, staffId, noteId }, now = new Date()) {
  const note = await ChotuNote.findOne({
    _id: oid(noteId),
    restaurantId: oid(restaurantId),
    staffId: oid(staffId),
  }).lean();

  if (!note) return null;

  return {
    ...toNoteDto(note, now),
    facts: askSafeFacts(note.facts),
  };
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


/** Most urgent first, then newest. The strip shows exactly one note. */
const SEVERITY_RANK = Object.freeze({ urgent: 0, attention: 1, info: 2 });
/** A screen with more unread than this is a backlog; the strip says so and stops counting. */
export const MAX_STRIP_SCAN = 60;

/**
 * B8.1 (#217) — one screen's strip and its marks, in one read.
 *
 * ONE note, never a list: a strip that stacks is a second inbox, and the
 * notebook is already the inbox. `more` is how many others are waiting, so the
 * strip can admit to the queue instead of hiding it.
 *
 * `marks` are the same notes seen from the other end: a note that names a row
 * (`refType` + `refId`) puts a mark on that row, and the mark opens that note.
 * The strip note itself is included when it names a row — the two are one
 * note, shown twice (C6).
 *
 * Read-only. Nothing here marks anything read: opening a screen is not reading
 * a note, and a strip that cleared itself on sight would be unreadable.
 */
export async function buildStrip({ restaurantId, staffId, screen }, now = new Date()) {
  if (!isScreen(screen)) throw new Error(`unknown screen: ${screen}`);
  const topics = topicsFor(screen);
  const rows = await ChotuNote.find({
    restaurantId: oid(restaurantId),
    staffId: oid(staffId),
    // $and, not a spread: `unreadFilter` is itself an `$or`, and two `$or`
    // keys in one object literal means the second silently wins — which would
    // put read and done notes back on the strip.
    $and: [
      unreadFilter(now),
      // A note that named this screen, or one that never named a screen and
      // whose topic lands here. `screenOf` re-checks both, so a stored screen
      // we no longer wire cannot slip in through its topic.
      { $or: [{ screen }, { screen: null, topic: { $in: topics } }, { screen: { $exists: false }, topic: { $in: topics } }] },
    ],
  }).sort({ createdAt: -1, _id: -1 }).limit(MAX_STRIP_SCAN).lean();

  const mine = rows.filter((r) => screenOf(r) === screen);
  const ranked = [...mine].sort((a, b) => {
    const s = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    return s !== 0 ? s : new Date(b.createdAt) - new Date(a.createdAt);
  });
  const top = ranked[0] || null;

  return {
    screen,
    note: top ? toNoteDto(top, now) : null,
    more: Math.max(0, mine.length - 1),
    // The whole note, not a pointer to one: a mark OPENS its note, and a second
    // round trip per marked row would make a table of them unusable.
    marks: mine
      .filter((n) => n.refType && n.refId)
      .map((n) => ({ refType: n.refType, refId: String(n.refId), note: toNoteDto(n, now) })),
  };
}

/** The calendar never reaches back further than this — months, not years. */
export const MAX_DAY_WINDOW = 92;
/** What it asks for when nobody says: five weeks, so a month is always whole on screen. */
export const DEFAULT_DAY_WINDOW = 35;

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in YYYY-MM-DD, not merely the right shape ("2026-13-01" is not). */
export function isBusinessDay(s) {
  if (typeof s !== 'string' || !YMD.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  return m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Days between two YYYY-MM-DD strings, inclusive of both ends. */
function spanDays(from, to) {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.floor(ms / 86400000) + 1;
}

/** `from`/`to` for the mood calendar, or an error string the caller turns into a 400. */
export function dayWindow({ from, to, today }) {
  if (from === undefined && to === undefined) {
    const start = new Date(Date.parse(`${today}T00:00:00Z`) - (DEFAULT_DAY_WINDOW - 1) * 86400000);
    return { from: start.toISOString().slice(0, 10), to: today };
  }
  if (!isBusinessDay(from) || !isBusinessDay(to)) return { error: 'from and to must be YYYY-MM-DD dates' };
  const span = spanDays(from, to);
  if (span < 1) return { error: 'from must not be after to' };
  if (span > MAX_DAY_WINDOW) return { error: `at most ${MAX_DAY_WINDOW} days` };
  return { from, to };
}

/**
 * The mood calendar (B7.1, #214): a ring for a day Chotu scored himself, filled for
 * a day THIS person answered. `/today` carries only today, so the calendar reads its
 * own window — and a reply belongs to one person, so the owner's 4 is never shown as
 * the manager's.
 */
export async function listDays({ restaurant, staffId, from, to }) {
  const rows = await ChotuDay
    .find({ restaurantId: oid(restaurant._id), businessDay: { $gte: from, $lte: to } })
    .select('businessDay score reasons replies')
    .sort({ businessDay: -1 })
    .lean();
  const me = String(staffId);
  return rows.map((d) => ({
    businessDay: d.businessDay,
    score: d.score ?? null,
    reasons: (d.reasons || []).map((r) => ({ key: r.key, text: r.text })),
    myReply: (d.replies || []).find((r) => String(r.staffId) === me)?.value ?? null,
  }));
}
