import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { kitchenTicketsFor } from './onOrderPunched.js';

// Shaped like a real punched line: menuItemId, category, courseOrder — and NO
// stationName, because OrderItem has no such field.
const line = (id, category, courseOrder = 5) => ({ menuItemId: id, category, courseOrder, name: id });

const stations = [
  { name: 'Tandoor', categories: ['Tandoor Starters'], staffIds: ['c1'] },
  { name: 'Desserts', categories: ['Desserts'], staffIds: [] },
  { name: 'Main Course', courseOrders: [5], staffIds: ['c2'] },
];

describe('kitchenTicketsFor', () => {
  it('routes a real order line (no stationName) by its category', () => {
    const t = kitchenTicketsFor({ items: [line('paneer-tikka', 'Tandoor Starters')] }, stations);
    assert.deepEqual(t, [{ itemId: 'paneer-tikka', stationName: 'Tandoor' }]);
  });

  it('skips a dish whose station has nobody on it — never asks another station', () => {
    // Desserts is also course 5, which Main Course claims; category must win and
    // then be skipped, not fall through to the Main Course chef.
    const t = kitchenTicketsFor({ items: [line('kulfi', 'Desserts')] }, stations);
    assert.deepEqual(t, []);
  });

  it('falls back to course when no dish or category claims the line', () => {
    const t = kitchenTicketsFor({ items: [line('dal', 'Dal', 5)] }, stations);
    assert.deepEqual(t, [{ itemId: 'dal', stationName: 'Main Course' }]);
  });

  it('a named dish beats its category', () => {
    const s = [{ name: 'Grill', menuItemIds: ['paneer-tikka'], staffIds: ['c3'] }, ...stations];
    const t = kitchenTicketsFor({ items: [line('paneer-tikka', 'Tandoor Starters')] }, s);
    assert.equal(t[0].stationName, 'Grill');
  });

  it('matches a dish id that arrives as an ObjectId-like object', () => {
    const oid = { toString: () => 'abc' };
    const s = [{ name: 'Grill', menuItemIds: ['abc'], staffIds: ['c3'] }];
    assert.deepEqual(kitchenTicketsFor({ items: [{ menuItemId: oid }] }, s), [{ itemId: 'abc', stationName: 'Grill' }]);
  });
});

import { isCookableTicket } from './onOrderPunched.js';

describe('isCookableTicket', () => {
  it('a received order is cooked', () => {
    assert.equal(isCookableTicket({ _id: 'o1', status: 'received' }), true);
  });
  it('orders the kitchen is not cooking yet are skipped', () => {
    for (const status of ['pending_approval', 'payment_pending', 'cancelled', 'rejected']) {
      assert.equal(isCookableTicket({ _id: 'o1', status }), false, status);
    }
  });
  it('imported history never asks the kitchen anything', () => {
    assert.equal(isCookableTicket({ _id: 'o1', status: 'received', dataOrigin: { kind: 'petpooja_import' } }), false);
    assert.equal(isCookableTicket({ _id: 'o1', status: 'received', dataOrigin: { kind: 'native' } }), true);
  });
  it('a payload with no id is ignored', () => {
    assert.equal(isCookableTicket({ status: 'received' }), false);
  });
});
