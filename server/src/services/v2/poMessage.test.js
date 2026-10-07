import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { poMessageText, waLink, mailtoLink } from './poMessage.js';

describe('poMessageText', () => {
  it('(a) prints packs when the ingredient has a pack size, stock units otherwise', () => {
    const text = poMessageText({
      restaurantName: 'Sip & Kush', poNumber: 'PO-0007', notes: 'Before 10 am please',
      lines: [
        { name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 50 },
        { name: 'Milk', unit: 'litre', purchaseUnit: null, packSize: null, orderedQty: 12.5 },
      ],
    });
    assert.equal(text, [
      'Order PO-0007 from Sip & Kush',
      '',
      '• Rice — 2 bag (50 kg)',
      '• Milk — 12.5 litre',
      '',
      'Note: Before 10 am please',
      '',
      'Please reply to confirm and share the delivery date.',
    ].join('\n'));
  });

  it('(b) a quantity that is not a whole number of packs falls back to stock units', () => {
    const text = poMessageText({ restaurantName: 'R', poNumber: 'PO-1', lines: [{ name: 'Oil', unit: 'litre', purchaseUnit: 'tin', packSize: 15, orderedQty: 20 }] });
    assert.match(text, /• Oil — 20 litre/);
  });
});

describe('links', () => {
  it('(a) wa.me normalises Indian numbers and encodes the text', () => {
    assert.equal(waLink('098765 43210', 'a b'), 'https://wa.me/919876543210?text=a%20b');
    assert.equal(waLink('+44 20 7946 0958', 'x'), 'https://wa.me/442079460958?text=x');
    assert.equal(waLink('12345', 'x'), null);
    assert.equal(waLink(null, 'x'), null);
  });

  it('(b) mailto needs an address', () => {
    assert.equal(mailtoLink('', 's', 't'), null);
    assert.equal(mailtoLink('v@x.in', 'PO 1', 'a&b'), 'mailto:v@x.in?subject=PO%201&body=a%26b');
  });
});
