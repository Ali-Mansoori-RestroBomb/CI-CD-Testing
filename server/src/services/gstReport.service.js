/**
 * GST report data assembly.
 *
 * Loads orders for an inclusive [fromYmd, toYmd] calendar window in the restaurant's
 * timezone, partitions them into Direct Sales (B2C/B2B), Aggregator (info),
 * and Cancelled / Voided (info) sections, and returns a structured payload.
 *
 * Tax math is delegated to `computeSessionBill` from sessionBill.service.js
 * (the single source of truth for offer/manual-discount/GST math). Counter
 * and direct-delivery orders synthesise a minimal session-like object so the
 * helper can be reused with no special-case math here.
 *
 * Money values in returned buckets are rounded to 2 decimals.
 */
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { computeSessionBill, isItemVoided } from './sessionBill.service.js';

// Lazy model lookups so this module can be imported before mongoose connects
// (matters in the test runner where models are registered after import).
const Order = () => mongoose.model('Order');
const Restaurant = () => mongoose.model('Restaurant');
const TableSession = () => mongoose.model('TableSession');

const round2 = (n) => Math.round(n * 100) / 100;

// TZ-aware date/time formatters. The CSV/PDF renderers must show timestamps as
// observed in the restaurant's local timezone (e.g. a 13:00 IST bill should
// render `13:00`, not `07:30` UTC). Both renderers consume these helpers.
function fmtDateInTZ(d, tz) {
  // en-CA gives YYYY-MM-DD natively; e.g. "2026-04-30"
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(new Date(d));
}

function fmtTimeInTZ(d, tz) {
  // en-GB + hourCycle h23 gives HH:MM 24-hour.
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return fmt.format(new Date(d));
}

function emptyBucket() {
  return { bills: 0, taxable: 0, cgst: 0, sgst: 0, totalTax: 0, grandTotal: 0 };
}
function addToBucket(b, row) {
  b.bills += 1;
  b.taxable += row.taxable;
  b.cgst += row.cgst;
  b.sgst += row.sgst;
  b.totalTax += row.totalTax;
  b.grandTotal += row.grandTotal;
}
function finalizeBucket(b) {
  b.taxable = round2(b.taxable);
  b.cgst = round2(b.cgst);
  b.sgst = round2(b.sgst);
  b.totalTax = round2(b.totalTax);
  b.grandTotal = round2(b.grandTotal);
}

/**
 * Build a GST-report payload for an inclusive date range [fromYmd, toYmd].
 *
 * @param {string|mongoose.Types.ObjectId} restaurantId
 * @param {string} fromYmd  - 'YYYY-MM-DD' inclusive (in restaurant TZ)
 * @param {string} toYmd    - 'YYYY-MM-DD' inclusive (in restaurant TZ)
 */
