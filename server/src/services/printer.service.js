import net from 'net';
import PrintJob from '../models/PrintJob.js';

/**
 * Thermal receipt print: LAN ESC/POS (TCP 9100) when settings.printerType === 'lan'.
 * Invoice PDF over HTTP remains in printPdfToNetwork (settings.printerType === 'network').
 *
 * When PRINT_MODE=relay (cloud deployment), print jobs are queued in MongoDB
 * instead of direct TCP. A local relay agent polls and delivers them.
 */

const PRINT_MODE = process.env.PRINT_MODE || 'direct'; // 'direct' | 'relay'

const ESC = '\x1B';
const GS = '\x1D';

function bufInit() {
  return Buffer.from(`${ESC}@`, 'binary');
}

function bufAlign(n) {
  return Buffer.from(`${ESC}a${String.fromCharCode(n)}`, 'binary');
}

function bufBold(on) {
  return Buffer.from(`${ESC}E${on ? '\x01' : '\x00'}`, 'binary');
}

function bufLine(text) {
  const s = String(text ?? '').replace(/[^\x20-\x7E\n\r\u20B9]/g, '?');
  return Buffer.from(`${s}\n`, 'utf8');
}

function bufCut() {
  return Buffer.from(`${GS}V\x00`, 'binary');
}

function currencyLabel(restaurant) {
  const c = restaurant?.settings?.currency;
  if (c === 'INR' || !c) return '\u20B9';
  return `${c} `;
}

function escPosOrderBody(order, restaurant) {
  const o = order?.toObject?.() ?? order;
  const sym = currencyLabel(restaurant);
  const parts = [];
  parts.push(bufLine(`Order #${o.orderNumber || o._id}`));
  parts.push(bufLine(new Date(o.createdAt || Date.now()).toLocaleString('en-IN')));
  if (o.tableNumber != null) parts.push(bufLine(`Table: ${o.tableNumber}`));
  if (o.tokenNumber != null) parts.push(bufLine(`Token: #${o.tokenNumber}`));
  if (o.isTakeaway) parts.push(bufLine('** TAKEAWAY **'));
  if (o.orderType === 'delivery' && o.delivery?.address) {
    parts.push(bufLine(`Delivery: ${String(o.delivery.address).slice(0, 48)}`));
  }
  parts.push(bufLine('--------------------------------'));
  for (const item of o.items || []) {
    const lineName = item.variantLabel ? `${item.name} (${item.variantLabel})` : item.name;
    const mods = (item.selectedModifiers || []).map((m) => m.label).filter(Boolean);
    parts.push(bufLine(`${item.quantity}x ${String(lineName).slice(0, 40)}`));
    if (mods.length) parts.push(bufLine(`  + ${mods.join(', ').slice(0, 44)}`));
    const lineTotal = (Number(item.price) || 0) * (Number(item.quantity) || 0);
    parts.push(bufLine(`  ${sym}${lineTotal.toFixed(2)}`));
  }
  parts.push(bufLine('--------------------------------'));
  const gst = restaurant?.settings?.gstRatePercent;
  if (gst != null && gst > 0) {
    parts.push(bufLine(`GST rate: ${gst}%`));
  }
  if (o.subtotal != null) parts.push(bufLine(`Subtotal: ${sym}${Number(o.subtotal).toFixed(2)}`));
  if (o.deliveryCharge > 0) {
    parts.push(bufLine(`Delivery: ${sym}${Number(o.deliveryCharge).toFixed(2)}`));
  }
  parts.push(bufBold(true));
  parts.push(bufLine(`TOTAL: ${sym}${Number(o.total ?? 0).toFixed(2)}`));
  parts.push(bufBold(false));
  const pay = o.payment;
  if (pay?.status === 'paid') {
    parts.push(bufLine(`Paid: ${pay.method || 'online'}`));
  }
  parts.push(bufLine(''));
  parts.push(bufLine('Thank you'));
  parts.push(bufLine(''));
  return Buffer.concat(parts);
}

/**
 * @param {object} order Mongoose doc or plain object
 * @param {object} restaurant lean or doc with name, settings
 */
export function buildEscPosOrderReceipt(order, restaurant) {
  const name = restaurant?.name || 'Restaurant';
  const header = Buffer.concat([
    bufInit(),
    bufAlign(1),
    bufBold(true),
    bufLine(name),
    bufBold(false),
    bufAlign(0),
  ]);
  return Buffer.concat([header, escPosOrderBody(order, restaurant), bufCut()]);
}

