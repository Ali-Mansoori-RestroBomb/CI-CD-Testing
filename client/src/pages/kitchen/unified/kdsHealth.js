import { createPressTracker } from './pressTracker.js';

/** One board per page, so one tracker. KdsDeviceLayout reports its lost-press count. */
export const boardTracker = createPressTracker();

/** Lost presses since the last call, then reset. */
export function takeLostPresses() {
  const n = boardTracker.lostCount();
  boardTracker.resetLost();
  return n;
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