export async function buildGstReportData(restaurantId, fromYmd, toYmd) {
  const restaurant = await Restaurant().findById(restaurantId).lean();
  if (!restaurant) throw new Error('Restaurant not found');

  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  // dateRangeInTZ returns { start, end } for ONE day-string, where `end` is the
  // next-midnight after that day. `toYmd` is INCLUSIVE (the last day requested,
  // matching the controller's filename + validation UX), so we take `start` from
  // fromYmd and `end` from toYmd → [start of fromYmd, start of (toYmd + 1 day)).
  const { start } = dateRangeInTZ(fromYmd, tz, undefined, offset);
  const { end } = dateRangeInTZ(toYmd, tz, undefined, offset);
  const gstRate = Number(restaurant.settings?.gstRatePercent) || 0;

  const orders = await Order()
    .find({ restaurantId, createdAt: { $gte: start, $lt: end } })
    .lean();

  const directBills = [];
  const aggregatorByVendor = new Map();
  const aggregatorRows = [];
  const cancelled = { count: 0, value: 0 };
  const voidedLines = { count: 0, valueReduction: 0 };

  // Pass 1: classify each order.
  // - cancelled → cancelledVoided block, skip everything else
  // - aggregator (source ∈ swiggy|zomato OR externalVendor set) → aggregator block
  // - dine-in (sessionId set) → buffered, grouped per session, billed via computeSessionBill
  // - everything else (counter / direct delivery) → one bill per order via computeSessionBill
  //   with a synthesised "session-like" object containing only the discount fields
  //   computeSessionBill reads.
  const dineinBySessionId = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled') {
      cancelled.count += 1;
      cancelled.value += Number(o.total) || 0;
      continue;
    }

    const isAggregator =
      o.source === 'swiggy' ||
      o.source === 'zomato' ||
      o.externalVendor === 'swiggy' ||
      o.externalVendor === 'zomato';

    if (isAggregator) {
      const vendor = o.externalVendor || o.source;
      const v = aggregatorByVendor.get(vendor) || { vendor, bills: 0, grossValue: 0 };
      v.bills += 1;
      v.grossValue += Number(o.total) || 0;
      aggregatorByVendor.set(vendor, v);
      aggregatorRows.push({
        billNo: o.externalOrderId || o.orderNumber,
        date: o.createdAt,
        vendor,
        externalOrderId: o.externalOrderId || null,
        grossValue: round2(Number(o.total) || 0),
        paymentMethod: o.payment?.method || o.paymentMethod || null,
      });
      continue;
    }

    // Voided line items: count for the awareness block (uses billAdjustment.voided
    // — same flag the sessionBill.isItemVoided helper checks).
    for (const item of o.items || []) {
      if (isItemVoided(item)) {
        voidedLines.count += 1;
        const qty = Number(item.billAdjustment?.originalQty ?? item.quantity) || 0;
        const price = Number(item.billAdjustment?.originalPrice ?? item.price) || 0;
        voidedLines.valueReduction += qty * price;
      }
    }

    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!dineinBySessionId.has(k)) dineinBySessionId.set(k, []);
      dineinBySessionId.get(k).push(o);
      continue;
    }

    // Counter / direct-delivery / takeaway: one bill per order.
    // Synthesise a minimal session: no manualDiscount, replacedOffer=false.
    // The order's own appliedOffer is honoured by computeSessionBill (per-order).
    const fakeSession = { manualDiscount: undefined };
    const bill = computeSessionBill(fakeSession, [o], gstRate);
    directBills.push({
      billNo: o.orderNumber,
      date: o.createdAt,
      channel: o.tableType === 'room' ? 'room' : o.orderType || 'counter',
      customerName: o.customerName || '',
      billing: o.billing || { isB2B: false, gstin: null, legalName: null },
      taxable: bill.taxableValue,
      cgst: bill.cgstAmount,
      sgst: bill.sgstAmount,
      totalTax: bill.totalTax,
      grandTotal: bill.grandTotal,
      paymentMethod: o.payment?.method || o.paymentMethod || null,
    });
  }

  // Pass 2: dine-in — one bill per session via computeSessionBill.
  // Batch-fetch all sessions in a single query to avoid an N+1 round-trip
  // (a 200-table cafe over a month would otherwise issue 1000-3000 sequential
  // findById() calls). Behaviour-identical to the per-id lookup.
  const sessionIds = [...dineinBySessionId.keys()];
  const sessionDocs = sessionIds.length
    ? await TableSession().find({ _id: { $in: sessionIds } }).lean()
    : [];
  const sessionsById = new Map(sessionDocs.map((s) => [String(s._id), s]));

  for (const [tsId, sessOrders] of dineinBySessionId) {
    const session = sessionsById.get(tsId);
    // If the session doc was deleted, fall back to summing order rows individually
    // so we don't silently drop revenue.
    if (!session) {
      for (const o of sessOrders) {
        const bill = computeSessionBill({ manualDiscount: undefined }, [o], gstRate);
        directBills.push({
          billNo: o.orderNumber,
          date: o.createdAt,
          channel: 'dine_in',
          customerName: o.customerName || '',
          billing: o.billing || { isB2B: false, gstin: null, legalName: null },
          taxable: bill.taxableValue,
          cgst: bill.cgstAmount,
          sgst: bill.sgstAmount,
          totalTax: bill.totalTax,
          grandTotal: bill.grandTotal,
          paymentMethod: o.payment?.method || o.paymentMethod || null,
        });
      }
      continue;
    }

    const bill = computeSessionBill(session, sessOrders, gstRate);

    // Pick a representative order for billing/customer fallback (B2B billing is
    // captured on whichever order was tagged with billing.isB2B at bill-done).
    const billingOrder =
      sessOrders.find((o) => o.billing && o.billing.isB2B) ||
      sessOrders[0];

    const firstOrderDate = sessOrders.reduce(
      (min, o) => (!min || (o.createdAt && o.createdAt < min) ? o.createdAt : min),
      null,
    );

    directBills.push({
      billNo: sessOrders[0].orderNumber,
      date: session.endedAt || firstOrderDate || sessOrders[0].createdAt,
      channel: 'dine_in',
      customerName: session.customerName || sessOrders[0].customerName || '',
      billing: billingOrder.billing || { isB2B: false, gstin: null, legalName: null },
      taxable: bill.taxableValue,
      cgst: bill.cgstAmount,
      sgst: bill.sgstAmount,
      totalTax: bill.totalTax,
      grandTotal: bill.grandTotal,
      paymentMethod: session.payment?.method || sessOrders[0].payment?.method || null,
    });
  }

  // Pass 3: partition direct bills into B2C / B2B buckets and roll up totals.
  const b2c = emptyBucket();
  const b2b = emptyBucket();
  const b2cRows = [];
  const b2bRows = [];
  for (const row of directBills) {
    if (row.billing && row.billing.isB2B) {
      addToBucket(b2b, row);
      b2bRows.push(row);
    } else {
      addToBucket(b2c, row);
      b2cRows.push(row);
    }
  }
  finalizeBucket(b2c);
  finalizeBucket(b2b);

  const total = emptyBucket();
  total.bills = b2c.bills + b2b.bills;
  total.taxable = round2(b2c.taxable + b2b.taxable);
  total.cgst = round2(b2c.cgst + b2b.cgst);
  total.sgst = round2(b2c.sgst + b2b.sgst);
  total.totalTax = round2(b2c.totalTax + b2b.totalTax);
  total.grandTotal = round2(b2c.grandTotal + b2b.grandTotal);

  // Round per-row money as well (rows feed CSV / PDF / on-screen tables in later tasks).
  const roundRow = (r) => {
    r.taxable = round2(r.taxable);
    r.cgst = round2(r.cgst);
    r.sgst = round2(r.sgst);
    r.totalTax = round2(r.totalTax);
    r.grandTotal = round2(r.grandTotal);
    return r;
  };
  b2cRows.forEach(roundRow);
  b2bRows.forEach(roundRow);

  return {
    period: { from: fromYmd, to: toYmd, timezone: tz },
    restaurant: {
      legalName: restaurant.legalName || restaurant.name,
      gstin: restaurant.gstin || null,
      address: [
        restaurant.address,
        restaurant.addressLine2,
        restaurant.city,
        restaurant.state,
        restaurant.pincode,
      ]
        .filter(Boolean)
        .join(', '),
      stateCode: restaurant.stateCode || '',
    },
    directSales: { b2c, b2b, total },
    directSalesRows: { b2c: b2cRows, b2b: b2bRows },
    aggregator: Array.from(aggregatorByVendor.values()).map((a) => ({
      vendor: a.vendor,
      bills: a.bills,
      grossValue: round2(a.grossValue),
    })),
    aggregatorRows,
    cancelledVoided: {
      cancelledOrders: { count: cancelled.count, value: round2(cancelled.value) },
      voidedLines: { count: voidedLines.count, valueReduction: round2(voidedLines.valueReduction) },
    },
    warnings: [],
    generatedAt: new Date(),
  };
}

