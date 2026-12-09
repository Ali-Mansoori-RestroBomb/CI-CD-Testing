// Realtime must obey the same rules as HTTP (#28).
//
// The staff room carries order:new, order:updated, waitlist:* and print:job.
// Any authenticated staff token used to join it, so a member restricted to Menu
// still received every order over the websocket — the HTTP layer was governed
// and the realtime layer was not.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { socketCanReceiveOrders } from './order.socket.js';

describe('socketCanReceiveOrders', () => {
  test('an unrestricted member still receives everything', () => {
    // Nothing changes for the overwhelming majority of staff.
    assert.equal(socketCanReceiveOrders({ role: 'manager' }), true);
    assert.equal(socketCanReceiveOrders({ role: 'kitchen', modulePerms: [] }), true);
  });

  test('a member with Orders access receives them', () => {
    assert.equal(socketCanReceiveOrders({ role: 'supervisor', modulePerms: ['orders'] }), true);
    assert.equal(socketCanReceiveOrders({ role: 'supervisor', modulePerms: ['orders:view'] }), true);
  });

  test('a member WITHOUT Orders access does not', () => {
    // The leak this closes.
    assert.equal(socketCanReceiveOrders({ role: 'supervisor', modulePerms: ['menu'] }), false);
    assert.equal(socketCanReceiveOrders({ role: 'supervisor', modulePerms: ['inventory', 'reports'] }), false);
  });

  test('a from-scratch role is judged by its allow-list', () => {
    assert.equal(socketCanReceiveOrders({ role: 'custom', modulePerms: ['orders'] }), true);
    assert.equal(socketCanReceiveOrders({ role: 'custom', modulePerms: ['menu'] }), false);
  });

  test('a from-scratch role with NO ticks receives nothing', () => {
    // Empty means "nothing" for this role, never "everything".
    assert.equal(socketCanReceiveOrders({ role: 'custom', modulePerms: [] }), false);
    assert.equal(socketCanReceiveOrders({ role: 'custom' }), false);
  });

  test('tolerates a malformed payload rather than throwing mid-handshake', () => {
    assert.equal(typeof socketCanReceiveOrders(undefined), 'boolean');
    assert.equal(typeof socketCanReceiveOrders({}), 'boolean');
  });
});
