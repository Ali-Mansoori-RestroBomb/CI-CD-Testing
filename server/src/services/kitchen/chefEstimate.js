// server/src/services/kitchen/chefEstimate.js
import { DEFAULT_ITEM_PREP_SEC } from './predictEta.js';

/**
 * Chotu K2 (#175): how long until a chef gets to a dish, from their K1 queue.
 *
 * Pure. The inputs are K1 read views plus a menuItemId → prepTime (minutes)
 * map; the caller does the lookups. Prep time is the slowest dish on the
 * ticket — the same rule remaining.js uses for the first ask.
 */

/** Matches remaining.js: never let a mis-set prep time silence Chotu for a whole service. */
export const CEILING_SEC = 30 * 60;
/** Matches remaining.js: never ask before the chef could plausibly have picked it up. */
export const FLOOR_SEC = 120;

export function prepSecFor(entry, prepMinById = new Map()) {
  const mins = (entry?.itemIds || [])
    .map((id) => prepMinById.get(String(id)))
    .filter((m) => m > 0);
  return mins.length ? Math.max(...mins) * 60 : DEFAULT_ITEM_PREP_SEC;
}

/** Seconds until the chef is free to start the next dish after `waitingAhead`. */
export function estimateStartSec({ inProgress, waitingAhead = [], prepMinById, now }) {
  let sec = 0;
  if (inProgress) {
    const started = inProgress.startedAt ? new Date(inProgress.startedAt).getTime() : now;
    const elapsed = Math.max(0, (now - started) / 1000);
    sec += Math.max(0, prepSecFor(inProgress, prepMinById) - elapsed);
  }
  for (const w of waitingAhead) sec += prepSecFor(w, prepMinById);
  return sec;
}

/** Punch-time backup: when to first ask about `self`, waiting behind the rest. */
export function estimateAskSec({ self, inProgress, waitingAhead = [], prepMinById, now }) {
  const start = estimateStartSec({ inProgress, waitingAhead, prepMinById, now });
  return Math.min(CEILING_SEC, start + prepSecFor(self, prepMinById));
}

/**
 * The dish has just started: ask once its own prep time has passed, within
 * [FLOOR_SEC, CEILING_SEC] - a mis-set prep time must never silence Chotu
 * for a whole service (same bound as remaining.js).
 */
export function startAskSec(entry, prepMinById) {
  return Math.min(CEILING_SEC, Math.max(FLOOR_SEC, prepSecFor(entry, prepMinById)));
}
