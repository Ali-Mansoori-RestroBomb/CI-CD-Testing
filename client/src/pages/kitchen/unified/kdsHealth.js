import { createPressTracker } from './pressTracker.js';

/** One board per page, so one tracker. KdsDeviceLayout reports its lost-press count. */
export const boardTracker = createPressTracker();

/** Lost presses since the last call, then reset. */
export function takeLostPresses() {
  const n = boardTracker.lostCount();
  boardTracker.resetLost();
  return n;
}
