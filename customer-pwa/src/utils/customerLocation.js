// The phone's position for the order location check (flags.pwaGeofence, 9 Teas #15).
// The server decides — this only reports. It never rejects and never waits forever:
// a refused permission, no location support or a slow fix all give null, and the
// order goes on (the server then flags it "location not shared" for staff).

/**
 * @param {{ geo?: Geolocation, timeoutMs?: number }} [opts]
 * @returns {Promise<{ lat: number, lng: number, accuracy: number } | null>}
 */
export function getCustomerLocation({
  geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined,
  timeoutMs = 8000,
} = {}) {
  if (!geo || typeof geo.getCurrentPosition !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    // Our own timer as well as the browser's `timeout` option: some browsers sit on
    // the permission prompt without ever calling back.
    setTimeout(() => finish(null), timeoutMs);
    try {
      geo.getCurrentPosition(
        (pos) => finish({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        }),
        () => finish(null),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60000 }
      );
    } catch {
      finish(null);
    }
  });
}
