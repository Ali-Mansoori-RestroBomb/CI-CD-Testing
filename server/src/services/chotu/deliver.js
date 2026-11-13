/**
 * B4.3 (#209) — deliverSlot: the scheduler slot that actually messages a phone.
 *
 * notes -> planDeliveries -> composeMessage -> whatsappGateway -> stamp
 * `delivered.whatsapp`. Everything before the send only decides; the send
 * itself is guarded three ways, because a wrong message on a real phone is the
 * one failure that cannot be taken back:
 *   - the notes are re-read right before sending (and again after composing):
 *     read, done, snoozed or already-stamped notes are dropped, so a note read
 *     in the app never goes and a B4.1 retry after a crash never double-sends;
 *   - the trial gate (trialGate.js) is the last check: during the trial only
 *     the owner's own summaries reach the owner's own phone;
 *   - a held or gated message is recorded and dropped, never queued for later.
 *
 * The sweep also escalates unread manager alerts (B3.2) into an owner note in
 * the app, whether or not WhatsApp may carry it.
 *
 * Outcomes that never reach the gateway have no WhatsappSendLog row, so each
 * one is logged as a `[chotu-deliver]` line (spec §6). Log lines name the
 * outlet and role (and staffId for a manager), never a phone number; each call
 * ends with one `[chotu-deliver] slot {...}` summary of its counts.
 *
 * Quiet hours: the gateway blocks 22:00-08:00 IST. Only the owner's night
 * check-in may pass them, and only until 02:00 store-local: a night slot caught
 * up later than that waits in the app instead of waking the owner (spec §7b).
 */
import { refreshGoogleData } from '../places.service.js';
import ChotuNote from '../../models/ChotuNote.js';
import ChotuPrefs from '../../models/ChotuPrefs.js';
import Staff from '../../models/Staff.js';
import CustomRole from '../../models/CustomRole.js';
import { whatsappGateway } from '../whatsapp/gateway.js';
import { PLATFORM_INSTANCE_KEY } from '../whatsapp/instanceKey.js';
import { normalizePhone } from '../whatsapp/phone.js';
import { composeMessage } from './composer.js';
import { planDeliveries } from './rules.js';
import { planEscalations } from './escalation.js';
import { canRouteNote } from './scope.js';
import { mayWhatsApp } from './trialGate.js';
import { chotuTier } from './tier.js';
import { localParts } from './clock.js';
import { effectiveStatus } from './notes.service.js';
import { noteToItem, buildPeople, buildHistory, firstOutletId } from './deliverPlan.js';
import { runSources } from './sources/runner.js';
import { routeForDarkWeek } from './darkWeek.js';

/** B4.1 retakes a claim after 15 min; stop starting sends well before that. */
export const SEND_BUDGET_MS = 10 * 60e3;
const HISTORY_MS = 24 * 3600e3;
const KIND_OF_SLOT = Object.freeze({ morning: 'morning', monday: 'monday', night: 'night', sweep: 'alert' });
const TAG = '[chotu-deliver]';
/** The owner's night check-in may pass quiet hours until 02:00 store-local. */
export const NIGHT_QUIET_CUTOFF_MIN = 2 * 60;
/** From noon on, a night slot is "tonight" (before midnight), not a 4 AM catch-up. */
const NOON_MIN = 12 * 60;

const DEFAULT_DEPS = Object.freeze({
  send: (args) => whatsappGateway.whatsappSend(args),
  compose: composeMessage,
  clock: () => Date.now(),
  log: console.log,
  refreshReviews: refreshGoogleData,
  sources: runSources,
});

/**
 * How stale a store's Google data may be when the sweep looks for new reviews.
 * Each refresh is a billed Places call. The sweep runs every 15 minutes while
 * the shop is open, so refreshing on every sweep would be about 56 calls per
 * store per day; this makes it about 7.
 */
export const REVIEW_RADAR_REFRESH_MS = 2 * 60 * 60 * 1000;

const tzOf = (o) => o?.settings?.timezone || 'Asia/Kolkata';
const errText = (e) => e?.message || String(e);

/** Still sendable now: unread (an expired snooze counts), never read, not yet on WhatsApp. */
const sendable = (n, now) => effectiveStatus(n, now) === 'unread' && !n.readAt && !n.delivered?.whatsapp;

