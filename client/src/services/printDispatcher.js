import axios from '../api/axiosInstance.js';
import { printEscPosViaBluetooth, isBluetoothSupported } from './bluetoothPrinter.js';
import { printOrderReceiptViaBrowser, printInvoiceViaBrowser } from './browserPrinter.js';
import { getAgentStatus } from '../api/printAgent.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { buildKotBytes } from './escpos/kot.js';
import { buildBillBytes, buildSessionBillBytes } from './escpos/bill.js';
import { printViaLocalAgent, toBase64 } from './localAgent.js';
import { isHubOrigin } from './hubOrigin.js';
import { withLogoPrint } from './logoPrint.js';
import { reportBillPrinted } from '../api/spotmap.js';

/**
 * Manual print dispatch.
 * @param {object} args
 *   - restaurant: lean restaurant with settings.printerType
 *   - order:      Mongoose order or plain (for receipts/KOT/bill)
 *   - bill:       full session-bill payload (for session invoice; OR pass `order`)
 *   - type:       'order' | 'bill' | 'kot' | 'invoice'
 *   - source:     'kot-reprint' | 'bill-print' | 'invoice-print' | 'receipt-print'
 * @returns { dispatchedVia: 'agent' | 'local-agent' | 'hub' | 'web-bluetooth' | 'browser-print', message: string }
 */
export async function dispatchPrint(args) {
  const result = await dispatchPrintInner(args);
  // Only the agent route reaches the server, so the "bill printed" bookkeeping is
  // reported here, once, for every route. Reached only when the print succeeded
  // (a throw above skips it). Fire-and-forget: a bill that reached the printer is
  // not undone by a bookkeeping miss, and nothing here may change the result.
  const { restaurant, order, bill, type } = args;
  if (type === 'invoice' || type === 'bill') {
    const tableId = bill?.tableId || order?.tableId;
    const restaurantId = restaurant?._id || restaurant?.id;
    if (tableId && restaurantId) {
      (async () => reportBillPrinted(restaurantId, tableId))().catch(() => {});
    }
  }
  return result;
}

async function dispatchPrintInner({ restaurant, order, bill, type, source }) {
  const printerType = restaurant?.settings?.printerType;
  const restaurantId = restaurant?._id || restaurant?.id;

  if (!printerType || printerType === 'none') {
    throw new Error('Printing is disabled. Enable a printer mode in Settings → Printer.');
  }

  // Agent mode: queue server-side. If no connected agent, fall through to browser.
  if (printerType === 'agent') {
    let agentConnected = false;
    try {
      const status = await getAgentStatus();
      agentConnected = !!status?.anyConnected;
    } catch {
      // status fetch failed — assume no agent and fall through to manual
    }
    if (agentConnected) {
      await postServerSidePrint({ restaurantId, order, bill, type });
      return { dispatchedVia: 'agent', message: 'Sent to printer' };
    }
    // On the hub, ANY device on the shop LAN can hand the counter PC bytes to
    // print, not just the machine the agent runs on. The 127.0.0.1 path below
    // only ever rescues that one machine — an HTTPS page cannot call a LAN
    // address as mixed content, so a tablet could never reach it directly. On
    // the hub the page IS this same origin, so this just works.
    if (isHubOrigin() && (await tryHubPrint({ order, bill, type, restaurant }))) {
      return { dispatchedVia: 'hub', message: 'Printed through the hub' };
    }
    // The cloud could not answer, or says no agent is connected. The agent may
    // still be running on this very machine, holding the same LAN printers —
    // ask it directly before giving up on the printers the outlet actually has.
    if (await tryLocalAgent({ order, bill, type, restaurant })) {
      return { dispatchedVia: 'local-agent', message: 'Printed from this counter' };
    }
    // No agent connected — graceful fallback. Prefer Web Bluetooth if supported.
    if (isBluetoothSupported()) {
      await runWebBluetoothPath({ restaurantId, order, bill, type, restaurant });
      return {
        dispatchedVia: 'web-bluetooth',
        message: 'Agent offline — printed via Web Bluetooth from this browser',
      };
    }
    // Last resort: system print dialog.
    await runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Agent offline — opened system print dialog' };
  }

  if (printerType === 'bluetooth') {
    if (!isBluetoothSupported()) {
      throw new Error('Web Bluetooth not supported in this browser. Use Chrome or Edge.');
    }
    await runWebBluetoothPath({ restaurantId, order, bill, type, restaurant });
    return { dispatchedVia: 'web-bluetooth', message: 'Printed via Web Bluetooth' };
  }

  if (printerType === 'browser_print') {
    await runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Opened system print dialog' };
  }

  throw new Error(`Unknown printerType "${printerType}"`);
}

/** ESC/POS built in the browser, for every path that cannot fetch bytes from the cloud. */
function buildOfflineBytes({ order, bill, type, restaurant }) {
  if (type === 'kot') return buildKotBytes(order, restaurant);
  if (type === 'invoice') return buildSessionBillBytes(bill, restaurant);
  return buildBillBytes(order, restaurant); // order | bill
}

/**
 * Best-effort hand-off to the agent on this machine. A failure to build the
 * bytes is not fatal here — the caller still has Web Bluetooth and the system
 * print dialog to try.
 */
