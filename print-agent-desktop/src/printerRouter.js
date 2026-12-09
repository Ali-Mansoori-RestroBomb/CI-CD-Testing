import { readConfig } from './config.js';
import { printToWindowsQueue } from './printers/windowsQueue.js';
import { printToLan } from './printers/lan.js';
import { printToBluetooth } from './printers/bluetooth.js';

/**
 * Where a job goes when its own key was never set up on this machine.
 *
 * A kitchen ticket belongs on a kitchen printer and a receipt on the counter, so
 * the two defaults are not interchangeable. Anything KOT-ish — by declared job
 * type or by the `kot-` prefix the dashboard derives station keys with — heads
 * for the main kitchen printer; everything else to the bill printer.
 */
function fallbackKeyFor(printerKey, type) {
  if (type === 'kot' || String(printerKey || '').startsWith('kot')) return 'kot';
  return 'bill';
}

/**
 * Dispatch a print job to the right transport driver based on the agent's local config.
 *
 * A key with no local printer is NOT an error while another printer could still
 * carry the ticket: the owner maps stations in the dashboard, but the physical
 * assignment lives in this machine's config, and the two drift the moment a
 * station is added. Throwing there made the agent fail-ack, which quietly dropped
 * the food — so an unconfigured key reroutes to the default printer and reports
 * it. Only a missing default is a real failure.
 *
 * @param {{ printerKey: string, escposBytes: Buffer | Uint8Array, type?: string }} job
 * @param {{ config?: object, drivers?: object }} [overrides] — for tests
 * @returns {Promise<{ printerKey: string, requestedKey: string, rerouted: boolean }>}
 */
export async function routeAndPrint({ printerKey, escposBytes, type }, overrides = {}) {
  const config = overrides.config ?? readConfig();
  const printers = config.printers || {};

  const requestedKey = printerKey;
  let key = printerKey;
  let target = printers[key];
  if (!target) {
    const fallback = fallbackKeyFor(printerKey, type);
    // Guard the self-reference: 'kot' falling back to 'kot' would just re-report
    // the same missing key, so only take the branch when it is a different one.
    if (fallback !== key && printers[fallback]) {
      key = fallback;
      target = printers[key];
    }
  }
  if (!target) throw new Error(`No printer assigned for key "${requestedKey}"`);

  const drivers = {
    windowsQueue: printToWindowsQueue,
    bluetooth: printToBluetooth,
    lan: printToLan,
    ...overrides.drivers,
  };

  switch (target.transport) {
    case 'usb':
    case 'windows':
      await drivers.windowsQueue(target.name, escposBytes);
      break;
    case 'bluetooth':
      await drivers.bluetooth(target.deviceId, escposBytes);
      break;
    case 'lan':
      await drivers.lan(target.ip, target.port || 9100, escposBytes);
      break;
    default:
      throw new Error(`Unknown transport: ${target.transport}`);
  }

  return { printerKey: key, requestedKey, rerouted: key !== requestedKey };
}
