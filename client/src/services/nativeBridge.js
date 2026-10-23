/**
 * The seam between the staff screens and the Android shell that hosts them.
 *
 * The shell injects `window.RbStaff` (a WebView JavaScript interface). Its
 * methods return strings, so location comes back as JSON. Outside the shell
 * (a plain browser, tests) everything falls back to web APIs or does nothing.
 *
 * Why native location when the browser has one: the shell can see whether the
 * fix came from a mock provider (`isMock`); a web page cannot.
 */
const bridge = () => (typeof window !== 'undefined' ? window.RbStaff : undefined);

/** Resolves `{ lat, lng, accuracy, isMock }`; rejects when no fix can be had. */
export function getLocation() {
  const native = bridge();
  if (native && typeof native.getLocation === 'function') {
    return new Promise((resolve, reject) => {
      try {
        const raw = native.getLocation();
        const p = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!p || !Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng))) {
          reject(new Error('no_location'));
          return;
        }
        resolve({
          lat: Number(p.lat), lng: Number(p.lng),
          accuracy: Number.isFinite(Number(p.accuracy)) ? Number(p.accuracy) : null,
          isMock: p.isMock === true,
        });
      } catch (err) { reject(err); }
    });
  }
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { reject(new Error('no_location')); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy ?? null, isMock: false,
      }),
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

/** Registers this phone for push through the shell. No shell, no token, no-op. */
export async function registerPush(register) {
  const native = bridge();
  if (!native || typeof native.getPushToken !== 'function') return null;
  try {
    const token = native.getPushToken();
    if (!token) return null;
    await register(String(token));
    return String(token);
  } catch {
    return null;
  }
}
