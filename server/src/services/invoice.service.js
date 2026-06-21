import PDFDocument from 'pdfkit';
import { isItemVoided } from './sessionBill.service.js';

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

  doc.fontSize(16).font('Helvetica-Bold').text(documentTitle, { align: 'center' });
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(10);

  doc.text('Supplier (Restaurant)', { continued: false });
  doc.text(supplierName);
  if (billLayout.addressLine) {
    doc.text(billLayout.addressLine);
  }
  doc.text(supplierAddress || '—');
  if (restaurant.gstin) doc.text(`GSTIN: ${restaurant.gstin}`);
  if (restaurant.state) doc.text(`State: ${restaurant.state}${restaurant.stateCode ? ` (Code: ${restaurant.stateCode})` : ''}`);
  doc.moveDown(0.5);

  if (isProforma) {
    doc.fontSize(9).fillColor('#666666').text('Proforma — not a serial tax invoice', { align: 'center' });
    doc.fillColor('#000000');
    doc.moveDown(0.25);
    doc.fontSize(10);
  }

  doc.text(`${invoiceNumberLabel}: ${invoiceNumber}`);
  doc.text(`Date: ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}`);
  doc.text(`Table: ${table.tableNumber}`);
  doc.text(`Customer: ${formatCustomerLine(customerName, customerPhone, table.tableNumber)}`);
  if (billing && billing.isB2B && billing.gstin) {
    doc.text(`Customer GSTIN: ${billing.gstin}`);
    if (billing.legalName) {
      doc.text(`Legal Name: ${billing.legalName}`);
    }
  }
  doc.text(`Place of supply: ${restaurant.state || '—'}`);
  doc.moveDown(0.5);

  let y = doc.y;
  const col1 = 50;
  const col2 = 250;
  const col3 = 320;
  const col4 = 380;
  doc.font('Helvetica-Bold');
  doc.text('Item', col1, y);
  doc.text('Qty', col2, y);
  doc.text('Rate', col3, y);
  doc.text('Amount', col4, y);
  doc.font('Helvetica');
  doc.moveDown(0.5);
  y = doc.y;

  let itemsRunningTotal = 0;
  for (const order of orders) {
    for (const item of order.items || []) {
      if (isItemVoided(item)) continue;
      const qty = item.quantity || 0;
      const rate = item.price || 0;
      const amount = qty * rate;
      itemsRunningTotal += amount;
      const itemDisplayName = item.variantLabel ? `${item.name || 'Item'} (${item.variantLabel})` : (item.name || 'Item');
      doc.text(String(itemDisplayName.slice(0, 40)), col1, y);
      doc.text(String(qty), col2, y);
      doc.text('₹' + rate.toFixed(2), col3, y);
      doc.text('₹' + amount.toFixed(2), col4, y);
      y += 18;
      if (y > 700) {
        doc.addPage();
        y = 40;
      }
    }
  }

  doc.moveDown(1);
  y = doc.y;
  doc.font('Helvetica');
  const subtotalLabel = billSummary ? 'Subtotal (items)' : 'Subtotal';
  const subtotalShown = billSummary ? billSummary.rawSubtotal : (gstBreakdown?.taxableValue ?? itemsRunningTotal);
  doc.text(`${subtotalLabel}:`, col3, y);
  doc.text('₹' + Number(subtotalShown).toFixed(2), col4, y);
  y += 18;

  if (billSummary && !billSummary.replacedOfferApplied && billSummary.offerDiscountTotal > 0) {
    doc.text('Offer discount:', col3, y);
    doc.text('- ₹' + Number(billSummary.offerDiscountTotal).toFixed(2), col4, y);
    y += 18;
  }
  if (billSummary && billSummary.manualDiscountAmount > 0) {
    doc.text('Manager discount:', col3, y);
    doc.text('- ₹' + Number(billSummary.manualDiscountAmount).toFixed(2), col4, y);
    y += 18;
  }

  // Charges block (billLayout-gated, default on)
  if (billSummary && billLayout.showCharges !== false && Array.isArray(billSummary.charges) && billSummary.charges.length) {
    for (const ch of billSummary.charges) {
      doc.moveDown(0.3); y = doc.y;
      doc.text(`${ch.name}:`, col3, y);
      doc.text('₹' + Number(ch.amount).toFixed(2), col4, y);
    }
    y = doc.y + 18;
  }

  doc.text('Taxable value:', col3, y);
  doc.text('₹' + Number(gstBreakdown?.taxableValue ?? subtotalShown).toFixed(2), col4, y);
  y += 20;

  if (gstBreakdown) {
    doc.text(`CGST @ ${(gstBreakdown.cgstPercent ?? 0).toFixed(1)}%:`, col3, y);
    doc.text('₹' + (gstBreakdown.cgstAmount ?? 0).toFixed(2), col4, y);
    y += 18;
    doc.text(`SGST @ ${(gstBreakdown.sgstPercent ?? 0).toFixed(1)}%:`, col3, y);
    doc.text('₹' + (gstBreakdown.sgstAmount ?? 0).toFixed(2), col4, y);
    y += 20;
  }

  doc.font('Helvetica-Bold');
  doc.text('Grand Total:', col3, y);
  doc.text('₹' + grandNum.toFixed(2), col4, y);
  doc.font('Helvetica');
  y += 18;

  // Round-off line (billLayout-gated, default on)
  if (billSummary && billLayout.showRoundOff !== false && billSummary.roundOff) {
    doc.text('Round off:', col3, y);
    doc.text('₹' + Number(billSummary.roundOff).toFixed(2), col4, y);
    y += 18;
  }

  doc.moveDown(0.5);
  doc.fontSize(9).text(rupeesInWords(grandNum), { align: 'left' });
  doc.moveDown(0.5);
  doc.fontSize(8).text(`SAC: ${SAC_CODE} (Restaurant service)`, { align: 'right' });

  // Payment information section
  if (paymentInfo) {
    doc.moveDown(0.5);
    doc.fontSize(9).font('Helvetica-Bold').text('Payment Details', { underline: true });
    doc.font('Helvetica').fontSize(9);
    const split = Array.isArray(paymentInfo.split) ? paymentInfo.split.filter((r) => r && Number(r.amount) > 0) : [];
    if (split.length > 0) {
      for (const row of split) {
        const label = STAFF_PAYMENT_LABEL[row.method] || row.method || 'Payment';
        doc.text(`${label}: ₹${Number(row.amount).toFixed(2)}`);
      }
      doc.text(`Status: ${paymentInfo.status === 'paid' ? 'Paid' : 'Unpaid'}`);
    } else {
      const methodLabel = { ...STAFF_PAYMENT_LABEL };
      doc.text(`Method: ${methodLabel[paymentInfo.method] || paymentInfo.method || 'Cash'}`);
      doc.text(`Status: ${paymentInfo.status === 'paid' ? 'Paid' : 'Unpaid'}`);
    }
    if (paymentInfo.gatewayPaymentId) {
      doc.text(`Transaction ID: ${paymentInfo.gatewayPaymentId}`);
    }
    if (paymentInfo.paidAt) {
      doc.text(`Paid at: ${new Date(paymentInfo.paidAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`);
    }
  }

  // UPI QR (billLayout-gated)
  const resolvedPaymentConfig = paymentConfig || restaurant.paymentConfig;
  const upiId = resolvedPaymentConfig?.upiId;
  if (billLayout.showUpiQr !== false && upiId) {
    const upiUri = `upi://pay?pa=${upiId}&pn=${encodeURIComponent(supplierName)}&am=${grandNum.toFixed(2)}&cu=INR`;
    doc.moveDown(0.5);
    doc.fontSize(9).font('Helvetica-Bold').text('Pay via UPI:', { align: 'left' });
    doc.font('Helvetica').fontSize(8).text(upiUri, { align: 'left' });
  }

  // Custom footer (billLayout-gated)
  if (billLayout.customFooter && typeof billLayout.customFooter === 'string' && billLayout.customFooter.trim()) {
    doc.moveDown(0.5);
    doc.fontSize(9).font('Helvetica').text(billLayout.customFooter.trim(), { align: 'center' });
  }

  doc.end();
  return bufferPromise;
}
