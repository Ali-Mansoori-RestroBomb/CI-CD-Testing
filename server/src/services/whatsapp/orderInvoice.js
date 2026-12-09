import { computeSessionBill } from '../sessionBill.service.js';
import { generateInvoicePdf } from '../invoice.service.js';

/**
 * Build a tax-invoice PDF for a SINGLE order (e.g. a Fast POS / counter order that
 * has no TableSession). Reuses the same bill engine (computeSessionBill) and PDF
 * renderer (generateInvoicePdf) as the dine-in e-bill, so the receipt matches.
 *
 * Returns Promise<Buffer>.
 */
export function buildOrderInvoiceBuffer(order, restaurant, gstRatePercent) {
  const o = order?.toObject?.() ?? order;
  const gstBreakdown = computeSessionBill(null, [o], gstRatePercent);
  const billSummary = {
    rawSubtotal: gstBreakdown.rawSubtotal,
    offerDiscountTotal: gstBreakdown.offerDiscountTotal,
    manualDiscountAmount: gstBreakdown.manualDiscountAmount,
    replacedOfferApplied: gstBreakdown.replacedOfferApplied,
    charges: gstBreakdown.charges,
    chargesTotal: gstBreakdown.chargesTotal,
    roundOff: gstBreakdown.roundOff,
  };
  const paymentInfo = o.payment
    ? { method: o.payment.method || o.paymentMethod || null, status: o.payment.status || null }
    : null;
  return generateInvoicePdf({
    restaurant,
    table: { tableNumber: o.tokenNumber ?? 'Counter', label: 'Counter' },
    orders: [o],
    gstBreakdown,
    invoiceNumber: o.orderNumber || String(o.tokenNumber ?? 'Bill'),
    invoiceNumberLabel: 'Bill No',
    paymentInfo,
    billSummary,
    customerName: o.customerName || null,
    customerPhone: o.customerPhone || null,
  });
}