/** Bill-style receipt (payment emphasis). */
export function buildEscPosBillReceipt(order, restaurant) {
  const name = restaurant?.name || 'Restaurant';
  const o = order?.toObject?.() ?? order;
  const sym = currencyLabel(restaurant);
  const header = Buffer.concat([
    bufInit(),
    bufAlign(1),
    bufBold(true),
    bufLine('BILL / SETTLEMENT'),
    bufBold(false),
    bufLine(name),
    bufAlign(0),
    bufLine('--------------------------------'),
    bufLine(`Amount due: ${sym}${Number(o.total ?? 0).toFixed(2)}`),
    bufLine(`Payment: ${o.payment?.status || 'pending'}`),
    bufLine('--------------------------------'),
  ]);
  return Buffer.concat([header, escPosOrderBody(order, restaurant), bufCut()]);
}

/**
 * Send raw bytes to thermal printer (RAW TCP / port 9100).
 */
export function sendEscPosToLan(host, port, buffer) {
  const p = Number(port) || 9100;
  const h = String(host || '').trim();
  if (!h) return Promise.reject(new Error('LAN printer IP not configured'));
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: h, port: p }, () => {
      socket.write(buffer, (err) => {
        if (err) {
          socket.destroy();
          reject(err);
          return;
        }
        socket.end();
      });
    });
    const t = setTimeout(() => {
      socket.destroy();
      reject(new Error('LAN printer connection timed out'));
    }, 12000);
    socket.on('error', (err) => {
      clearTimeout(t);
      reject(err);
    });
    socket.on('close', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

// ── Print job queue (relay mode) ────────────────────────────────────

/**
 * Queue a print job for the relay agent to pick up.
 * @param {string} restaurantId
 * @param {Buffer} buffer ESC/POS or PDF bytes
 * @param {object} opts { type: 'receipt'|'invoice', label: string }
 */
export async function queuePrintJob(restaurantId, buffer, opts = {}) {
  const job = await PrintJob.create({
    restaurantId,
    type: opts.type || 'receipt',
    payload: buffer.toString('base64'),
    label: opts.label || 'Print job',
  });
  console.log(`[printer] Queued print job ${job._id} for restaurant ${restaurantId}`);
  return job;
}

/**
 * Send ESC/POS to printer — direct TCP or relay queue depending on PRINT_MODE.
 */
export async function sendToPrinter(restaurantId, host, port, buffer, label) {
  if (PRINT_MODE === 'relay') {
    return queuePrintJob(restaurantId, buffer, { type: 'receipt', label });
  }
  return sendEscPosToLan(host, port, buffer);
}

/**
 * Auto-print on new order when LAN printer configured.
 * @param {object} order
 * @param {object|string} restaurantOrName lean restaurant (name + settings) or legacy string name only
 */
export async function printOrderReceipt(order, restaurantOrName) {
  let restaurant = restaurantOrName;
  if (typeof restaurantOrName === 'string') {
    restaurant = { name: restaurantOrName, settings: {} };
  }
  const settings = restaurant?.settings || {};
  if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
    return;
  }
  try {
    const buf = buildEscPosOrderReceipt(order, restaurant);
    const restaurantId = restaurant._id || restaurant.id;
    const label = `Order #${order?.orderNumber || order?._id}`;
    await sendToPrinter(restaurantId, settings.lanPrinterIp, settings.lanPrinterPort, buf, label);
    console.log(`[printer] ${PRINT_MODE === 'relay' ? 'Queued' : 'Sent'} receipt for ${label}`);
  } catch (err) {
    console.error('[printer] LAN print failed:', err.message);
  }
}

/**
 * Send PDF to a network printer (thermal or other). POSTs the buffer to printerUrl.
 * Supports printers that accept HTTP POST with application/pdf.
 */
export async function printPdfToNetwork(pdfBuffer, printerUrl) {
  const url = printerUrl?.trim();
  if (!url) {
    throw new Error('Printer URL not configured');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdfBuffer,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (!res.ok) {
      throw new Error(`Printer responded with ${res.status}`);
    }
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === 'AbortError') {
      throw new Error('Printer request timed out');
    }
    throw err;
  }
}
