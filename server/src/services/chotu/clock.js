/**
 * B4.1 (#207) — the store's wall clock, as pure functions.
 *
 * The scheduler thinks in store-local time ("9am", "30 minutes after close")
 * but the server runs in UTC, so every slot has to be translated both ways.
 * Kept apart from scheduler.js so the DST edge cases can be tested on their own.
 */

const formats = new Map();
function formatterFor(tz) {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
    formats.set(tz, f);
  }
  return f;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The store's local calendar date, minute-of-day and weekday (0 = Sunday) for an instant. */
export function localParts(instant, tz) {
  const p = Object.fromEntries(formatterFor(tz).formatToParts(instant).map((x) => [x.type, x.value]));
  return {
    ymd: `${p.year}-${p.month}-${p.day}`,
    minute: Number(p.hour) * 60 + Number(p.minute),
    dow: DOW.indexOf(p.weekday),
  };
}

/** The local wall time of an instant, read back as if it were UTC, so two can be subtracted. */
function wallAsUtc(instant, tz) {
  const { ymd, minute } = localParts(instant, tz);
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d) + minute * 60000;
}

/**
 * The UTC instant at which the store's clock reads `hhmm` ('HH:MM' or minutes
 * past midnight) on local date `ymd`. A wall time that never happens (the hour
 * a spring-forward skips) resolves to the first instant after the gap.
 */
export function zonedInstant(ymd, hhmm, tz) {
  let mins = hhmm;
  if (typeof hhmm === 'string') {
    const [h, m] = hhmm.split(':').map(Number);
    mins = h * 60 + m;
  }
  const [y, mo, d] = ymd.split('-').map(Number);
  const wall = Date.UTC(y, mo - 1, d) + mins * 60000;
  // Guess as if UTC, then correct by the offset actually in force there; once
  // more because the first guess can sit on the wrong side of a transition.
  const first = wall - (wallAsUtc(new Date(wall), tz) - wall);
  const second = wall - (wallAsUtc(new Date(first), tz) - first);
  if (wallAsUtc(new Date(second), tz) === wall) return new Date(second);
  if (wallAsUtc(new Date(first), tz) === wall) return new Date(first);
  // In a gap: walk forward to the first minute whose wall time has passed it.
  let t = Math.min(first, second);
  while (wallAsUtc(new Date(t), tz) < wall) t += 60000;
  return new Date(t);
}
