/**
 * The KOT snapshot must keep variantKey through Mongoose casting.
 *
 * kotPrints[].itemSnapshot is a STRICT subdocument schema. A field missing from
 * it is dropped on save without an error — and a reprint replays the stored
 * snapshot rather than order.items, so the zone label came back on every
 * reprint while fresh tickets looked fixed.
 *
 * Casting only; no database needed.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import Order from '../models/Order.js';
import { buildEscPosKOT } from './kot.service.js';

const render = (buf) => new TextDecoder('latin1').decode(buf);

describe('kotPrints.itemSnapshot keeps the variant key', () => {
  test('variantKey survives schema casting', () => {
    const doc = new Order({
      restaurantId: '6ad1b330b8b52920149509a8',
      orderNumber: 'ORD-0081',
      items: [],
      kotPrints: [{
        sequence: 1,
        isReprint: false,
        triggeredBy: 'auto-punch',
        itemSnapshot: [{ name: 'Water', quantity: 1, variantKey: 'ac', variantLabel: 'AC' }],
      }],
    });
    const snap = doc.kotPrints[0].itemSnapshot[0];
    assert.equal(snap.variantLabel, 'AC');
    assert.equal(snap.variantKey, 'ac', 'variantKey must not be stripped by the strict subdoc schema');
  });

  test('a reprint built from that stored snapshot prints no zone label', () => {
    const doc = new Order({
      restaurantId: '6ad1b330b8b52920149509a8',
      orderNumber: 'ORD-0081',
      items: [],
      kotPrints: [{
        sequence: 1, isReprint: false, triggeredBy: 'auto-punch',
        itemSnapshot: [{ name: 'Water', quantity: 1, variantKey: 'ac', variantLabel: 'AC' }],
      }],
    });
    const stored = doc.kotPrints[0].itemSnapshot.map((s) => s.toObject());
    const out = render(buildEscPosKOT(
      { orderNumber: 'ORD-0081', items: [], createdAt: new Date(), tableNumber: 7, orderType: 'dine_in' },
      { name: 'La Tinns', settings: { timezone: 'Asia/Kolkata' } },
      { sequence: 2, isReprint: true, items: stored }
    ));
    assert.match(out, /Water/);
    assert.doesNotMatch(out, /\bAC\b/);
  });

  test('a real size still survives and still prints on a reprint', () => {
    const doc = new Order({
      restaurantId: '6ad1b330b8b52920149509a8',
      orderNumber: 'ORD-0082',
      items: [],
      kotPrints: [{
        sequence: 1, isReprint: false, triggeredBy: 'auto-punch',
        itemSnapshot: [{ name: 'Pizza', quantity: 1, variantKey: 'half', variantLabel: 'Half' }],
      }],
    });
    const stored = doc.kotPrints[0].itemSnapshot.map((s) => s.toObject());
    const out = render(buildEscPosKOT(
      { orderNumber: 'ORD-0082', items: [], createdAt: new Date(), tableNumber: 7, orderType: 'dine_in' },
      { name: 'La Tinns', settings: { timezone: 'Asia/Kolkata' } },
      { sequence: 2, isReprint: true, items: stored }
    ));
    assert.match(out, /Half/);
  });
});
