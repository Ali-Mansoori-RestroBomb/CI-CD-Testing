import axios from 'axios';

const BASE = import.meta.env.VITE_API_BASE_URL;

/**
 * The kiosk's own axios instance, NOT the shared one.
 *
 * The shared client attaches the staff JWT from authStore. A kiosk has no user
 * — it carries a device token — and the two must never be confused: sending a
 * kiosk token where a JWT is expected 401s, and sending a JWT to the kiosk
 * routes 401s too, by design (see hrKioskAuth.middleware.js).
 */
const http = axios.create({ baseURL: BASE });

const KEY = 'rb_hr_kiosk';

export function loadKiosk() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
export function saveKiosk(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ }
}
export function clearKiosk() {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}

/** A stable per-device id, so a retried claim is idempotent rather than pairing
 *  the same tablet twice. */
export function deviceId() {
  const existing = loadKiosk()?.deviceId;
  if (existing) return existing;
  // crypto.randomUUID is undefined on a non-secure origin (the offline hub's
  // LAN address), so this must not depend on it.
  return `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

const auth = () => ({ headers: { Authorization: `Bearer ${loadKiosk()?.token}` } });

export const kioskApi = {
  claim: (code, id, deviceLabel) =>
    http.post('/hr-kiosk/pair/claim', { code, deviceId: id, deviceLabel }).then((r) => r.data),

  roster: () => {
    const k = loadKiosk();
    return http.get(`/restaurants/${k.restaurantId}/hr/self-mark/roster`, auth()).then((r) => r.data);
  },

  selfMark: ({ staffId, kind, blob, coords }) => {
    const k = loadKiosk();
    const form = new FormData();
    form.append('staffId', staffId);
    form.append('kind', kind);
    form.append('selfie', blob, 'selfie.jpg');
    // Empty strings when there is no fix — the server reads these as null and
    // returns verdict 'no_location', which is accepted and flagged.
    form.append('lat', coords?.latitude ?? '');
    form.append('lng', coords?.longitude ?? '');
    form.append('accuracy', coords?.accuracy ?? '');
    return http.post(`/restaurants/${k.restaurantId}/hr/self-mark`, form, auth()).then((r) => r.data);
  },
};
