import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { sendError } from './bills.controller.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';
import { loadBooks } from '../../services/v2/supplierBooks.js';
import { ledgerView, summaryRow } from '../../services/v2/supplierLedger.js';

/** Supplier ledger and payments (spec 2026-10-05 §15.3). Routes: billGuards in stock.routes.js. */

export const fail = (status, message) => Object.assign(new Error(message), { status });
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** True only for a real calendar date written YYYY-MM-DD (rejects 2026-02-31, 2026-13-45). */
export function isRealYmd(s) {
  if (!YMD.test(String(s))) return false;
  const [y, m, d] = String(s).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export async function restaurantTz(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  return r?.settings?.timezone || 'Asia/Kolkata';
}

const ymdIn = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** from/to are whole days in the restaurant's timezone; `to` is inclusive. */
function rangeOf(q, tz, { defaultMonth }) {
  let { from, to } = q;
  if (!from && !to && defaultMonth) {
    const today = ymdIn(new Date(), tz);
    from = `${today.slice(0, 8)}01`;
    to = today;
  }
  for (const v of [from, to]) if (v && !isRealYmd(v)) throw fail(400, 'That date is not valid');
  if (from && to && from > to) throw fail(400, 'From date must be on or before to date');
  return {
    from: from ? dateRangeInTZ(String(from), tz).start : null,
    to: to ? dateRangeInTZ(String(to), tz).end : null,
    label: { from: from || null, to: to || null },
  };
}

async function oneSupplierBooks(restaurantId, supplierId) {
  if (!mongoose.isValidObjectId(supplierId)) throw fail(404, 'Supplier not found');
  const books = (await loadBooks(restaurantId, [supplierId])).get(String(supplierId));
  if (!books) throw fail(404, 'Supplier not found');
  return books;
}

export async function suppliersSummary(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const tz = await restaurantTz(restaurantId);
    const range = rangeOf(req.query || {}, tz, { defaultMonth: true });
    const now = new Date();
    const rows = [];
    for (const books of (await loadBooks(restaurantId)).values()) {
      const row = summaryRow({ ...books, from: range.from, to: range.to, now });
      if (row.isActive || row.balance !== 0) rows.push(row);
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    res.json({ suppliers: rows, range: range.label });
  } catch (err) { sendError(res, err, next); }
}

const money2 = (n) => (Number(n) || 0).toFixed(2);
/** CSV cell, quoted when needed. */
function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/**
 * Free text (labels carry expense notes) is defused: a = + - @ at the start
 * or after a "· " separator gets a leading ' so a spreadsheet never runs it.
 * Only the text column — numbers like -500.00 must stay numbers.
 */
const defuse = (s) => String(s).replace(/(^|·\s)([=+\-@])/g, "$1'$2");
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'supplier';
const KIND_LABEL = {
  opening: 'Opening balance', advance: 'Opening advance', bill: 'Bill', bill_void: 'Bill voided', delivery: 'Delivery',
  credit_purchase: 'Credit purchase', spot_purchase: 'Spot purchase', payment: 'Payment',
};

function toCsv(view, tz) {
  const rows = [['Date', 'Type', 'Details', 'Debit', 'Credit', 'Balance']];
  rows.push(['', 'Opening balance', '', '', '', money2(view.openingBalance)]);
  for (const e of view.entries) {
    rows.push([ymdIn(new Date(e.at), tz), KIND_LABEL[e.kind] || e.kind, defuse(e.label),
      e.debit ? money2(e.debit) : '', e.credit ? money2(e.credit) : '', money2(e.balance)]);
  }
  rows.push(['', 'Closing balance', '', money2(view.totals.debit), money2(view.totals.credit), money2(view.closingBalance)]);
  return `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
}

export async function supplierLedger(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const books = await oneSupplierBooks(restaurantId, req.params.supplierId);
    const tz = await restaurantTz(restaurantId);
    const range = rangeOf(req.query || {}, tz, { defaultMonth: false });
    const view = ledgerView({ ...books, from: range.from, to: range.to, now: new Date() });
    if (req.query?.format === 'csv') {
      const name = `ledger-${slug(books.supplier.name)}-${range.label.from || 'start'}-${range.label.to || ymdIn(new Date(), tz)}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return res.send(toCsv(view, tz));
    }
    res.json({ ...view, range: range.label });
  } catch (err) { sendError(res, err, next); }
}
