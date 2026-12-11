import mongoose from 'mongoose';
import SupplierPayment from '../../models/SupplierPayment.js';
// Registered here (not just imported wherever a caller happens to also need it) because
// .populate('supplierId', 'name') below needs the Supplier schema on this connection —
// a standalone caller like scripts/rebase-drawer-boundary.js (imports only ShiftReport,
// Restaurant, buildCloseReportFields) never imports Supplier itself, and would throw
// MissingSchemaError the first time a SupplierPayment falls inside its window.
import '../../models/Supplier.js';

/**
 * Supplier payments as money movements, for every cash computation. Deliberately
 * NOT flag-gated: money that already left must stay counted even if
 * flags.supplierCredit is switched off later.
 */
const r2 = (n) => Math.round((n || 0) * 100) / 100;

export async function supplierCashOut(restaurantId, { from, to, inclusiveEnd = false } = {}) {
  const match = { restaurantId: new mongoose.Types.ObjectId(String(restaurantId)), 'voided.isVoided': { $ne: true } };
  if (from || to) {
    match.paidAt = {};
    if (from) match.paidAt.$gte = from;
    if (to) match.paidAt[inclusiveEnd ? '$lte' : '$lt'] = to;
  }
  const rows = await SupplierPayment.find(match).select('amount mode cashSource paidAt supplierId').populate('supplierId', 'name').lean();
  let drawer = 0; let reserve = 0; let bank = 0;
  for (const p of rows) {
    if (p.mode === 'cash') { if (p.cashSource === 'reserve') reserve += p.amount; else drawer += p.amount; }
    else bank += p.amount;
  }
  return {
    drawer: r2(drawer), reserve: r2(reserve), bank: r2(bank),
    list: rows.map((p) => ({ id: String(p._id), supplierName: p.supplierId?.name || 'Supplier', amount: p.amount, mode: p.mode, cashSource: p.cashSource, at: p.paidAt })),
  };
}

export async function headOfficeSupplierOut(groupId, { from, to } = {}) {
  const match = { groupId: new mongoose.Types.ObjectId(String(groupId)), 'voided.isVoided': { $ne: true } };
  if (from || to) { match.paidAt = {}; if (from) match.paidAt.$gte = from; if (to) match.paidAt.$lt = to; }
  const agg = await SupplierPayment.aggregate([{ $match: match }, { $group: { _id: { $eq: ['$mode', 'cash'] }, total: { $sum: '$amount' } } }]);
  return { cash: r2(agg.find((a) => a._id === true)?.total), bank: r2(agg.find((a) => a._id === false)?.total) };
}
