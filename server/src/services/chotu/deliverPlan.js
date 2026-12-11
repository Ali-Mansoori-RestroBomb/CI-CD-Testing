/**
 * B4.3 (#209) — turn what the database holds (notes, outlets, managers, prefs)
 * into the inputs `rules.js` `planDeliveries` expects.
 *
 * Pure: no database, no clock of its own. Kept apart from the sender so the
 * rules that decide WHO is one person (an owner is a phone number, not a
 * group) and WHAT counts as already sent can be tested without Mongo.
 */
import { effectiveStatus } from './notes.service.js';
import { chotuTier } from './tier.js';
import { normalizePhone } from '../whatsapp/phone.js';

// Same map as escalation.js: a fact that gets worse has a higher level.
export const SEVERITY_LEVEL = Object.freeze({ info: 0, attention: 1, urgent: 2 });

const DEFAULT_TZ = 'Asia/Kolkata';
const tzOf = (outlet) => outlet?.settings?.timezone || DEFAULT_TZ;

/** Lowest `_id` (hex string compare) — deterministic "first outlet". */
export function firstOutletId(ids) {
  return [...ids].map(String).sort()[0];
}

/** A ChotuNote as a planDeliveries item, plus what the composer needs. */
export function noteToItem(note, outlet, now) {
  return {
    id: String(note._id),
    outletId: String(note.restaurantId),
    kind: note.kind,
    audience: note.role,
    topic: note.topic,
    dedupeKey: note.dedupeKey,
    level: SEVERITY_LEVEL[note.severity] ?? 0,
    tier: chotuTier(outlet, now),
    readInApp: effectiveStatus(note, now) !== 'unread' || !!note.readAt,
    severity: note.severity,
    body: note.body,
    facts: note.facts,
    lang: note.lang,
    deepLink: note.deepLink,
    title: note.title,
  };
}

/**
 * Owners are keyed by normalised phone (one human, one roll-up across their
 * outlets); managers are one person each. `staffIds` maps outlet -> the id
 * their ChotuNotes / prefs are stored under.
 */
export function buildPeople({ outlets = [], managers = [], prefsByKey = new Map() }) {
  const people = [];
  const byKey = new Map();
  const sorted = [...outlets].sort((a, b) => String(a._id).localeCompare(String(b._id)));
  const outletById = new Map(outlets.map((o) => [String(o._id), o]));

  for (const o of sorted) {
    const phone = normalizePhone(o.owner?.phone);
    if (!phone) continue;
    const personKey = `owner:${phone}`;
    let p = byKey.get(personKey);
    if (!p) {
      p = {
        personKey, role: 'owner', outletIds: [], tz: tzOf(o), prefs: prefsByKey.get(personKey) || {},
        phone: o.owner.phone, name: o.owner.name, staffIds: {},
      };
      byKey.set(personKey, p);
      people.push(p);
    }
    p.outletIds.push(String(o._id));
    p.staffIds[String(o._id)] = String(o._id);
  }

  for (const s of managers) {
    if (!s.phone || s.isActive === false) continue;
    const personKey = `staff:${s._id}`;
    const rid = String(s.restaurantId);
    people.push({
      personKey, role: 'manager', outletIds: [rid], tz: tzOf(outletById.get(rid)),
      prefs: prefsByKey.get(personKey) || {}, phone: s.phone, name: s.name,
      staffIds: { [rid]: String(s._id) },
    });
  }
  return people;
}

/** What each person was actually sent: notes sharing a send instant are one message. */
export function buildHistory(sentNotes, personKeyOf) {
  const groups = new Map();
  for (const n of sentNotes) {
    const at = n.delivered?.whatsapp;
    if (!at) continue;
    const personKey = personKeyOf(n);
    const id = `${personKey}|${n.kind}|${new Date(at).getTime()}`;
    let g = groups.get(id);
    if (!g) { g = { personKey, kind: n.kind, at: new Date(at), items: [] }; groups.set(id, g); }
    g.items.push({ dedupeKey: n.dedupeKey, level: SEVERITY_LEVEL[n.severity] ?? 0 });
  }
  return [...groups.values()].sort((a, b) => a.at - b.at);
}
