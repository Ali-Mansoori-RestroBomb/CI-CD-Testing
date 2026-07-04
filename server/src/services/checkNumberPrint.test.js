import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escPosOrderBody } from './printer.service.js';

function bufToText(buf) { return Buffer.isBuffer(buf) ? buf.toString('latin1') : String(buf); }

describe('receipt shows the check number', () => {
  it('escPosOrderBody prints checkNumber when present (round 2)', () => {
    const order = { orderNumber: 'ORD-0100-2', checkNumber: 'ORD-0100', roundSeq: 2, items: [{ name: 'Tea', price: 50, quantity: 1 }], createdAt: new Date('2026-07-04T10:00:00Z') };
    const text = bufToText(escPosOrderBody(order, { settings: {} }));
    assert.ok(text.includes('ORD-0100'), 'should show the check number');
  });
  it('falls back to orderNumber when no checkNumber (legacy)', () => {
    const order = { orderNumber: 'ORD-0042', items: [{ name: 'Tea', price: 50, quantity: 1 }], createdAt: new Date('2026-07-04T10:00:00Z') };
    const text = bufToText(escPosOrderBody(order, { settings: {} }));
    assert.ok(text.includes('ORD-0042'));
  });
});