async function tryLocalAgent({ order, bill, type, restaurant }) {
  let bytes;
  try {
    bytes = buildOfflineBytes({ order, bill, type, restaurant });
  } catch {
    return false;
  }
  return printViaLocalAgent({ printerKey: type === 'kot' ? 'kot' : 'bill', bytes, type });
}

/**
 * Hand the counter PC bytes to print, through the hub's own same-origin API
 * (`POST /hub/print`, print-agent-desktop/src/hub/api.js). `axios`'s baseURL is
 * already the hub's own origin when `isHubOrigin()` is true (hubOrigin.js's
 * `apiBaseUrl`), so this is just another authenticated call like any other —
 * the hub session cookie rides along automatically.
 *
 * Never throws: a failure here means "not available through the hub", and the
 * caller still has this counter's own 127.0.0.1 agent, Web Bluetooth and the
 * system print dialog to try.
 */
/**
 * Print through the hub relay and NOWHERE ELSE.
 *
 * `dispatchPrint` is the MANUAL path: a person clicked something, so when the hub
 * cannot take the job it is right to keep going — Web Bluetooth, the system print
 * dialog — because a human is standing there to answer the pairing prompt they
 * asked for.
 *
 * An AUTOMATIC print has no such person. Every punch during an outage would fire
 * `requestDevice()` and pop a Bluetooth pairing dialog over the till, or open the
 * system print dialog, mid-service. That is the exact cost the Phase 1 note in
 * `offlineOutbox.js` weighed when it made offline printing manual and said the
 * silent path "arrives in Phase 2, via the counter relay". This IS that relay, and
 * this function is the half of `dispatchPrint` that is safe without a gesture: the
 * counter PC's own agent holds the printers, so nothing here needs consent.
 *
 * Returns true when the hub took the bytes, false for every other outcome. Never
 * throws and never falls back — a printer that cannot be reached must not break the
 * punch that triggered it.
 */
export async function printThroughHubOnly({ order, bill, type, restaurant }) {
  if (!isHubOrigin()) return false;
  return tryHubPrint({ order, bill, type, restaurant });
}

async function tryHubPrint({ order, bill, type, restaurant }) {
  let bytes;
  try {
    bytes = buildOfflineBytes({ order, bill, type, restaurant });
  } catch {
    return false;
  }
  try {
    const { data } = await axios.post('/hub/print', {
      printerKey: type === 'kot' ? 'kot' : 'bill',
      escposBytes: toBase64(bytes),
      type,
    });
    return data?.ok !== false;
  } catch {
    return false;
  }
}

async function postServerSidePrint({ restaurantId, order, bill, type }) {
  if (type === 'invoice') {
    // Session invoice — table.controller.js postPrintInvoice.
    const tableId = bill?.tableId || bill?.table?._id;
    if (!tableId) throw new Error('Bill has no tableId');
    const sessionId = bill?.sessionId;
    const orderIds = bill?.orders?.map((o) => o._id).join(',');
    const params = new URLSearchParams();
    if (sessionId) params.set('sessionId', sessionId);
    if (orderIds) params.set('orderIds', orderIds);
    await axios.post(
      `/restaurants/${restaurantId}/tables/${tableId}/print-invoice?${params.toString()}`
    );
    return;
  }
  // order/bill/kot — order.controller.js printOrderEscpos.
  await axios.post(`/restaurants/${restaurantId}/orders/print`, {
    orderId: order._id,
    type,
  });
}

async function runWebBluetoothPath({ restaurantId, order, bill, type, restaurant }) {
  // Offline (or an optimistic offline order with a tmp id): build ESC/POS bytes in the
  // browser instead of fetching them from the cloud — the whole point of offline print.
  const isOptimistic = order && String(order._id || '').startsWith('tmp-');
  const offline = isOptimistic || !useConnectionStore.getState().online;
  if (offline) {
    await printEscPosViaBluetooth(buildOfflineBytes({ order, bill, type, restaurant }));
    return;
  }

  if (type === 'invoice') {
    const tableId = bill?.tableId || bill?.table?._id;
    if (!tableId) throw new Error('Bill has no tableId');
    const sessionId = bill?.sessionId;
    const orderIds = bill?.orders?.map((o) => o._id).join(',');
    const params = new URLSearchParams();
    if (sessionId) params.set('sessionId', sessionId);
    if (orderIds) params.set('orderIds', orderIds);
    const res = await axios.get(
      `/restaurants/${restaurantId}/tables/${tableId}/invoice-escpos?${params.toString()}`,
      { responseType: 'arraybuffer' }
    );
    await printEscPosViaBluetooth(res.data);
    return;
  }
  // order/bill/kot — raw bytes endpoint.
  const res = await axios.get(
    `/restaurants/${restaurantId}/orders/${order._id}/receipt-escpos?type=${type}`,
    { responseType: 'arraybuffer' }
  );
  await printEscPosViaBluetooth(res.data);
}

async function runBrowserPrintPath({ restaurant, order, bill, type }) {
  const r = await withLogoPrint(restaurant);
  if (type === 'invoice') {
    if (!bill) throw new Error('Bill required for invoice browser-print');
    printInvoiceViaBrowser(bill, r);
    return;
  }
  if (!order) throw new Error('Order required for browser-print');
  // KOT via browser-print is not supported (no HTML KOT renderer). Fall back to 'order'.
  const effectiveType = type === 'kot' ? 'order' : type;
  printOrderReceiptViaBrowser(order, r, effectiveType);
}
