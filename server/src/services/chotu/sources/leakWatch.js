/**
 * B9.7 (#225) — leak watch: discounts, cancels, voids and the drawer gap.
 *
 * **Routing matters more than detection here.** Any till system can count
 * discounts. What makes this safe to ship is where the number goes: to the
 * owner, and never to the person it is about. A note that says "Ramesh gave
 * six discounts today", delivered to Ramesh, is both useless and a betrayal —
 * and `topic: 'leak_watch'` is already owner-only in scope.js (C9) so no
 * routing change downstream can quietly widen it.
 *
 * It is also why the owner is skipped when the owner is the one ringing bills.
 * Chotu does not tell someone about themselves in the third person.
 *
 * None of this accuses anyone. Every line is a count and a name, because the
 * owner knows things the till does not — a regular who always gets 10%, a
 * printer that jammed, a shift where the card machine was down. The note's job
 * is to put the question in front of the one person who can answer it.
 */
import Order from '../../../models/Order.js';
import ShiftReport from '../../../models/ShiftReport.js';
import { businessWindow } from '../../../utils/businessWindow.js';
import { settledMatch } from '../../../utils/orderRollup.js';

/** Discounted bills by one person in one day before it is worth a line. */
export const DISCOUNT_COUNT_THRESHOLD = 6;
/** Or: discount worth this share of what they billed, on at least a few bills. */
export const DISCOUNT_SHARE_THRESHOLD = 0.1;
export const MIN_BILLS_FOR_SHARE = 5;
/** Cancelled bills by one person in one day. */
export const CANCEL_THRESHOLD = 4;
/** Items pulled off a bill after it was punched. */
export const REMOVED_THRESHOLD = 4;
/** A till is short by more than this before anyone should be asked about it. */
export const DRAWER_GAP_RUPEES = 200;
/** Two lines at most: a list of six is a report, and nobody acts on a report. */
export const MAX_LINES = 2;

const inr = (n) => `₹${Math.round(Math.abs(n)).toLocaleString('en-IN')}`;
const pct = (n) => `${Math.round(n * 100)}%`;

const WORDING = Object.freeze({
  hinglish: {
    discountCount: (name, n, money) => `${name} ne aaj ${n} bill par discount diya — ${money}.`,
    discountShare: (name, share, money) => `${name} ke bill ka ${share} discount mein gaya — ${money}.`,
    cancels: (name, n) => `${name} ne aaj ${n} bill cancel kiye.`,
    removed: (name, n) => `${name} ne ${n} bill se item hataye punch ke baad.`,
    drawerShort: (money) => `Drawer ${money} kam nikla.`,
    drawerShortNamed: (who, money) => `${who} ke drawer mein ${money} kam nikla.`,
  },
  en: {
    discountCount: (name, n, money) => `${name} discounted ${n} bills today — ${money}.`,
    discountShare: (name, share, money) => `${share} of what ${name} billed went to discount — ${money}.`,
    cancels: (name, n) => `${name} cancelled ${n} bills today.`,
    removed: (name, n) => `${name} removed items from ${n} bills after they were punched.`,
    drawerShort: (money) => `The drawer came up ${money} short.`,
    drawerShortNamed: (who, money) => `${who}'s drawer came up ${money} short.`,
  },
  hi: {
    discountCount: (name, n, money) => `${name} ने आज ${n} बिल पर डिस्काउंट दिया — ${money}।`,
    discountShare: (name, share, money) => `${name} के बिल का ${share} डिस्काउंट में गया — ${money}।`,
    cancels: (name, n) => `${name} ने आज ${n} बिल कैंसिल किए।`,
    removed: (name, n) => `${name} ने ${n} बिल से आइटम हटाए पंच के बाद।`,
    drawerShort: (money) => `ड्रॉअर ${money} कम निकला।`,
    drawerShortNamed: (who, money) => `${who} के ड्रॉअर में ${money} कम निकला।`,
  },
});

/**
 * The lines worth showing the owner, worst first, or [] for a normal day.
 *
 * Pure, so the thresholds can be argued with without a database.
 *
 * @param {{ byPerson: Array<{name, isOwner?, bills, discounted, discountTotal, revenue, cancelled, removed}>,
 *   drawers: Array<{ variance: number, closedByName?: string, autoClosed?: boolean }>,
 *   lang?: string }} input
 */
