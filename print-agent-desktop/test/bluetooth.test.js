import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as bt from '../src/printers/bluetooth.js';

console.log(1);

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
  test('discoverBluetoothPrinters returns a promise and stops scanning', async () => {
    const listeners = new Map();
    let stopped = false;
    const fakeNoble = {
      state: 'poweredOn',
      on(event, fn) { listeners.set(event, fn); },
      removeListener(event, fn) {
        if (listeners.get(event) === fn) listeners.delete(event);
      },
      startScanning(_uuids, _allowDuplicates, callback) { callback?.(null); },
      stopScanning() { stopped = true; },
    };

    const p = bt.discoverBluetoothPrinters({ scanSeconds: 0, nobleOverride: fakeNoble });
    assert.ok(p && typeof p.then === 'function');
    assert.deepEqual(await p, []);
    assert.equal(stopped, true);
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

  const { printToBluetooth, closeAllBluetoothConnections } = await import(`../src/printers/bluetooth.js?bust=${Date.now()}`);
  try {
    await printToBluetooth('target-id', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });
  } finally {
    closeAllBluetoothConnections();
  }
});

test('printToBluetooth keeps connection alive and reuses on next print within 5 min', async () => {
  let connectCount = 0;
  let disconnectCount = 0;
  const peripheral = {
    id: 'reuse-target',
    advertisement: { localName: 'POS-58' },
    connect(cb) { connectCount++; setImmediate(() => cb?.(null)); },
    disconnect() { disconnectCount++; },
    discoverAllServicesAndCharacteristics(cb) {
      const writable = {
        properties: ['write'],
        write(_d, _no, cb2) { setImmediate(() => cb2?.(null)); },
      };
      setImmediate(() => cb?.(null, [], [writable]));
    },
  };
  const fakeNoble = {
    _peripherals: { 'reuse-target': peripheral },
    state: 'poweredOn',
  };

  // Bust ESM cache so the per-process Map<deviceId,connection> is fresh.
  const { printToBluetooth, closeAllBluetoothConnections } = await import(`../src/printers/bluetooth.js?bust=${Date.now()}`);
  await printToBluetooth('reuse-target', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });
  await printToBluetooth('reuse-target', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });

  assert.equal(connectCount, 1, 'expected single connect (keep-alive reuse)');
  assert.equal(disconnectCount, 0, 'expected no disconnect during keep-alive window');

  // Cleanup for next test
  closeAllBluetoothConnections();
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
