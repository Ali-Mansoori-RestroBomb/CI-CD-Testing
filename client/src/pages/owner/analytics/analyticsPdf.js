import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { deltaPct } from './delta.js';

const INDIGO = [79, 70, 229];
const INK = [17, 24, 39];
const GRAY = [107, 114, 128];
const rs = (n) => `Rs. ${(Number(n) || 0).toLocaleString('en-IN')}`;
const changeText = (cur, prev) => {
  const { pct, dir } = deltaPct(cur, prev);
  if (pct == null) return '—';
  return `${dir === 'up' ? '+' : dir === 'down' ? '-' : ''}${Math.abs(pct)}%`;
};

function ensureSpace(doc, y, needed = 42) {
  const ph = doc.internal.pageSize.getHeight();
  if (y + needed > ph - 16) { doc.addPage(); return 20; }
  return y;
}

function sectionTitle(doc, text, y) {
  y = ensureSpace(doc, y, 30);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.setTextColor(...INK);
  doc.text(text, 14, y);
  doc.setDrawColor(...INDIGO); doc.setLineWidth(0.8); doc.line(14, y + 2.2, 14 + doc.getTextWidth(text), y + 2.2);
  doc.setFont('helvetica', 'normal');
  return y + 8;
}

const tableOpts = (startY, head, body) => ({
  startY, head, body, theme: 'striped',
  headStyles: { fillColor: INDIGO, textColor: 255, fontStyle: 'bold', fontSize: 9.5 },
  styles: { fontSize: 9, cellPadding: 3.5, textColor: [55, 65, 81] },
  alternateRowStyles: { fillColor: [245, 246, 250] },
  margin: { left: 14, right: 14 },
});

