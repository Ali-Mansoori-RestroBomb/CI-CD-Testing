/**
 * Browser print: hidden iframe + window.print().
 * Works with any OS-configured printer. The browser always shows the print UI — silent “print to default” is not allowed on the web.
 */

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
export function printOrderReceiptViaBrowser(order, restaurant, type = 'order') {
  if (!order) throw new Error('No order to print');
  const r = restaurant || {};
  const settings = r.settings || {};
  const currency = settings.currency || 'INR';
  const title = type === 'bill' ? 'BILL' : 'RECEIPT';
  const name = r.name || 'Restaurant';
  const addr = [r.address, r.city, r.pincode].filter(Boolean).join(', ');
  const items = order.items || [];
  const lines = items
    .map((item) => {
      if (item?.billAdjustment?.voided) {
        return `<div class="row muted"><span>${escapeHtml(item.name)} (void)</span><span>${formatMoney(0, currency)}</span></div>`;
      }
      const q = Number(item.quantity) || 0;
      const p = Number(item.price) || 0;
      const line = q * p;
      return `<div class="row"><span>${q}× ${escapeHtml(item.name)}</span><span>${formatMoney(line, currency)}</span></div>`;
    })
    .join('');

  const sub = order.subtotal ?? items.reduce((s, it) => s + (it?.billAdjustment?.voided ? 0 : (Number(it.quantity) || 0) * (Number(it.price) || 0)), 0);
  const disc = Number(order.discountAmount) || 0;
  const gst = Number(order.gstAmount) || 0;
  const total = order.total ?? sub - disc + gst;

  const body = `
    <div class="center bold">${escapeHtml(name)}</div>
    ${addr ? `<div class="center muted">${escapeHtml(addr)}</div>` : ''}
    <div class="line"></div>
    <div class="center bold">${title}</div>
    <div>Order: ${escapeHtml(String(order.orderNumber ?? order._id ?? ''))}</div>
    <div class="muted">${formatDate(order.createdAt)}</div>
    <div class="line"></div>
    ${lines || '<div class="muted">No items</div>'}
    <div class="line"></div>
    <div class="row"><span>Subtotal</span><span>${formatMoney(sub, currency)}</span></div>
    ${disc > 0 ? `<div class="row"><span>Discount</span><span>-${formatMoney(disc, currency)}</span></div>` : ''}
    ${gst > 0 ? `<div class="row"><span>GST</span><span>${formatMoney(gst, currency)}</span></div>` : ''}
    <div class="row bold"><span>Total</span><span>${formatMoney(total, currency)}</span></div>
    <div class="line"></div>
    <div class="center muted">Thank you</div>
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
  const currency = settings.currency || 'INR';
  const name = r.name || 'Restaurant';
  const legal = r.legalName && r.legalName !== name ? r.legalName : '';
  const addr = [r.address, r.addressLine2, r.city, r.state, r.pincode].filter(Boolean).join(', ');
  const gstin = r.gstin ? `GSTIN: ${escapeHtml(r.gstin)}` : '';

  const bd = bill.billBreakdown || {};
  const gst = bill.gstBreakdown || bd;

  const itemBlocks = (bill.orders || [])
    .map((order) => {
      const head = `<div class="bold">Order #${escapeHtml(String(order.orderNumber ?? ''))}</div>`;
      const lines = (order.items || [])
        .map((item) => {
          if (item?.billAdjustment?.voided) {
            return `<div class="row muted"><span>${escapeHtml(item.name)} (void)</span><span>${formatMoney(0, currency)}</span></div>`;
          }
          const q = Number(item.quantity) || 0;
          const p = Number(item.price) || 0;
          return `<div class="row"><span>${q}× ${escapeHtml(item.name)}</span><span>${formatMoney(q * p, currency)}</span></div>`;
        })
        .join('');
      return head + lines;
    })
    .join('<div class="line"></div>');

  const offerDisc = Number(bd.offerDiscountTotal) || 0;
  const manualDisc = Number(bd.manualDiscountAmount) || 0;
  const md = bill.manualDiscount;

  const payLines = [];
  const paidOrders = (bill.orders || []).filter((o) => o.payment?.status === 'paid');
  if (paidOrders.length === (bill.orders || []).length && (bill.orders || []).length > 0) {
    payLines.push('<div class="row"><span>Payment</span><span>Paid</span></div>');
  }

  const body = `
    <div class="center bold">${escapeHtml(name)}</div>
    ${legal ? `<div class="center muted">${escapeHtml(legal)}</div>` : ''}
    ${addr ? `<div class="center muted">${escapeHtml(addr)}</div>` : ''}
    ${gstin ? `<div class="center muted">${gstin}</div>` : ''}
    <div class="line"></div>
    <div class="center bold">INVOICE</div>
    <div>Table: ${escapeHtml(String(bill.tableNumber ?? ''))}</div>
    ${
      bill.customerName || bill.customerPhone
        ? `<div>${escapeHtml([bill.customerName, bill.customerPhone].filter(Boolean).join(' · '))}</div>`
        : ''
    }
    <div class="muted">${formatDate(new Date())}</div>
    <div class="line"></div>
    ${itemBlocks || '<div class="muted">No items</div>'}
    <div class="line"></div>
    <div class="row"><span>Subtotal (items)</span><span>${formatMoney(bd.rawSubtotal ?? bill.subtotalSum ?? 0, currency)}</span></div>
    ${offerDisc > 0 && !md?.replacedOffer ? `<div class="row"><span>Offer discount</span><span>-${formatMoney(offerDisc, currency)}</span></div>` : ''}
    ${manualDisc > 0 ? `<div class="row"><span>Manager discount</span><span>-${formatMoney(manualDisc, currency)}</span></div>` : ''}
    ${md?.replacedOffer && offerDisc > 0 ? `<div class="row muted"><span>(Offer replaced by manual)</span><span></span></div>` : ''}
    ${((gst.totalTax ?? 0) > 0 || (gst.cgstAmount ?? 0) > 0 || (gst.sgstAmount ?? 0) > 0) ? `<div class="row"><span>Taxable</span><span>${formatMoney(gst.taxableValue ?? bd.taxableValue ?? 0, currency)}</span></div>` : ''}
    ${(gst.cgstAmount ?? 0) > 0 ? `<div class="row"><span>CGST ${(gst.cgstPercent ?? 0).toFixed(2)}%</span><span>${formatMoney(gst.cgstAmount, currency)}</span></div>` : ''}
    ${(gst.sgstAmount ?? 0) > 0 ? `<div class="row"><span>SGST ${(gst.sgstPercent ?? 0).toFixed(2)}%</span><span>${formatMoney(gst.sgstAmount, currency)}</span></div>` : ''}
    ${(gst.totalTax ?? 0) > 0 ? `<div class="row"><span>Total tax</span><span>${formatMoney(gst.totalTax, currency)}</span></div>` : ''}
    ${payLines.join('')}
    <div class="line"></div>
    <div class="row bold"><span>Grand total</span><span>${formatMoney(gst.grandTotal ?? bd.grandTotal ?? bill.totalSum ?? 0, currency)}</span></div>
    <div class="line"></div>
    <div class="center muted">Thank you</div>
  `;
  openPrintWindow(body);
}
