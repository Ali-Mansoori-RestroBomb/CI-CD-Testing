/**
 * Geofence arithmetic for staff self-marking. Pure — no database, no clock
 * except the instant handed in, so every branch is table-testable.
 */

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg) => (deg * Math.PI) / 180;

/** Great-circle distance in metres between two WGS-84 points. */
export function haversineMeters(aLat, aLng, bLat, bLng) {
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Decide whether a mark is inside the fence.
 *
 * THE RULE: refuse only when the device is PROVABLY outside —
 *
 *     refuse when  distance - accuracy > fenceMeters
 *
 * A naive `distance > fenceMeters` reads like the same rule and is not.
 * Consumer GPS is accurate to roughly 5-20m outdoors and 20-100m INDOORS, and
 * a counter tablet is indoors by definition. `coords.accuracy` is the browser's
 * own 95% confidence radius; indoors it routinely exceeds the 10m fence itself.
 * Under the naive rule a person standing at the counter would be refused most
 * mornings with no recourse but to find a manager — the fence would not be
 * strict, it would be broken.
 *
 * Subtracting the device's own error margin keeps the hard block intact
 * (nobody marks from home, the bus, or the next street) while never refusing
 * someone whose only crime is a roof between them and the satellites.
 *
 * `_forceDistance` exists solely so a test can pin the exact boundary without
 * hunting for a coordinate pair that lands on it.
 */
export function decideFence({ lat, lng, accuracy, anchorLat, anchorLng, fenceMeters, _forceDistance }) {
  const hasFix = Number.isFinite(lat) && Number.isFinite(lng);
  const hasAnchor = Number.isFinite(anchorLat) && Number.isFinite(anchorLng);

  // No fix, or a store with no location on file. Neither can show the person is
  // outside, and the person did turn up — so this is flagged, never refused.
  if (!hasFix || !hasAnchor) {
    return { verdict: 'no_location', accepted: true, distanceMeters: null };
  }

  const distanceMeters = Number.isFinite(_forceDistance)
    ? _forceDistance
    : haversineMeters(lat, lng, anchorLat, anchorLng);

  // Clamped at zero: a negative or absent accuracy must never widen the fence.
  const margin = Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 0;

  const provablyOutside = distanceMeters - margin > fenceMeters;
  return {
    verdict: provablyOutside ? 'outside_fence' : 'ok',
    accepted: !provablyOutside,
    distanceMeters: Math.round(distanceMeters * 10) / 10,
  };
}

/**
 * An instant as 'HH:mm' on the IST wall clock, for DailyAttendance's inTime and
 * outTime.
 *
 * Via `Intl` with an explicit timeZone rather than `getHours()`, for the reason
 * `businessDateIST` records: a server not running in IST would otherwise
 * silently disagree with every other "what time is it" answer in the product.
 */
export function istHhmm(instant) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('hour')}:${get('minute')}`;
}
