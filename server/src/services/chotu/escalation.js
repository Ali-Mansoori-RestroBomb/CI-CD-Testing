/**
 * B3.2 (#206) — an operational alert goes to the manager first. The owner
 * hears it only if nothing was done within the window (default 60 min), and
 * then as follow-through, not as the same alert again: "Paneer 7:40 pe khatam
 * hua. Manager ko 17:10 pe bataya tha, abhi tak hua nahi." (PRD 10.2)
 *
 * This is what keeps the owner's phone quiet while still making the thing get
 * done.
 *
 * Pure, like rules.js: the sweep (B4.1) hands in the managers' alert notes and
 * the clock; this hands back owner items for planDeliveries — which rolls a
 * chain owner's escalations into one message and applies cap and quiet hours
 * — plus the manager notes to stamp `escalatedAt` on, so the next sweep does
 * not escalate them again.
 */

export const ESCALATION = Object.freeze({ windowMinutes: 60 });

/** rules.js re-sends a deduped fact only when its level rises. */
const SEVERITY_LEVEL = Object.freeze({ info: 0, attention: 1, urgent: 2 });

const WORDING = Object.freeze({
  hinglish: {
    told: (t) => `Manager ko ${t} pe bataya tha, abhi tak hua nahi.`,
    notTold: 'Manager tak abhi nahi pahuncha.',
  },
  en: {
    told: (t) => `The manager was told at ${t}; it isn't done yet.`,
    notTold: 'It has not reached the manager yet.',
  },
  hi: {
    told: (t) => `मैनेजर को ${t} पे बताया था, अभी तक नहीं हुआ।`,
    notTold: 'मैनेजर तक अभी नहीं पहुँचा।',
  },
});

const clocks = new Map();
function hhmm(instant, tz) {
  let f = clocks.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
    clocks.set(tz, f);
  }
  return f.format(instant);
}

const time = (d) => (d ? new Date(d).getTime() : null);

/** When the manager was actually told: the earliest of app, WhatsApp and a read. null = never. */
function toldAt(n) {
  const at = [n.delivered?.app, n.delivered?.whatsapp, n.readAt].map(time).filter((t) => t !== null);
  return at.length ? Math.min(...at) : null;
}

/**
 * @param {{
 *   notes: object[],  ChotuNote-shaped manager notes (other notes are ignored)
 *   outlets: Record<string, { tz: string, tier: 'off'|'light'|'full' }>,
 *   now: Date,
 *   windowMinutes?: number,
 * }} input
 * @returns {{ items: object[], marks: Array<{ noteIds: string[], escalatedAt: Date }> }}
 *   `items` are planDeliveries items with `body`, `lang`, `facts` and
 *   `escalatedFromNoteId` for the owner's note.
 */
export function planEscalations({ notes = [], outlets = {}, now, windowMinutes = ESCALATION.windowMinutes }) {
  // One fact, one escalation: every manager on the outlet holds their own copy.
  const facts = new Map();
  for (const n of notes) {
    if (n.role !== 'manager' || n.kind !== 'alert') continue;
    const key = `${n.restaurantId}|${n.businessDay}|${n.dedupeKey}`;
    if (!facts.has(key)) facts.set(key, []);
    facts.get(key).push(n);
  }

  const items = [];
  const marks = [];
  const windowMs = windowMinutes * 60e3;

  for (const copies of facts.values()) {
    const first = copies.reduce((a, b) => (time(b.createdAt) < time(a.createdAt) ? b : a));
    // An outlet the caller did not describe is skipped, not guessed; light has no managers.
    const outlet = outlets[String(first.restaurantId)];
    if (outlet?.tier !== 'full') continue;
    if (copies.some((n) => n.escalatedAt)) continue;
    // Done by any manager is acted on. Read or snoozed is not.
    if (copies.some((n) => n.status === 'done')) continue;

    const told = copies.map(toldAt).filter((t) => t !== null);
    const toldMs = told.length ? Math.min(...told) : null;
    // Never told: the clock still runs from when the note was made — the thing
    // still has to get done — but the wording does not claim anyone was told.
    if (now.getTime() - (toldMs ?? time(first.createdAt)) < windowMs) continue;

    const words = WORDING[first.lang] || WORDING.hinglish;
    const toldText = toldMs === null ? null : hhmm(new Date(toldMs), outlet.tz);
    const tail = toldText ? words.told(toldText) : words.notTold;

    items.push({
      id: `esc:${first._id}`,
      outletId: String(first.restaurantId),
      kind: 'alert',
      audience: 'owner',
      topic: first.topic,
      // Per outlet and day: a chain owner's two outlets running out of the same
      // dish are two facts, and rules.js must not fold one into the other.
      dedupeKey: `esc:${first.restaurantId}:${first.businessDay}:${first.dedupeKey}`,
      level: SEVERITY_LEVEL[first.severity] ?? 0,
      tier: outlet.tier,
      readInApp: false,
      severity: first.severity,
      lang: first.lang,
      body: `${first.body} ${tail}`,
      // Every digit the wording adds is a fact, so the B4.2 digit guard passes.
      facts: { ...(first.facts || {}), ...(toldText ? { toldAt: toldText } : {}) },
      escalatedFromNoteId: first._id,
    });
    marks.push({ noteIds: copies.map((n) => n._id), escalatedAt: now });
  }

  return { items, marks };
}
