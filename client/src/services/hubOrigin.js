/**
 * Is this page being served by the shop's offline hub rather than the cloud?
 *
 * The dashboard's API base URL is baked in at build time, which is fine until the
 * same build is served by a counter PC on the LAN — then every absolute cloud URL is
 * wrong and the app must talk to whoever served it.
 *
 * This is read SYNCHRONOUSLY from a marker the hub stamps into index.html, not
 * probed. axios computes its baseURL while the import graph is still loading, so a
 * promise could not possibly resolve in time; and the hub is the thing serving the
 * page, so it can simply say so. /__hub still exists as an API for anything that
 * wants to confirm later.
 */
function readMarker() {
  try {
    const m = typeof window !== 'undefined' ? window.__RB_HUB__ : null;
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.hub !== true) return null;
    return m;
  } catch {
    return null;
  }
}

const hub = readMarker();

// Arriving here at all proves the last jump worked. This call does NOT clear the
// cooldown stamp switchToHub() wrote, though — that stamp lives in the CLOUD origin's
// localStorage (written there, synchronously, just before nav.assign() left that
// origin), and this code runs on the HUB origin, a completely different localStorage
// that never held the key. So today this only ever clears the hub origin's own
// (always-empty) HUB_FAILED_KEY — a harmless no-op, not a re-arm. The cloud-origin
// stamp is left in place and simply expires on its own after the five-minute cooldown.
// Kept anyway, not removed: imported lazily so hubSwitch does not depend on this
// module (avoids a cycle if that ever changes), and it is the right call for the next
// plan's "back online, go home" flow, which runs code that can legitimately act on
// this cooldown from the hub side.
if (hub) {
  import('./hubSwitch.js').then((m) => m.clearHubFailure()).catch(() => {});
}

export function isHubOrigin() { return !!hub; }
export function hubInfo() { return hub; }

/** The API base to use: same-origin on a hub, the built-in value otherwise. */
export function apiBaseUrl(builtIn) {
  return hub ? `${window.location.origin}/api/v1` : builtIn;
}

/** The socket origin to use, derived the same way the app already derives it. */
export function socketUrl(builtIn) {
  if (hub) return window.location.origin;
  return builtIn.replace(/\/api\/v1.*$/, '');
}
