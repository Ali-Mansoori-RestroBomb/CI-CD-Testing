/**
 * Flash POS customer token slip — what a "continue order" customer walks away
 * with. Direct-pay punches keep printing the full bill instead.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosTokenSlip } from './printer.service.js';

describe('buildEscPosTokenSlip', () => {
  const restaurant = { name: 'Nine Teas', settings: {} };
  const order = {
    tokenNumber: 7,
    orderNumber: 'ORD-0107',
    createdAt: new Date('2026-07-29T10:00:00Z'),
    items: [
      { name: 'Veg Roll', quantity: 1, price: 90 },
      { name: 'Chai', quantity: 2, price: 20 },
    ],
    total: 130,
  };

  const text = (o, r, opts) => buildEscPosTokenSlip(o, r, opts).toString('latin1');

  test('carries the token number, the items and PAY AT COUNTER', () => {
    const out = text(order, restaurant);
    assert.match(out, /TOKEN #7/);
    assert.match(out, /Veg Roll/);
    assert.match(out, /Chai/);
    assert.match(out, /PAY AT COUNTER/);
    assert.match(out, /Nine Teas/);
  });

  test('shows the running total so the customer knows what they owe', () => {
    assert.match(text(order, restaurant), /130/);
  });

  test('prints only the supplied round when items are passed', () => {
    const out = text(order, restaurant, { items: [{ name: 'Samosa', quantity: 2 }] });
    assert.match(out, /Samosa/);
    assert.doesNotMatch(out, /Veg Roll/);
  });

  test('skips voided lines', () => {
    const withVoid = {
      ...order,
      items: [
        { name: 'Veg Roll', quantity: 1, price: 90, billAdjustment: { voided: true } },
        { name: 'Chai', quantity: 2, price: 20 },
      ],
    };
    const out = text(withVoid, restaurant);
    assert.doesNotMatch(out, /Veg Roll/);
    assert.match(out, /Chai/);
  });

  test('falls back to the order number when a token was never assigned', () => {
    assert.match(text({ ...order, tokenNumber: null }, restaurant), /ORD-0107/);
  });
});
