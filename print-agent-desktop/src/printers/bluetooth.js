/**
 * Bluetooth Low Energy printer driver for Windows. Uses @abandonware/noble.
 * BLE thermal printers expose a writable GATT characteristic on a small set of
 * known service UUIDs. We scan, identify peripherals matching those UUIDs (or
 * with a printer-ish device name), connect, find the writable characteristic,
 * and write ESC/POS bytes in 180-byte chunks.
 */

import { createRequire } from 'module';

let _noble = null;
function getNoble() {
  if (_noble) return _noble;
  const require = createRequire(import.meta.url);
  _noble = require('@abandonware/noble');
  return _noble;
}

export const KNOWN_PRINTER_SERVICE_UUIDS = [
  '49535343fe7d4ae58fa99fafd205e455',
  '6e400001b5a3f393e0a9e50e24dcca9e',
  '0000ffe000001000800000805f9b34fb',
  '000018f000001000800000805f9b34fb',
];

const CHUNK_SIZE = 180;

/**
 * Scan for BLE peripherals advertising printer-like services (or with printer-ish names).
 * @param {{ scanSeconds?: number, nobleOverride?: object }} opts
 * @returns {Promise<Array<{ id, name, address, rssi }>>}
 */
export async function discoverBluetoothPrinters({ scanSeconds = 8, nobleOverride } = {}) {
  const noble = nobleOverride || getNoble();
  const found = new Map();
  return new Promise((resolve, reject) => {
    const onDiscover = (peripheral) => {
      const advertisedSvcs = (peripheral.advertisement.serviceUuids || []).map((u) => u.toLowerCase().replace(/-/g, ''));
      const hasPrinterSvc = advertisedSvcs.some((s) => KNOWN_PRINTER_SERVICE_UUIDS.includes(s));
      const name = peripheral.advertisement.localName || '';
      const looksLikePrinter = /printer|pos|munbyn|epson|star|thermal/i.test(name);
      if (!hasPrinterSvc && !looksLikePrinter) return;
      found.set(peripheral.id, {
        id: peripheral.id,
        name: name || 'Unnamed printer',
        address: peripheral.address || peripheral.id,
        rssi: peripheral.rssi,
      });
    };

    const cleanup = () => {
      noble.removeListener('discover', onDiscover);
      try { noble.stopScanning(); } catch {}
    };

    noble.on('discover', onDiscover);

    const start = () => {
      try {
        noble.startScanning([], false, (err) => {
          if (err) { cleanup(); reject(err); }
        });
      } catch (err) { cleanup(); reject(err); }
    };

    if (noble.state === 'poweredOn') start();
    else noble.once('stateChange', (state) => {
      if (state === 'poweredOn') start();
      else { cleanup(); reject(new Error(`BLE not available (state: ${state})`)); }
    });

    setTimeout(() => {
      cleanup();
      resolve(Array.from(found.values()));
    }, scanSeconds * 1000);
  });
}

const KEEP_ALIVE_MS = 5 * 60 * 1000;
const _connectionCache = new Map(); // deviceId → { peripheral, writable, idleTimer }

function closeConnection(deviceId) {
  const entry = _connectionCache.get(deviceId);
  if (!entry) return;
  clearTimeout(entry.idleTimer);
  try { entry.peripheral.disconnect(); } catch {}
  _connectionCache.delete(deviceId);
}

function scheduleIdleClose(deviceId) {
  const entry = _connectionCache.get(deviceId);
  if (!entry) return;
  clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => closeConnection(deviceId), KEEP_ALIVE_MS);
}

export function closeAllBluetoothConnections() {
  for (const id of [..._connectionCache.keys()]) closeConnection(id);
}

/**
 * Connect to a BLE printer by id, write ESC/POS bytes, and keep the connection
 * alive for 5 minutes of idle before disconnecting. On cache miss (e.g. fresh
 * process after restart), runs a targeted 8-second BLE re-scan to rediscover
 * the peripheral before connecting.
 * @param {string} deviceId — peripheral id from discoverBluetoothPrinters
 * @param {Buffer | Uint8Array} escposBytes
 * @param {{ nobleOverride?: object }} opts — optional noble instance override (used in tests)
 */
export async function printToBluetooth(deviceId, escposBytes, { nobleOverride } = {}) {
  const noble = nobleOverride || getNoble();
  let cached = _connectionCache.get(deviceId);

  if (!cached) {
    let peripheral = noble._peripherals?.[deviceId];
    if (!peripheral) {
      console.log(`[bluetooth] peripheral ${deviceId} not in cache, scanning…`);
      peripheral = await rediscoverPeripheral(noble, deviceId, 8);
      if (!peripheral) throw new Error(`BLE peripheral ${deviceId} not found after rescan`);
    }

    await new Promise((resolve, reject) => {
      peripheral.connect((err) => err ? reject(err) : resolve());
    });

    const { characteristics } = await new Promise((resolve, reject) => {
      peripheral.discoverAllServicesAndCharacteristics((err, services, chars) => {
        if (err) return reject(err);
        resolve({ services, characteristics: chars });
      });
    });

    const writable = characteristics.find((c) =>
      c.properties.includes('write') || c.properties.includes('writeWithoutResponse'));
    if (!writable) {
      try { peripheral.disconnect(); } catch {}
      throw new Error('No writable BLE characteristic found on peripheral');
    }

    cached = { peripheral, writable, idleTimer: null };
    _connectionCache.set(deviceId, cached);
  }

  try {
    const u8 = escposBytes instanceof Uint8Array ? escposBytes : new Uint8Array(escposBytes);
    for (let i = 0; i < u8.length; i += CHUNK_SIZE) {
      const slice = Buffer.from(u8.subarray(i, Math.min(i + CHUNK_SIZE, u8.length)));
      await new Promise((resolve, reject) => {
        const useResponse = cached.writable.properties.includes('write');
        cached.writable.write(slice, !useResponse, (err) => err ? reject(err) : resolve());
      });
    }
    scheduleIdleClose(deviceId);
  } catch (err) {
    closeConnection(deviceId);
    throw err;
  }
}

/**
 * Run a targeted BLE scan until the peripheral with the given deviceId is
 * discovered, or the scanSeconds timeout elapses.
 * @param {object} noble
 * @param {string} deviceId
 * @param {number} scanSeconds
 * @returns {Promise<object|null>} peripheral, or null on timeout
 */
async function rediscoverPeripheral(noble, deviceId, scanSeconds) {
  return new Promise((resolve, reject) => {
    let found = null;
    let timer = null;
    const onDiscover = (peripheral) => {
      if (peripheral.id === deviceId) {
        found = peripheral;
        cleanup();
        resolve(found);
      }
    };
    const cleanup = () => {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      noble.removeListener('discover', onDiscover);
      try { noble.stopScanning(); } catch {}
    };
    noble.on('discover', onDiscover);

    const start = () => {
      try {
        noble.startScanning([], false, (err) => {
          if (err) { cleanup(); reject(err); }
        });
      } catch (err) { cleanup(); reject(err); }
    };

    if (noble.state === 'poweredOn') start();
    else noble.once('stateChange', (state) => {
      if (state === 'poweredOn') start();
      else { cleanup(); reject(new Error(`BLE not available (state: ${state})`)); }
    });

    timer = setTimeout(() => {
      if (!found) {
        cleanup();
        resolve(null);
      }
    }, scanSeconds * 1000);
  });
}
