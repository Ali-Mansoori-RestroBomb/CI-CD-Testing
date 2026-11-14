/**
 * Browser print: hidden iframe + window.print().
 * Works with any OS-configured printer. The browser always shows the print UI — silent “print to default” is not allowed on the web.
 */

import { createElement } from 'react';
import { mergeBillLines } from './billLines.js';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import { printableVariant } from './printableVariant.js';

/**
 * Restaurant logo for the top of a printed bill.
 *
 * Uses the stored `logoPrint.dataUrl` — the monochrome version generated at upload
 * time — rather than the remote `logo` URL, for two reasons: the print iframe can
 * fire window.print() before a remote image finishes loading (blank logo), and the
 * monochrome copy is what the thermal path prints, so both renderers agree.
 *
 * Gated on billLayout.showLogo, matching the ESC/POS builder.
 */
export function logoBlockHtml(restaurant) {
  const r = restaurant || {};
  if (r.settings?.billLayout?.showLogo === false) return '';
  const src = r.logoPrint?.dataUrl;
  if (!src) return '';
  return `<div class="center" style="margin-bottom:4px"><img src="${escapeHtml(src)}" alt="" style="max-width:100%;height:auto"></div>`;
}

/**
 * UPI "scan to pay" block, mirroring the ESC/POS bill (printer.service.js).
 *
 * This renderer had NO QR at all, so any store whose print agent was offline fell
 * back to browser print via printDispatcher and silently got a bill with no QR —
 * even after the server-side projection fix. Both renderers must agree.
 *
 * Rendered as an inline SVG rather than an <img>: the print iframe has no network
 * round-trip guarantee before window.print() fires, so a remote/async image can
 * print blank. Inline SVG is in the DOM the moment the markup is written.
 *
 * @param {object} restaurant lean restaurant (needs paymentConfig.upiId + settings.billLayout)
 * @param {number} amount     bill total, encoded into the UPI URI so the payer needn't type it
 * @returns {string} HTML, or '' when the store has no UPI id or has hidden the QR
 */
