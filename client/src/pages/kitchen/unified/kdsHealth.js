import { createPressTracker } from './pressTracker.js';

const REASONS = ['replaced', 'moved', 'cancel'];
const lostBy = { replaced: 0, moved: 0, cancel: 0 };

/**
 * One board per page, so one tracker. Lost presses are counted per reason
 * (pressTracker.js: `replaced`, `moved`, `cancel`) so the dashboard can tell an
 * unmounting row from a wobbly air-mouse from the browser stealing the press.
 */
export const boardTracker = createPressTracker({
  onLost: (why) => { if (REASONS.includes(why)) lostBy[why] += 1; },
});

/** Lost presses by reason since the last call, then reset. */
export function takeLostPresses() {
  const out = { ...lostBy };
  REASONS.forEach((r) => { lostBy[r] = 0; });
  boardTracker.resetLost();
  return out;
}

/**
 * Tell the TV app (print-agent-android/tv-kds, 1.1+) the board is alive. The app
 * reloads the page after 30 s without a ping. Pings come from a timer, NOT from
 * successful fetches: a board with no network is alive (it shows the offline
 * overlay and recovers), and reloading it in a loop would only make it worse.
 */
export function startAlivePings({ bridge = typeof window !== 'undefined' ? window.RbKds : undefined, everyMs = 5000, state = () => ({}) } = {}) {
  if (!bridge?.alive) return () => {};
  const ping = () => { try { bridge.alive(JSON.stringify({ t: Date.now(), ...state() })); } catch { /* shell gone */ } };
  ping();
  const id = setInterval(ping, everyMs);
  return () => clearInterval(id);
}
