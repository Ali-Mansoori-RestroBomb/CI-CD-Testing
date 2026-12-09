/**
 * B3.1 (#204) — who gets which Chotu message on WhatsApp, and when not.
 *
 * Pure: no database, no clock of its own. The scheduler (B4.1) hands it the
 * candidate items for one sweep, the people who could hear them and what was
 * already sent; it hands back the messages to send and, for everything else,
 * why it was held. Escalation (B3.2) and scope routing (B3.3) sit on top.
 *
 * **The cap is the feature.** An assistant that messages an owner nine times a
 * day gets muted on day two, and a muted Chotu is worth nothing. So the cap is
 * hard, a person may only lower it, and a chain owner gets one message for all
 * their outlets, never one per branch (PRD 10.2, 10.3).
 */

/** PRD 10.3 defaults. */
export const RULES = Object.freeze({
  /** Morning + night + 2 urgent. The person may lower it, never raise it. */
  dailyCap: 4,
  /**
   * What "kam" / "less" (B5.2, #211) buys: the night check-in and one urgent
   * alert. The daily roll-ups stop entirely — somebody asking for fewer
   * messages is asking to stop hearing the routine ones, not to hear the same
   * routine later.
   */
  lessCap: 2,
  urgentCap: 2,
  quietHours: Object.freeze({ start: '23:30', end: '08:30' }),
  dedupeHours: 24,
});

/** Light Chotu: the owner only, morning and night only, no roll-up (PRD 14). */
const LIGHT_KINDS = new Set(['morning', 'night']);

/**
 * Planned in this order so the messages that matter most claim the budget
 * first: the night check-in carries the 1-5 question, and Monday replaces the
 * morning note.
 */
