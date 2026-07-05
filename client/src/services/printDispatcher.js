import axios from '../api/axiosInstance.js';
import { printEscPosViaBluetooth, isBluetoothSupported } from './bluetoothPrinter.js';
import { printOrderReceiptViaBrowser, printInvoiceViaBrowser } from './browserPrinter.js';
import { getAgentStatus } from '../api/printAgent.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { buildKotBytes } from './escpos/kot.js';
import { buildBillBytes, buildSessionBillBytes } from './escpos/bill.js';

/**
 * Manual print dispatch.
 * @param {object} args
 *   - restaurant: lean restaurant with settings.printerType
 *   - order:      Mongoose order or plain (for receipts/KOT/bill)
 *   - bill:       full session-bill payload (for session invoice; OR pass `order`)
 *   - type:       'order' | 'bill' | 'kot' | 'invoice'
 *   - source:     'kot-reprint' | 'bill-print' | 'invoice-print' | 'receipt-print'
 * @returns { dispatchedVia: 'agent' | 'web-bluetooth' | 'browser-print', message: string }
 */
export async function dispatchPrint({ restaurant, order, bill, type, source }) {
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
    // No agent connected — graceful fallback. Prefer Web Bluetooth if supported.
    if (isBluetoothSupported()) {
      await runWebBluetoothPath({ restaurantId, order, bill, type, restaurant });
      return {
        dispatchedVia: 'web-bluetooth',
        message: 'Agent offline — printed via Web Bluetooth from this browser',
      };
    }
    // Last resort: system print dialog.
    runBrowserPrintPath({ restaurant, order, bill, type });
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
    runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Opened system print dialog' };
  }

  throw new Error(`Unknown printerType "${printerType}"`);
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
    let bytes;
    if (type === 'kot') bytes = buildKotBytes(order, restaurant);
    else if (type === 'invoice') bytes = buildSessionBillBytes(bill, restaurant);
    else bytes = buildBillBytes(order, restaurant); // order | bill
    await printEscPosViaBluetooth(bytes);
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

function runBrowserPrintPath({ restaurant, order, bill, type }) {
  if (type === 'invoice') {
    if (!bill) throw new Error('Bill required for invoice browser-print');
    printInvoiceViaBrowser(bill, restaurant);
    return;
  }
  if (!order) throw new Error('Order required for browser-print');
  // KOT via browser-print is not supported (no HTML KOT renderer). Fall back to 'order'.
  const effectiveType = type === 'kot' ? 'order' : type;
  printOrderReceiptViaBrowser(order, restaurant, effectiveType);
}
