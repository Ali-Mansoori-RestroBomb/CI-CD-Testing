/**
 * Plain-text rendering of the daily report, for sharing on WhatsApp.
 *
 * Mirrors the sections of the printed report (DailyReport.jsx) in the order they appear
 * on screen, using WhatsApp's *bold* markers for section headers. Kept pure and separate
 * from the component so the wording can be asserted directly.
 */

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const dateStr = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); } catch { return ''; } };
const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake' };

/** "Label ......... ₹123" — a leader-dot row reads better than a table in a chat bubble. */
const row = (label, value) => `${label}: ${value}`;

export function dailyReportText(report) {
  const r = report || {};
  const c = r.cash || {};
  const d = r.digital || {};
  const inc = r.internal || {};
  const out = [];

  out.push(`*${r.restaurantName || 'Restaurant'}*`);
  out.push(`Daily Report — ${dateStr(r.date)}${r.status === 'open' ? ' (open, so far)' : ''}`);

  // ── Dining ──
  out.push('', '*DINING SALE*');
  out.push(row('Total Dining Sale', money(r.dining?.total)));
  out.push(row('Cash', money(r.dining?.cash)));
  out.push(row('UPI', money(r.dining?.upi)));
  out.push(row('Card', money(r.dining?.card)));
  out.push(row('Online', money(r.dining?.online)));
  if (r.dining?.unpaid > 0) out.push(row('Unpaid (open bills)', money(r.dining.unpaid)));

  // ── Aggregator — only when there is something to say ──
  if (r.online?.swiggy > 0 || r.online?.zomato > 0) {
    out.push('', '*ONLINE SALE (AGGREGATOR)*');
    out.push(row('Swiggy', money(r.online.swiggy)));
    out.push(row('Zomato', money(r.online.zomato)));
  }
  if (r.extendedReport) out.push('', row('*GRAND TOTAL SALE*', `*${money(r.grandTotalSale)}*`));

  // ── Cash — same wording as the printed block ──
  out.push('', '*CASH*');
  out.push(row('Opening float', money(c.openingFloat)));
  out.push(row('+ Cash sales', money(c.cashSales)));
  out.push(row('+ Deposits', money(c.deposits)));
  out.push(row('− Expenses', money(c.expenses)));
  out.push(row('− Personal use', money(c.personalUse)));
  if (c.discounts) out.push(row('Discounts given (in sales, not deducted)', money(c.discounts)));
  out.push(row('*Total*', `*${money(c.cashInHand)}*`));
  out.push(row('Cash in hand', c.cashInDrawer != null ? money(c.cashInDrawer) : '—'));
  out.push(row('Short cash', c.variance != null ? money(c.variance < 0 ? -c.variance : 0) : '—'));
  out.push(row('Excess cash', c.variance != null ? money(c.variance > 0 ? c.variance : 0) : '—'));
  if (r.extendedReport) {
    out.push(row('Drawer (float kept for tomorrow)', c.retainedFloat != null ? money(c.retainedFloat) : '—'));
    out.push(row('*Cash to bank*', c.cashToBank != null ? `*${money(c.cashToBank)}*` : '—'));
  }

  // ── Expenses ──
  const groups = r.expenses?.groups || [];
  out.push('', '*EXPENSES*');
  if (!groups.length) out.push('No expenses');
  for (const g of groups) {
    out.push(`_${g.category}_`);
    for (const i of g.items || []) {
      const qty = i.qty ? ` (${i.qty}${i.unit ? ` ${i.unit}` : ''})` : '';
      const mode = i.mode && i.mode !== 'cash' ? ` [${String(i.mode).toUpperCase()}]` : '';
      out.push(`  ${i.name}${qty}${mode} — ${money(i.amount)}`);
    }
  }
  out.push(row('*TOTAL EXP*', `*${money(r.expenses?.total)}*`));

  // ── Personal use — only when used ──
  if ((r.personalUse?.items || []).length || r.personalUse?.total) {
    out.push('', '*PERSONAL USE*');
    for (const i of r.personalUse.items || []) out.push(`  ${i.name} — ${money(i.amount)}`);
    out.push(row('*TOTAL P.USE*', `*${money(r.personalUse.total)}*`));
  }

  // ── Give-aways — the merged ticket ledger, same shape as the report ──
  if ((inc.total?.count || 0) > 0) {
    out.push('', '*INTERNAL / GIVEN AWAY (NOT SALES)*');
    for (const l of inc.lines || []) {
      out.push(`${l.staffName || 'Unknown'} · ${REASON_LABELS[l.reason] || l.reason} — ${money(l.menu)}`);
      for (const it of l.items || []) out.push(`  ${it.name} ×${it.qty} — ${money(it.menu)}`);
    }
    out.push(row('*Total given away*', `*${money(inc.total.menu)}* (cost ${money(inc.total.cost)})`));
  }

  // ── Digital — mirrors the report's own "any activity" gate ──
  if (d.salesIn || d.expenses || d.withdrawals) {
    out.push('', '*DIGITAL (UPI / CARD)*');
    out.push(row('UPI collected', money(d.upiSales)));
    out.push(row('Card collected', money(d.cardSales)));
    if (d.onlineSales > 0) out.push(row('Online collected', money(d.onlineSales)));
    out.push(row('Digital collected', money(d.salesIn)));
    out.push(row('− Digital expenses', money(d.expenses)));
    out.push(row('− Digital withdrawals', money(d.withdrawals)));
    out.push(row('*Net to bank*', `*${money(d.netToBank)}*`));
  }

  return out.join('\n');
}

/** wa.me share link — no recipient, so the owner picks who to send it to. */
export function dailyReportWhatsappHref(report) {
  return `https://wa.me/?text=${encodeURIComponent(dailyReportText(report))}`;
}
