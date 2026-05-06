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
