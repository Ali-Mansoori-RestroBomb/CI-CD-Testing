/**
 * Report presets, as outlet-day strings. The caller passes today's outlet
 * business date (businessToday) — never the browser's calendar (M3).
 */
import { addDaysStr, startOfWeekStr, startOfMonthStr, endOfMonthStr } from '../../../../../utils/reportDates.js';

export const PRESETS = ['today', 'yesterday', 'this_week', 'this_month', 'last_month'];
export const PRESET_LABEL = { today: 'Today', yesterday: 'Yesterday', this_week: 'This week', this_month: 'This month', last_month: 'Last month' };

export function presetRange(key, today) {
  switch (key) {
    case 'yesterday': { const y = addDaysStr(today, -1); return { from: y, to: y }; }
    case 'this_week': return { from: startOfWeekStr(today), to: today };
    case 'this_month': return { from: startOfMonthStr(today), to: today };
    case 'last_month': {
      const lastDay = addDaysStr(startOfMonthStr(today), -1);
      return { from: startOfMonthStr(lastDay), to: endOfMonthStr(lastDay) };
    }
    default: return { from: today, to: today };
  }
}
