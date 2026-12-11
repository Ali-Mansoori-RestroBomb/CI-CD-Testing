import mongoose from 'mongoose';
import Supplier from '../../models/Supplier.js';
import SupplierInvoice from '../../models/v2/SupplierInvoice.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import Expense from '../../models/Expense.js';
import { billPaymentMap } from './supplierLedger.js';

/**
 * Everything the supplier ledger reads (spec §15.1), four queries for any
 * number of suppliers. supplierIds null = every supplier of the restaurant.
 */
export async function loadBooks(restaurantId, supplierIds = null) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const sFilter = { restaurantId: rid };
  if (supplierIds) sFilter._id = { $in: supplierIds.map((id) => new mongoose.Types.ObjectId(String(id))) };
  const suppliers = await Supplier.find(sFilter)
    .select('name isActive openingBalance openingBalanceAt paymentTermsDays createdAt').lean();
  const ids = suppliers.map((s) => s._id);
  const [bills, pos, expenses] = await Promise.all([
    SupplierInvoice.find({ restaurantId: rid, supplierId: { $in: ids }, status: { $in: ['posted', 'voided'] }, postedAt: { $ne: null } })
      .select('supplierId invoiceNumber invoiceDate dueDate status postedAt voidedAt poId receiptSeq totals.grandTotal totals.taxable').lean(),
    PurchaseOrderV2.find({ restaurantId: rid, supplierId: { $in: ids }, $or: [{ 'receipts.0': { $exists: true } }, { 'lines.receivedQty': { $gt: 0 } }] })
      .select('supplierId poNumber lines._id lines.unitCost lines.receivedQty receipts createdAt updatedAt').lean(),
    Expense.find({ restaurantId: rid, supplierId: { $in: ids }, type: 'expense', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' } })
      .select('supplierId amount occurredAt paymentMode notes poId invoiceAllocations inventoryItems approval.status').lean(),
  ]);
  const out = new Map(suppliers.map((s) => [String(s._id), { supplier: s, bills: [], pos: [], expenses: [] }]));
  for (const b of bills) out.get(String(b.supplierId))?.bills.push(b);
  for (const p of pos) out.get(String(p.supplierId))?.pos.push(p);
  for (const e of expenses) out.get(String(e.supplierId))?.expenses.push(e);
  return out;
}

/** Computed paid/outstanding for every posted bill of these suppliers (spec §15.2). */
export async function billPayments(restaurantId, supplierIds) {
  const result = new Map();
  if (!supplierIds.length) return result;
  for (const books of (await loadBooks(restaurantId, supplierIds)).values()) {
    for (const [id, p] of billPaymentMap(books)) result.set(id, p);
  }
  return result;
}
