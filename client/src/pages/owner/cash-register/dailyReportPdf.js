import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

/**
 * Daily report → PDF, and sharing that PDF straight to WhatsApp.
 *
 * The section model is pure so the wording can be asserted without rendering a PDF;
 * buildDailyReportPdf only lays it out.
 *
 * Money is written "Rs." rather than "₹" on purpose: jsPDF's built-in Helvetica has no
 * rupee glyph and renders it as garbage. Same choice as analyticsPdf.js.
 */

const INK = [17, 24, 39];
const GRAY = [107, 114, 128];
const SLATE = [51, 65, 85];
const rs = (n) => `Rs. ${(Number(n) || 0).toLocaleString('en-IN')}`;
// A 'YYYY-MM-DD' business date is a calendar day, not an instant: format it in UTC so the
// browser's timezone can't shift it. Anything else (older responses) is an instant.
const dateStr = (d) => {
  try {
    const ymd = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
    return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', ...(ymd ? { timeZone: 'UTC' } : {}) });
  } catch { return ''; }
};
const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake' };

/** Short line for the share sheet / message caption — the PDF carries the detail. */
export function dailyReportCaption(report) {
  const r = report || {};
  return `${r.restaurantName || 'Restaurant'} — Daily Report ${dateStr(r.date)}${r.status === 'open' ? ' (open, so far)' : ''}`;
}

export function dailyReportFilename(report) {
  const r = report || {};
  const slug = (r.restaurantName || 'restaurant').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  let day = '';
  if (typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date)) day = r.date;
  else { try { day = new Date(r.date).toISOString().slice(0, 10); } catch { day = ''; } }
  return `daily-report-${slug}${day ? `-${day}` : ''}.pdf`;
}

/**
 * The report as ordered sections of [label, value] rows — the same sections, order and
 * wording as the on-screen report. Sections with nothing to say are omitted.
 * @returns {Array<{title: string, rows: string[][]}>}
 */
