/**
 * The Android TV KDS hands its device token to the web app on `?kdsToken=`.
 *
 * The TV runs a Trusted Web Activity over the `/kitchen` route (see
 * `print-agent-android/tv-kds/`, `BoardUrl.kt`). A TWA cannot set a request
 * header, so the token rides in on the launch URL — the one point where it
 * touches a browser URL. It is taken out of the URL immediately, before
 * anything can read it back out of `location`, put it in a bookmark, or ship it
 * to an analytics tool.
 *
 * What spends the token (Task 8), and where:
 *   1. `api/axiosInstance.js` — sends it as `Authorization: Bearer`, which is what
 *      `allowKdsDevice` (server) reads, and only when nobody is logged in.
 *   2. `components/ProtectedOwner.jsx` — admits a device session to `/kitchen`
 *      and bounces it off every other owner route.
 *   3. `layouts/KdsDeviceLayout.jsx` — the board's own shell: `GET /kds/bootstrap`
 *      (NOT `/restaurants/me`, which is the whole document and stays shut to a
 *      screen), the wake lock, and the "screen was removed" panel.
 *   4. `hooks/useSocket.js` — connects with `auth: { kdsToken }`, the branch the
 *      handshake in `sockets/order.socket.js` already accepts.
 * Task 7 report: `.superpowers/sdd/2026-08-10-android-tv-kds/task-7-report.md`.
 *
 * This module deliberately imports nothing. It is read from the axios instance,
 * which the auth store imports, so a dependency of its own would close a cycle.
 */

export const KDS_DEVICE_TOKEN_KEY = 'rb-kds-device-token';

/**
 * The ONLY route a device token may arrive on.
 *
 * Without this check the function accepts a credential from any URL, so
 * `/login?kdsToken=<attacker-value>` would write an attacker-chosen string into
 * a staff member's localStorage under a credential key. That is inert today
 * because nothing reads the key — but piece 1 above turns it into a Bearer
 * token, and a phished link would then point a staff browser at a device
 * session the attacker controls. The TWA only ever opens `/kitchen`, so
 * anything else is not the TV.
 */
export const KDS_ROUTE = '/kitchen';

/**
 * @param {object} [deps] injected wholesale so a test can drive this without
 *   touching the real location, storage or history.
 * @returns {string|null} the captured token, or null when there was nothing to take.
 */
export function captureKdsDeviceToken({
  location = window.location,
  storage = window.localStorage,
  history = window.history,
} = {}) {
  if (location.pathname !== KDS_ROUTE) return null;

  const params = new URLSearchParams(location.search);
  const token = params.get('kdsToken');
  if (!token) return null;

  try {
    storage.setItem(KDS_DEVICE_TOKEN_KEY, token);
  } catch {
    // Private mode, or storage full. The TV re-sends the token on its next
    // launch, so the half that matters is getting it out of the URL below.
  }

  params.delete('kdsToken');
  const query = params.toString();
  history.replaceState({}, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  return token;
}

/** The stored device token, or null. Storage can throw in private mode. */
export function readKdsDeviceToken(storage = window.localStorage) {
  try {
    return storage.getItem(KDS_DEVICE_TOKEN_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Is this browser a paired kitchen screen, and if so what is its token?
 *
 * A staff session always wins, which is what keeps the device path a BRANCH
 * rather than a new default: every caller passes the current user, and a logged-in
 * human takes the same code path they took before this existed. It also closes the
 * token-fixation hole from the other side — a token that somehow reached a staff
 * browser's storage is never spent while somebody is logged in.
 *
 * @param {object|null} user the current auth-store user
 * @returns {string|null} the device token, or null when this is not a screen
 */
export function kdsDeviceSession(user) {
  if (user) return null;
  return readKdsDeviceToken();
}

/**
 * "This screen is no longer paired."
 *
 * A device token has no expiry — revoking it from the dashboard is the only
 * control, so a 401 on the device path means exactly one thing, and the board has
 * to stop rather than retry a token that will never work again. Carried as a DOM
 * event because the axios interceptor that notices it and the layout that renders
 * it have no other connection, and because module-level state would outlive the
 * screen it described.
 */
export const KDS_DEVICE_REMOVED_EVENT = 'rb:kds-device-removed';

export function announceKdsDeviceRemoved() {
  try {
    window.dispatchEvent(new CustomEvent(KDS_DEVICE_REMOVED_EVENT));
  } catch {
    /* no window (SSR/tests) — nothing to tell */
  }
}