/** Sweep step 1: unread manager alerts past the window become one owner note each. */
async function escalate(run, now) {
  const r = run.restaurant;
  // All of the day's manager alert copies, not only the open ones: planEscalations
  // skips a fact any copy of which is done or already escalated.
  const notes = await ChotuNote.find({
    restaurantId: r._id, businessDay: run.businessDay, role: 'manager', kind: 'alert',
  }).lean();
  if (!notes.length) return;
  const { items, marks } = planEscalations({
    notes, outlets: { [String(r._id)]: { tz: tzOf(r), tier: chotuTier(r, now) } }, now,
  });
  for (const it of items) {
    try {
      await ChotuNote.create({
        restaurantId: r._id, staffId: r._id, role: 'owner', kind: 'alert', topic: it.topic,
        severity: it.severity, body: it.body, facts: it.facts, lang: it.lang,
        escalatedFromNoteId: it.escalatedFromNoteId, businessDay: run.businessDay, dedupeKey: it.dedupeKey,
      });
    } catch (e) {
      if (e?.code !== 11000) throw e; // already there: a retry after a crash
    }
  }
  for (const m of marks) {
    await ChotuNote.updateMany({ _id: { $in: m.noteIds }, escalatedAt: null }, { $set: { escalatedAt: m.escalatedAt } });
  }
}

/** The ticks a manager's app access is narrowed by: their own, else their preset's. */
async function managersWithPerms(outletIds) {
  const staff = await Staff.find({ restaurantId: { $in: outletIds }, role: 'manager', isActive: { $ne: false } }).lean();
  const presetIds = staff.filter((s) => !s.permissions?.length && s.customRoleId).map((s) => s.customRoleId);
  const presets = presetIds.length
    ? new Map((await CustomRole.find({ _id: { $in: presetIds } }).select('permissions').lean()).map((p) => [String(p._id), p.permissions || []]))
    : new Map();
  return staff.map((s) => ({
    ...s, modulePerms: s.permissions?.length ? s.permissions : (presets.get(String(s.customRoleId)) || []),
  }));
}

/**
 * @param {{ slot: 'morning'|'monday'|'night'|'sweep', runs: Array<{ restaurant, key, businessDay }>, now: Date }} input
 * @param {{ send?, compose?, clock?, log? }} deps
 * @returns {Promise<{ failed: Array<{ restaurantId, key, error }>, outcomes: object[] }>}
 */
