/**
 * B9.4 (#222) — rest nudges, staff shout-outs, and wins.
 *
 * Wellbeing here is both halves: the business is healthy, and so is the person
 * running it. The personal half is the hook. "Aap 11 din se ek din bhi nahi
 * ruke" is the line that makes an owner read the four notes under it, and no
 * competitor's dashboard says anything of the kind.
 *
 * Owner only, all three. A rest nudge aimed at staff is a manager's job and
 * reads as surveillance coming from software; a shout-out shown to the person
 * being praised is awkward rather than kind; a win is the owner's to enjoy.
 *
 * Each line is grounded in something the shop recorded, and says nothing when
 * it was not recorded. The streak is counted from drawers the OWNER opened or
 * closed when there are any, and from the shop simply being open when there
 * are none — and the wording changes with the basis, because "you have not
 * rested" and "the shop has not closed" are different claims and only one of
 * them is true in each case.
 */
import ShiftReport from '../../../models/ShiftReport.js';
import Order from '../../../models/Order.js';
import { businessWindow } from '../../../utils/businessWindow.js';
import { businessDayKey } from '../../../utils/analyticsPeriod.js';
import { businessDayOffsetMinutes } from '../../../utils/operatingHours.js';
import { settledMatch } from '../../../utils/orderRollup.js';
import { loadDayFacts } from '../dayScoreData.js';

/** Days without a break before it is worth saying anything. */
export const REST_STREAK_DAYS = 10;
/** Never look further back than this — a streak nobody will believe is not a nudge. */
export const MAX_STREAK_LOOKBACK = 30;
/** A day beats its own weekday by this much before it counts as a win. */
export const WIN_MARGIN = 0.15;
/** Below this a "top biller" is just whoever happened to be on. */
export const MIN_SHOUTOUT_BILLS = 20;

const pct = (n) => `${Math.round(n * 100)}%`;

const WORDING = Object.freeze({
  hinglish: {
    restOwner: (d) => `Aap ${d} din se ek din bhi nahi ruke. Ek din aaram bhi kaam ka hissa hai.`,
    restShop: (d) => `Dukaan ${d} din se lagatar khuli hai. Ek din band karne ka socha?`,
    win: (over) => `Kal pichhle Mangalvaaron se ${over} zyada bika.`,
    winDay: (day, over) => `Kal ${day} tha — pichhle ${day}on se ${over} zyada bika.`,
    shoutout: (name, n) => `${name} ne is hafte sabse zyada bill banaye — ${n}.`,
  },
  en: {
    restOwner: (d) => `You have not taken a day off in ${d} days. A day off is part of the work.`,
    restShop: (d) => `The shop has been open ${d} days straight. Worth closing for one?`,
    win: (over) => `Yesterday beat the last few same-weekdays by ${over}.`,
    winDay: (day, over) => `Yesterday was a ${day} — ${over} above your usual ${day}.`,
    shoutout: (name, n) => `${name} rang up the most bills this week — ${n}.`,
  },
  hi: {
    restOwner: (d) => `आप ${d} दिन से एक दिन भी नहीं रुके। एक दिन आराम भी काम का हिस्सा है।`,
    restShop: (d) => `दुकान ${d} दिन से लगातार खुली है। एक दिन बंद करने का सोचा?`,
    win: (over) => `कल पिछले उसी दिनों से ${over} ज़्यादा बिका।`,
    winDay: (day, over) => `कल ${day} था — पिछले ${day} से ${over} ज़्यादा बिका।`,
    shoutout: (name, n) => `${name} ने इस हफ़्ते सबसे ज़्यादा बिल बनाए — ${n}.`,
  },
});

