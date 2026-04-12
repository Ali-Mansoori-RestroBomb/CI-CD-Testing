import net from 'net';
import PrintJob from '../models/PrintJob.js';
import { isItemVoided } from './sessionBill.service.js';

let _io = null;
/** Injected from server.js — used to push print jobs to WebSocket print agents (PRINT_MODE=relay). */
export function setPrinterIo(io) {
  _io = io;
}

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

const SAC_CODE_INVOICE = '9963';

/**
 * Session/table tax invoice for thermal printers — aligns with generateInvoicePdf line items and totals.
 */
export function buildEscPosSessionInvoice({
  restaurant,
  table,
  orders,
  gstBreakdown,
  invoiceNumber,
  paymentInfo,
  billSummary = null,
}) {
  const sym = currencyLabel(restaurant);
  const supplierName = restaurant?.legalName || restaurant?.name || 'Restaurant';
  const parts = [
    bufInit(),
    bufAlign(1),
    bufBold(true),
    bufLine('TAX INVOICE'),
    bufBold(false),
    bufLine(supplierName),
    bufAlign(0),
    bufLine('--------------------------------'),
    bufLine(`Invoice: ${invoiceNumber}`),
    bufLine(
      `Date: ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`
    ),
    bufLine(`Table: ${table?.tableNumber ?? '—'}`),
    bufLine('--------------------------------'),
    bufBold(true),
    bufLine('Item / Qty / Rate / Amt'),
    bufBold(false),
    bufLine('--------------------------------'),
  ];

  let itemsRunningTotal = 0;
  for (const order of orders || []) {
    for (const item of order.items || []) {
      if (isItemVoided(item)) continue;
      const qty = item.quantity || 0;
      const rate = Number(item.price) || 0;
      const amount = qty * rate;
      itemsRunningTotal += amount;
      const itemDisplayName = item.variantLabel
        ? `${item.name || 'Item'} (${item.variantLabel})`
        : item.name || 'Item';
      parts.push(bufLine(`${qty} x ${String(itemDisplayName).slice(0, 32)}`));
      parts.push(bufLine(`  ${sym}${rate.toFixed(2)} x ${qty} = ${sym}${amount.toFixed(2)}`));
      const mods = (item.selectedModifiers || []).map((m) => m.label).filter(Boolean);
      if (mods.length) parts.push(bufLine(`  + ${mods.join(', ').slice(0, 40)}`));
    }
  }

  parts.push(bufLine('--------------------------------'));
  const subtotalLabel = billSummary ? 'Subtotal (items)' : 'Subtotal';
  const subtotalShown = billSummary
    ? billSummary.rawSubtotal
    : gstBreakdown?.taxableValue ?? itemsRunningTotal;
  parts.push(bufLine(`${subtotalLabel}: ${sym}${Number(subtotalShown).toFixed(2)}`));

  if (billSummary && !billSummary.replacedOfferApplied && billSummary.offerDiscountTotal > 0) {
    parts.push(
      bufLine(`Offer discount: -${sym}${Number(billSummary.offerDiscountTotal).toFixed(2)}`)
    );
  }
  if (billSummary && billSummary.manualDiscountAmount > 0) {
    parts.push(
      bufLine(`Manager discount: -${sym}${Number(billSummary.manualDiscountAmount).toFixed(2)}`)
    );
  }

  parts.push(
    bufLine(`Taxable: ${sym}${Number(gstBreakdown?.taxableValue ?? subtotalShown).toFixed(2)}`)
  );
  if (gstBreakdown) {
    parts.push(
      bufLine(
        `CGST @ ${(gstBreakdown.cgstPercent ?? 0).toFixed(1)}%: ${sym}${(gstBreakdown.cgstAmount ?? 0).toFixed(2)}`
      )
    );
    parts.push(
      bufLine(
        `SGST @ ${(gstBreakdown.sgstPercent ?? 0).toFixed(1)}%: ${sym}${(gstBreakdown.sgstAmount ?? 0).toFixed(2)}`
      )
    );
  }

  const grandTotal = gstBreakdown?.grandTotal ?? 0;
  parts.push(bufBold(true));
  parts.push(bufLine(`GRAND TOTAL: ${sym}${Number(grandTotal).toFixed(2)}`));
  parts.push(bufBold(false));

  if (paymentInfo) {
    parts.push(bufLine('--------------------------------'));
    const methodLabel = {
      cash: 'Cash',
      razorpay: 'Online (Razorpay)',
      cashfree: 'Online (Cashfree)',
      phonepe: 'Online (PhonePe)',
      paytm: 'Online (Paytm)',
      manual: 'Manual',
      upi: 'UPI',
      card: 'Card',
      online: 'Online',
    };
    const split = Array.isArray(paymentInfo.split) ? paymentInfo.split.filter((r) => r && Number(r.amount) > 0) : [];
    if (split.length > 0) {
      for (const row of split) {
        const label = methodLabel[row.method] || row.method || 'Pay';
        parts.push(bufLine(`${label}: ${sym}${Number(row.amount).toFixed(2)}`));
      }
    } else {
      parts.push(
        bufLine(`Payment: ${methodLabel[paymentInfo.method] || paymentInfo.method || '—'}`)
      );
    }
    parts.push(bufLine(`Status: ${paymentInfo.status === 'paid' ? 'Paid' : 'Unpaid'}`));
    if (paymentInfo.gatewayPaymentId) {
      parts.push(bufLine(`Txn: ${String(paymentInfo.gatewayPaymentId).slice(0, 40)}`));
    }
    if (paymentInfo.paidAt) {
      parts.push(
        bufLine(
          `Paid at: ${new Date(paymentInfo.paidAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`
        )
      );
    }
  }

  parts.push(bufLine(''));
  parts.push(bufLine(`SAC: ${SAC_CODE_INVOICE}`));
  parts.push(bufLine('Thank you'));
  parts.push(bufLine(''));
  return Buffer.concat([...parts, bufCut()]);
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
 * Relay: queue in Mongo, then emit print:job to restaurant room for WebSocket print agent.
 * Direct: LAN TCP only (no socket emit — avoids double print if an agent were connected).
 */
export async function sendToPrinter(restaurantId, host, port, buffer, label, opts = {}) {
  const rid = restaurantId?.toString?.() ?? restaurantId;
  const type = opts.type || 'receipt';

  if (PRINT_MODE === 'relay') {
    const job = await queuePrintJob(rid, buffer, { type, label });
    if (_io && rid) {
      _io.to(`restaurant:${rid}`).emit('print:job', {
        jobId: job._id.toString(),
        payload: job.payload,
        label: job.label || label || 'Print job',
        type: job.type || type,
      });
    }
    return job;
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
// ── Print job retry scheduling ─────────────────────────────────────

const RETRY_DELAYS = [5000, 15000, 30000]; // 5s, 15s, 30s

/**
 * Schedule a retry for a failed print job (exponential backoff).
 * Called from the print:ack socket handler when a relay agent reports failure.
 * @param {object} job — PrintJob document (or lean object with _id, attempts, maxAttempts)
 */
export async function scheduleRetryIfEligible(job) {
  const attempts = job.attempts || 0;
  if (attempts < (job.maxAttempts || 3)) {
    const delay = RETRY_DELAYS[Math.min(attempts, RETRY_DELAYS.length - 1)];
    await PrintJob.updateOne(
      { _id: job._id },
      { $set: { nextRetryAt: new Date(Date.now() + delay) } }
    );
  }
}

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
