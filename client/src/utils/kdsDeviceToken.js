/**
 * The Android TV KDS hands its device token to the web app on `#kdsToken=`.
 *
 * The TV runs a Trusted Web Activity over the `/kitchen` route (see
 * `print-agent-android/tv-kds/`, `BoardUrl.kt`). A TWA cannot set a request
 * header, so the token rides in on the launch URL — the one point where it
 * touches a browser URL. It is taken out of the URL immediately, before
 * anything can read it back out of `location`, put it in a bookmark, or ship it
 * to an analytics tool.
 *
 * It rides in the FRAGMENT, not the query string, and that is the whole point:
 * a fragment is never put on the wire. A query string is. `$request` in nginx's
 * default `combined` log format is the URI *with* its query, and `$http_referer`
 * carries the full document URL of whatever asked for each sub-resource — so a
 * `?kdsToken=` hand-off writes the token into the access log once for the
 * document and again for every asset fetched before the service worker takes
 * over. The token has no expiry and revocation is its only control, so a
 * plaintext copy sitting in a log with normal retention, in reach of any log
 * shipper, is a durable second key to the board. The fragment costs nothing and
 * never leaves the browser.
 *
 * What spends the token (Task 8), and where:
 *   1. `api/axiosInstance.js` — sends it as `Authorization: Bearer`, which is what
 *      `allowKdsDevice` (server) reads, and only when nobody is logged in.
 *   2. `components/ProtectedOwner.jsx` — admits a device session to `/kitchen`
 *      and bounces it off every other owner route.
 *   3. `layouts/KdsDeviceLayout.jsx` — the board's own shell: `GET /kds/bootstrap`
 *      (NOT `/restaurants/me`, which is the whole document and stays shut to a
 *      screen), the wake lock, and the "screen was removed" panel. It owns the
 *      revocation decision too: the bootstrap is the ONE route whose 401 means
 *      "not paired" rather than "not a route for devices".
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
 * `/login#kdsToken=<attacker-value>` would write an attacker-chosen string into
 * a staff member's localStorage under a credential key. That is inert today
 * because nothing reads the key — but piece 1 above turns it into a Bearer
 * token, and a phished link would then point a staff browser at a device
 * session the attacker controls. The TWA only ever opens `/kitchen`, so
 * anything else is not the TV.
 */
export const KDS_ROUTE = '/kitchen';

/**
 * @param {object} [deps] injected wholesale so a test can drive this without
 *   touching the real location, storage or history. `user` is the current
 *   auth-store user, passed in rather than imported so this module keeps its
 *   zero dependencies (see the note at the top).
 * @returns {string|null} the captured token, or null when there was nothing to take.
 */
export function captureKdsDeviceToken({
  location = window.location,
  storage = window.localStorage,
  history = window.history,
  user = null,
} = {}) {
  if (location.pathname !== KDS_ROUTE) return null;
  /**
   * A TV has no user, ever. Somebody with a session who opens
   * `/kitchen#kdsToken=…` is a staff member who followed a link, and storing
   * that token would pin their browser to the device path the moment they log
   * out — every owner route redirecting to the board instead of to /login.
   * `kdsDeviceSession` already refuses to SPEND a token while a user exists;
   * this stops it being taken in the first place.
   */
  if (user) return null;

  // The fragment, minus its leading '#'. `URLSearchParams` is the right parser
  // even though a fragment is not formally a query string: it is exactly the
  // `k=v&k=v` shape `BoardUrl.kt` writes, and it is what decodes the percent
  // -encoding the TV applies.
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  const token = params.get('kdsToken');
  if (!token) return null;

  try {
    storage.setItem(KDS_DEVICE_TOKEN_KEY, token);
  } catch {
    // Private mode, or storage full. The TV re-sends the token on its next
    // launch, so the half that matters is getting it out of the URL below.
  }
  cached = token;

  // Out of the address bar before anything can bookmark it, read it back off
  // `location`, or hand it to an analytics tag. The query string is untouched:
  // the token was never in it.
  params.delete('kdsToken');
  const rest = params.toString();
  history.replaceState({}, '', `${location.pathname}${location.search}${rest ? `#${rest}` : ''}`);
  return token;
}

/**
 * Memo of the stored token. `undefined` means "not read yet"; `null` means "read,
 * and there isn't one".
 *
 * The board re-renders on a tick, and every render of `ProtectedOwner`,
 * `OwnerRoot` and `useSocket` asks this question, as does every axios request.
 * The value only changes when this module changes it — the token is written once
 * at capture and dropped by `clearKdsDeviceToken` — so a synchronous
 * `localStorage.getItem` on each of those is work for nothing.
 */
let cached;

/** The stored device token, or null. Storage can throw in private mode. */
export function readKdsDeviceToken(storage = window.localStorage) {
  if (cached !== undefined) return cached;
  try {
    cached = storage.getItem(KDS_DEVICE_TOKEN_KEY) || null;
  } catch {
    cached = null;
  }
  return cached;
}

/**
 * Forget the token, and forget that we read it.
 *
 * Called when the bootstrap says this screen is no longer paired — leaving a dead
 * credential in storage would keep the browser on the device path across reloads,
 * so a revoked TV would come back to the removed panel forever instead of to the
 * login page a person could do something with — and on logout, for the phished
 * staff browser described in `captureKdsDeviceToken`.
 */
export function clearKdsDeviceToken(storage = window.localStorage) {
  try {
    storage.removeItem(KDS_DEVICE_TOKEN_KEY);
  } catch {
    /* private mode — nothing was stored to remove */
  }
  /**
   * `null` ("read, and there isn't one"), not `undefined` ("re-read storage next
   * time"). The `removeItem` above can throw — private mode is the case this
   * function already guards for — and `undefined` would then send the next read
   * back to a storage that still holds the token. That resurrects a credential
   * the server has already revoked, and puts the browser back on the device path:
   * bootstrap 401 → clear → resurrect → 401, forever. Set after the try/catch so
   * it holds on both paths.
   */
  cached = null;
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
 * Where a browser with no staff session belongs: a paired screen's board, or the
 * login page.
 *
 * One home for the rule, because there are three guards that answer it —
 * `ProtectedOwner`, `FullScreenPos` and `GroupLayout` — and the last two were
 * already copies of the first that had drifted. A login form over a kitchen pass
 * is the outcome this exists to prevent, so it must not depend on which guard
 * happens to fire.
 *
 * @param {object|null} user the current auth-store user
 */
export function loggedOutLandingPath(user) {
  return kdsDeviceSession(user) ? KDS_ROUTE : '/login';
}