/* ------------------------------------------------------------------------- *
 * CSV renderer
 *
 * Pure function — consumes the object returned by buildGstReportData and
 * produces a sectioned CSV string. CAs paste this into Excel and pivot.
 *
 * Sections (each preceded by a blank line and a `== Section ==` marker):
 *   1. Header lines (restaurant + period + generated)
 *   2. Summary
 *   3. Direct Sales B2C
 *   4. Direct Sales B2B  (extra Customer GSTIN + Customer Legal Name columns)
 *   5. Aggregator (Informational)
 *   6. Cancelled / Voided (Informational)
 *
 * Escaping: cells containing `,`, `"`, or newlines are wrapped in double
 * quotes; embedded `"` chars are doubled. `null`/`undefined` cells render
 * as empty strings (no quotes).
 *
 * Line endings: `\n` only (most CSV parsers including Excel handle this
 * correctly, and `\r` would itself need quoting in mixed-content rows).
 * ------------------------------------------------------------------------- */
function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
function csvRow(arr) {
  return arr.map(csvCell).join(',');
}

export function renderGstReportCsv(data) {
  const lines = [];
  lines.push('RestroBomb GST Report');
  lines.push(csvRow(['Restaurant', data.restaurant.legalName]));
  lines.push(csvRow(['GSTIN', data.restaurant.gstin || '-']));
  lines.push(csvRow(['Address', data.restaurant.address]));
  lines.push(csvRow(['Period', `${data.period.from} to ${data.period.to}`]));
  lines.push(csvRow(['Generated', data.generatedAt.toISOString()]));
  lines.push('');

  lines.push('== Summary ==');
  lines.push(csvRow(['Section', 'Bills', 'Taxable', 'CGST', 'SGST', 'Total Tax', 'Grand Total']));
  const ds = data.directSales;
  lines.push(csvRow(['Direct Sales B2C', ds.b2c.bills, ds.b2c.taxable, ds.b2c.cgst, ds.b2c.sgst, ds.b2c.totalTax, ds.b2c.grandTotal]));
  lines.push(csvRow(['Direct Sales B2B', ds.b2b.bills, ds.b2b.taxable, ds.b2b.cgst, ds.b2b.sgst, ds.b2b.totalTax, ds.b2b.grandTotal]));
  lines.push(csvRow(['Direct Sales Total', ds.total.bills, ds.total.taxable, ds.total.cgst, ds.total.sgst, ds.total.totalTax, ds.total.grandTotal]));
  for (const a of data.aggregator) {
    lines.push(csvRow([`Aggregator (${a.vendor})`, a.bills, '-', '-', '-', '-', a.grossValue]));
  }
  lines.push('');

  const tz = data.period.timezone;

  lines.push('== Direct Sales B2C ==');
  lines.push(csvRow(['Bill No', 'Date', 'Time', 'Channel', 'Customer Name', 'Taxable', 'CGST %', 'CGST', 'SGST %', 'SGST', 'Total Tax', 'Grand Total', 'Payment Method']));
  for (const r of data.directSalesRows.b2c) {
    const halfRate = r.taxable > 0 ? (r.cgst / r.taxable) * 100 : 0;
    lines.push(csvRow([r.billNo, fmtDateInTZ(r.date, tz), fmtTimeInTZ(r.date, tz), r.channel, r.customerName, r.taxable, halfRate, r.cgst, halfRate, r.sgst, r.totalTax, r.grandTotal, r.paymentMethod]));
  }
  lines.push('');

  lines.push('== Direct Sales B2B ==');
  lines.push(csvRow(['Bill No', 'Date', 'Time', 'Channel', 'Customer Name', 'Customer GSTIN', 'Customer Legal Name', 'Taxable', 'CGST %', 'CGST', 'SGST %', 'SGST', 'Total Tax', 'Grand Total', 'Payment Method']));
  for (const r of data.directSalesRows.b2b) {
    const halfRate = r.taxable > 0 ? (r.cgst / r.taxable) * 100 : 0;
    lines.push(csvRow([r.billNo, fmtDateInTZ(r.date, tz), fmtTimeInTZ(r.date, tz), r.channel, r.customerName, r.billing?.gstin, r.billing?.legalName, r.taxable, halfRate, r.cgst, halfRate, r.sgst, r.totalTax, r.grandTotal, r.paymentMethod]));
  }
  lines.push('');

  lines.push('== Aggregator (Informational) ==');
  lines.push(csvRow(['Bill No', 'Date', 'Time', 'Vendor', 'External Order ID', 'Gross Value', 'Payment Method']));
  for (const r of data.aggregatorRows) {
    lines.push(csvRow([r.billNo, fmtDateInTZ(r.date, tz), fmtTimeInTZ(r.date, tz), r.vendor, r.externalOrderId, r.grossValue, r.paymentMethod]));
  }
  lines.push('');

  lines.push('== Cancelled / Voided (Informational) ==');
  lines.push(csvRow(['Type', 'Count', 'Value / Reduction']));
  lines.push(csvRow(['Cancelled orders', data.cancelledVoided.cancelledOrders.count, data.cancelledVoided.cancelledOrders.value]));
  lines.push(csvRow(['Voided line items', data.cancelledVoided.voidedLines.count, data.cancelledVoided.voidedLines.valueReduction]));

  return lines.join('\n');
}