export function dailyReportSections(report) {
  const r = report || {};
  const c = r.cash || {};
  const d = r.digital || {};
  const inc = r.internal || {};
  const out = [];

  const dining = [
    ['Total Dining Sale', rs(r.dining?.total)],
    ['Cash', rs(r.dining?.cash)],
    ['UPI', rs(r.dining?.upi)],
    ['Card', rs(r.dining?.card)],
    ['Online', rs(r.dining?.online)],
  ];
  if (r.dining?.unpaid > 0) dining.push(['Unpaid (open bills)', rs(r.dining.unpaid)]);
  out.push({ title: 'Dining sale', rows: dining });

  if (r.online?.swiggy > 0 || r.online?.zomato > 0) {
    out.push({ title: 'Online sale (aggregator)', rows: [['Swiggy', rs(r.online.swiggy)], ['Zomato', rs(r.online.zomato)]] });
  }
  if (r.extendedReport) {
    out.push({ title: 'Grand total sale', rows: [['Dining + Online', rs(r.grandTotalSale)]] });
  }

  const cash = [
    ['Opening float', rs(c.openingFloat)],
    ['+ Cash sales', rs(c.cashSales)],
    ['+ Deposits', rs(c.deposits)],
    ['- Expenses', rs(c.expenses)],
    ['- Personal use', rs(c.personalUse)],
  ];
  if (c.supplierPayments > 0) cash.push(['- Paid to suppliers', rs(c.supplierPayments)]);
  if (c.discounts) cash.push(['Discounts given (in sales, not deducted)', rs(c.discounts)]);
  cash.push(['Total', rs(c.cashInHand)]);
  cash.push(['Cash in hand', c.cashInDrawer != null ? rs(c.cashInDrawer) : '-']);
  cash.push(['Short cash', c.variance != null ? rs(c.variance < 0 ? -c.variance : 0) : '-']);
  cash.push(['Excess cash', c.variance != null ? rs(c.variance > 0 ? c.variance : 0) : '-']);
  // Envelope on (the server sends envelopeDeposited/envelopeBalance only then): the
  // counted-minus-float amount goes into the envelope, not straight to the bank.
  const envelopeOn = c.envelopeBalance != null || c.envelopeDeposited != null;
  if (r.extendedReport) {
    cash.push(['Drawer (float kept for tomorrow)', c.retainedFloat != null ? rs(c.retainedFloat) : '-']);
    cash.push([envelopeOn ? 'Cash to envelope (this close)' : 'Cash to bank', c.cashToBank != null ? rs(c.cashToBank) : '-']);
  }
  if (c.envelopeDeposited > 0) cash.push(['Deposited to bank', rs(c.envelopeDeposited)]);
  if (c.envelopeBalance != null) cash.push(['Envelope balance (now)', rs(c.envelopeBalance)]);
  out.push({ title: 'Cash', rows: cash });

  if ((r.supplierPayments || []).length) {
    const rows = r.supplierPayments.map((p) => {
      const mode = p.mode && p.mode !== 'cash' ? ` [${String(p.mode).toUpperCase()}]` : '';
      const reserve = p.fromReserve ? ' (from reserve)' : '';
      return [`   ${p.name}${mode}${reserve}`, rs(p.amount)];
    });
    out.push({ title: 'Supplier payments', rows });
  }

  const expRows = [];
  for (const g of r.expenses?.groups || []) {
    expRows.push([g.category, '']);
    for (const i of g.items || []) {
      const qty = i.qty ? ` (${i.qty}${i.unit ? ` ${i.unit}` : ''})` : '';
      const mode = i.mode && i.mode !== 'cash' ? ` [${String(i.mode).toUpperCase()}]` : '';
      expRows.push([`   ${i.name}${qty}${mode}`, rs(i.amount)]);
    }
  }
  if (!expRows.length) expRows.push(['No expenses', '']);
  expRows.push(['TOTAL EXP', rs(r.expenses?.total)]);
  out.push({ title: 'Expenses', rows: expRows });

  if ((r.personalUse?.items || []).length || r.personalUse?.total) {
    const rows = (r.personalUse.items || []).map((i) => [`   ${i.name}`, rs(i.amount)]);
    rows.push(['TOTAL P.USE', rs(r.personalUse.total)]);
    out.push({ title: 'Personal use', rows });
  }

  if ((inc.total?.count || 0) > 0) {
    const rows = [];
    for (const l of inc.lines || []) {
      rows.push([`${l.staffName || 'Unknown'} · ${REASON_LABELS[l.reason] || l.reason}`, rs(l.menu)]);
      for (const it of l.items || []) rows.push([`   ${it.name} x${it.qty}`, rs(it.menu)]);
    }
    rows.push(['Total bogus punch', `${rs(inc.total.menu)} (cost ${rs(inc.total.cost)})`]);
    out.push({ title: 'Bogus punch (not sales)', rows });
  }

  if (d.salesIn || d.expenses || d.withdrawals || d.supplierPayments) {
    const rows = [['UPI collected', rs(d.upiSales)], ['Card collected', rs(d.cardSales)]];
    if (d.onlineSales > 0) rows.push(['Online collected', rs(d.onlineSales)]);
    rows.push(['Digital collected', rs(d.salesIn)]);
    rows.push(['- Digital expenses', rs(d.expenses)]);
    rows.push(['- Digital withdrawals', rs(d.withdrawals)]);
    if (d.supplierPayments > 0) rows.push(['- Paid to suppliers (digital)', rs(d.supplierPayments)]);
    rows.push(['Net to bank', rs(d.netToBank)]);
    out.push({ title: 'Digital (UPI / Card)', rows });
  }

  return out;
}

/** Rows whose label is a running/closing total — rendered bold. */
const BOLD_LABELS = new Set(['Total', 'TOTAL EXP', 'TOTAL P.USE', 'Total bogus punch', 'Net to bank', 'Cash to bank', 'Total Dining Sale', 'Dining + Online']);

