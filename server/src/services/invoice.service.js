import PDFDocument from 'pdfkit';
import { isItemVoided, mergeBillLines } from './sessionBill.service.js';
import { printableVariant } from './printer.service.js';

const SAC_CODE = '9963'; // Restaurant service

function numberToWords(n) {
  if (n === 0) return '';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  if (n < 10) return ones[n];
  if (n < 20) return teens[n - 10];
  if (n < 100) return (tens[Math.floor(n / 10)] + ' ' + ones[n % 10]).trim();
  if (n < 1000) return (ones[Math.floor(n / 100)] + ' Hundred ' + numberToWords(n % 100)).trim();
  if (n < 100000) return (numberToWords(Math.floor(n / 1000)) + ' Thousand ' + numberToWords(n % 1000)).trim();
  if (n < 10000000) return (numberToWords(Math.floor(n / 100000)) + ' Lakh ' + numberToWords(n % 100000)).trim();
  return (numberToWords(Math.floor(n / 10000000)) + ' Crore ' + numberToWords(n % 10000000)).trim();
}

function rupeesInWords(num) {
  const n = Math.floor(Number(num));
  if (n === 0) return 'Zero rupees only';
  const words = numberToWords(n).trim();
  return words ? words + ' rupees only' : 'Zero rupees only';
}

const STAFF_PAYMENT_LABEL = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  online: 'Online',
  manual: 'Manual',
  razorpay: 'Online (Razorpay)',
  cashfree: 'Online (Cashfree)',
  phonepe: 'Online (PhonePe)',
  paytm: 'Online (Paytm)',
};

function formatCustomerLine(customerName, customerPhone, tableNumber) {
  const parts = [];
  if (customerName) parts.push(customerName);
  if (customerPhone) parts.push(customerPhone);
  if (parts.length) return parts.join(' · ');
  return `Walk-in / Table ${tableNumber}`;
}

/**
 * @param {object} [billSummary] - When set, PDF shows offer + manager discount lines before GST.
 */