export async function deliverSlot({ slot, runs = [], now = new Date() }, deps = {}) {
  const { send, compose, clock, log, refreshReviews, sources } = { ...DEFAULT_DEPS, ...deps };
  const start = clock();
  const kind = KIND_OF_SLOT[slot];
  if (!kind) throw new TypeError(`deliverSlot: unknown slot ${JSON.stringify(slot)}`);

  const failed = [];
  const outcomes = [];
  const record = (o) => {
    const row = {
      restaurantId: o.restaurantId ?? null, personKey: o.personKey ?? null, kind: o.kind ?? kind,
      outcome: o.outcome, reason: o.reason ?? null, noteIds: o.noteIds || [], via: o.via ?? null,
    };
    outcomes.push(row);
    // The person key of an owner IS their phone: the log names the role instead.
    const pk = row.personKey || '';
    const who = pk.startsWith('staff:') ? { role: 'manager', staffId: pk.slice('staff:'.length) } : { role: 'owner' };
    log(TAG, JSON.stringify({
      restaurantId: row.restaurantId, ...who, kind: row.kind, outcome: row.outcome,
      reason: row.reason, noteIds: row.noteIds, via: row.via,
    }));
  };
  const finish = () => {
    const count = (outcome) => outcomes.filter((o) => o.outcome === outcome).length;
    log(TAG, `slot ${JSON.stringify({
      slot, runs: runs.length, sent: count('sent'), blocked: count('blocked'), gated: count('trial_owner_only'),
      held: count('held'), deferred: count('deferred'), failed: count('failed') + failed.length,
    })}`);
    return { failed, outcomes };
  };

  // --- 1-2. escalation (sweep) and candidate notes, per run -------------------
  const outlets = new Map();
  const candidates = new Map();
  for (const run of runs) {
    const r = run.restaurant;
    try {
      // B9: the sources write this slot's notes first, so the read below sees
      // them. A source that throws is logged and skipped inside runSources —
      // one bad query must not cost the slot its other notes, or the message.
      await sources({ slot, restaurant: r, businessDay: run.businessDay, tier: chotuTier(r, now), now }, { log });
      if (slot === 'sweep') {
        if (r.settings?.marketing?.googlePlaceId && chotuTier(r, now) === 'full') {
          try {
            await refreshReviews(r, { now: () => now, maxAgeMs: REVIEW_RADAR_REFRESH_MS });
          } catch (error) {
            log(TAG, `[review-radar] refresh failed: ${JSON.stringify({
              restaurantId: String(r._id),
              error: errText(error),
            })}`);
          }
        }
        await escalate(run, now);
      }
      const notes = await ChotuNote.find({
        restaurantId: r._id, businessDay: run.businessDay, kind, 'delivered.whatsapp': null,
      }).lean();
      outlets.set(String(r._id), r);
      for (const n of notes) candidates.set(String(n._id), n);
    } catch (e) {
      failed.push({ restaurantId: r?._id, key: run.key, error: errText(e) });
    }
  }
  if (!outlets.size) return finish();
  const outletList = [...outlets.values()];

  // --- 3. people ---------------------------------------------------------------
  const ownerPhones = new Set(outletList.map((o) => normalizePhone(o.owner?.phone)).filter(Boolean));
  for (const o of outletList) {
    if (normalizePhone(o.owner?.phone)) continue;
    const ids = [...candidates.values()]
      .filter((n) => n.role === 'owner' && String(n.restaurantId) === String(o._id)).map((n) => String(n._id));
    if (ids.length) record({ restaurantId: String(o._id), outcome: 'no_owner_phone', noteIds: ids });
  }
  // A manager who is also the owner (same phone) is heard as the owner only.
  const managers = (await managersWithPerms([...outlets.keys()]))
    .filter((s) => !ownerPhones.has(normalizePhone(s.phone)));
  const permsOf = new Map(managers.map((s) => [`staff:${s._id}`, s.modulePerms]));

  const prefsByKey = new Map();
  for (const p of buildPeople({ outlets: outletList, managers })) {
    const [rid, sid] = p.role === 'owner'
      ? [firstOutletId(p.outletIds), firstOutletId(p.outletIds)]
      : [p.outletIds[0], p.staffIds[p.outletIds[0]]];
    const doc = await ChotuPrefs.forUser(rid, sid);
    prefsByKey.set(p.personKey, typeof doc?.toObject === 'function' ? doc.toObject() : (doc || {}));
  }
  const people = buildPeople({ outlets: outletList, managers, prefsByKey });

  // --- 4-5. per person: their own notes, scope, history, plan ------------------
  const queue = [];
  for (const person of people) {
    const mine = [...candidates.values()].filter((n) => n.role === person.role
      && person.staffIds[String(n.restaurantId)] === String(n.staffId));
    if (!mine.length) continue;
    const items = [];
    for (const n of mine) {
      const outlet = outlets.get(String(n.restaurantId));
      const item = noteToItem(n, outlet, now);
      if (person.role === 'manager' && !canRouteNote({
        role: 'manager', modulePerms: permsOf.get(person.personKey) || [], restaurant: outlet,
        outletId: item.outletId, topic: n.topic, flags: outlet.flags || {},
      })) {
        record({ restaurantId: item.outletId, personKey: person.personKey, kind: n.kind, outcome: 'held', reason: 'scope', noteIds: [item.id] });
        continue;
      }
      items.push(item);
    }
    if (!items.length) continue;

    const sent = await ChotuNote.find({
      $or: Object.entries(person.staffIds).map(([restaurantId, staffId]) => ({ restaurantId, staffId })),
      'delivered.whatsapp': { $gte: new Date(now.getTime() - HISTORY_MS) },
    }).lean();
    const history = buildHistory(sent, () => person.personKey);

    const plan = planDeliveries({ items, people: [person], history, now });
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const h of plan.held) {
      const it = byId.get(h.itemId);
      record({ restaurantId: it?.outletId, personKey: h.personKey, kind: it?.kind, outcome: 'held', reason: h.reason, noteIds: [h.itemId] });
    }
    for (const m of plan.messages) queue.push({ person, message: m });
  }

  // --- 6. per message: re-read, gate, compose, re-read, gate, send, stamp ----
  const fresh = async (items) => {
    const docs = await ChotuNote.find({ _id: { $in: items.map((i) => i.id) } }).lean();
    const ok = new Set(docs.filter((n) => sendable(n, now)).map((n) => String(n._id)));
    return items.filter((i) => ok.has(i.id));
  };
  // Only the owner's night check-in passes quiet hours, and only until 02:00
  // store-local; a night slot caught up later stays unstamped, in the app.
  const nightPassesQuiet = (person, restaurantId) => {
    if (slot !== 'night' || person.role !== 'owner') return false;
    const { minute } = localParts(now, tzOf(outlets.get(restaurantId)));
    return minute < NIGHT_QUIET_CUTOFF_MIN || minute >= NOON_MIN;
  };
  const gate = (person, items) => mayWhatsApp({
    outlets: [...new Set(items.map((i) => i.outletId))].map((id) => outlets.get(id)),
    audience: person.role, kind, to: person.phone,
  });

  for (const { person, message } of queue) {
    const base = {
      restaurantId: firstOutletId(message.items.map((i) => i.outletId)),
      personKey: person.personKey, kind: message.kind, noteIds: message.items.map((i) => i.id),
    };
    if (clock() - start >= SEND_BUDGET_MS) { record({ ...base, outcome: 'deferred' }); continue; }
    try {
      let items = await fresh(message.items);
      if (!items.length) { record({ ...base, outcome: 'nothing_to_send' }); continue; }
      if (!gate(person, items).ok) { record({ ...base, noteIds: items.map((i) => i.id), outcome: 'trial_owner_only', reason: 'trial_owner_only' }); continue; }

      // A note read while the text was being written must not ride along in it:
      // compose again without it, once; a second change drops the message.
      let composed = null;
      for (let attempt = 0; attempt < 2 && items.length; attempt += 1) {
        const first = outlets.get(firstOutletId(items.map((i) => i.outletId)));
        const out = await compose({ kind: message.kind, items }, {
          lang: person.prefs?.lang, audience: person.role, name: person.name, tz: person.tz,
          budget: { restaurantId: String(first._id), planTier: first.plan?.tier }, now,
        });
        const still = await fresh(items);
        if (still.length === items.length) { composed = out; break; }
        items = still;
      }
      const ids = items.map((i) => i.id);
      const restaurantId = items.length ? firstOutletId(items.map((i) => i.outletId)) : base.restaurantId;
      if (!composed) { record({ ...base, restaurantId, noteIds: ids, outcome: 'nothing_to_send', reason: 'read_while_composing' }); continue; }
      if (!gate(person, items).ok) { record({ ...base, restaurantId, noteIds: ids, outcome: 'trial_owner_only', reason: 'trial_owner_only' }); continue; }

      // B11 (#229): while the dark week runs, every message goes to the one
      // number instead, labelled with who it was for. Off, this is a no-op.
      const res = await send(routeForDarkWeek({
        instanceKey: PLATFORM_INSTANCE_KEY, restaurantId, to: person.phone, kind: 'text',
        payload: { text: composed.text },
        ...(nightPassesQuiet(person, restaurantId) ? { allowQuietHours: true } : {}),
      }, {
        role: person.role,
        restaurantName: outlets.get(String(restaurantId))?.name,
      }, { log }));
      const status = ['sent', 'blocked', 'failed'].includes(res?.status) ? res.status : 'failed';
      if (status === 'sent') {
        // The moment it went, not the tick: the gateway's jitter can be 45 s a message.
        const sentAt = new Date(clock());
        await ChotuNote.updateMany({ _id: { $in: ids }, 'delivered.whatsapp': null }, { $set: { 'delivered.whatsapp': sentAt } });
      }
      record({
        ...base, restaurantId, noteIds: ids, outcome: status,
        reason: status === 'sent' ? (composed.reason ?? null) : (res?.reason || 'send_failed'), via: composed.via,
      });
    } catch (e) {
      record({ ...base, outcome: 'failed', reason: errText(e) });
    }
  }

  return finish();
}
