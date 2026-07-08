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
 *
 * When PRINT_MODE=relay (cloud deployment), print jobs are queued in MongoDB
 * instead of direct TCP. A local relay agent polls and delivers them.
 */

let PRINT_MODE = process.env.PRINT_MODE || 'direct'; // 'direct' | 'relay'
/** Allow tests to override after module load (process.env mutation). */
function getPrintMode() { return process.env.PRINT_MODE || PRINT_MODE; }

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

/** ESC ! n — bit 0x10 enables double-height mode. */
export function bufDoubleHeight(on) {
  return Buffer.from(`${ESC}!${on ? '\x10' : '\x00'}`, 'binary');
}

/** GS B n — n=1 enables white-on-black (inverse) text. */
export function bufInverse(on) {
  return Buffer.from(`${GS}B${on ? '\x01' : '\x00'}`, 'binary');
}

function bufLine(text) {
  const s = String(text ?? '').replace(/[^\x20-\x7E\n\r]/g, '?');
  return Buffer.from(`${s}\n`, 'utf8');
}

function bufCut() {
  // Feed the last lines clear of the cutter BEFORE the full cut. The print head sits
  // ~2-3cm above the blade, so cutting immediately (GS V 0) chops off the footer
  // (totals / GST / thank-you). Five line-feeds ≈ 2cm advances it past the blade.
  return Buffer.from(`\n\n\n\n\n${GS}V\x00`, 'binary');
}

function currencyLabel(restaurant) {
  const c = restaurant?.settings?.currency;
  if (c === 'INR' || !c) return 'Rs.';
  return `${c} `;
}

