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
 * INCOMPLETE ON PURPOSE — this captures the token and nothing yet spends it. A
 * device token still cannot render the board, and four pieces are missing:
 *   1. `api/axiosInstance.js` sends cookies only, never `Authorization: Bearer`,
 *      which is what `allowKdsDevice` (server) reads.
 *   2. `ProtectedOwner` gates on a `user` from `/auth/me`; that route is not in
 *      the device allowlist, so a device bounces to `/login`.
 *   3. `OwnerLayout` fetches `/restaurants/me` for `RestaurantContext`; also not
 *      allowlisted, so `kitchenDisplayEnabled()` is false and the board renders
 *      `KitchenDisplayOff`. Fixing this needs a server decision: widen the
 *      allowlist, or add a KDS-scoped bootstrap route.
 *   4. `useSocket` connects with `auth: { token }` from `/auth/socket-token`;
 *      the device path needs `auth: { kdsToken }`, which the handshake in
 *      `sockets/order.socket.js` already accepts.
 * Task 7 report: `.superpowers/sdd/2026-08-10-android-tv-kds/task-7-report.md`.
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
const KDS_ROUTE = '/kitchen';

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
