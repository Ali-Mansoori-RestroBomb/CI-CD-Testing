import axios from 'axios';
import { apiBaseUrl } from '../services/hubOrigin.js';

// Same fallback + hub-origin override as api/axiosInstance.js. A build with no
// VITE_API_BASE_URL must not silently issue origin-relative requests, and a
// tablet failed over to the offline hub's LAN address must talk to the hub,
// not to whatever cloud URL was baked in at build time.
const BUILT_IN_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
const BASE = apiBaseUrl(BUILT_IN_BASE);

/**
 * The kiosk's own axios instance, NOT the shared one.
 *
 * The shared client attaches the staff JWT from authStore. A kiosk has no user
 * — it carries a device token — and the two must never be confused: sending a
 * kiosk token where a JWT is expected 401s, and sending a JWT to the kiosk
 * routes 401s too, by design (see hrKioskAuth.middleware.js). Deliberately no
 * interceptors and no `withCredentials` — the shared instance's JWT logic and
 * the owner's `rb_auth` cookie must never ride along on a kiosk request.
 */
const http = axios.create({ baseURL: BASE });

const KEY = 'rb_hr_kiosk';
// A device id generated before pairing succeeds, kept separate from KEY. The
// paired record (KEY) is what `!kiosk` gates the pairing form on in
// KioskPage.jsx — if a pending id lived there too, a tablet whose first claim
// never got a response would read as "already paired" on reload and never see
// the form again.
const DEVICE_KEY = 'rb_hr_kiosk_device';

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
 *  the same tablet twice.
 *
 * Persisted the moment it is minted, BEFORE the claim POST — not only after a
 * claim succeeds. `claimKioskPairing`'s retry branch only recognises a retry
 * when `claimedByAgentId` matches the SAME id the first attempt sent
 * (hrKiosk.controller.js); a tablet whose first response was lost to flaky
 * shop wifi and that minted a fresh id on the next tap would miss that branch
 * entirely and 400 with "That code is not valid any more". */
export function deviceId() {
  const paired = loadKiosk()?.deviceId;
  if (paired) return paired;
  try {
    const pending = localStorage.getItem(DEVICE_KEY);
    if (pending) return pending;
  } catch { /* private mode */ }
  // crypto.randomUUID is undefined on a non-secure origin (the offline hub's
  // LAN address), so this must not depend on it.
  const id = `tab-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  try { localStorage.setItem(DEVICE_KEY, id); } catch { /* private mode */ }
  return id;
}

const auth = () => ({ headers: { Authorization: `Bearer ${loadKiosk()?.token}` } });

export const kioskApi = {
  claim: (code, id, deviceLabel) =>
    http.post('/hr-kiosk/pair/claim', { code, deviceId: id, deviceLabel }).then((r) => r.data),

  roster: () => {
    const k = loadKiosk();
    return http.get(`/restaurants/${k.restaurantId}/hr/self-mark/roster`, auth()).then((r) => r.data);
  },

  /** "I agree" on the consent notice, recorded BEFORE the camera opens. Its
   *  own request, not a field on the mark — see acceptConsent's docblock
   *  (selfMark.controller.js) for why. */
  acceptConsent: ({ staffId, version }) => {
    const k = loadKiosk();
    return http.post(`/restaurants/${k.restaurantId}/hr/self-mark/consent`, { staffId, version }, auth())
      .then((r) => r.data);
  },

  selfMark: ({ staffId, kind, blob, coords, consentVersion }) => {
    const k = loadKiosk();
    const form = new FormData();
    form.append('staffId', staffId);
    form.append('kind', kind);
    form.append('selfie', blob, 'selfie.jpg');
    // Which notice this tablet actually displayed. The server refuses a mark
    // whose version is not the one it is on, so an out-of-date bundle cannot
    // mark someone under wording it never showed.
    form.append('consentVersion', consentVersion ?? '');
    // Empty strings when there is no fix — the server reads these as null and
    // returns verdict 'no_location', which is accepted and flagged.
    form.append('lat', coords?.latitude ?? '');
    form.append('lng', coords?.longitude ?? '');
    form.append('accuracy', coords?.accuracy ?? '');
    return http.post(`/restaurants/${k.restaurantId}/hr/self-mark`, form, auth()).then((r) => r.data);
  },
};