/** Build a polished multi-section analytics report PDF. Returns the jsPDF doc. */
export function buildAnalyticsPdf({ restaurant, period, periodLabel, comparisonLabel, overview, dishes = [], movers, segments, upsellStats, profitability = [], purchaseSuggestions = [], labels = {}, generatedOn }) {
  const doc = new jsPDF();
  const name = restaurant?.name || 'Restaurant';

  // ---- Header ----
  doc.setFont('helvetica', 'bold'); doc.setFontSize(20); doc.setTextColor(...INK);
  doc.text(name, 14, 20);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(12); doc.setTextColor(...INDIGO);
  doc.text('Analytics report', 14, 27.5);
  doc.setFontSize(9.5); doc.setTextColor(...GRAY);
  doc.text(`Period: ${period.from} to ${period.to}${generatedOn ? `   ·   Generated: ${generatedOn}` : ''}`, 14, 34);
  doc.setDrawColor(230, 232, 236); doc.setLineWidth(0.4); doc.line(14, 38, 196, 38);

  let y = 47;

  // ---- Headline + KPI summary ----
  if (overview) {
    const c = overview.comparison || {};
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...INK);
    doc.text(`You earned ${rs(overview.totalRevenue)} ${periodLabel || ''}`.trim(), 14, y);
    y += 8;
    autoTable(doc, {
      startY: y, theme: 'plain',
      body: [
        ['Sales', rs(overview.totalRevenue), `${changeText(overview.totalRevenue, c.totalRevenue)} vs ${comparisonLabel || 'last period'}`],
        ['Orders', String(overview.orderCount ?? 0), changeText(overview.orderCount, c.orderCount)],
        [labels.aov || 'Avg bill', rs(overview.aov), changeText(overview.aov, c.aov)],
      ],
      styles: { fontSize: 10, cellPadding: 2.5 },
      columnStyles: { 0: { textColor: GRAY, cellWidth: 40 }, 1: { fontStyle: 'bold', textColor: INK, cellWidth: 45 }, 2: { textColor: GRAY } },
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 10;
  }

  // ---- Movers ----
  if (movers && (movers.up?.length || movers.down?.length)) {
    y = sectionTitle(doc, movers.mode === 'change' ? 'What moved' : "Today's movers", y);
    const fmt = (x) => (movers.mode === 'change' ? `${x.pct > 0 ? '+' : ''}${x.pct}%` : `${x.qty} sold`);
    const body = [
      ...(movers.up || []).map((x) => ['Selling well', x.name, fmt(x)]),
      ...(movers.down || []).map((x) => [movers.mode === 'change' ? 'Needs a look' : 'Quiet', x.name, fmt(x)]),
    ];
    autoTable(doc, tableOpts(y, [['', 'Dish', 'Trend']], body));
    y = doc.lastAutoTable.finalY + 10;
  }

  // ---- Money-makers ----
  if (profitability.length) {
    const makers = [...profitability].sort((a, b) => (b.profit ?? 0) - (a.profit ?? 0)).slice(0, 10);
    y = sectionTitle(doc, 'Money-makers (by profit)', y);
    autoTable(doc, tableOpts(y,
      [['Dish', 'Qty', 'Revenue', 'Profit', 'Margin']],
      makers.map((r) => [r.name, r.totalQty, rs(r.totalRevenue), rs(r.profit), `${r.marginPct}%`])));
    y = doc.lastAutoTable.finalY + 10;
  }

  // ---- Top dishes ----
  if (dishes.length) {
    y = sectionTitle(doc, 'Top dishes', y);
    autoTable(doc, tableOpts(y,
      [['Dish', 'Qty', 'Revenue', 'Labels']],
      dishes.slice(0, 20).map((d) => [d.name, d.quantity ?? 0, rs(d.revenue), (d.labels || []).join(', ') || '—'])));
    y = doc.lastAutoTable.finalY + 10;
  }

  // ---- Customers ----
  if (segments) {
    y = sectionTitle(doc, 'Customers', y);
    doc.setFontSize(10); doc.setTextColor(...GRAY);
    doc.text(`Total ${segments.totalCustomers ?? 0}   ·   New ${segments.newCustomers ?? 0}   ·   Returning ${segments.returningCustomers ?? 0}   ·   Repeat rate ${segments.repeatRate != null ? Math.round(segments.repeatRate * 100) : 0}%`, 14, y);
    y += 6;
    if (segments.topCustomers?.length) {
      autoTable(doc, tableOpts(y,
        [['Top customer', 'Orders', 'Spent']],
        segments.topCustomers.slice(0, 10).map((c) => [c.name || '—', c.orderCount ?? 0, rs(c.revenue)])));
      y = doc.lastAutoTable.finalY + 10;
    }
  }

  // ---- Upsell ----
  if (upsellStats) {
    y = ensureSpace(doc, y, 24);
    y = sectionTitle(doc, 'Upsell', y);
    doc.setFontSize(10); doc.setTextColor(...GRAY);
    doc.text(`Shown ${upsellStats.shown ?? 0}   ·   Accepted ${upsellStats.accepted ?? 0}   ·   Rate ${upsellStats.acceptanceRate ?? 0}%   ·   Extra ${rs(upsellStats.upsellRevenue)}`, 14, y);
    y += 10;
  }

  // ---- Reorder ----
  if (purchaseSuggestions.length) {
    y = sectionTitle(doc, 'Reorder soon', y);
    autoTable(doc, tableOpts(y,
      [['Ingredient', 'Days left', 'Order', 'Est. cost']],
      purchaseSuggestions.map((r) => [r.name, r.daysOfStockLeft != null ? `~${r.daysOfStockLeft}` : 'N/A', `${r.suggestedOrderQty} ${r.unit}`, rs(r.estimatedCost)])));
    y = doc.lastAutoTable.finalY + 10;
  }

  // ---- Page footer numbers ----
  const pages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8); doc.setTextColor(...GRAY);
    doc.text(`${name} · Analytics`, 14, doc.internal.pageSize.getHeight() - 8);
    doc.text(`Page ${i} of ${pages}`, 196, doc.internal.pageSize.getHeight() - 8, { align: 'right' });
  }
  return doc;
}
