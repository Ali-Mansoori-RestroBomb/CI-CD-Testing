/**
 * B9.9 (#227) — what the queue cost today.
 *
 * Money an owner did not know they were losing is the most persuasive thing
 * Chotu can say. "Seven parties left without eating, that is about ₹8,400" is
 * a number nobody in the shop was tracking, and it is the one that makes the
 * next note get read.
 *
 * Owner only. A walk-away is a judgement on how the floor was run, and a note
 * that reads as blame to the person who was running it is a note that gets the
 * waitlist stopped rather than the wait shortened (B3.3, and the same reason
 * leak watch never reaches the person it is about).
 *
 * Three things, one note: what it cost, whether the quoted wait was honest,
 * and when the queue actually hurt. One note because the cap is the feature.
 *
 * **Nothing here is estimated into existence.** A cost needs a basis — a real
 * average bill, and a real average party size to turn it into a per-head
 * figure. When the day has no settled bills, the note says how many walked
 * away and NO money figure at all. A made-up rupee number in the one note
 * designed to be persuasive is how Chotu stops being believed.
 */
import WaitlistEntry from '../../../models/WaitlistEntry.js';
import Order from '../../../models/Order.js';
import { businessWindow } from '../../../utils/businessWindow.js';
import { settledMatch } from '../../../utils/orderRollup.js';

/** Why a party is counted as lost. `customer_request` and `staff` are not walk-aways. */
export const WALKAWAY_REASONS = Object.freeze(['customer_left', 'no_show']);
/** Below this the queue is normal and the note is noise. */
export const MIN_WALKAWAYS = 3;
/** A quote is "off" past this many minutes, either way. */
export const QUOTE_TOLERANCE_MIN = 10;

const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const minutesBetween = (a, b) => (new Date(b) - new Date(a)) / 60000;

function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const WORDING = Object.freeze({
  hinglish: {
    costed: (n, money) => `Aaj ${n} party bina khaye chali gayi — takreeban ${money} ka nuksan.`,
    bare: (n) => `Aaj ${n} party bina khaye chali gayi.`,
    quoteUnder: (by) => `Wait ${by} minute kam bataya gaya tha.`,
    quoteOver: (by) => `Wait ${by} minute zyada bataya gaya tha.`,
    peak: (hour) => `Sabse zyada ${hour} ke aas-paas.`,
  },
  en: {
    costed: (n, money) => `${n} parties left today without eating — roughly ${money} lost.`,
    bare: (n) => `${n} parties left today without eating.`,
    quoteUnder: (by) => `The quoted wait was ${by} minutes short.`,
    quoteOver: (by) => `The quoted wait was ${by} minutes long.`,
    peak: (hour) => `Mostly around ${hour}.`,
  },
  hi: {
    costed: (n, money) => `आज ${n} पार्टी बिना खाए चली गई — तक़रीबन ${money} का नुक़सान।`,
    bare: (n) => `आज ${n} पार्टी बिना खाए चली गई।`,
    quoteUnder: (by) => `वेट ${by} मिनट कम बताया गया था।`,
    quoteOver: (by) => `वेट ${by} मिनट ज़्यादा बताया गया था।`,
    peak: (hour) => `सबसे ज़्यादा ${hour} के आस-पास।`,
  },
});

/**
 * Turn a day's waitlist and bills into the note, or null when there is nothing
 * worth saying.
 *
 * Pure, so the arithmetic can be argued with directly.
 *
 * @param {{ walkaways: object[], seated: object[], bills: number, revenue: number,
 *   tz?: string, lang?: string }} input
 */
