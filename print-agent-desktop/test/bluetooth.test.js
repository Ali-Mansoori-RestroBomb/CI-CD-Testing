import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as bt from '../src/printers/bluetooth.js';

describe('bluetooth driver — API surface', () => {
  test('exports discoverBluetoothPrinters function', () => {
    assert.equal(typeof bt.discoverBluetoothPrinters, 'function');
  });
  test('exports printToBluetooth function', () => {
    assert.equal(typeof bt.printToBluetooth, 'function');
  });
  test('exports KNOWN_PRINTER_SERVICE_UUIDS array', () => {
    assert.ok(Array.isArray(bt.KNOWN_PRINTER_SERVICE_UUIDS));
    assert.ok(bt.KNOWN_PRINTER_SERVICE_UUIDS.length > 0);
  });
  test('discoverBluetoothPrinters returns a promise', () => {
    const p = bt.discoverBluetoothPrinters({ scanSeconds: 0 });
    assert.ok(p && typeof p.then === 'function');
  });
});

test('printToBluetooth re-discovers by deviceId when noble cache is empty', async () => {
  const fakeNoble = {
    state: 'poweredOn',
    _peripherals: {},  // empty cache — simulates fresh process
    listeners: {},
    on(event, fn) { (this.listeners[event] ||= []).push(fn); },
    once(event, fn) { (this.listeners[event] ||= []).push(fn); },
    removeListener(event, fn) {
      this.listeners[event] = (this.listeners[event] || []).filter((f) => f !== fn);
    },
    startScanning(_uuids, _allow, cb) {
      setImmediate(() => {
        const peripheral = makeMockPeripheral('target-id');
        (this.listeners.discover || []).forEach((fn) => fn(peripheral));
      });
      cb?.(null);
    },
    stopScanning() {},
  };

  const { printToBluetooth } = await import(`../src/printers/bluetooth.js?bust=${Date.now()}`);
  await printToBluetooth('target-id', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });
  // No throw — rediscovery succeeded.
});

function makeMockPeripheral(id) {
  return {
    id,
    address: 'aa:bb:cc',
    advertisement: { localName: 'POS-58' },
    connect(cb) { setImmediate(() => cb?.(null)); },
    disconnect() {},
    discoverAllServicesAndCharacteristics(cb) {
      const writable = {
        properties: ['write'],
        write(_data, _no, cb2) { setImmediate(() => cb2?.(null)); },
      };
      setImmediate(() => cb?.(null, [], [writable]));
    },
  };
}
