// client/src/components/chotu/dayKey.js
// A business day is a YYYY-MM-DD string the server computed in the RESTAURANT's
// timezone. Parsing it with `new Date('2026-11-01')` is already UTC, but parsing
// it as a local date (`new Date(2026, 10, 1)`) would shift the calendar by a day
// for anyone west of UTC — so every reader goes through here and stays in UTC.

/** YYYY-MM-DD → a Date pinned to UTC midnight. */
export function fromDayKey(businessDay) {
  const [y, m, d] = String(businessDay).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** "1 Nov" — short enough for a chip, unambiguous within a season. */
export function shortDay(businessDay) {
  return fromDayKey(businessDay).toLocaleDateString('en-IN', {
    day: 'numeric', month: 'short', timeZone: 'UTC',
  });
}
