import Restaurant from '../../models/Restaurant.js';
import Table from '../../models/Table.js';
import TableSession from '../../models/TableSession.js';
import { computeTodaySummary } from '../../utils/todaySummary.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';
import { resolveWindow } from '../../controllers/todayReport.controller.js';
import { computeWaitEstimatesSmart, getSmartAvgDining } from '../waitlistEngine.js';
import { parseGuestQuestion } from '../voice/guest/guestQuestion.js';
import { suggestForGuest } from '../voice/guest/guestAnswer.js';
import { makeAskAnswerer } from './askAnswer.js';

const DEFAULT_AVG_DINING_MINUTES = 45;
const DEFAULT_TURNOVER_BUFFER_MINUTES = 5;

/** The same window and the same rollup the dashboard's Today report reads. */
async function salesFor(restaurantId, preset) {
  const restaurant = await Restaurant.findById(restaurantId)
    .select('settings.timezone settings.businessDayStart settings.fastPos operatingHours')
    .lean();
  const timezone = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const win = resolveWindow({ preset }, timezone, businessDayOffsetMinutes(restaurant));
  const { totals, byPayment, topItems, pipeline } = await computeTodaySummary(restaurantId, { start: win.start, end: win.end });
  return { revenue: totals.revenue, orders: totals.orders, aov: totals.aov, byPayment, topItems, pipeline };
}

/** The same estimate the waitlist screen shows staff, for a party not yet on the list. */
async function waitFor(restaurantId, partySize) {
  const [tables, sessions, restaurant, smartAvg] = await Promise.all([
    Table.find({ restaurantId, isActive: true, tableType: 'dine_in' }).lean(),
    TableSession.find({ restaurantId, status: 'open' }).lean(),
    Restaurant.findById(restaurantId).select('settings.avgDiningDurationMinutes settings.turnoverBufferMinutes').lean(),
    getSmartAvgDining(restaurantId),
  ]);
  const settings = restaurant?.settings || {};
  const [estimate] = computeWaitEstimatesSmart(
    sessions,
    [{ partySize, createdAt: new Date() }],
    tables,
    Number(settings.avgDiningDurationMinutes) || DEFAULT_AVG_DINING_MINUTES,
    Number(settings.turnoverBufferMinutes) || DEFAULT_TURNOVER_BUFFER_MINUTES,
    smartAvg,
  );
  const table = estimate?.bestFitTable;
  if (!table) return null;
  return { table: table.tableNumber, freeNow: !table.freeInMinutes, minutes: estimate.estimatedWaitMinutes };
}

export const askAnswerer = makeAskAnswerer({
  salesFor,
  waitFor,
  suggestFor: suggestForGuest,
  parseMenuAsk: parseGuestQuestion,
});
