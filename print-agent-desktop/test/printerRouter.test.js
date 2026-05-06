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

  test('throws when printerKey is not in config', async () => {
    await assert.rejects(
      () => routeAndPrint(
        { printerKey: 'unknown', escposBytes: Buffer.from('x') },
        { config: { printers: { bill: { transport: 'usb', name: 'POS' } } }, drivers: {} }
      ),
      /No printer assigned for key "unknown"/
    );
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
