// client/src/pages/owner/__tests__/waitlistFreeSpots.test.jsx
// #322 Bug 7 — "Only free spots are shown" was simply false.
//
// The seating picker filtered on `s.isOccupied`. That property appears EXACTLY
// ONCE in the whole codebase: in that filter. No payload ever sets it, so
// `!undefined` was always true and every active table listed as free — staff
// were being invited to seat a second party onto an occupied table.
//
// The server has always sent `hasOpenSession` (table.controller.js). The two
// names never matched.
import { describe, it, expect } from 'vitest';
import { freeSpotsOf } from '../waitlistSpots.js';

const spots = [
  { _id: 'a', tableNumber: 1, hasOpenSession: false },
  { _id: 'b', tableNumber: 2, hasOpenSession: true },          // occupied
  { _id: 'c', tableNumber: 3 },                                 // server said nothing → free
  { _id: 'd', tableNumber: 4, hasOpenSession: false, isActive: false }, // not in service
  { _id: 'e', tableNumber: 5, hasOpenSession: false, isActive: true },
];

describe('#322 Bug 7 — free spots', () => {
  it('drops tables that have an open session', () => {
    expect(freeSpotsOf(spots).map((s) => s._id)).toEqual(['a', 'c', 'e']);
  });

  it('still drops inactive tables', () => {
    expect(freeSpotsOf(spots).some((s) => s._id === 'd')).toBe(false);
  });

  it('is null-safe', () => {
    expect(freeSpotsOf(undefined)).toEqual([]);
    expect(freeSpotsOf(null)).toEqual([]);
  });

  it('trusts hasOpenSession for merged seating rather than recomputing it', () => {
    // A table absorbed into a merge carries no session of its own. The server
    // folds mergedTableIds into hasOpenSession (table.controller.js), so the
    // picker just reads the flag — reconstructing occupancy here is what let the
    // two sides disagree in the first place.
    const merged = [
      { _id: 'p', tableNumber: 1, hasOpenSession: true },
      { _id: 'q', tableNumber: 2, hasOpenSession: true },  // absorbed, server said so
    ];
    expect(freeSpotsOf(merged).map((s) => s._id)).toEqual([]);
  });

  it('honours the old isOccupied name too, rather than betting on one spelling', () => {
    // The bug was a name mismatch between server and client. Reading BOTH costs
    // nothing and means a future payload using either spelling is still safe —
    // the failure mode here is seating two parties on one table, so this errs
    // toward hiding a spot rather than offering an occupied one.
    const legacy = [{ _id: 'z', tableNumber: 9, isOccupied: true }];
    expect(freeSpotsOf(legacy).map((s) => s._id)).toEqual([]);
  });
});
