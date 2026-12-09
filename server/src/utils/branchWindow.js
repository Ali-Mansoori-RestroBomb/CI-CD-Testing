import { dateRangeInTZ } from './dateRange.js';

// Resolve a branch-local [start, end) window for a report range. Defaults both
// `from`/`to` to "today" in the branch's own timezone when omitted, so a group
// report spanning branches in different timezones still means "today" per branch.
export function resolveBranchWindow(r, from, to) {
  const tz = r.settings?.timezone || 'Asia/Kolkata';
  const todayYmd = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const f = from || todayYmd;
  const t = to || todayYmd;
  const start = dateRangeInTZ(f, tz).start;
  const end = dateRangeInTZ(t, tz).end;
  return { start, end };
}