const KIND_ORDER = ['night', 'monday', 'morning', 'alert'];

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const toMinutes = (hhmm) => {
  const m = HHMM.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const clocks = new Map();
/** The person's local day and minute-of-day for an instant. */
function localClock(instant, tz) {
  let f = clocks.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    clocks.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(instant).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

/** The person's own window when both ends are set, else the default. start == end means none. */
function inQuietHours(minute, prefs) {
  const own = prefs?.quietHours;
  const useOwn = toMinutes(own?.start) !== null && toMinutes(own?.end) !== null;
  const start = toMinutes(useOwn ? own.start : RULES.quietHours.start);
  const end = toMinutes(useOwn ? own.end : RULES.quietHours.end);
  if (start === end) return false;
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

/** The person's own cap, never above the default, and lower again if they asked for less. */
function capFor(prefs) {
  const ceiling = prefs?.volume === 'less' ? RULES.lessCap : RULES.dailyCap;
  const own = Number(prefs?.dailyCap);
  return Number.isInteger(own) && own >= 0 ? Math.min(own, ceiling) : ceiling;
}

/** Roll-ups a person who asked for less does not get at all. */
const ROUTINE_KINDS = new Set(['morning', 'monday']);

/**
 * @param {{
 *   items: Array<{ id: string, outletId: string, kind: 'morning'|'night'|'monday'|'alert',
 *     audience: 'owner'|'manager', topic: string, dedupeKey: string, level?: number,
 *     tier: 'full'|'light', readInApp?: boolean }>,
 *   people: Array<{ personKey: string, role: 'owner'|'manager', outletIds: string[], tz: string,
 *     prefs?: { whatsapp?: boolean, volume?: 'normal'|'less', mutedTopics?: string[],
 *       quietHours?: {start?: string, end?: string}, dailyCap?: number } }>,
 *   history?: Array<{ personKey: string, kind: string, at: Date, items?: Array<{ dedupeKey: string, level?: number }> }>,
 *   now: Date,
 * }} input
 *   `personKey` is one per human: a chain owner is ONE person across every
 *   branch (the caller keys them by group), which is what makes the roll-up.
 *   `level` grows as a fact gets worse; a worse fact may be said again inside
 *   the dedupe window. `history` is what this person was actually sent.
 * @returns {{ messages: Array<{ personKey: string, kind: string, items: object[] }>,
 *   held: Array<{ personKey: string, itemId: string, reason: string }> }}
 */
export function planDeliveries({ items = [], people = [], history = [], now }) {
  const messages = [];
  const held = [];

  for (const person of people) {
    const prefs = person.prefs || {};
    const hold = (item, reason) => held.push({ personKey: person.personKey, itemId: item.id, reason });
    const { day: today, minute } = localClock(now, person.tz);

    const mine = history.filter((h) => h.personKey === person.personKey);
    const sentToday = mine.filter((h) => localClock(new Date(h.at), person.tz).day === today);
    const since = now.getTime() - RULES.dedupeHours * 3600e3;
    const lastLevel = new Map();
    for (const h of mine) {
      if (new Date(h.at).getTime() <= since) continue;
      for (const s of h.items || []) {
        lastLevel.set(s.dedupeKey, Math.max(lastLevel.get(s.dedupeKey) ?? -Infinity, s.level ?? 0));
      }
    }

    // --- which items are this person's, and which of those may go ---------
    const outlets = new Set(person.outletIds.map(String));
    const keep = [];
    for (const item of items) {
      if (item.audience !== person.role || !outlets.has(String(item.outletId))) continue;
      if (item.tier !== 'full' && (person.role !== 'owner' || !LIGHT_KINDS.has(item.kind))) { hold(item, 'tier'); continue; }
      if (item.readInApp) { hold(item, 'read_in_app'); continue; }
      if ((prefs.mutedTopics || []).includes(item.topic)) { hold(item, 'muted'); continue; }
      const level = item.level ?? 0;
      if (lastLevel.has(item.dedupeKey) && level <= lastLevel.get(item.dedupeKey)) { hold(item, 'duplicate'); continue; }
      lastLevel.set(item.dedupeKey, level); // a repeat inside this batch is a duplicate too
      keep.push(item);
    }

    const mondaySent = sentToday.some((h) => h.kind === 'monday');
    const mondayNow = keep.some((i) => i.kind === 'monday');
    const ready = keep.filter((i) => {
      if (i.kind === 'morning' && (mondaySent || mondayNow)) { hold(i, 'replaced_by_monday'); return false; }
      return true;
    });

    // --- bundle: one message per kind; light outlets are not rolled up ----
    const bundles = new Map();
    for (const i of ready) {
      const key = i.tier === 'full' ? i.kind : `${i.kind}|${i.outletId}`;
      if (!bundles.has(key)) bundles.set(key, { personKey: person.personKey, kind: i.kind, items: [] });
      bundles.get(key).items.push(i);
    }
    const ordered = [...bundles.values()].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));

    // --- the budget --------------------------------------------------------
    const cap = capFor(prefs);
    let total = sentToday.length;
    let urgent = sentToday.filter((h) => h.kind === 'alert').length;
    let nightDone = sentToday.some((h) => h.kind === 'night');

    for (const m of ordered) {
      const reason = (() => {
        if (prefs.whatsapp === false) return 'whatsapp_off';
        if (prefs.volume === 'less' && ROUTINE_KINDS.has(m.kind)) return 'less';
        // The night check-in window is exempt: close + 30 min can be 01:30.
        if (m.kind !== 'night' && inQuietHours(minute, prefs)) return 'quiet_hours';
        if (m.kind === 'alert' && urgent >= RULES.urgentCap) return 'urgent_cap';
        // An urgent alert never takes the slot the night check-in still needs.
        const reserve = m.kind === 'alert' && !nightDone ? 1 : 0;
        if (total + 1 + reserve > cap) return 'cap';
        return null;
      })();
      if (reason) { m.items.forEach((i) => hold(i, reason)); continue; }
      messages.push(m);
      total += 1;
      if (m.kind === 'alert') urgent += 1;
      if (m.kind === 'night') nightDone = true;
    }
  }

  return { messages, held };
}