export function generateInvoicePdf({
  restaurant,
  table,
  orders,
  gstBreakdown,
  invoiceNumber,
  paymentInfo,
  billSummary = null,
  customerName = null,
  customerPhone = null,
  documentTitle = 'TAX INVOICE',
  invoiceNumberLabel = 'Invoice No',
  isProforma = false,
  billing = null,
  paymentConfig = null,
}) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const bufferPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const billLayout = restaurant.settings?.billLayout || {};
  const supplierName = billLayout.businessName || restaurant.legalName || restaurant.name;
  const addressParts = [restaurant.address, restaurant.addressLine2, restaurant.city, restaurant.state, restaurant.pincode].filter(Boolean);
  const supplierAddress = addressParts.join(', ');
  const grandNum = Number(gstBreakdown?.grandTotal ?? 0);

  // ── Design system ─────────────────────────────────────────────────────────
  // PDFKit's built-in fonts have no ₹ glyph, so money uses "Rs." + Indian grouping.
  const money = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const PAGE_W = doc.page.width;      // 595.28 (A4)
  const M = 40;                        // page margin
  const RIGHT = PAGE_W - M;            // 555.28
  const INK = '#0f172a', BODY = '#334155', MUTED = '#64748b', LINE = '#e2e8f0';
  const ACCENT = '#ea580c', HEADER_BG = '#0f172a', TH_BG = '#f1f5f9', ZEBRA = '#f8fafc';

  // ── Header band ───────────────────────────────────────────────────────────
  doc.rect(0, 0, PAGE_W, 96).fill(HEADER_BG);
  doc.rect(0, 96, PAGE_W, 4).fill(ACCENT);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text(String(supplierName).slice(0, 42), M, 26, { width: 320, lineBreak: false });
  doc.font('Helvetica').fontSize(8.5).fillColor('#cbd5e1');
  if (supplierAddress || billLayout.addressLine) doc.text(billLayout.addressLine || supplierAddress, M, 55, { width: 320 });
  if (restaurant.gstin) doc.text(`GSTIN: ${restaurant.gstin}`, M, 71, { width: 320 });
  // right meta inside band
  doc.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff').text(String(documentTitle).toUpperCase(), RIGHT - 230, 30, { width: 230, align: 'right', characterSpacing: 1.5 });
  doc.font('Helvetica').fontSize(9).fillColor('#e2e8f0');
  const dateStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  doc.text(`${invoiceNumberLabel}: ${invoiceNumber}`, RIGHT - 230, 55, { width: 230, align: 'right' });
  doc.text(`Date: ${dateStr}`, RIGHT - 230, 68, { width: 230, align: 'right' });

  if (isProforma) {
    doc.fillColor(ACCENT).font('Helvetica-Bold').fontSize(8).text('PROFORMA — NOT A SERIAL TAX INVOICE', M, 108, { width: RIGHT - M, align: 'center', characterSpacing: 0.5 });
  }

  // ── Bill-to / meta strip ──────────────────────────────────────────────────
  let y = 124;
  doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text('BILLED TO', M, y, { characterSpacing: 0.5 });
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK).text(customerName || `Table ${table.tableNumber}`, M, y + 12, { width: 300 });
  const billToSub = [customerPhone, table.tableNumber != null ? `Table ${table.tableNumber}` : null].filter(Boolean).join('   ·   ');
  doc.font('Helvetica').fontSize(9).fillColor(BODY).text(billToSub || 'Walk-in', M, y + 28, { width: 300 });
  if (billing && billing.isB2B && billing.gstin) {
    doc.fontSize(8.5).fillColor(MUTED).text(`GSTIN: ${billing.gstin}${billing.legalName ? `  ·  ${billing.legalName}` : ''}`, M, doc.y + 1, { width: 300 });
  }
  // right column: place of supply + PAID badge
  doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(`Place of supply: ${restaurant.state || '—'}`, RIGHT - 220, y, { width: 220, align: 'right' });
  if (paymentInfo?.status === 'paid') {
    const bw = 62, bh = 20, bx = RIGHT - bw, by = y + 16;
    doc.roundedRect(bx, by, bw, bh, 4).fill('#dcfce7');
    doc.fillColor('#15803d').font('Helvetica-Bold').fontSize(9.5).text('PAID', bx, by + 5.5, { width: bw, align: 'center', characterSpacing: 1 });
  }

  // ── Items table ───────────────────────────────────────────────────────────
  // Columns: item(left) | qty(right) | rate(right) | amount(right)
  const COL = { item: 48, qtyR: 300, qtyW: 44, rateR: 350, rateW: 100, amtR: 455, amtW: 100 };
  let ty = 188;
  const drawTableHeader = () => {
    doc.rect(M, ty, RIGHT - M, 22).fill(TH_BG);
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED);
    doc.text('ITEM', COL.item, ty + 7, { characterSpacing: 0.5 });
    doc.text('QTY', COL.qtyR, ty + 7, { width: COL.qtyW, align: 'right' });
    doc.text('RATE', COL.rateR, ty + 7, { width: COL.rateW, align: 'right' });
    doc.text('AMOUNT', COL.amtR, ty + 7, { width: COL.amtW, align: 'right' });
    ty += 22;
  };
  drawTableHeader();

  let itemsRunningTotal = 0;
  let zebra = false;
  // One row per dish across every round, not one per punch — see mergeBillLines.
  for (const item of mergeBillLines((orders || []).flatMap((o) => o?.items || []))) {
    if (isItemVoided(item)) continue;
    const qty = item.quantity || 0;
    const rate = item.price || 0;
    const amount = qty * rate;
    itemsRunningTotal += amount;
    const pdfVariant = printableVariant(item);
    const itemDisplayName = pdfVariant ? `${item.name || 'Item'} (${pdfVariant})` : (item.name || 'Item');
    const rowH = 20;
    if (zebra) { doc.rect(M, ty, RIGHT - M, rowH).fill(ZEBRA); }
    zebra = !zebra;
    doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(String(itemDisplayName).slice(0, 46), COL.item, ty + 6, { width: COL.qtyR - COL.item - 8, lineBreak: false });
    doc.fillColor(BODY);
    doc.text(String(qty), COL.qtyR, ty + 6, { width: COL.qtyW, align: 'right' });
    doc.text(money(rate), COL.rateR, ty + 6, { width: COL.rateW, align: 'right' });
    doc.font('Helvetica-Bold').fillColor(INK).text(money(amount), COL.amtR, ty + 6, { width: COL.amtW, align: 'right' });
    ty += rowH;
    if (ty > 720) { doc.addPage(); ty = 40; drawTableHeader(); zebra = false; }
  }
  doc.moveTo(M, ty).lineTo(RIGHT, ty).lineWidth(0.5).strokeColor(LINE).stroke();

  // ── Totals block (right-aligned, no overlap) ──────────────────────────────
  ty += 12;
  const LBL_X = 315, LBL_W = 130, VAL_X = 450, VAL_W = RIGHT - VAL_X;
  const totalRow = (label, value, opts = {}) => {
    const rh = opts.big ? 26 : 17;
    if (opts.fill) doc.rect(LBL_X, ty - 3, RIGHT - LBL_X, rh).fill(opts.fill);
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.big ? 11.5 : 9.5).fillColor(opts.color || (opts.bold ? INK : MUTED));
    const oy = opts.big ? ty + 5 : ty;
    doc.text(label, LBL_X, oy, { width: LBL_W, align: 'right' });
    doc.fillColor(opts.color || (opts.bold ? INK : BODY));
    doc.text(value, VAL_X, oy, { width: VAL_W, align: 'right' });
    ty += rh;
  };

  const subtotalLabel = billSummary ? 'Subtotal (items)' : 'Subtotal';
  const subtotalShown = billSummary ? billSummary.rawSubtotal : (gstBreakdown?.taxableValue ?? itemsRunningTotal);
  totalRow(subtotalLabel, money(subtotalShown));
  if (billSummary && !billSummary.replacedOfferApplied && billSummary.offerDiscountTotal > 0) {
    totalRow('Offer discount', '- ' + money(billSummary.offerDiscountTotal), { color: ACCENT });
  }
  if (billSummary && billSummary.manualDiscountAmount > 0) {
    totalRow('Manager discount', '- ' + money(billSummary.manualDiscountAmount), { color: ACCENT });
  }
  if (billSummary && billLayout.showCharges !== false && Array.isArray(billSummary.charges) && billSummary.charges.length) {
    for (const ch of billSummary.charges) totalRow(ch.name, money(ch.amount));
  }
  // Only show tax rows when GST is actually applied (rate > 0). GST off → direct total.
  const hasGst = (gstBreakdown?.totalTax ?? 0) > 0
    || (gstBreakdown?.cgstPercent ?? 0) > 0
    || (gstBreakdown?.sgstPercent ?? 0) > 0;
  if (hasGst) {
    totalRow('Taxable value', money(gstBreakdown?.taxableValue ?? subtotalShown));
    totalRow(`CGST @ ${(gstBreakdown.cgstPercent ?? 0).toFixed(1)}%`, money(gstBreakdown.cgstAmount ?? 0));
    totalRow(`SGST @ ${(gstBreakdown.sgstPercent ?? 0).toFixed(1)}%`, money(gstBreakdown.sgstAmount ?? 0));
  }
  if (billSummary && billLayout.showRoundOff !== false && billSummary.roundOff) {
    totalRow('Round off', money(billSummary.roundOff));
  }
  ty += 4;
  totalRow('Grand Total', money(grandNum), { bold: true, big: true, fill: INK, color: '#ffffff' });

  // amount in words (left, under the items)
  doc.font('Helvetica-Oblique').fontSize(9).fillColor(MUTED).text(
    `Amount in words: ${rupeesInWords(grandNum)}`, M, ty - 24, { width: 250 });
  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(`SAC: ${SAC_CODE} · Restaurant service`, M, ty - 10, { width: 250 });

  ty += 14;

  // ── Payment details ───────────────────────────────────────────────────────
  if (paymentInfo) {
    doc.moveTo(M, ty).lineTo(RIGHT, ty).lineWidth(0.5).strokeColor(LINE).stroke();
    ty += 10;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text('PAYMENT DETAILS', M, ty, { characterSpacing: 0.5 });
    ty += 14;
    doc.font('Helvetica').fontSize(9).fillColor(BODY);
    const split = Array.isArray(paymentInfo.split) ? paymentInfo.split.filter((r) => r && Number(r.amount) > 0) : [];
    if (split.length > 0) {
      for (const row of split) {
        doc.text(`${STAFF_PAYMENT_LABEL[row.method] || row.method || 'Payment'}: ${money(row.amount)}`, M, ty); ty += 13;
      }
    } else {
      doc.text(`Method: ${STAFF_PAYMENT_LABEL[paymentInfo.method] || paymentInfo.method || 'Cash'}`, M, ty); ty += 13;
    }
    doc.text(`Status: ${paymentInfo.status === 'paid' ? 'Paid' : 'Unpaid'}`, M, ty); ty += 13;
    if (paymentInfo.gatewayPaymentId) { doc.text(`Transaction ID: ${paymentInfo.gatewayPaymentId}`, M, ty); ty += 13; }
    if (paymentInfo.paidAt) { doc.text(`Paid at: ${new Date(paymentInfo.paidAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`, M, ty); ty += 13; }
  }

  // UPI (billLayout-gated)
  const resolvedPaymentConfig = paymentConfig || restaurant.paymentConfig;
  const upiId = resolvedPaymentConfig?.upiId;
  if (billLayout.showUpiQr !== false && upiId) {
    ty += 6;
    const upiUri = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(supplierName)}&am=${grandNum.toFixed(2)}&cu=INR`;
    doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text('Pay via UPI', M, ty); ty += 12;
    doc.font('Helvetica').fontSize(7.5).fillColor(BODY).text(upiUri, M, ty, { width: RIGHT - M }); ty += 12;
  }

  // ── Footer (placed right after content; pinned to bottom only if room remains) ──
  const footer = (billLayout.customFooter && String(billLayout.customFooter).trim()) || 'Thank you! We hope to see you again.';
  const bottomPin = doc.page.height - 64;
  const fy = ty + 24 <= bottomPin ? bottomPin : ty + 24;
  if (fy + 22 <= doc.page.height - 40) {
    doc.moveTo(M, fy).lineTo(RIGHT, fy).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(footer, M, fy + 10, { width: RIGHT - M, align: 'center' });
  } else {
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(footer, M, ty + 16, { width: RIGHT - M, align: 'center' });
  }

  doc.end();
  return bufferPromise;
}