/** Build the daily-report PDF. Returns the jsPDF doc. */
export function buildDailyReportPdf(report) {
  const r = report || {};
  const doc = new jsPDF();

  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...INK);
  doc.text(r.restaurantName || 'Restaurant', 14, 20);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(11); doc.setTextColor(...SLATE);
  doc.text(`Daily Report — ${dateStr(r.date)}${r.status === 'open' ? ' (open, so far)' : ''}`, 14, 27.5);
  doc.setDrawColor(230, 232, 236); doc.setLineWidth(0.4); doc.line(14, 31.5, 196, 31.5);

  let y = 40;
  for (const section of dailyReportSections(r)) {
    autoTable(doc, {
      startY: y,
      head: [[section.title, '']],
      body: section.rows,
      theme: 'plain',
      headStyles: { fillColor: [243, 244, 246], textColor: GRAY, fontStyle: 'bold', fontSize: 9, cellPadding: 2.5 },
      styles: { fontSize: 9.5, cellPadding: 2.2, textColor: SLATE },
      columnStyles: { 0: { cellWidth: 120 }, 1: { halign: 'right', cellWidth: 62 } },
      margin: { left: 14, right: 14 },
      // Totals read as totals, not as one more line item.
      didParseCell: (data) => {
        if (data.section !== 'body') return;
        const row = section.rows[data.row.index] || [];
        const label = row[0];
        // A row with no amount is a sub-header (an expense category), not a line item.
        const isSubHeader = row[1] === '' && label !== 'No expenses';
        if (BOLD_LABELS.has(label) || isSubHeader) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.textColor = INK;
        }
      },
    });
    y = (doc.lastAutoTable?.finalY || y) + 7;
  }

  return doc;
}

export const WHATSAPP_WEB_URL = 'https://web.whatsapp.com';

/** Phone/tablet, where WhatsApp registers itself as an OS share target. */
function isMobileLike(nav) {
  if (typeof nav?.userAgentData?.mobile === 'boolean') return nav.userAgentData.mobile;
  return /Android|iPhone|iPad|iPod/i.test(nav?.userAgent || '');
}

/**
 * Share the report PDF, by the only route that actually reaches WhatsApp on each platform.
 *
 * On a phone, the OS share sheet lists WhatsApp — use it.
 *
 * On a Mac/Windows desktop it does NOT: WhatsApp registers no macOS share target, and on
 * Windows only if the Store app happens to be installed. Chrome on macOS still reports
 * canShare({files}) === true and will happily open a sheet offering AirDrop and Messages,
 * so canShare alone is the wrong test — the platform check has to come first. There the
 * PDF is downloaded and WhatsApp Web is opened so it can be dragged into a chat, since no
 * URL can carry an attachment.
 *
 * @returns {Promise<'shared'|'cancelled'|'whatsapp-web'>}
 */
export async function shareDailyReportPdf(report, {
  nav = typeof navigator !== 'undefined' ? navigator : undefined,
  openWindow = (url) => (typeof window !== 'undefined' ? window.open(url, '_blank', 'noopener') : undefined),
} = {}) {
  const doc = buildDailyReportPdf(report);
  const name = dailyReportFilename(report);

  let file;
  try {
    file = new File([doc.output('blob')], name, { type: 'application/pdf' });
  } catch {
    file = null; // no File constructor — fall through to the WhatsApp Web route
  }

  if (isMobileLike(nav) && file && nav?.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title: dailyReportCaption(report), text: dailyReportCaption(report) });
      return 'shared';
    } catch (e) {
      // Dismissing the sheet throws AbortError — not a failure, and it must not leave a
      // surprise download and a stray browser tab behind.
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }

  doc.save(name);
  openWindow(WHATSAPP_WEB_URL);
  return 'whatsapp-web';
}
