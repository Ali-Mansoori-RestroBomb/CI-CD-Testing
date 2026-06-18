/**
 * Convert a calendar string interpreted in the given IANA timezone into a UTC [start, end) window.
 * DST-safe: each boundary is computed independently from local (y, m, d) components.
 *
 * @param {string} raw   - 'YYYY-MM-DD' (daily), 'YYYY-MM' (monthly), 'YYYY' (yearly)
 * @param {string} timeZone - IANA timezone string, e.g. 'Asia/Kolkata', 'America/New_York'
 * @param {'monthly'|'yearly'} [period] - omit or pass undefined for daily
 * @returns {{ start: Date, end: Date }}
 * @throws {RangeError} if `raw` is malformed or `timeZone` is not a valid IANA timezone
 */
export function dateRangeInTZ(raw, timeZone, period) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const ymdToUtc = (y, m, d) => {
    const guess = Date.UTC(y, m - 1, d);
    const parts = fmt.formatToParts(new Date(guess));
    const g = (t) => +parts.find((p) => p.type === t).value;
    const seenUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
    return new Date(guess - (seenUtc - guess));
  };

  if (period === 'monthly') {
    const [y, m] = raw.split('-').map(Number);
    const start = ymdToUtc(y, m, 1);
    const nm = m === 12 ? 1 : m + 1;
    const ny = m === 12 ? y + 1 : y;
    return { start, end: ymdToUtc(ny, nm, 1) };
  }
  if (period === 'yearly') {
    const y = parseInt(raw.slice(0, 4), 10);
    return { start: ymdToUtc(y, 1, 1), end: ymdToUtc(y + 1, 1, 1) };
  }
  // daily
  const [y, m, d] = raw.split('-').map(Number);
  const start = ymdToUtc(y, m, d);
  const next = new Date(start.getTime() + 26 * 60 * 60 * 1000);
  const np = fmt.formatToParts(next);
  const g = (t) => +np.find((p) => p.type === t).value;
  const end = ymdToUtc(g('year'), g('month'), g('day'));
  return { start, end };
}
