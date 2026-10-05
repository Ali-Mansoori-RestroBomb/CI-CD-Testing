import SupplierInvoice from '../../models/v2/SupplierInvoice.js';
import { prefillLine } from './prefill.js';
import { buildBill } from './billCompute.js';
import { taxModeFor } from './billTax.js';

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

/**
 * PO lines are in stock units, so a gram item's unit cost is sub-rupee and
 * would round to nothing at 2 decimals. When the line has a pack size that
 * divides the delivery to ≤3 decimals, bill in the purchase unit instead
 * (2 packs at ₹17, not 1000 g at ₹0.03).
 */
function billedShape(line, arrived, unitCost) {
  const pack = Number(line.packSize);
  if (pack > 0) {
    const qty = arrived / pack;
    if (Math.abs(qty - r3(qty)) < 1e-9 && r3(qty) > 0) {
      return { billedQty: r3(qty), billedUnit: line.purchaseUnit || line.unit, packSize: pack, unitPrice: r2(unitCost * pack) };
    }
  }
  return { billedQty: arrived, billedUnit: line.unit, packSize: 1, unitPrice: r2(unitCost) };
}

/**
 * The bill a person attaches while receiving a PO (spec §5.5). Stock already
 * moved with the receipt, so the bill is stockPosted:false — posting it later
 * adds tax, MRP, the bill number and the file, and updates cost and memory.
 * Lines are in purchase units when the PO line's pack size divides the
 * delivery cleanly, otherwise in stock units with packSize 1.
 */
export async function createReceiptBill({ restaurantId, po, receipt, bill = {}, userId }) {
  const { taxMode } = await taxModeFor(restaurantId, po.supplierId ? String(po.supplierId) : null);
  const byLine = new Map(po.lines.map((l) => [String(l._id), l]));
  const lines = [];
  for (const rl of receipt.lines) {
    if (!(rl.arrived > 0)) continue;
    const line = byLine.get(String(rl.lineId));
    if (!line) continue;
    let gst = null;
    let hsn = null;
    try {
      const p = await prefillLine({ restaurantId, supplierId: po.supplierId ? String(po.supplierId) : null, ingredientId: String(line.ingredientId) });
      gst = p.gstRatePercent;
      hsn = p.hsnCode;
    } catch { /* an ingredient that vanished still gets a line; the person fixes it */ }
    lines.push({
      ingredientId: line.ingredientId, description: line.name,
      ...billedShape(line, rl.arrived, Number(rl.unitCost ?? line.unitCost ?? 0)), gstRatePercent: gst, hsnCode: hsn,
      match: { status: 'matched', by: 'user' },
    });
  }
  const built = buildBill({ lines, taxMode });
  const date = bill.invoiceDate ? new Date(bill.invoiceDate) : null;
  return SupplierInvoice.create({
    restaurantId, supplierId: po.supplierId || null, poId: po._id, receiptSeq: receipt.seq,
    invoiceNumber: bill.invoiceNumber ? String(bill.invoiceNumber).trim().slice(0, 60) : '',
    invoiceDate: date && !Number.isNaN(date.getTime()) ? date : null,
    source: 'po_receive', stockPosted: false, status: 'draft', taxMode,
    lines: built.lines, totals: built.totals, checks: built.checks, createdBy: userId,
  });
}
