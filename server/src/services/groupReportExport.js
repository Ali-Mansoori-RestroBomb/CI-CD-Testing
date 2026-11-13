import PDFDocument from 'pdfkit';

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function csvRow(cells) {
  return cells.map(csvCell).join(',');
}

function csvSales(data) {
  const rows = [csvRow(['Branch', 'Sales', 'Orders', 'Avg'])];
  let totalSales = 0, totalOrders = 0;
  for (const b of data?.branches || []) {
    const sales = b?.data?.netSales ?? b?.sales ?? 0;
    const orders = b?.data?.orders ?? b?.orders ?? 0;
    const avg = b?.avgOrderValue ?? (orders ? Math.round((sales / orders) * 100) / 100 : 0);
    totalSales += sales || 0;
    totalOrders += orders || 0;
    rows.push(csvRow([b.name, sales, orders, avg]));
  }
  const totalAvg = totalOrders ? Math.round((totalSales / totalOrders) * 100) / 100 : 0;
  rows.push(csvRow(['Total', totalSales, totalOrders, totalAvg]));
  return rows.join('\n') + '\n';
}

function csvLeaderboard(data) {
  const rows = [csvRow(['Branch', 'Sales', 'Orders', 'Avg', 'Growth%'])];
  for (const b of data?.branches || []) {
    rows.push(csvRow([b.name, b.sales ?? 0, b.orders ?? 0, b.aov ?? 0, b.growthPct ?? '']));
  }
  return rows.join('\n') + '\n';
}

function csvOffers(data) {
  const rows = [csvRow(['Offer', 'Redemptions', 'Discount', 'Revenue'])];
  for (const o of data?.combined || []) {
    rows.push(csvRow([o.label, o.redemptions ?? 0, o.discountGiven ?? 0, o.revenueOnOffer ?? 0]));
  }
  return rows.join('\n') + '\n';
}

function csvDiscounts(data) {
  const rows = [csvRow(['Branch', 'Discount', 'Cancelled', 'CancelledAmount', 'Refunded', 'RefundedAmount'])];
  for (const b of data?.branches || []) {
    rows.push(csvRow([b.name, b.discountTotal ?? 0, b.cancelledCount ?? 0, b.cancelledAmount ?? 0, b.refundedCount ?? 0, b.refundedAmount ?? 0]));
  }
  const t = data?.totals || {};
  rows.push(csvRow(['Total', t.discountTotal ?? 0, t.cancelledCount ?? 0, t.cancelledAmount ?? 0, t.refundedCount ?? 0, t.refundedAmount ?? 0]));
  return rows.join('\n') + '\n';
}

function csvPayments(data) {
  const rows = [csvRow(['Branch', 'Cash', 'UPI', 'Card', 'Online', 'Unpaid', 'AggregatorShare%'])];
  for (const b of data?.branches || []) {
    const bySource = b.bySource || {};
    const total = b.total || 0;
    const aggPct = total > 0 ? Math.round((((bySource.swiggy || 0) + (bySource.zomato || 0)) / total) * 10000) / 100 : 0;
    rows.push(csvRow([
      b.name,
      b.byMethod?.cash?.revenue ?? 0,
      b.byMethod?.upi?.revenue ?? 0,
      b.byMethod?.card?.revenue ?? 0,
      b.byMethod?.online?.revenue ?? 0,
      b.byMethod?.unpaid?.revenue ?? 0,
      aggPct,
    ]));
  }
  return rows.join('\n') + '\n';
}

function csvPnl(data) {
  const rows = [csvRow(['Branch', 'Revenue', 'COGS', 'Gross profit', 'Net profit', 'Net %'])];
  for (const b of data?.branches || []) {
    rows.push(csvRow([b.name, b.revenue ?? 0, b.cogs ?? 0, b.grossProfit ?? 0, b.netProfit ?? 0, b.netMarginPct ?? 0]));
  }
  return rows.join('\n') + '\n';
}

function csvGst(data) {
  const rows = [csvRow(['Branch', 'GSTIN', 'Taxable', 'CGST', 'SGST', 'Tax payable'])];
  for (const b of data?.branches || []) {
    rows.push(csvRow([b.name, b.gstin ?? '', b.taxable ?? 0, b.cgst ?? 0, b.sgst ?? 0, b.totalTax ?? 0]));
  }
  return rows.join('\n') + '\n';
}

function csvCash(data) {
  // "Paid to suppliers" is part of every branch's Net (buildCashData), so it needs
  // its own column for a row to add up. Head-office supplier payments belong to no
  // branch; their CASH gets its own line. (Head-office bank/UPI payments are not
  // cash and stay out of this report, as they do on the Cash tab's Net.)
  const branches = data?.branches || [];
  // Envelope balance is a point-in-time status, not part of the cash-flow sum —
  // same reason it sits after Net on the screen — so it's shown only when at
  // least one branch actually has it (flag-gated; most chains never see it).
  const hasEnvelope = branches.some((b) => b.envelopeBalance != null);
  const head = ['Branch', 'Cash sales', 'Expenses', 'Withdrawals', 'Deposits', 'Paid to suppliers', 'Net'];
  if (hasEnvelope) head.push('Envelope (now)');
  const rows = [csvRow(head)];
  for (const b of branches) {
    const row = [b.name, b.cashSales ?? 0, b.cashOutExpense ?? 0, b.cashOutWithdrawal ?? 0, b.cashInDeposit ?? 0, b.cashOutSupplier ?? 0, b.netCash ?? 0];
    if (hasEnvelope) row.push(b.envelopeBalance ?? '');
    rows.push(csvRow(row));
  }
  const hoCash = Number(data?.headOffice?.cash) || 0;
  if (hoCash > 0) {
    const hoRow = ['Head office', 0, 0, 0, 0, hoCash, -hoCash];
    if (hasEnvelope) hoRow.push('');
    rows.push(csvRow(hoRow));
  }
  return rows.join('\n') + '\n';
}

const CSV_BUILDERS = {
  sales: csvSales,
  leaderboard: csvLeaderboard,
  offers: csvOffers,
  discounts: csvDiscounts,
  payments: csvPayments,
  pnl: csvPnl,
  gst: csvGst,
  cash: csvCash,
};

export function groupReportToCsv(report, data) {
  const builder = CSV_BUILDERS[report];
  if (!builder) throw new Error(`Unknown report: ${report}`);
  return builder(data || {});
}

const REPORT_TITLES = {
  sales: 'Sales Report',
  leaderboard: 'Branch Leaderboard',
  offers: 'Offers Report',
  discounts: 'Discounts Report',
  payments: 'Payments Report',
  pnl: 'P&L Report',
  gst: 'GST Report',
  cash: 'Cash Report',
};

function pdfRowsFor(report, data) {
  const csv = groupReportToCsv(report, data);
  return csv.trim().split('\n').map((line) => line.split(','));
}

export function groupReportToPdf(report, data, groupName) {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  const title = REPORT_TITLES[report] || report;
  doc.fontSize(18).text(`${groupName || 'Chain'} — ${title}`, { align: 'left' });
  const range = data?.range || {};
  if (range.from || range.to) {
    doc.moveDown(0.3);
    doc.fontSize(10).fillColor('#555').text(`Range: ${range.from || '-'} to ${range.to || '-'}`);
  }
  doc.moveDown(1);
  doc.fillColor('#000');

  const rows = pdfRowsFor(report, data);
  doc.fontSize(10);
  for (const row of rows) {
    doc.text(row.join('  |  '));
  }

  doc.end();
  return done;
}
