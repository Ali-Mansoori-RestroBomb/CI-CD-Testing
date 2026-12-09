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
    // personReady carries the name, so a shared phone can say whom a line is for.
    // Older app builds only have sessionReady.
    if (typeof bridge.personReady === 'function') {
      bridge.personReady(String(staffId), String(restaurantId), String(user?.name || ''));
    } else {
      bridge.sessionReady(String(staffId), String(restaurantId));
    }
    lastIdentity = identity;
    return true;
  } catch {
    return false;
  }
}

/**
 * Tell the native layer how long the line now playing runs, so routine whispers
 * wait instead of landing on top of it. The deferral itself is the server's
 * (whisper.service.js); this is only the report.
 *
 * `ChotuBridge.setSpeaking` accepts 1..60_000 and silently drops anything else,
 * so an out-of-range value would look like it worked and do nothing — clamp
 * rather than hand it something it will discard.
 *
 * @returns {boolean} true when the app was actually told.
 */
export function notifyNativeSpeaking(forMs, win = typeof window !== 'undefined' ? window : undefined) {
  const bridge = win?.Chotu;
  if (!bridge || typeof bridge.setSpeaking !== 'function') return false;
  const ms = Number(forMs);
  if (!Number.isFinite(ms)) return false;
  try {
    bridge.setSpeaking(Math.min(60_000, Math.max(1, Math.ceil(ms))));
    return true;
  } catch {
    return false;
  }
}

/** True inside the Chotu Android app. */
export function inChotuApp(win = typeof window !== 'undefined' ? window : undefined) {
  return !!win?.Chotu;
}

/** Another person joins this phone: the app shows the login without logging anyone out. */
export function checkInAnotherPerson(win = typeof window !== 'undefined' ? window : undefined) {
  try { win?.Chotu?.checkInAnother?.(); } catch { /* old app build */ }
}

/** The app's own settings: people on this phone, server, battery. */
export function openPhoneSettings(win = typeof window !== 'undefined' ? window : undefined) {
  try { win?.Chotu?.openSetup?.(); } catch { /* old app build */ }
}

/** Test seam. */
export function resetNativeSessionForTest() {
  lastIdentity = null;
}
