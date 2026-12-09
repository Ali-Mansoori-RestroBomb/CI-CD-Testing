import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { routeAndPrint } from '../src/printerRouter.js';

describe('printerRouter — routeAndPrint', () => {
  test('routes printerKey="bill" with transport=usb to windows queue driver', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'bill', escposBytes: Buffer.from('test') },
      {
        config: { printers: { bill: { transport: 'usb', name: 'POS-58' } } },
        drivers: {
          windowsQueue: async (name, bytes) => { called = { driver: 'windowsQueue', name, bytes }; },
        },
      }
    );
    assert.equal(called.driver, 'windowsQueue');
    assert.equal(called.name, 'POS-58');
    assert.deepEqual([...called.bytes], [...Buffer.from('test')]);
  });

  test('routes transport=bluetooth to BT driver', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'kot', escposBytes: Buffer.from('kot bytes') },
      {
        config: { printers: { kot: { transport: 'bluetooth', deviceId: 'bt-xyz' } } },
        drivers: {
          bluetooth: async (deviceId, bytes) => { called = { driver: 'bluetooth', deviceId, bytes }; },
        },
      }
    );
    assert.equal(called.driver, 'bluetooth');
    assert.equal(called.deviceId, 'bt-xyz');
  });

  test('routes transport=lan to LAN driver', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'tandoor', escposBytes: Buffer.from('lan') },
      {
        config: { printers: { tandoor: { transport: 'lan', ip: '192.168.1.10', port: 9100 } } },
        drivers: {
          lan: async (ip, port, bytes) => { called = { driver: 'lan', ip, port, bytes }; },
        },
      }
    );
    assert.equal(called.driver, 'lan');
    assert.equal(called.ip, '192.168.1.10');
    assert.equal(called.port, 9100);
  });

  test('throws when transport is unknown', async () => {
    await assert.rejects(
      () => routeAndPrint(
        { printerKey: 'bill', escposBytes: Buffer.from('x') },
        { config: { printers: { bill: { transport: 'parallel', port: 'LPT1' } } }, drivers: {} }
      ),
      /Unknown transport: parallel/
    );
  });
});

/**
 * An unconfigured key used to throw, which the agent turned into a fail-ack — so a
 * station the owner mapped in the dashboard but never set up on this PC meant the
 * food simply never reached the kitchen, with nothing on the floor to say so.
 *
 * The server already takes the opposite line: `splitKotByPrinter` sends an item
 * whose station has no printer to the default ticket rather than dropping it. The
 * agent now matches that — print it somewhere a human will read, and say so.
 */
describe('printerRouter — falls back rather than dropping a ticket', () => {
  const MAIN = { printers: {
    bill: { transport: 'usb', name: 'POS' },
    kot: { transport: 'lan', ip: '192.168.1.10' },
  } };

  test('an unconfigured kot-* station prints on the main kitchen printer', async () => {
    let called = null;
    const res = await routeAndPrint(
      { printerKey: 'kot-tandoor', escposBytes: Buffer.from('x'), type: 'kot' },
      { config: MAIN, drivers: { lan: async (ip, port, bytes) => { called = { ip, port, bytes }; } } }
    );
    assert.equal(called.ip, '192.168.1.10', 'the tandoor lines must still reach a kitchen printer');
    assert.equal(res.rerouted, true);
    assert.equal(res.requestedKey, 'kot-tandoor');
    assert.equal(res.printerKey, 'kot');
  });

  test('an unconfigured non-kitchen key falls back to the bill printer', async () => {
    let called = null;
    const res = await routeAndPrint(
      { printerKey: 'counter-2', escposBytes: Buffer.from('x'), type: 'receipt' },
      { config: MAIN, drivers: { windowsQueue: async (name) => { called = { name }; } } }
    );
    assert.equal(called.name, 'POS');
    assert.equal(res.rerouted, true);
    assert.equal(res.printerKey, 'bill');
  });

  test('a job type of kot falls back to the kitchen printer even on an odd key', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'tandoor', escposBytes: Buffer.from('x'), type: 'kot' },
      { config: MAIN, drivers: { lan: async (ip) => { called = { ip }; } } }
    );
    assert.equal(called.ip, '192.168.1.10', 'type=kot is enough — the key need not be kot-prefixed');
  });

  test('a configured key is never rerouted', async () => {
    let called = null;
    const res = await routeAndPrint(
      { printerKey: 'kot-tandoor', escposBytes: Buffer.from('x'), type: 'kot' },
      {
        config: { printers: { ...MAIN.printers, 'kot-tandoor': { transport: 'lan', ip: '192.168.1.51' } } },
        drivers: { lan: async (ip) => { called = { ip }; } },
      }
    );
    assert.equal(called.ip, '192.168.1.51');
    assert.equal(res.rerouted, false);
  });

  test('still throws when there is no fallback either', async () => {
    // Nothing was configured at all — a genuine failure the owner must see.
    await assert.rejects(
      () => routeAndPrint(
        { printerKey: 'kot-tandoor', escposBytes: Buffer.from('x'), type: 'kot' },
        { config: { printers: {} }, drivers: {} }
      ),
      /No printer assigned for key "kot-tandoor"/
    );
  });

  test('does not loop when the default key is itself unconfigured', async () => {
    await assert.rejects(
      () => routeAndPrint(
        { printerKey: 'kot', escposBytes: Buffer.from('x'), type: 'kot' },
        { config: { printers: { bill: { transport: 'usb', name: 'POS' } } }, drivers: {} }
      ),
      /No printer assigned for key "kot"/
    );
  });
});
