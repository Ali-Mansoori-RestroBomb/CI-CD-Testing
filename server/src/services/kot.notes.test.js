// A per-item kitchen note (saved on OrderItem.instructions) must appear on the KOT.
// Regression: the KOT snapshot read it.specialInstructions (a field order items don't
// have), so notes silently never printed.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosKOT } from './kot.service.js';

describe('KOT prints per-item notes', () => {
  const restaurant = { name: 'Test Cafe', settings: { timezone: 'Asia/Kolkata' } };

  test('renders OrderItem.instructions as an inverse note line', () => {
    const order = {
      orderNumber: 'ORD-1',
      createdAt: new Date('2026-07-11T06:00:00Z'),
      tableNumber: 5,
      orderType: 'dine_in',
      items: [{ name: 'Veg Momo', quantity: 2, instructions: 'less spicy' }],
    };
    const text = buildEscPosKOT(order, restaurant).toString('latin1');
    assert.ok(text.includes('LESS SPICY'), 'the note text should be on the KOT');
    assert.ok(text.includes('Veg Momo'), 'sanity: item name present');
  });

  test('no note line when the item has no instructions', () => {
    const order = {
      orderNumber: 'ORD-2',
      createdAt: new Date('2026-07-11T06:00:00Z'),
      orderType: 'counter',
      items: [{ name: 'Chai', quantity: 1 }],
    };
    const text = buildEscPosKOT(order, restaurant).toString('latin1');
    assert.ok(!text.includes('>>'), 'no inverse note markers when there is no note');
  });

  test('still honours a pre-built reprint snapshot that uses specialInstructions', () => {
    const order = { orderNumber: 'ORD-3', createdAt: new Date('2026-07-11T06:00:00Z'), orderType: 'dine_in', items: [] };
    const snapshot = [{ name: 'Paneer Tikka', quantity: 1, specialInstructions: 'extra char' }];
    const text = buildEscPosKOT(order, restaurant, { items: snapshot, isReprint: true, sequence: 2 }).toString('latin1');
    assert.ok(text.includes('EXTRA CHAR'), 'reprint snapshot note still prints');
  });
});
