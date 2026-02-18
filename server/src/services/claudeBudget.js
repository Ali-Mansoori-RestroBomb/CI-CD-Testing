/**
 * Optional daily cap on Claude API calls. Set CLAUDE_DAILY_MAX_CALLS to enable.
 * Counter resets at start of each UTC calendar day. In-memory only (resets on process restart).
 */

const DAILY_MAX = process.env.CLAUDE_DAILY_MAX_CALLS
  ? Math.max(0, parseInt(process.env.CLAUDE_DAILY_MAX_CALLS, 10))
  : null;

let currentDate = '';
let count = 0;

function getTodayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'UTC' });
}

/**
 * Returns true if a Claude call is allowed (under the daily cap), and increments the counter.
 * Returns false if cap is reached or exceeded. When CLAUDE_DAILY_MAX_CALLS is unset, always returns true.
 */
export function checkAndIncrement() {
  if (DAILY_MAX == null) return true;
  const today = getTodayKey();
  if (today !== currentDate) {
    currentDate = today;
    count = 0;
  }
  if (count >= DAILY_MAX) {
    return false;
  }
  count += 1;
  return true;
}