/** `ymd` moved by `days` calendar days. */
export function shiftYmd(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * How many days in a row, counting back from `endDay`, appear in `workedDays`.
 *
 * Pure. Stops at the first gap: the point of the number is that it is a run,
 * and eleven days out of the last fourteen is a different thing entirely.
 */
export function streakEndingAt(workedDays, endDay, max = MAX_STREAK_LOOKBACK) {
  const set = workedDays instanceof Set ? workedDays : new Set(workedDays || []);
  let n = 0;
  let day = endDay;
  while (n < max && set.has(day)) {
    n += 1;
    day = shiftYmd(day, -1);
  }
  return n;
}

/**
 * The rest line, or null.
 *
 * `ownerDays` are days the owner personally opened or closed a drawer. When
 * the owner never touches a drawer the claim becomes one about the shop,
 * because "you have not rested" would be a guess about somebody's life.
 */
export function restLine({ ownerDays, openDays, endDay, lang = 'hinglish' }) {
  const w = WORDING[lang] || WORDING.hinglish;
  const ownerStreak = streakEndingAt(ownerDays, endDay);
  if (ownerStreak >= REST_STREAK_DAYS) {
    return { body: w.restOwner(ownerStreak), facts: { streak: ownerStreak, basis: 'owner' } };
  }
  // Only fall back when there is genuinely no owner signal at all. An owner who
  // opened four drawers and then rested has rested, and must not be told they
  // have not just because the shop stayed open.
  const anyOwnerSignal = (ownerDays instanceof Set ? ownerDays.size : (ownerDays || []).length) > 0;
  if (anyOwnerSignal) return null;
  const shopStreak = streakEndingAt(openDays, endDay);
  if (shopStreak >= REST_STREAK_DAYS) {
    return { body: w.restShop(shopStreak), facts: { streak: shopStreak, basis: 'shop' } };
  }
  return null;
}

/** The win line, or null when yesterday was ordinary or there is no history to judge it by. */
export function winLine({ netSales, weekdayMedian, weekdayName = null, lang = 'hinglish' }) {
  const w = WORDING[lang] || WORDING.hinglish;
  if (!Number.isFinite(netSales) || !Number.isFinite(weekdayMedian) || weekdayMedian <= 0) return null;
  const over = (netSales - weekdayMedian) / weekdayMedian;
  if (over < WIN_MARGIN) return null;
  return {
    body: weekdayName ? w.winDay(weekdayName, pct(over)) : w.win(pct(over)),
    facts: { netSales, weekdayMedian, over },
  };
}

/** The shout-out, or null when nobody stands out or nobody was counted. */
export function shoutoutLine({ byStaff, lang = 'hinglish' }) {
  const w = WORDING[lang] || WORDING.hinglish;
  const ranked = (byStaff || [])
    .filter((s) => s.name && Number.isFinite(s.bills) && s.bills >= MIN_SHOUTOUT_BILLS)
    .sort((a, b) => b.bills - a.bills);
  if (ranked.length < 2) return null; // one person is not "the most"
  if (ranked[0].bills === ranked[1].bills) return null; // a tie is not a shout-out
  return {
    body: w.shoutout(ranked[0].name, ranked[0].bills),
    facts: { name: ranked[0].name, bills: ranked[0].bills, runnerUp: ranked[1].bills },
  };
}

/** The business days in `[from, to]` on which a closed drawer exists, and who touched it. */
async function workedDays(restaurant, from, to) {
  const { start, end } = businessWindow(restaurant, from, to);
  if (!start || !end) return { ownerDays: new Set(), openDays: new Set() };
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const shifts = await ShiftReport.find({
    restaurantId: restaurant._id, shiftDate: { $gte: start, $lt: end },
  }).select('shiftDate openedBy closedBy openedAt closedAt').lean();

  const ownerDays = new Set();
  const openDays = new Set();
  const me = String(restaurant._id);
  for (const s of shifts) {
    const at = s.shiftDate || s.openedAt || s.closedAt;
    if (!at) continue;
    const day = businessDayKey(at, tz, offset);
    openDays.add(day);
    if (String(s.openedBy) === me || String(s.closedBy) === me) ownerDays.add(day);
  }
  return { ownerDays, openDays };
}

export const wellbeingSource = {
  key: 'wellbeing',
  // Rest and the win in the morning; the shout-out is a claim about the week.
  slots: ['morning', 'monday'],
  minTier: 'full',
  async collect({ restaurant, businessDay, slot }) {
    const w = WORDING.hinglish;
    const out = [];
    // The morning note is about yesterday — today has not happened yet.
    const yesterday = shiftYmd(businessDay, -1);

    if (slot === 'morning') {
      const { ownerDays, openDays } = await workedDays(restaurant, shiftYmd(businessDay, -MAX_STREAK_LOOKBACK), yesterday);
      const rest = restLine({ ownerDays, openDays, endDay: yesterday });
      if (rest) {
        out.push({
          role: 'owner', kind: 'morning', topic: 'wellbeing', severity: 'info',
          body: rest.body, facts: rest.facts, screen: null, deepLink: '/chotu',
          // Once a week at most: a nudge every morning is nagging, and nagging
          // about rest is the fastest way to have Chotu muted.
          dedupeKey: `rest-${rest.facts.basis}-w${Math.floor(Date.parse(`${yesterday}T00:00:00Z`) / (7 * 86400000))}`,
        });
      }

      let facts = null;
      try {
        facts = await loadDayFacts(restaurant, yesterday);
      } catch { facts = null; } // no history to judge yesterday by: say nothing
      const win = facts && winLine({
        netSales: facts.netSales,
        weekdayMedian: facts.weekdayMedian,
        weekdayName: new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' })
          .format(new Date(`${yesterday}T00:00:00Z`)),
      });
      if (win) {
        out.push({
          role: 'owner', kind: 'morning', topic: 'sales', severity: 'info',
          body: win.body, facts: win.facts, screen: 'reports', deepLink: '/reports/sales',
          dedupeKey: `win-${yesterday}`,
        });
      }
    }

    if (slot === 'monday') {
      const { start, end } = businessWindow(restaurant, shiftYmd(businessDay, -7), yesterday);
      if (!start || !end) return out;
      const rows = await Order.aggregate([
        // A range operator, not {start, end}: see walkawayCost.js.
        { $match: settledMatch({ restaurantId: restaurant._id, billedByName: { $nin: [null, ''] } }, { $gte: start, $lt: end }) },
        { $group: { _id: '$billedByName', bills: { $sum: 1 } } },
        { $sort: { bills: -1 } },
        { $limit: 5 },
      ]);
      const shout = shoutoutLine({ byStaff: rows.map((r) => ({ name: r._id, bills: r.bills })) });
      if (shout) {
        out.push({
          role: 'owner', kind: 'monday', topic: 'staff', severity: 'info',
          body: shout.body, facts: shout.facts, screen: null, deepLink: '/staff',
          dedupeKey: `shoutout-${businessDay}`,
        });
      }
    }

    return out;
  },
};

export default wellbeingSource;
