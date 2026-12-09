import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { kitchenTicketsFor, spokenOrderLabel } from './onOrderPunched.js';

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
    assert.deepEqual(t, [{ stationName: 'Tandoor', itemIds: ['paneer-tikka'], items: [{ name: 'paneer-tikka', qty: 1 }] }]);
  });

  it('ONE ticket per station, not per dish — naming every dish with its quantity', () => {
    const order = { items: [
      { ...line('americano', 'Coffee', 5), name: 'Americano', quantity: 1 },
      { ...line('cappuccino', 'Coffee', 5), name: 'Cappuccino', quantity: 2 },
      { ...line('cappuccino2', 'Coffee', 5), name: 'Cappuccino', quantity: 1 },
    ] };
    const t = kitchenTicketsFor(order, stations);
    assert.equal(t.length, 1);
    assert.equal(t[0].stationName, 'Main Course');
    assert.deepEqual(t[0].items, [{ name: 'Americano', qty: 1 }, { name: 'Cappuccino', qty: 3 }]);
    assert.equal(t[0].itemIds.length, 3);
  });

  it('an order across two staffed stations opens one ticket each', () => {
    const order = { items: [line('tikka', 'Tandoor Starters'), line('dal', 'Dal', 5)] };
    assert.deepEqual(kitchenTicketsFor(order, stations).map((x) => x.stationName).sort(), ['Main Course', 'Tandoor']);
  });

  it('skips a dish whose station has nobody on it — never asks another station', () => {
    // Desserts is also course 5, which Main Course claims; category must win and
    // then be skipped, not fall through to the Main Course chef.
    const t = kitchenTicketsFor({ items: [line('kulfi', 'Desserts')] }, stations);
    assert.deepEqual(t, []);
  });

  it('falls back to course when no dish or category claims the line', () => {
    const t = kitchenTicketsFor({ items: [line('dal', 'Dal', 5)] }, stations);
    assert.equal(t[0].stationName, 'Main Course');
  });

  it('a named dish beats its category', () => {
    const s = [{ name: 'Grill', menuItemIds: ['paneer-tikka'], staffIds: ['c3'] }, ...stations];
    const t = kitchenTicketsFor({ items: [line('paneer-tikka', 'Tandoor Starters')] }, s);
    assert.equal(t[0].stationName, 'Grill');
  });

  it('matches a dish id that arrives as an ObjectId-like object', () => {
    const oid = { toString: () => 'abc' };
    const s = [{ name: 'Grill', menuItemIds: ['abc'], staffIds: ['c3'] }];
    const t = kitchenTicketsFor({ items: [{ menuItemId: oid }] }, s);
    assert.equal(t[0].stationName, 'Grill');
    assert.deepEqual(t[0].itemIds, ['abc']);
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

describe('spokenOrderLabel', () => {
  it('the printed spot label wins', () => {
    assert.equal(spokenOrderLabel({ tableLabel: 'P-1', tableNumber: 4, orderType: 'dine_in' }), 'Table P-1');
  });
  it('dine-in says the table', () => {
    assert.equal(spokenOrderLabel({ tableNumber: 4, orderType: 'dine_in', tokenNumber: 9 }), 'Table 4');
  });
  it('counter says the token', () => {
    assert.equal(spokenOrderLabel({ orderType: 'counter', tokenNumber: 12 }), 'Token 12');
  });
  it('otherwise the order number', () => {
    assert.equal(spokenOrderLabel({ orderType: 'delivery', orderNumber: 'ORD-2809' }), 'Order 2809');
  });
});
