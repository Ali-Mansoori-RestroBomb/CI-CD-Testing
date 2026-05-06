import { readConfig } from './config.js';
import { printToWindowsQueue } from './printers/windowsQueue.js';
import { printToLan } from './printers/lan.js';
import { printToBluetooth } from './printers/bluetooth.js';

/**
 * Dispatch a print job to the right transport driver based on the agent's local config.
 *
 * @param {{ printerKey: string, escposBytes: Buffer | Uint8Array }} job
 * @param {{ config?: object, drivers?: object }} [overrides] — for tests
 */
export async function routeAndPrint({ printerKey, escposBytes }, overrides = {}) {
  const config = overrides.config ?? readConfig();
  const target = config.printers?.[printerKey];
  if (!target) throw new Error(`No printer assigned for key "${printerKey}"`);

  const drivers = {
    windowsQueue: printToWindowsQueue,
    bluetooth: printToBluetooth,
    lan: printToLan,
    ...overrides.drivers,
  };

  switch (target.transport) {
    case 'usb':
    case 'windows':
      return drivers.windowsQueue(target.name, escposBytes);
    case 'bluetooth':
      return drivers.bluetooth(target.deviceId, escposBytes);
    case 'lan':
      return drivers.lan(target.ip, target.port || 9100, escposBytes);
    default:
      throw new Error(`Unknown transport: ${target.transport}`);
  }
}
