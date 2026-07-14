import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCallout } from '../callout.js';

describe('buildCallout (Hinglish next-item callout)', () => {
  it('one item to a table', () => {
    const order = { tableNumber: 4, items: [{ name: 'Americano', quantity: 1 }] };
    assert.equal(buildCallout(order), 'Next — 1 Americano banao, table 4');
  });
  it('joins multiple items with aur', () => {
    const order = { tableNumber: 4, items: [{ name: 'Americano', quantity: 1 }, { name: 'Cappuccino', quantity: 2 }] };
    assert.equal(buildCallout(order), 'Next — 1 Americano aur 2 Cappuccino banao, table 4');
  });
  it('uses commas then aur for 3+ items', () => {
    const order = { tableNumber: 4, items: [{ name: 'A', quantity: 1 }, { name: 'B', quantity: 1 }, { name: 'C', quantity: 1 }] };
    assert.equal(buildCallout(order), 'Next — 1 A, 1 B aur 1 C banao, table 4');
  });
  it('routes to a token when no table', () => {
    const order = { tokenNumber: 12, items: [{ name: 'Latte', quantity: 1 }] };
    assert.equal(buildCallout(order), 'Next — 1 Latte banao, token 12');
  });
  it('handles an order with no items', () => {
    assert.equal(buildCallout({ tableNumber: 7, items: [] }), 'Next — table 7');
  });
});
