// client/src/pages/owner/waitlistSpots.js
//
// #322 Bug 7. The waitlist seating picker says "Only free spots are shown" and
// used to filter on `s.isOccupied` — a property that appears nowhere else in the
// codebase and that no payload has ever set. `!undefined` is true, so every
// active table listed as free and staff were invited to seat a second party
// onto an occupied one.
//
// `GET /restaurants/:rid/tables` has always sent `hasOpenSession`
// (table.controller.js). Pulled out as a pure function so the rule is testable
// on its own and the next person can see what "free" means.

/**
 * Tables genuinely available to seat a waiting party.
 *
 * `hasOpenSession` is the server's answer and covers merged seating too: a table
 * absorbed into someone else's merge carries no session of its own, so
 * `table.controller.js` folds `mergedTableIds` into the same flag. Occupancy is
 * server knowledge and this picker must not try to reconstruct it.
 *
 * Both occupancy spellings are honoured. The failure mode here is two parties on
 * one table, so this errs toward hiding a spot rather than offering a taken one.
 *
 * @param {Array<object>|null|undefined} spots
 * @returns {Array<object>}
 */
export function freeSpotsOf(spots) {
  const list = Array.isArray(spots) ? spots : [];
  return list.filter(
    (s) => s?.hasOpenSession !== true && s?.isOccupied !== true && s?.isActive !== false
  );
}
