/**
 * B2.2 (#203) — the facts dayScore.js scores, read for one store's business day.
 *
 * Every read is per BUSINESS day, in the store's own timezone and
 * `businessDayStart`. A cafe that closes at 01:00 with its day cut at midnight
 * gets two wrong days instead of one right one — the trap the attendance lock
 * cron already avoids per store. So:
 *
 *  - Sales use the bill's day exactly as every sales report does (settledMatch:
 *    tokenMintedAt, else payment.paidAt), inside the store's business window.
 *  - A shift belongs to the day it OPENED in. Its close may fall after midnight
 *    and is still that day's close, whatever the cut.
 *  - DailyAttendance is already keyed by business date; it is read by that key,
 *    never by a clock window.
 *  - Complaints and reviews are counted by createdAt inside the window.
 *
 * Stock-outs come from an injected source. There is no availability log yet:
 * MenuItem keeps only the current `isAvailable`, so a past day's stock-outs are
 * not knowable. Writing that log means touching stockMutator and the menu
 * controllers, which Track B does not own (C8). Until it exists the fact is
 * reported in `missing` rather than read as zero.
 */
import mongoose from 'mongoose';
import Order from '../../models/Order.js';
import ShiftReport from '../../models/ShiftReport.js';
import Review from '../../models/Review.js';
import Complaint from '../../models/Complaint.js';
import DailyAttendance from '../../models/DailyAttendance.js';
import { settledMatch } from '../../utils/orderRollup.js';
import { businessWindow } from '../../utils/businessWindow.js';
import { scoreDay } from './dayScore.js';
import { chotuTier } from './tier.js';
import { decideAsk } from './scope.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

/** Same weekday, this many weeks back, for the median. */
const HISTORY_WEEKS = 4;
/** Fewer traded weeks than this is not a median: one closed Monday must not erase it, one lone week must not stand for it. */
const MIN_HISTORY_WEEKS = 2;
/** A review is low when its dishes average at or under this — the same average the review screens show. */
const LOW_REVIEW_MAX_AVG = 2;

const shiftYmd = (ymd, days) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * dayScore compares a close against 00:30 in UTC fields, on the understanding
 * that the caller has already resolved the store's clock. Hand it the store's
 * wall-clock time dressed as UTC.
 */
function wallClock(instant, tz) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const g = (t) => Number(parts.find((p) => p.type === t).value);
  return new Date(Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')));
}

/** No availability log exists yet; see the header. `null` means unknown. */
async function noStockOutLog() { return null; }

async function netSalesByDay(restaurantId, windows) {
  const matchNoDate = { restaurantId };
  const facet = Object.fromEntries(windows.map(({ key, start, end }) => [key, [
    { $match: settledMatch(matchNoDate, { $gte: start, $lt: end }) },
    { $group: { _id: null, total: { $sum: { $ifNull: ['$total', 0] } } } },
  ]]));
  const [row] = await Order.aggregate([{ $match: { restaurantId } }, { $facet: facet }]);
  return Object.fromEntries(windows.map(({ key }) => [key, row?.[key]?.[0]?.total ?? 0]));
}

/**
 * The scorer's inputs for one business day, plus `missing`: the inputs that
 * could not be read and were left at their neutral value.
 *
 * @param {object} restaurant  lean Restaurant with `_id`, `flags`, `settings.timezone`, `settings.businessDayStart`
 * @param {string} businessDay outlet-local YYYY-MM-DD
 * @param {{ stockOuts?: (ctx: {restaurantId, businessDay, start: Date, end: Date}) => Promise<number|null> }} [opts]
 */
export async function loadDayFacts(restaurant, businessDay, { stockOuts = noStockOutLog } = {}) {
  if (typeof businessDay !== 'string' || !YMD.test(businessDay)) {
    throw new RangeError(`businessDay must be YYYY-MM-DD, got ${businessDay}`);
  }
  const restaurantId = new mongoose.Types.ObjectId(String(restaurant._id));
  const { tz, start, end } = businessWindow(restaurant, businessDay, businessDay);

  const windows = [{ key: 'day', start, end }];
  for (let w = 1; w <= HISTORY_WEEKS; w += 1) {
    const ymd = shiftYmd(businessDay, -7 * w);
    const win = businessWindow(restaurant, ymd, ymd);
    windows.push({ key: `w${w}`, start: win.start, end: win.end });
  }

  const hrOn = restaurant?.flags?.hrms === true;
  const [sales, shifts, complaints, lowReviews, register, stockOutCount] = await Promise.all([
    netSalesByDay(restaurantId, windows),
    ShiftReport.find({
      restaurantId, status: 'closed', autoClosed: { $ne: true }, shiftDate: { $gte: start, $lt: end },
    }).select('closedAt').lean(),
    Complaint.countDocuments({ restaurantId, createdAt: { $gte: start, $lt: end } }),
    Review.aggregate([
      { $match: { restaurantId, createdAt: { $gte: start, $lt: end }, 'dishRatings.0': { $exists: true } } },
      { $project: { avg: { $avg: '$dishRatings.stars' } } },
      { $match: { avg: { $lte: LOW_REVIEW_MAX_AVG } } },
      { $count: 'n' },
    ]),
    hrOn
      ? DailyAttendance.findOne({ restaurantId, date: new Date(`${businessDay}T00:00:00Z`) }).select('entries.status').lean()
      : null,
    stockOuts({ restaurantId, businessDay, start, end }),
  ]);

  const history = windows.slice(1).map(({ key }) => sales[key]).filter((t) => t > 0);
  const lastClose = shifts.map((s) => s.closedAt).filter(Boolean).sort((a, b) => b - a)[0] ?? null;
  const missing = [];
  if (!Number.isFinite(stockOutCount)) missing.push('stock_outs');

  return {
    netSales: sales.day,
    weekdayMedian: history.length >= MIN_HISTORY_WEEKS ? median(history) : null,
    closedAt: lastClose ? wallClock(lastClose, tz) : null,
    complaints,
    lowReviews: lowReviews[0]?.n ?? 0,
    // Only a register someone actually kept says who was absent. HR on with no
    // register that day is unknown, not a full house.
    attendanceEnabled: Boolean(register),
    absences: register ? register.entries.filter((e) => e.status === 'absent').length : 0,
    topDishStockOuts: Number.isFinite(stockOutCount) ? stockOutCount : 0,
    missing,
  };
}

/**
 * The day score for a store's business day, or null when the store is not on
 * full Chotu (`flags.chotuNotes` AND plan feature `chotuFull`).
 *
 * The result is outlet-level. Before it reaches a person, ask mayShowDayScore.
 */
export async function dayScoreFor(restaurant, businessDay, opts) {
  if (chotuTier(restaurant) !== 'full') return null;
  const facts = await loadDayFacts(restaurant, businessDay, opts);
  const { score, reasons } = scoreDay(facts);
  return { restaurantId: String(restaurant._id), businessDay, topic: 'sales', score, reasons, facts };
}

/**
 * C9: the score is anchored on net sales, so it goes only to people the app
 * would show Reports, and only for their own outlet.
 */
export function mayShowDayScore(scope, restaurantId) {
  return decideAsk(scope, { domain: 'sales', kind: 'fact' }, { outletId: String(restaurantId) }).allowed;
}