export function upiQrBlockHtml(restaurant, amount) {
  const r = restaurant || {};
  const layout = r.settings?.billLayout || {};
  const upiId = r.paymentConfig?.upiId;
  if (layout.showUpiQr === false || !upiId) return '';

  const payee = layout.businessName || r.legalName || r.name || 'Restaurant';
  const amt = Number(amount) || 0;
  const upiUri = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(payee)}&am=${amt.toFixed(2)}&cu=INR`;
  const svg = renderToStaticMarkup(
    createElement(QRCodeSVG, { value: upiUri, size: 132, level: 'L', includeMargin: false })
  );

  return `
    <div class="center" style="margin-top:6px">${escapeHtml(`SCAN TO PAY ${formatMoney(amt, r.settings?.currency || 'INR')}`)}</div>
    <div class="center" style="margin:4px 0">${svg}</div>
    <div class="center muted">UPI: ${escapeHtml(upiId)}</div>
  `;
}

/**
 * Payment status block. Mirrors server/src/utils/billPaymentState.js — the two
 * renderers must agree, and this one cannot import from the server.
 *
 * Always states PAID or UNPAID. It used to print only when settled, so an unpaid
 * slip said nothing and a counter could not tell whether money had been taken.
 */
const SELF_SERVICE_INTAKE = new Set(['self_qr', 'kiosk', 'qr_dinein', 'online']);
const COUNTER_TENDERS = new Set(['cash', 'manual', '', null, undefined]);
const TENDER_LABEL = {
  cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online', manual: 'Manual',
  razorpay: 'Online', cashfree: 'Online', phonepe: 'PhonePe', paytm: 'Paytm',
};

export function paymentBlockHtml(order) {
  const o = order || {};
  const paid = o.payment?.status === 'paid';
  const method = o.paymentMethod ?? o.payment?.method ?? null;
  const payAtCounter = !paid && SELF_SERVICE_INTAKE.has(o.intake) && COUNTER_TENDERS.has(method);
  // Only name a tender once collected — "Cash" on an unpaid bill reads as taken.
  const label = paid ? (TENDER_LABEL[method] || method || null) : null;

  return `
    <div class="center" style="margin-top:4px">
      <span style="display:inline-block;padding:1px 8px;background:#000;color:#fff;font-weight:bold">${paid ? 'PAID' : 'UNPAID'}</span>
    </div>
    ${label ? `<div class="center muted">Paid via ${escapeHtml(label)}</div>` : ''}
    ${payAtCounter ? '<div class="center bold">PAY AT COUNTER</div>' : ''}
  `;
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMoney(n, currency = 'INR') {
  const v = Number(n) || 0;
  const sym = currency === 'INR' ? '₹' : '';
  return `${sym}${v.toFixed(2)}`;
}

function formatDate(d) {
  try {
    const x = d ? new Date(d) : new Date();
    if (Number.isNaN(x.getTime())) return '';
    return x.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return '';
  }
}

const RECEIPT_STYLES = `
  <style>
    @page { size: 80mm auto; margin: 0; }
    body { font-family: ui-monospace, 'Cascadia Code', 'Courier New', monospace; width: 72mm; margin: 4mm auto; font-size: 12px; color: #000; }
    .center { text-align: center; }
    .bold { font-weight: bold; }
    .big { font-size: 16px; }
    .line { border-top: 1px dashed #000; margin: 6px 0; }
    .row { display: flex; justify-content: space-between; gap: 8px; }
    .row span:last-child { flex-shrink: 0; }
    .muted { font-size: 11px; color: #333; }
    @media print {
      body { margin: 2mm auto; width: 100%; max-width: 72mm; }
    }
  </style>
`;

function openPrintWindow(bodyHtml) {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8">${RECEIPT_STYLES}</head><body>${bodyHtml}</body></html>`;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('title', 'Print receipt');
  Object.assign(iframe.style, {
    position: 'fixed',
    right: '0',
    bottom: '0',
    width: '1px',
    height: '1px',
    border: '0',
    opacity: '0',
    pointerEvents: 'none',
  });
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    iframe.remove();
    throw new Error('Print could not start. Try refreshing the page.');
  }

  doc.open();
  doc.write(html);
  doc.close();

  const cleanup = () => {
    try {
      iframe.remove();
    } catch {
      /* ignore */
    }
  };

  const runPrint = () => {
    try {
      win.focus();
      win.print();
    } catch {
      /* ignore */
    }
  };

  if (doc.readyState === 'complete') {
    requestAnimationFrame(() => runPrint());
  } else {
    win.addEventListener('load', () => requestAnimationFrame(() => runPrint()), { once: true });
  }
  setTimeout(runPrint, 350);

  win.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(cleanup, 120_000);
}

/**
 * Single order receipt or bill (Orders page).
 * @param {'order'|'bill'} type
 */
export function printOrderReceiptViaBrowser(order, restaurant, type = 'order') { // eslint-disable-line no-unused-vars
  if (!order) throw new Error('No order to print');
  const r = restaurant || {};
  const settings = r.settings || {};
  const layout = settings.billLayout || {};
  const currency = settings.currency || 'INR';
  const name = layout.businessName || r.legalName || r.name || 'Restaurant';
  const addr = layout.addressLine || [r.address, r.addressLine2, [r.city, r.state, r.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const phone = r.owner?.phone;
  const gstin = layout.showGSTIN !== false ? r.gstin : null;
  const typeLabel = order.isTakeaway ? 'TAKE AWAY' : order.orderType === 'delivery' ? 'DELIVERY' : order.orderType === 'counter' ? 'COUNTER' : 'DINE IN';

  // One line per dish, not one per punch — see billLines.js.
  const items = mergeBillLines(order.items);
  let totalQty = 0;
  const lines = items
    .map((item) => {
      if (item?.billAdjustment?.voided) {
        return `<div class="row muted"><span>${escapeHtml(item.name)} (void)</span><span>${formatMoney(0, currency)}</span></div>`;
      }
      const q = Number(item.quantity) || 0;
      const p = Number(item.price) || 0;
      totalQty += q;
      const vl = printableVariant(item);
      const nm = vl ? `${item.name} (${vl})` : item.name;
      const mods = (item.selectedModifiers || []).map((m) => m.label).filter(Boolean);
      return `<div class="row"><span>${q}× ${escapeHtml(nm)}</span><span>${formatMoney(q * p, currency)}</span></div>`
        + (mods.length ? `<div class="muted" style="padding-left:10px">${escapeHtml(mods.join(', '))}</div>` : '')
        + (item.instructions ? `<div class="muted" style="padding-left:10px">Note: ${escapeHtml(item.instructions)}</div>` : '');
    })
    .join('');

  const sub = order.subtotal ?? items.reduce((s, it) => s + (it?.billAdjustment?.voided ? 0 : (Number(it.quantity) || 0) * (Number(it.price) || 0)), 0);
  const disc = Number(order.discountAmount) || 0;
  const gstRate = Number(settings.gstRatePercent) || 0;
  const cgst = gstRate > 0 ? Math.round((sub * (gstRate / 2)) / 100 * 100) / 100 : 0;
  const total = order.total ?? (sub - disc + cgst * 2);

  const body = `
    ${logoBlockHtml(r)}
    <div class="center bold big">${escapeHtml(name)}</div>
    ${addr ? `<div class="center muted">${escapeHtml(addr)}</div>` : ''}
    ${phone ? `<div class="center muted">Mob No: ${escapeHtml(phone)}</div>` : ''}
    ${gstin ? `<div class="center muted">GST No. ${escapeHtml(gstin)}</div>` : ''}
    <div class="line"></div>
    ${order.customerName ? `<div>Name: ${escapeHtml(order.customerName)}</div>` : ''}
    <div class="row"><span>${formatDate(order.createdAt)}</span><span>${typeLabel}</span></div>
    <div>Bill No.: ${escapeHtml(String(order.checkNumber || order.orderNumber || order._id || ''))}</div>
    ${order.tokenNumber != null ? `<div class="bold">Token No.: ${escapeHtml(String(order.tokenNumber))}</div>` : ''}
    <div class="line"></div>
    ${lines || '<div class="muted">No items</div>'}
    <div class="line"></div>
    <div class="row"><span>Total Qty: ${totalQty}</span><span>Sub Total ${formatMoney(sub, currency)}</span></div>
    ${disc > 0 ? `<div class="row"><span>Discount</span><span>-${formatMoney(disc, currency)}</span></div>` : ''}
    ${gstRate > 0 ? `<div class="row"><span>CGST ${(gstRate / 2).toFixed(1)}%</span><span>${formatMoney(cgst, currency)}</span></div><div class="row"><span>SGST ${(gstRate / 2).toFixed(1)}%</span><span>${formatMoney(cgst, currency)}</span></div>` : ''}
    <div class="line"></div>
    <div class="row bold big"><span>GRAND TOTAL</span><span>${formatMoney(total, currency)}</span></div>
    ${paymentBlockHtml(order)}
    <div class="line"></div>
    <div class="center">${escapeHtml(layout.customFooter || 'Thank You Visit Us Again!!!')}</div>
    ${upiQrBlockHtml(r, total)}
  `;
  openPrintWindow(body);
}

/**
 * Full session invoice (manage bill / table map bill-done).
 * @param bill - GET /tables/:id/bill response
 */
export function printInvoiceViaBrowser(bill, restaurant) {
  if (!bill || bill.noSession) throw new Error('No bill to print');
  const r = restaurant || {};
  const settings = r.settings || {};
  const layout = settings.billLayout || {};
  const currency = settings.currency || 'INR';
  const name = layout.businessName || r.legalName || r.name || 'Restaurant';
  const addr = layout.addressLine || [r.address, r.addressLine2, [r.city, r.state, r.pincode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const phone = r.owner?.phone;
  const gstin = layout.showGSTIN !== false ? r.gstin : null;

  const bd = bill.billBreakdown || {};
  const gst = bill.gstBreakdown || bd;

  let totalQty = 0;
  const sessionItems = (bill.orders || [])
    .flatMap((order) => order.items || []);
  // One line per dish across every round — see billLines.js.
  const lines = mergeBillLines(sessionItems)
    .map((item) => {
      if (item?.billAdjustment?.voided) {
        return `<div class="row muted"><span>${escapeHtml(item.name)} (void)</span><span>${formatMoney(0, currency)}</span></div>`;
      }
      const q = Number(item.quantity) || 0;
      const p = Number(item.price) || 0;
      totalQty += q;
      const vl = printableVariant(item);
      const nm = vl ? `${item.name} (${vl})` : item.name;
      const mods = (item.selectedModifiers || []).map((m) => m.label).filter(Boolean);
      return `<div class="row"><span>${q}× ${escapeHtml(nm)}</span><span>${formatMoney(q * p, currency)}</span></div>`
        + (mods.length ? `<div class="muted" style="padding-left:10px">${escapeHtml(mods.join(', '))}</div>` : '')
        + (item.instructions ? `<div class="muted" style="padding-left:10px">Note: ${escapeHtml(item.instructions)}</div>` : '');
    })
    .join('');

  const offerDisc = Number(bd.offerDiscountTotal) || 0;
  const manualDisc = Number(bd.manualDiscountAmount) || 0;
  const md = bill.manualDiscount;
  const paidAll = (bill.orders || []).length > 0 && (bill.orders || []).every((o) => o.payment?.status === 'paid');
  const typeLabel = bill.tableNumber != null ? 'DINE IN' : 'COUNTER';

  const body = `
    ${logoBlockHtml(r)}
    <div class="center bold big">${escapeHtml(name)}</div>
    ${addr ? `<div class="center muted">${escapeHtml(addr)}</div>` : ''}
    ${phone ? `<div class="center muted">Mob No: ${escapeHtml(phone)}</div>` : ''}
    ${gstin ? `<div class="center muted">GST No. ${escapeHtml(gstin)}</div>` : ''}
    <div class="line"></div>
    ${bill.customerName || bill.customerPhone ? `<div>Name: ${escapeHtml([bill.customerName, bill.customerPhone].filter(Boolean).join(' · '))}</div>` : ''}
    <div class="row"><span>${formatDate(new Date())}</span><span>${typeLabel}</span></div>
    ${bill.tableNumber != null ? `<div>Bill No.: ${escapeHtml(String(bill.checkNumber || bill.tableNumber))}</div>` : ''}
    <div class="line"></div>
    ${lines || '<div class="muted">No items</div>'}
    <div class="line"></div>
    <div class="row"><span>Total Qty: ${totalQty}</span><span>Sub Total ${formatMoney(bd.rawSubtotal ?? bill.subtotalSum ?? 0, currency)}</span></div>
    ${offerDisc > 0 && !md?.replacedOffer ? `<div class="row"><span>Offer discount</span><span>-${formatMoney(offerDisc, currency)}</span></div>` : ''}
    ${manualDisc > 0 ? `<div class="row"><span>${escapeHtml(md?.presetName || md?.name || 'Discount')}</span><span>-${formatMoney(manualDisc, currency)}</span></div>` : ''}
    ${(gst.cgstAmount ?? 0) > 0 ? `<div class="row"><span>CGST ${(gst.cgstPercent ?? 0).toFixed(1)}%</span><span>${formatMoney(gst.cgstAmount, currency)}</span></div>` : ''}
    ${(gst.sgstAmount ?? 0) > 0 ? `<div class="row"><span>SGST ${(gst.sgstPercent ?? 0).toFixed(1)}%</span><span>${formatMoney(gst.sgstAmount, currency)}</span></div>` : ''}
    <div class="line"></div>
    <div class="row bold big"><span>GRAND TOTAL</span><span>${formatMoney(gst.grandTotal ?? bd.grandTotal ?? bill.totalSum ?? 0, currency)}</span></div>
    <div class="center" style="margin-top:4px"><span style="display:inline-block;padding:1px 8px;background:#000;color:#fff;font-weight:bold">${paidAll ? 'PAID' : 'UNPAID'}</span></div>
    <div class="line"></div>
    <div class="center">${escapeHtml(layout.customFooter || 'Thank You Visit Us Again!!!')}</div>
    ${upiQrBlockHtml(r, gst.grandTotal ?? bd.grandTotal ?? bill.totalSum ?? 0)}
  `;
  openPrintWindow(body);
}
