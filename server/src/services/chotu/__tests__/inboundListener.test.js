/**
 * B5.1 (#210) — the socket-to-Chotu subscription.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { startChotuInbound } from '../inboundListener.js';

const msg = (over = {}) => ({ id: 'A', phone: '919876543210', text: '4', ...over });

describe('startChotuInbound', () => {
  test('passes a platform message to the handler', async () => {
    const bus = new EventEmitter();
    const seen = [];
    startChotuInbound({ bus, handle: async (m) => { seen.push(m); } });
    bus.emit('inbound', { instanceKey: 'platform', message: msg() });
    await new Promise(setImmediate);
    assert.deepEqual(seen, [{ id: 'A', phone: '919876543210', text: '4' }]);
  });

  test("ignores a restaurant's own number — those replies are customers, not staff", async () => {
    const bus = new EventEmitter();
    const seen = [];
    startChotuInbound({ bus, handle: async (m) => { seen.push(m); } });
    bus.emit('inbound', { instanceKey: 'restaurant_abc', message: msg() });
    await new Promise(setImmediate);
    assert.deepEqual(seen, []);
  });

  test('a failing handler is logged, never thrown at the socket', async () => {
    const bus = new EventEmitter();
    const errors = [];
    startChotuInbound({
      bus, handle: async () => { throw new Error('mongo down'); }, log: (...a) => errors.push(a.join(' ')),
    });
    bus.emit('inbound', { instanceKey: 'platform', message: msg() });
    await new Promise(setImmediate);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /mongo down/);
  });

  test('unsubscribing stops it', async () => {
    const bus = new EventEmitter();
    const seen = [];
    const off = startChotuInbound({ bus, handle: async (m) => { seen.push(m); } });
    off();
    bus.emit('inbound', { instanceKey: 'platform', message: msg() });
    await new Promise(setImmediate);
    assert.deepEqual(seen, []);
    assert.equal(bus.listenerCount('inbound'), 0);
  });
});
