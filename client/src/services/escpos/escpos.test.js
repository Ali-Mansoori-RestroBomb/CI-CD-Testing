// Pure ESC/POS builders — runnable with `node --test` (no DOM/vite needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildKotBytes } from './kot.js';
import { buildBillBytes } from './bill.js';

const order = {
  orderNumber: 'ORD-0501', tokenNumber: 5, orderType: 'counter', createdAt: new Date().toISOString(),
  items: [
    { name: 'Latte', quantity: 2, price: 120, specialInstructions: 'no sugar' },
    { name: 'Croissant', quantity: 1, price: 90 },
  ],
  total: 330, paymentMethod: 'upi',
};

// The Order schema stores the per-item note on `instructions` (Order.js ~55) — every
// POS surface sends it under that key. Bluetooth / local-agent / hub / offline KOT
// paths all go through this browser-side builder, so a line punched with only
// `instructions` (no `specialInstructions`/`notes`) must still print its note.
const orderWithInstructionsField = {
  ...order,
  items: [
    { name: 'Paneer Tikka', quantity: 1, price: 200, instructions: 'no onion' },
  ],
};
const restaurant = { name: 'Test Cafe', settings: { timezone: 'Asia/Kolkata' } };

test('KOT bytes: framed with ESC @ … cut, no prices, includes items + notes', () => {
  const kot = buildKotBytes(order, restaurant);
  assert.ok(kot instanceof Uint8Array && kot.length > 0);
  assert.deepEqual([...kot.slice(0, 2)], [0x1b, 0x40]); // ESC @ init
  assert.deepEqual([...kot.slice(-3)], [0x1d, 0x56, 0x00]); // GS V full cut
  const text = new TextDecoder().decode(kot);
  assert.ok(text.includes('KOT'));
  assert.ok(text.includes('ORD-0501') && text.includes('Token: 5'));
  assert.ok(text.includes('Latte') && text.includes('no sugar'));
  assert.ok(!text.includes('120')); // KOT carries no prices
});

test('KOT bytes: an item note sent as `instructions` (not specialInstructions/notes) still prints', () => {
  const kot = buildKotBytes(orderWithInstructionsField, restaurant);
  const text = new TextDecoder().decode(kot);
  assert.ok(text.includes('Paneer Tikka'));
  assert.ok(text.includes('no onion'));
});

// TokenTabSheet's "Name or note (e.g. blue shirt)" field saves onto order.customerName.
// This browser-side builder never printed it — same gap as the server-side builder.
test('KOT bytes: order.customerName (Flash token "Name or note") prints as a "For:" line', () => {
  const kot = buildKotBytes({ ...order, customerName: 'Blue shirt' }, restaurant);
  const text = new TextDecoder().decode(kot);
  assert.ok(text.includes('For: Blue shirt'));
});

test('bill bytes: header + items + TOTAL + payment', () => {
  const bill = buildBillBytes(order, restaurant);
  const text = new TextDecoder().decode(bill);
  assert.ok(text.includes('Test Cafe') && text.includes('BILL'));
  assert.ok(text.includes('Latte') && text.includes('TOTAL'));
  assert.ok(text.includes('UPI'));
});
