/**
 * The dashboard's half of the Chotu Android bridge.
 *
 * Inside the Chotu app the dashboard runs in a WebView that exposes
 * `window.Chotu` (ChotuBridge.kt). The native voice service cannot start until
 * it knows who signed in — it lifts the auth cookie only after this call — so
 * without it the app is a plain browser with a microphone it never opens.
 *
 * In an ordinary browser `window.Chotu` does not exist and every call here is a
 * no-op.
 */
let lastIdentity = null;

/** Tell the native layer who is signed in. Returns true when it was told. */
export function notifyNativeSession(user, win = typeof window !== 'undefined' ? window : undefined) {
  const bridge = win?.Chotu;
  if (!bridge || typeof bridge.sessionReady !== 'function') return false;
  const staffId = user?.id || user?._id;
  const restaurantId = user?.restaurantId;
  if (!staffId || !restaurantId) {
    // Logged out: forget, so signing back in (even as the same person) restarts voice.
    lastIdentity = null;
    return false;
  }
  const identity = `${staffId}:${restaurantId}`;
  // The store notifies on every change; starting the service once per person is enough.
  if (identity === lastIdentity) return false;
  try {
    bridge.sessionReady(String(staffId), String(restaurantId));
    lastIdentity = identity;
    return true;
  } catch {
    return false;
  }
}

/** Test seam. */
export function resetNativeSessionForTest() {
  lastIdentity = null;
}
