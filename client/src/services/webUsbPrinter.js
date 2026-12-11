/**
 * WebUSB ESC/POS thermal printing (Chrome / Edge; secure context HTTPS or localhost).
 * Uses bulk OUT transfers — no GATT chunking. macOS may block access if CUPS owns the device.
 */

const CHUNK_BYTES = 16 * 1024;

/** Vendor IDs common on STM / Epson / Star / POS-class adapters; plus USB printer class. */
const DEVICE_FILTERS = [
  { vendorId: 0x0483 },
  { vendorId: 0x0416 },
  { vendorId: 0x04b8 },
  { vendorId: 0x0519 },
  { vendorId: 0x0dd4 },
  { vendorId: 0x20d1 },
  { classCode: 7 },
];

export function isWebUsbSupported() {
  return typeof navigator !== 'undefined' && !!navigator.usb && typeof navigator.usb.requestDevice === 'function';
}

/**
 * @returns {{ deviceName: string, writeEscPos: (buf: ArrayBuffer | Uint8Array) => Promise<void>, disconnect: () => Promise<void> }}
 */
export async function connectWebUsbPrinter() {
  if (!isWebUsbSupported()) {
    throw new Error('WebUSB is not supported in this browser. Use Chrome or Edge over HTTPS (or localhost).');
  }
  const device = await navigator.usb.requestDevice({ filters: DEVICE_FILTERS });
  await device.open();

  const firstConfig = device.configurations?.[0];
  if (!firstConfig) {
    await device.close();
    throw new Error('This USB device has no configuration.');
  }
  await device.selectConfiguration(firstConfig.configurationValue);

  const config = device.configuration;
  let claimedInterfaceNumber = null;
  let outEndpoint = null;

  for (const iface of config.interfaces) {
    const alt = iface.alternates?.[0];
    if (!alt) continue;
    const ep = alt.endpoints?.find((e) => e.direction === 'out' && e.type === 'bulk');
    if (ep) {
      await device.claimInterface(iface.interfaceNumber);
      claimedInterfaceNumber = iface.interfaceNumber;
      outEndpoint = ep;
      break;
    }
  }

  if (claimedInterfaceNumber == null || !outEndpoint) {
    try {
      await device.close();
    } catch {
      /* ignore */
    }
    throw new Error(
      'No bulk OUT endpoint found. Try another cable/port or a printer that exposes a standard USB printer class interface.'
    );
  }

  const epNumber = outEndpoint.endpointNumber;

  return {
    deviceName: device.productName || 'USB printer',
    writeEscPos: async (bufferOrUint8) => {
      const u8 =
        bufferOrUint8 instanceof Uint8Array ? bufferOrUint8 : new Uint8Array(bufferOrUint8);
      for (let i = 0; i < u8.length; i += CHUNK_BYTES) {
        const slice = u8.subarray(i, Math.min(i + CHUNK_BYTES, u8.length));
        const r = await device.transferOut(epNumber, slice);
        if (r.status !== 'ok') {
          throw new Error(`USB transfer failed: ${r.status}`);
        }
      }
    },
    disconnect: async () => {
      try {
        await device.releaseInterface(claimedInterfaceNumber);
      } catch {
        /* ignore */
      }
      try {
        await device.close();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * One device picker per call: connect, send ESC/POS, disconnect.
 */
export async function printEscPosViaUsb(bufferOrUint8) {
  const conn = await connectWebUsbPrinter();
  try {
    await conn.writeEscPos(bufferOrUint8);
  } finally {
    await conn.disconnect();
  }
  return conn.deviceName;
}