export function leakLines({ byPerson = [], drawers = [], lang = 'hinglish' }) {
  const w = WORDING[lang] || WORDING.hinglish;
  const found = [];

  for (const p of byPerson) {
    // Never about the person reading it. The owner already knows what they did.
    if (p.isOwner || !p.name) continue;
    const discounted = Number(p.discounted) || 0;
    const discountTotal = Number(p.discountTotal) || 0;
    const revenue = Number(p.revenue) || 0;
    const bills = Number(p.bills) || 0;
    const share = revenue > 0 ? discountTotal / (revenue + discountTotal) : 0;

    if (discounted >= DISCOUNT_COUNT_THRESHOLD) {
      found.push({
        weight: 3 + discounted,
        body: w.discountCount(p.name, discounted, inr(discountTotal)),
        facts: { kind: 'discount_count', name: p.name, discounted, discountTotal, bills },
      });
    } else if (bills >= MIN_BILLS_FOR_SHARE && share >= DISCOUNT_SHARE_THRESHOLD && discountTotal > 0) {
      found.push({
        weight: 2 + share * 10,
        body: w.discountShare(p.name, pct(share), inr(discountTotal)),
        facts: { kind: 'discount_share', name: p.name, share, discountTotal, bills },
      });
    }

    const cancelled = Number(p.cancelled) || 0;
    if (cancelled >= CANCEL_THRESHOLD) {
      found.push({
        weight: 3 + cancelled,
        body: w.cancels(p.name, cancelled),
        facts: { kind: 'cancels', name: p.name, cancelled },
      });
    }

    const removed = Number(p.removed) || 0;
    if (removed >= REMOVED_THRESHOLD) {
      found.push({
        weight: 2 + removed,
        body: w.removed(p.name, removed),
        facts: { kind: 'removed', name: p.name, removed },
      });
    }
  }

  // A drawer nobody counted (auto-closed at the day boundary) has a variance of
  // zero by construction — it says nothing about whether cash is missing.
  for (const d of drawers) {
    if (d.autoClosed) continue;
    const variance = Number(d.variance);
    if (!Number.isFinite(variance) || variance > -DRAWER_GAP_RUPEES) continue;
    found.push({
      weight: 5 + Math.abs(variance) / 1000,
      body: d.closedByName ? w.drawerShortNamed(d.closedByName, inr(variance)) : w.drawerShort(inr(variance)),
      facts: { kind: 'drawer_gap', variance, closedByName: d.closedByName ?? null },
    });
  }

  return found.sort((a, b) => b.weight - a.weight).slice(0, MAX_LINES);
}

/** Who rang what today, by the name printed on the bill. */
async function byPerson(restaurant, start, end) {
  const rid = restaurant._id;
  const named = { billedByName: { $nin: [null, ''] } };
  const [settled, cancelled] = await Promise.all([
    Order.aggregate([
      // A range operator, not {start, end}: see walkawayCost.js. `end` is the
      // next day's first instant, so `$lt`.
      { $match: settledMatch({ restaurantId: rid, ...named }, { $gte: start, $lt: end }) },
      {
        $group: {
          _id: { name: '$billedByName', punchedBy: '$punchedBy' },
          bills: { $sum: 1 },
          revenue: { $sum: '$total' },
          discountTotal: { $sum: { $ifNull: ['$discountAmount', 0] } },
          discounted: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$discountAmount', 0] }, 0] }, 1, 0] } },
          removed: { $sum: { $cond: [{ $in: ['item_removed', { $ifNull: ['$editKinds', []] }] }, 1, 0] } },
        },
      },
    ]),
    Order.aggregate([
      { $match: { restaurantId: rid, status: 'cancelled', cancelledAt: { $gte: start, $lt: end }, ...named } },
      { $group: { _id: { name: '$billedByName', punchedBy: '$punchedBy' }, cancelled: { $sum: 1 } } },
    ]),
  ]);

  const me = String(restaurant._id);
  const rows = new Map();
  const keyOf = (id) => `${id.name}|${id.punchedBy ?? ''}`;
  const seed = (id) => {
    const k = keyOf(id);
    if (!rows.has(k)) {
      rows.set(k, {
        name: id.name, isOwner: String(id.punchedBy) === me,
        bills: 0, revenue: 0, discountTotal: 0, discounted: 0, removed: 0, cancelled: 0,
      });
    }
    return rows.get(k);
  };
  for (const r of settled) Object.assign(seed(r._id), { bills: r.bills, revenue: r.revenue, discountTotal: r.discountTotal, discounted: r.discounted, removed: r.removed });
  for (const r of cancelled) seed(r._id).cancelled = r.cancelled;
  return [...rows.values()];
}

export const leakWatchSource = {
  key: 'leak_watch',
  // Night: the day's trading is done and the drawer is counted.
  slots: ['night'],
  minTier: 'full',
  async collect({ restaurant, businessDay }) {
    const { start, end } = businessWindow(restaurant, businessDay, businessDay);
    if (!start || !end) return [];

    const [people, drawers] = await Promise.all([
      byPerson(restaurant, start, end),
      ShiftReport.find({ restaurantId: restaurant._id, status: 'closed', shiftDate: { $gte: start, $lt: end } })
        .select('paymentSummary.cash.variance closedByName autoClosed').lean(),
    ]);

    const lines = leakLines({
      byPerson: people,
      drawers: drawers.map((d) => ({
        variance: d.paymentSummary?.cash?.variance, closedByName: d.closedByName, autoClosed: d.autoClosed,
      })),
    });
    if (!lines.length) return [];

    return lines.map((l) => ({
      role: 'owner',
      kind: 'night',
      // Owner-only in scope.js (C9): no downstream routing change can widen it.
      topic: 'leak_watch',
      severity: 'attention',
      body: l.body,
      facts: l.facts,
      screen: 'reports',
      deepLink: '/reports/sales',
      dedupeKey: `leak-${l.facts.kind}-${l.facts.name || l.facts.closedByName || 'drawer'}`,
    }));
  },
};

export default leakWatchSource;
