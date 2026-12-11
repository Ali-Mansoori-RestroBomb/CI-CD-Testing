// customer-pwa/src/__tests__/newOccupancyWipe.test.js
// #322 Bug 5 — the previous customer's order (and their pending feedback
// prompt) showed up for the next person who scanned the same table.
//
// Device-local state is keyed by restaurantId + tableToken, NOT by session, so
// nothing about a settled session removed it. When the server opened a BRAND
// NEW session on that table, the layout re-hydrated `loadCurrentOrder` and
// `loadSession` straight back into view — someone else's items, someone else's
// review prompt. Worse, the `hasLocalData` branch then read those leftovers as
// grounds to "resume", silently merging a new diner into a stale local session.
//
// Reproduces on one handset (a tester running both customers) and on any shared
// tablet, where it is a real cross-customer leak.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  saveCurrentOrder, loadCurrentOrder,
  addOrderToSession, loadSession,
  saveTableSessionId, loadTableSessionId,
  saveOwnerToken, getOwnerToken,
  wipeTableStateForNewOccupancy,
} from '../orderStorage.js';

const RID = 'r1';
const TOK = 'tok1';

function seedCustomerOne() {
  saveCurrentOrder(RID, TOK, { _id: 'o1', orderNumber: 'ORD-0001', restaurantId: RID, status: 'served', items: [] }, { restaurantName: 'X', tableNumber: 4 });
  addOrderToSession(RID, TOK, { _id: 'o1', orderNumber: 'ORD-0001', items: [] }, { restaurantName: 'X', tableNumber: 4 });
  saveTableSessionId(RID, TOK, 'sessionA');
  saveOwnerToken(RID, TOK, 'ownerA');
}

beforeEach(() => localStorage.clear());

describe('#322 Bug 5 — a new occupancy wipes the last one', () => {
  it('seeding leaves the previous customer visible (the bug)', () => {
    seedCustomerOne();
    expect(loadCurrentOrder(RID, TOK)).toBeTruthy();
    expect(loadSession(RID, TOK).orders).toHaveLength(1);
  });

  it('a different session id clears the order, the session and the tokens', () => {
    seedCustomerOne();
    const wiped = wipeTableStateForNewOccupancy(RID, TOK, 'sessionB');
    expect(wiped).toBe(true);
    expect(loadCurrentOrder(RID, TOK)).toBeNull();
    expect(loadSession(RID, TOK).orders).toEqual([]);
    expect(getOwnerToken(RID, TOK)).toBeFalsy();
  });

  it('the SAME session id is left completely alone — a refresh must not lose the order', () => {
    seedCustomerOne();
    const wiped = wipeTableStateForNewOccupancy(RID, TOK, 'sessionA');
    expect(wiped).toBe(false);
    expect(loadCurrentOrder(RID, TOK)).toBeTruthy();
    expect(loadSession(RID, TOK).orders).toHaveLength(1);
    expect(loadTableSessionId(RID, TOK)).toBe('sessionA');
  });

  it('a first-ever scan with nothing stored is a no-op, not a wipe', () => {
    const wiped = wipeTableStateForNewOccupancy(RID, TOK, 'sessionA');
    expect(wiped).toBe(false);
  });

  it('never touches another table on the same restaurant', () => {
    seedCustomerOne();
    saveCurrentOrder(RID, 'tok2', { _id: 'o9', orderNumber: 'ORD-0009', restaurantId: RID, items: [] }, {});
    wipeTableStateForNewOccupancy(RID, TOK, 'sessionB');
    expect(loadCurrentOrder(RID, 'tok2')).toBeTruthy();
  });

  it('is safe with missing arguments', () => {
    expect(wipeTableStateForNewOccupancy(undefined, TOK, 's')).toBe(false);
    expect(wipeTableStateForNewOccupancy(RID, undefined, 's')).toBe(false);
    expect(wipeTableStateForNewOccupancy(RID, TOK, undefined)).toBe(false);
  });
});
