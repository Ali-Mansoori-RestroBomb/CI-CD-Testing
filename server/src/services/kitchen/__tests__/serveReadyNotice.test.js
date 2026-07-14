import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { serveReadyNotice } from '../serveReadyNotice.js';

describe('serveReadyNotice (Hinglish floor ping)', () => {
  it('table order', () => {
    assert.deepEqual(serveReadyNotice({ orderType: 'dine_in', tableNumber: 4 }), {
      title: 'Order ready to serve',
      body: 'Table 4 ka order ready hai — serve karo',
    });
  });
  it('room service order', () => {
    assert.equal(
      serveReadyNotice({ orderType: 'dine_in', tableType: 'room', tableNumber: 2 }).body,
      'Room 2 ka order ready hai — serve karo'
    );
  });
  it('falls back to the order number when no table', () => {
    assert.equal(
      serveReadyNotice({ orderType: 'dine_in', orderNumber: 'ORD-9' }).body,
      'Order ORD-9 ka order ready hai — serve karo'
    );
  });
});
