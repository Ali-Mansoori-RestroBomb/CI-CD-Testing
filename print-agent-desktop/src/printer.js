/**
 * Backwards-compatible thin wrapper. Real logic now lives in printerRouter.js
 * and the per-transport drivers under printers/.
 */

export { routeAndPrint } from './printerRouter.js';
export { detectWindowsPrinters } from './printers/windowsQueue.js';
export { scanLanPrinters } from './printers/lan.js';
export { discoverBluetoothPrinters } from './printers/bluetooth.js';

/**
 * Legacy single-printer entry point — delegates to routeAndPrint with
 * printerKey="bill" if no key supplied.
 * @deprecated use routeAndPrint directly
 */
export async function printBuffer(buffer, label) {
  const { routeAndPrint } = await import('./printerRouter.js');
  return routeAndPrint({ printerKey: 'bill', escposBytes: buffer });
}

/** Test print — sends a simple ESC/POS string to a configured printer. */
export async function testPrint(printerKey = 'bill') {
  const { routeAndPrint } = await import('./printerRouter.js');
  const ESC = 0x1b;
  const GS = 0x1d;
  const lines = [
    Buffer.from([ESC, 0x40]),
    Buffer.from([ESC, 0x61, 0x01]),
    Buffer.from([ESC, 0x45, 0x01]),
    Buffer.from('RestroBomb Print Agent\n'),
    Buffer.from([ESC, 0x45, 0x00]),
    Buffer.from('--------------------------------\n'),
    Buffer.from(`Test print for ${printerKey}\n`),
    Buffer.from(new Date().toLocaleString('en-IN') + '\n'),
    Buffer.from('--------------------------------\n'),
    Buffer.from('\n\n\n'),
    Buffer.from([GS, 0x56, 0x00]),
  ];
  return routeAndPrint({ printerKey, escposBytes: Buffer.concat(lines) });
}
