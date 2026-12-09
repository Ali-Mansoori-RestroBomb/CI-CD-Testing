/**
 * Web Bluetooth ESC/POS printing (Chrome/Edge desktop/Android; not Safari/Firefox).
 * Many cheap BLE thermal printers expose a writable GATT characteristic (Nordic UART–style,
 * HM-10 clones, etc.). User picks a device; we scan services for the first writable char.
 */

/** Common BLE service UUIDs used by serial-port style thermal printers (not exhaustive). */
const OPTIONAL_SERVICES = [
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Nordic UART–like (many ESP32 bridges)
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART (official)
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 / similar
  '000018f0-0000-1000-8000-00805f9b34fb', // some POS peripherals
];

export function isBluetoothSupported() {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.bluetooth &&
    typeof navigator.bluetooth.requestDevice === 'function'
  );
}

async function writeAllChunks(writeFn, u8) {
  const max = 180;
  for (let i = 0; i < u8.length; i += max) {
    const slice = u8.slice(i, Math.min(i + max, u8.length));
    await writeFn(slice);
  }
}

/**
 * Prompts for a BLE device and finds a writable characteristic.
 * @returns {{ writeEscPos: (buf: ArrayBuffer | Uint8Array) => Promise<void>, disconnect: () => void, deviceName: string }}
 */
export async function connectBluetoothPrinter() {
  if (!isBluetoothSupported()) {
    throw new Error('Web Bluetooth is not supported in this browser. Use Chrome or Edge.');
  }
  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: OPTIONAL_SERVICES,
  });
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  let chosen = null;
  for (const service of services) {
    let characteristics;
    try {
      characteristics = await service.getCharacteristics();
    } catch {
      continue;
    }
    for (const ch of characteristics) {
      if (ch.properties.write || ch.properties.writeWithoutResponse) {
        chosen = ch;
        break;
      }
    }
    if (chosen) break;
  }
  if (!chosen) {
    try {
      await server.disconnect();
    } catch {
      /* ignore */
    }
    throw new Error(
      'No writable Bluetooth characteristic found. Try another printer or use LAN printing.'
    );
  }

  const writeFn = async (slice) => {
    if (chosen.properties.writeWithoutResponse) {
      await chosen.writeValueWithoutResponse(slice);
    } else {
      await chosen.writeValue(slice);
    }
  };

  return {
    deviceName: device.name || 'Printer',
    writeEscPos: async (bufferOrUint8) => {
      const u8 = bufferOrUint8 instanceof Uint8Array ? bufferOrUint8 : new Uint8Array(bufferOrUint8);
      await writeAllChunks(writeFn, u8);
    },
    disconnect: () => {
      try {
        device.gatt?.disconnect();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * Connect, send full ESC/POS buffer, disconnect. One device picker per call.
 */
export async function printEscPosViaBluetooth(bufferOrUint8) {
  const conn = await connectBluetoothPrinter();
  try {
    await conn.writeEscPos(bufferOrUint8);
  } finally {
    conn.disconnect();
  }
  return conn.deviceName;
}