export function escPosOrderBody(order, restaurant) {
  const o = order?.toObject?.() ?? order;
  const sym = currencyLabel(restaurant);
  const parts = [];
  const checkNo = o.checkNumber || o.orderNumber || o._id;
  parts.push(bufLine(`Order #${checkNo}`));
  if (o.roundSeq && o.roundSeq > 1) parts.push(bufLine(`Round ${o.roundSeq}`));
  // Render in the restaurant's timezone (default IST) — the prod server runs UTC, so a bare
  // toLocaleString would print ~5.5h behind local time on the receipt.
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  parts.push(bufLine(new Date(o.createdAt || Date.now()).toLocaleString('en-IN', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })));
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
  const layout = restaurant?.settings?.billLayout || {};
  const supplierName = layout.businessName || restaurant?.legalName || restaurant?.name || 'Restaurant';
  const parts = [
    bufInit(),
    bufAlign(1),
    bufBold(true),
    bufLine('TAX INVOICE'),
    bufBold(false),
    bufLine(supplierName),
  ];
  if (layout.addressLine) {
    parts.push(bufLine(layout.addressLine));
  }
  const checkNo = orders?.[0]?.checkNumber || orders?.[0]?.orderNumber || invoiceNumber;
  parts.push(
    bufAlign(0),
    bufLine('--------------------------------'),
    bufLine(`Invoice: ${invoiceNumber}`),
    bufLine(`Bill: ${checkNo}`),
    bufLine(
      `Date: ${new Date().toLocaleDateString('en-IN', { timeZone: restaurant?.settings?.timezone || 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })}`
    ),
    bufLine(`Table: ${table?.tableNumber ?? '—'}`),
    bufLine('--------------------------------'),
    bufBold(true),
    bufLine('Item / Qty / Rate / Amt'),
    bufBold(false),
    bufLine('--------------------------------'),
  );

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
      bufLine(`${billSummary.manualDiscountLabel || 'Manager discount'}: -${sym}${Number(billSummary.manualDiscountAmount).toFixed(2)}`)
    );
  }

  if (billSummary && layout.showCharges !== false && Array.isArray(billSummary.charges)) {
    for (const ch of billSummary.charges) {
      parts.push(bufLine(`${ch.name}: ${sym}${Number(ch.amount).toFixed(2)}`));
    }
  }

  // Only show tax lines when GST is actually applied. When GST is off/removed
  // (rate 0), the bill prints directly — no "Taxable"/CGST/SGST @ 0% zero lines.
  const hasGst = (gstBreakdown?.totalTax ?? 0) > 0
    || (gstBreakdown?.cgstPercent ?? 0) > 0
    || (gstBreakdown?.sgstPercent ?? 0) > 0;
  if (hasGst) {
    parts.push(
      bufLine(`Taxable: ${sym}${Number(gstBreakdown?.taxableValue ?? subtotalShown).toFixed(2)}`)
    );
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

  if (layout.showRoundOff !== false && billSummary?.roundOff) {
    parts.push(bufLine(`Round off: ${sym}${Number(billSummary.roundOff).toFixed(2)}`));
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

  // UPI QR (billLayout-gated)
  const upiId = restaurant?.paymentConfig?.upiId;
  if (layout.showUpiQr !== false && upiId) {
    const upiName = encodeURIComponent(supplierName);
    const upiUri = `upi://pay?pa=${upiId}&pn=${upiName}&am=${Number(grandTotal).toFixed(2)}&cu=INR`;
    parts.push(bufLine('--------------------------------'));
    parts.push(bufLine('Pay via UPI:'));
    parts.push(bufLine(upiUri));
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
 * Also emits `print:job` over Socket.IO to the restaurant room so a connected
 * print-agent (browser or Electron) can pick it up immediately without polling.
 * @param {string} restaurantId
 * @param {Buffer} buffer ESC/POS or PDF bytes
 * @param {object} opts { type: 'receipt'|'kot'|'invoice', printerKey: string, label: string }
 */
export async function queuePrintJob(restaurantId, buffer, opts = {}) {
  const job = await PrintJob.create({
    restaurantId,
    type: opts.type || 'receipt',
    printerKey: opts.printerKey || 'bill',
    payload: buffer.toString('base64'),
    label: opts.label || 'Print job',
  });
  if (_io && restaurantId) {
    _io.to(`restaurant:${restaurantId}`).emit('print:job', {
      jobId: job._id.toString(),
      printerKey: job.printerKey,
      payload: job.payload,
      label: job.label || opts.label || 'Print job',
      type: job.type,
    });
  }
  console.log(`[printer] Queued ${job.type} print job ${job._id} (printerKey=${job.printerKey})`);
  return job;
}

/**
 * Send ESC/POS to printer — direct TCP (dev escape) or relay queue (default).
 * PRINT_MODE=direct + host: raw TCP to LAN printer (no DB, no socket).
 * All other cases: delegate to queuePrintJob (persists + emits print:job).
 */
export async function sendToPrinter(restaurantId, host, port, buffer, label, opts = {}) {
  const rid = restaurantId?.toString?.() ?? restaurantId;
  const type = opts.type || 'receipt';
  const printerKey = opts.printerKey || (type === 'kot' ? 'kot' : 'bill');

  if (getPrintMode() === 'direct' && host) {
    return sendEscPosToLan(host, port, buffer);
  }

  return queuePrintJob(rid, buffer, { type, printerKey, label });
}

/**
 * Auto-print on new order. Queues a PrintJob (printerKey='bill') for any
 * configured printer type; skips only when printerType === 'none'.
 * @param {object} order
 * @param {object|string} restaurantOrName lean restaurant (name + settings) or legacy string name only
 */
export async function printOrderReceipt(order, restaurantOrName) {
  if (order?.dataOrigin?.kind && order.dataOrigin.kind !== 'native') return null;
  let restaurant = restaurantOrName;
  if (typeof restaurantOrName === 'string') {
    restaurant = { name: restaurantOrName, settings: {} };
  }
  const settings = restaurant?.settings || {};
  if (settings.printerType === 'none') {
    return;
  }
  try {
    const buf = buildEscPosOrderReceipt(order, restaurant);
    const restaurantId = restaurant._id || restaurant.id;
    const label = `Bill #${order?.orderNumber || order?._id}`;
    await queuePrintJob(restaurantId, buf, { type: 'receipt', printerKey: 'bill', label });
    console.log(`[printer] Queued bill print for ${label}`);
  } catch (err) {
    console.error('[printer] queue receipt failed:', err.message);
  }
}
