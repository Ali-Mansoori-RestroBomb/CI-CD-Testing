/**
 * F6 (#176): the window the phone opens at "table chalu kar do". Fixed length —
 * a captain who walks away without punching stops paying for STT after this.
 */
export const GUEST_WINDOW_SEC = 300;

export function guestWindowFor({ enabled, table }) {
  if (enabled !== true || !(Number(table) > 0)) return null;
  return { table: Number(table), maxSec: GUEST_WINDOW_SEC };
}