export function walkawayNote({ walkaways = [], seated = [], bills = 0, revenue = 0, tz = 'Asia/Kolkata', lang = 'hinglish' }) {
  if (walkaways.length < MIN_WALKAWAYS) return null;
  const w = WORDING[lang] || WORDING.hinglish;

  // --- what it cost -------------------------------------------------------
  // A bill is one party, so the average bill is the average party's spend.
  // Party size turns that into a per-head figure; without a real average party
  // size there is nothing honest to scale by, and the money is left out.
  const avgBill = bills > 0 ? revenue / bills : null;
  const seatedSizes = seated.map((e) => Number(e.partySize)).filter((n) => Number.isFinite(n) && n > 0);
  const lostSizes = walkaways.map((e) => Number(e.partySize)).filter((n) => Number.isFinite(n) && n > 0);
  const avgSeatedSize = seatedSizes.length ? seatedSizes.reduce((a, b) => a + b, 0) / seatedSizes.length : null;

  let cost = null;
  let basis = 'none';
  if (avgBill !== null && avgSeatedSize && lostSizes.length === walkaways.length) {
    // Every lost party's size is known and so is a real average party: per head.
    cost = (avgBill / avgSeatedSize) * lostSizes.reduce((a, b) => a + b, 0);
    basis = 'per_head';
  } else if (avgBill !== null) {
    // Sizes are missing or partial: count parties, which is what a bill is.
    cost = avgBill * walkaways.length;
    basis = 'per_bill';
  }

  const lines = [cost === null ? w.bare(walkaways.length) : w.costed(walkaways.length, inr(cost))];

  // --- was the quoted wait honest? ----------------------------------------
  const errors = seated
    .map((e) => {
      const quoted = Number(e.quotedWaitMinutes);
      if (!Number.isFinite(quoted) || !e.seatedAt || !e.createdAt) return null;
      const actual = minutesBetween(e.createdAt, e.seatedAt);
      return Number.isFinite(actual) && actual >= 0 ? actual - quoted : null;
    })
    .filter((n) => n !== null);
  const quoteError = median(errors);
  if (quoteError !== null && Math.abs(quoteError) >= QUOTE_TOLERANCE_MIN) {
    lines.push(quoteError > 0 ? w.quoteUnder(Math.round(quoteError)) : w.quoteOver(Math.round(-quoteError)));
  }

  // --- when did the queue hurt? -------------------------------------------
  const byHour = new Map();
  for (const e of walkaways) {
    const at = e.cancelledAt || e.createdAt;
    if (!at) continue;
    const h = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(new Date(at));
    byHour.set(h, (byHour.get(h) || 0) + 1);
  }
  const peak = [...byHour.entries()].sort((a, b) => b[1] - a[1])[0];
  // One hour out of three is a pattern; evenly spread is not.
  if (peak && peak[1] >= 2 && peak[1] / walkaways.length >= 0.34) lines.push(w.peak(`${peak[0]}:00`));

  return {
    body: lines.join(' '),
    severity: walkaways.length >= 5 ? 'attention' : 'info',
    facts: {
      walkaways: walkaways.length,
      coversLost: lostSizes.reduce((a, b) => a + b, 0),
      cost,
      basis,
      avgBill,
      avgPartySize: avgSeatedSize,
      bills,
      quoteErrorMinutes: quoteError,
      peakHour: peak ? peak[0] : null,
    },
  };
}

export const walkawayCostSource = {
  key: 'walkaway_cost',
  // Night for the day itself; Monday carries the week's version of the same thing.
  slots: ['night', 'monday'],
  minTier: 'full',
  async collect({ restaurant, businessDay, slot }) {
    const { tz, start, end } = businessWindow(restaurant, businessDay, businessDay);
    if (!start || !end) return [];

    const [entries, billRows] = await Promise.all([
      WaitlistEntry.find({ restaurantId: restaurant._id, createdAt: { $gte: start, $lt: end } })
        .select('status cancelReason partySize quotedWaitMinutes seatedAt cancelledAt createdAt').lean(),
      Order.aggregate([
        // `settledMatch`'s second argument is a Mongo RANGE OPERATOR, not a
        // {start, end} pair — hand it the latter and it builds
        // `tokenMintedAt: { start, end }`, which matches nothing at all and
        // silently reports a day with no bills. `end` is the next day's first
        // instant, so it is `$lt`, never `$lte`.
        { $match: settledMatch({ restaurantId: restaurant._id }, { $gte: start, $lt: end }) },
        { $group: { _id: null, bills: { $sum: 1 }, revenue: { $sum: '$total' } } },
      ]),
    ]);

    const walkaways = entries.filter((e) => e.status === 'cancelled' && WALKAWAY_REASONS.includes(e.cancelReason));
    const seated = entries.filter((e) => e.status === 'seated');
    const note = walkawayNote({
      walkaways, seated,
      bills: billRows[0]?.bills || 0,
      revenue: billRows[0]?.revenue || 0,
      tz,
    });
    if (!note) return [];

    return [{
      role: 'owner',
      kind: slot === 'monday' ? 'monday' : 'night',
      // `tables`, not `wait`: note topics are the DOMAINS scope.js routes by
      // (`wait` is an ask-path topic), and a topic nothing routes reaches
      // nobody the day an owner-side scope check is added.
      topic: 'tables',
      severity: note.severity,
      body: note.body,
      facts: note.facts,
      screen: 'tables',
      deepLink: '/waitlist',
      dedupeKey: `walkaway-${slot}`,
    }];
  },
};

export default walkawayCostSource;
