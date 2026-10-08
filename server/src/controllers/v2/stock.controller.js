import mongoose from 'mongoose';
import SupplierInvoice from '../../models/v2/SupplierInvoice.js';
import Supplier from '../../models/Supplier.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import Restaurant from '../../models/Restaurant.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';

/**
 * Every v2 inventory controller starts here. Copied in shape from
 * inventory.controller.js so the two behave identically on a mismatch.
 */
export function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * 'out' | 'low' | 'ok' for one ingredient.
 *
 * A par of 0 means "no par set", not "par is zero", so such an ingredient can
 * be out but never low — otherwise every unconfigured ingredient in the outlet
 * would sit permanently in the Low-or-out group and the group would be noise.
 */
export function stockStatus(stock, par) {
  const s = Number(stock) || 0;
  const p = Number(par) || 0;
  if (s <= 0) return 'out';
  if (p > 0 && s <= p) return 'low';
  return 'ok';
}

const STATUS_RANK = { out: 0, low: 1, ok: 2 };

/**
 * GET /stock — the All stock home list.
 *
 * Low-or-out first is the whole point of the screen (spec §5.2: the stock
 * dashboard and the alerts inbox both collapse into this one group), so the
 * ordering is the server's job, not a client sort that a filter could undo.
 */
export async function listStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const docs = await Ingredient.find({ restaurantId, isActive: true })
      .select('name unit kind isPackaging stock par cost location countCadence yieldPercent '
        + 'purchaseUnit packSize packLabel supplierId suggestedPar suggestedParAt suggestedParBasis '
        + 'hsnCode gstRatePercent gstRateSource')
      .lean();

    const rows = docs.map((d) => {
      const stock = round3(d.stock);
      return {
        _id: String(d._id),
        name: d.name,
        unit: d.unit,
        kind: d.kind || 'bought',
        isPackaging: !!d.isPackaging,
        stock,
        par: round3(d.par),
        cost: Number(d.cost) || 0,
        location: d.location || 'unassigned',
        countCadence: d.countCadence || 'weekly',
        yieldPercent: Number(d.yieldPercent) || 100,
        // Buying details (Task 13) — carried through so the details sheet can
        // prefill them. Without this, "edit sends the whole form on every
        // save" (IngredientDetailsSheet's own rule) would blank an existing
        // supplier/pack on the very next unrelated save.
        purchaseUnit: d.purchaseUnit || '',
        packSize: d.packSize != null ? d.packSize : '',
        packLabel: d.packLabel || '',
        supplierId: d.supplierId ? String(d.supplierId) : null,
        // GST (spec 2026-10-05 §5.2) — carried through for the same reason as
        // the buying details above: the details sheet sends its whole form.
        hsnCode: d.hsnCode || '',
        gstRatePercent: d.gstRatePercent ?? null,
        gstRateSource: d.gstRateSource ?? null,
        // The Brain's nightly par suggestion (par_suggester.py, Growth+). The
        // client decides whether to show it; the server just reports it.
        suggestedPar: d.suggestedPar != null ? round3(d.suggestedPar) : null,
        suggestedParAt: d.suggestedParAt || null,
        suggestedParBasis: d.suggestedParBasis || null,
        // The rounded figure the page shows, not the raw float: delta writes leave
        // noise (3.0000000000000004), which put an item shown "2 kg · par 2" in OK.
        status: stockStatus(stock, round3(d.par)),
        value: round2(stock * (Number(d.cost) || 0)),
      };
    });

    rows.sort((a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      a.name.localeCompare(b.name));

    res.json({
      rows,
      summary: {
        total: rows.length,
        outCount: rows.filter((r) => r.status === 'out').length,
        lowCount: rows.filter((r) => r.status === 'low').length,
        valueOnShelf: round2(rows.reduce((sum, r) => sum + r.value, 0)),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /stock/:ingredientId/history — filtered, cursor-paged ledger rows with a source.
 *
 * The count screen asks an operator to reconcile a number against a shelf. When
 * the two disagree the only useful next question is "what moved this?", and
 * Reports is two slices away. Fifty rows is a few days of a busy ingredient.
 */
const HISTORY_TYPES = new Set(['purchase', 'consumption', 'waste', 'adjustment', 'production']);
const badRequest = (res, error) => res.status(400).json({ error });

/** A YYYY-MM-DD in the outlet's timezone → [start, end); null when malformed. */
function dayRange(s, timeZone) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return null;
  try { return dateRangeInTZ(String(s), timeZone); } catch { return null; }
}

// Cursor = "<createdAt ms>_<_id>" of the last row on the page.
const encodeCursor = (row) => `${new Date(row.createdAt).getTime()}_${row._id}`;
function decodeCursor(s) {
  const m = /^(\d+)_([0-9a-f]{24})$/.exec(String(s));
  return m ? { at: new Date(Number(m[1])), id: new mongoose.Types.ObjectId(m[2]) } : null;
}

/** Where each ledger row came from: the bill (with supplier and file), the PO, or nothing. */
async function resolveSources(rows) {
  const ids = (types) => [...new Set(rows.filter((r) => types.includes(r.referenceType) && r.referenceId).map((r) => String(r.referenceId)))];
  const billIds = ids(['supplier_invoice', 'supplier_invoice_void']);
  const poIds = ids(['purchase_order']);
  const [bills, pos] = await Promise.all([
    billIds.length ? SupplierInvoice.find({ _id: { $in: billIds } }).select('invoiceNumber supplierId supplierNameRaw files.url').lean() : [],
    poIds.length ? PurchaseOrderV2.find({ _id: { $in: poIds } }).select('poNumber receipts.at receipts.invoiceId').lean() : [],
  ]);
  // Each delivery of a PO has its own receipt and maybe its own bill (F4).
  const receiptBillIds = [...new Set(pos.flatMap((p) => (p.receipts || []).map((rc) => rc.invoiceId && String(rc.invoiceId)).filter(Boolean)))];
  const receiptBills = receiptBillIds.length
    ? await SupplierInvoice.find({ _id: { $in: receiptBillIds }, status: { $ne: 'voided' } }).select('invoiceNumber files.url').lean()
    : [];
  const receiptBillById = new Map(receiptBills.map((b) => [String(b._id), b]));
  /** The bill of the receipt that produced this row: the latest receipt at or before it. */
  const billForPoRow = (po, row) => {
    const at = new Date(row.createdAt).getTime();
    let best = null;
    for (const rc of po.receipts || []) {
      const t = new Date(rc.at).getTime();
      if (t <= at && (!best || t >= new Date(best.at).getTime())) best = rc;
    }
    return best?.invoiceId ? receiptBillById.get(String(best.invoiceId)) || null : null;
  };
  const supplierIds = [...new Set(bills.map((b) => b.supplierId && String(b.supplierId)).filter(Boolean))];
  const suppliers = supplierIds.length ? await Supplier.find({ _id: { $in: supplierIds } }).select('name').lean() : [];
  const supplierName = new Map(suppliers.map((s) => [String(s._id), s.name]));
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  const poById = new Map(pos.map((p) => [String(p._id), p]));

  return rows.map((r) => {
    const ref = r.referenceId ? String(r.referenceId) : null;
    let source = null;
    if ((r.referenceType === 'supplier_invoice' || r.referenceType === 'supplier_invoice_void') && billById.has(ref)) {
      const b = billById.get(ref);
      const who = (b.supplierId && supplierName.get(String(b.supplierId))) || b.supplierNameRaw;
      const voided = r.referenceType === 'supplier_invoice_void';
      source = {
        kind: voided ? 'bill_void' : 'bill',
        label: `${voided ? 'Voided bill' : 'Bill'} ${b.invoiceNumber || '(no number)'}${who ? ` · ${who}` : ''}`,
        billId: ref,
        fileUrl: b.files?.[0]?.url ?? null,
      };
    } else if (r.referenceType === 'purchase_order' && poById.has(ref)) {
      const pb = billForPoRow(poById.get(ref), r);
      source = {
        kind: 'po', poId: ref,
        label: `PO ${poById.get(ref).poNumber}${pb ? ` · Bill ${pb.invoiceNumber || '(no number)'}` : ''}`,
        ...(pb ? { billId: String(pb._id), fileUrl: pb.files?.[0]?.url ?? null } : {}),
      };
    } else if (r.referenceType === 'expense' || r.referenceType === 'expense_void') {
      source = { kind: 'expense', label: r.referenceType === 'expense' ? 'Expense' : 'Voided expense' };
    } else if (r.referenceType === 'manual') {
      source = { kind: 'manual', label: 'Added by hand' };
    }
    return { ...r, source };
  });
}

export async function ingredientHistory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { ingredientId } = req.params;
    if (!mongoose.isValidObjectId(ingredientId)) return badRequest(res, 'Ingredient not found');
    const q = req.query || {};
    const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
    const filter = { restaurantId, ingredientId };
    if (q.type) {
      if (!HISTORY_TYPES.has(q.type)) return badRequest(res, 'Unknown history type');
      filter.type = q.type;
    }
    if (q.from || q.to) {
      const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
      const tz = r?.settings?.timezone || 'Asia/Kolkata';
      filter.createdAt = {};
      if (q.from) { const d = dayRange(q.from, tz); if (!d) return badRequest(res, 'That date is not valid'); filter.createdAt.$gte = d.start; }
      if (q.to) { const d = dayRange(q.to, tz); if (!d) return badRequest(res, 'That date is not valid'); filter.createdAt.$lt = d.end; }
    }
    if (q.before) {
      const c = decodeCursor(q.before);
      if (!c) return badRequest(res, 'That page link is not valid');
      filter.$or = [{ createdAt: { $lt: c.at } }, { createdAt: c.at, _id: { $lt: c.id } }];
    }
    const found = await StockLog.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .select('type quantity unitCost referenceType referenceId reason note createdAt performedBy')
      .lean();
    const page = found.slice(0, limit);
    const rows = await resolveSources(page);
    res.json({ rows, nextCursor: found.length > limit ? encodeCursor(page.at(-1)) : null });
  } catch (err) {
    next(err);
  }
}