/* ------------------------------------------------------------------------- *
 * PDF renderer
 *
 * Pure-ish function — consumes the object returned by buildGstReportData and
 * produces a PDF Buffer (PDFKit, async because PDFKit's `end` event fires
 * after stream flush). Layout:
 *   - Page 1: restaurant header, period, generated timestamp (TZ-local),
 *     Direct Sales summary table (B2C / B2B / Total),
 *     Aggregator block with deemed-supplier footnote,
 *     Cancelled/Voided awareness block.
 *   - Pages 2+: Section A (B2C bills), Section B (B2B bills), Section C
 *     (Aggregator). Page break between sections; empty sections are skipped.
 *
 * 5000-row cap across all 3 detail sections combined. If exceeded, render the
 * summary + first 5000 rows + footer note "X more bills truncated — download
 * CSV for full detail."
 * ------------------------------------------------------------------------- */
const PDF_ROW_CAP = 5000;

function pdfBufferFrom(doc) {
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  return new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

function drawTable(doc, rows, options = {}) {
  // Simple table renderer: rows[0] is the header, rest are data rows.
  // options.colWidths: optional array of column widths; default = equal split.
  // Cells single-line + ellipsis to keep row alignment predictable; for the
  // GST report the columns are short numeric/identifier values where this is
  // the right tradeoff vs. multi-line wrapping.
  const startX = doc.x;
  const pageRight = doc.page.width - doc.page.margins.right;
  const totalW = pageRight - startX;
  const colWidths = options.colWidths
    || rows[0].map(() => totalW / rows[0].length);

  const baseFontSize = 9;
  doc.fontSize(baseFontSize);
  rows.forEach((row, ri) => {
    const y = doc.y;
    let x = startX;
    row.forEach((cell, ci) => {
      const w = colWidths[ci];
      doc.font(ri === 0 ? 'Helvetica-Bold' : 'Helvetica');
      doc.text(String(cell ?? ''), x, y, {
        width: w - 4,
        align: ci === 0 ? 'left' : 'right',
        ellipsis: true,
        lineBreak: false,
      });
      x += w;
    });
    doc.moveDown(0.6);
  });
  // Reset x to left margin after the table so subsequent flow isn't offset.
  doc.x = doc.page.margins.left;
}

function renderSummaryBlock(doc, data) {
  doc.fontSize(16).font('Helvetica-Bold').text('GST Report', { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(10).font('Helvetica');
  doc.text(data.restaurant.legalName, { align: 'center' });
  doc.text(
    `GSTIN: ${data.restaurant.gstin || '-'}    State: ${data.restaurant.stateCode || '-'}`,
    { align: 'center' },
  );
  if (data.restaurant.address) doc.text(data.restaurant.address, { align: 'center' });
  doc.moveDown(0.5);

  const generatedLocal = new Intl.DateTimeFormat('en-GB', {
    timeZone: data.period.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(data.generatedAt));
  doc.text(
    `Period: ${data.period.from} to ${data.period.to}    Generated: ${generatedLocal} (${data.period.timezone})`,
    { align: 'center' },
  );
  doc.moveDown(0.8);

  doc.font('Helvetica-Bold').fontSize(11).text('Direct Sales');
  doc.moveDown(0.2);
  drawTable(doc, [
    ['Section', 'Bills', 'Taxable', 'CGST', 'SGST', 'Total Tax', 'Grand Total'],
    ['B2C', data.directSales.b2c.bills, data.directSales.b2c.taxable, data.directSales.b2c.cgst, data.directSales.b2c.sgst, data.directSales.b2c.totalTax, data.directSales.b2c.grandTotal],
    ['B2B', data.directSales.b2b.bills, data.directSales.b2b.taxable, data.directSales.b2b.cgst, data.directSales.b2b.sgst, data.directSales.b2b.totalTax, data.directSales.b2b.grandTotal],
    ['Total', data.directSales.total.bills, data.directSales.total.taxable, data.directSales.total.cgst, data.directSales.total.sgst, data.directSales.total.totalTax, data.directSales.total.grandTotal],
  ]);
  doc.moveDown(0.6);

  doc.font('Helvetica-Bold').fontSize(11).text('Aggregator Sales (informational)');
  doc.font('Helvetica-Oblique').fontSize(9).text(
    'GST on aggregator orders is collected and remitted by the aggregator (deemed supplier, post-Jan-2022). These are not included in your filing totals.',
    { width: doc.page.width - doc.page.margins.left - doc.page.margins.right },
  );
  doc.moveDown(0.2);
  const aggRows = [['Vendor', 'Bills', 'Gross Value']];
  for (const a of data.aggregator) aggRows.push([a.vendor, a.bills, a.grossValue]);
  if (data.aggregator.length === 0) aggRows.push(['-', 0, 0]);
  drawTable(doc, aggRows);
  doc.moveDown(0.6);

  doc.font('Helvetica-Bold').fontSize(11).text('Cancelled / Voided (informational)');
  doc.moveDown(0.2);
  drawTable(doc, [
    ['Type', 'Count', 'Value / Reduction'],
    ['Cancelled orders', data.cancelledVoided.cancelledOrders.count, data.cancelledVoided.cancelledOrders.value],
    ['Voided line items', data.cancelledVoided.voidedLines.count, data.cancelledVoided.voidedLines.valueReduction],
  ]);
}

function renderDetailSection(doc, title, rows, headers) {
  if (rows.length === 0) return;
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(13).text(title);
  doc.moveDown(0.4);
  drawTable(doc, [headers, ...rows]);
}

export async function renderGstReportPdf(data) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const bufPromise = pdfBufferFrom(doc);

  renderSummaryBlock(doc, data);

  // 5000-row cap across all detail sections combined.
  const totalDetailRows = data.directSalesRows.b2c.length
                        + data.directSalesRows.b2b.length
                        + data.aggregatorRows.length;
  let remaining = PDF_ROW_CAP;
  const takeRows = (rows) => {
    const taken = rows.slice(0, Math.max(0, remaining));
    remaining -= taken.length;
    return taken;
  };

  const tz = data.period.timezone;
  const b2cRows = takeRows(data.directSalesRows.b2c).map((r) => [
    r.billNo,
    fmtDateInTZ(r.date, tz),
    r.channel,
    r.customerName,
    r.taxable,
    r.cgst,
    r.sgst,
    r.totalTax,
    r.grandTotal,
    r.paymentMethod,
  ]);
  renderDetailSection(
    doc,
    'Direct Sales B2C',
    b2cRows,
    ['Bill No', 'Date', 'Channel', 'Customer', 'Taxable', 'CGST', 'SGST', 'Total Tax', 'Grand Total', 'Pay'],
  );

  const b2bRows = takeRows(data.directSalesRows.b2b).map((r) => [
    r.billNo,
    fmtDateInTZ(r.date, tz),
    r.channel,
    r.customerName,
    r.billing?.gstin,
    r.billing?.legalName,
    r.taxable,
    r.cgst,
    r.sgst,
    r.totalTax,
    r.grandTotal,
    r.paymentMethod,
  ]);
  renderDetailSection(
    doc,
    'Direct Sales B2B',
    b2bRows,
    ['Bill No', 'Date', 'Channel', 'Customer', 'GSTIN', 'Legal Name', 'Taxable', 'CGST', 'SGST', 'Total', 'Grand', 'Pay'],
  );

  const aggDetailRows = takeRows(data.aggregatorRows).map((r) => [
    r.billNo,
    fmtDateInTZ(r.date, tz),
    r.vendor,
    r.externalOrderId,
    r.grossValue,
    r.paymentMethod,
  ]);
  renderDetailSection(
    doc,
    'Aggregator (Informational)',
    aggDetailRows,
    ['Bill No', 'Date', 'Vendor', 'External ID', 'Gross', 'Pay'],
  );

  if (totalDetailRows > PDF_ROW_CAP) {
    doc.addPage();
    doc.font('Helvetica-Oblique').fontSize(11).text(
      `${totalDetailRows - PDF_ROW_CAP} more bills truncated — download CSV for full detail.`,
      { align: 'center' },
    );
  }

  doc.end();
  return bufPromise;
}
