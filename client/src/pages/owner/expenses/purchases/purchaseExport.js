import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Local-calendar ranges for the Today / This week / This month buttons. Week starts Monday. */
export function periodRange(key, now = new Date()) {
  const to = ymd(now);
  if (key === 'today') return { from: to, to };
  if (key === 'week') {
    const d = new Date(now); const back = (d.getDay() + 6) % 7; d.setDate(d.getDate() - back);
    return { from: ymd(d), to };
  }
  return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to };
}

const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const STATUS = { unpaid: 'Unpaid', part_paid: 'Part paid', paid: 'Paid' };

export function buildPurchaseWorkbook(payload) {
  const lines = (payload.rows || []).map((r) => ({
    Date: day(r.at), ...(r.branchName != null ? { Outlet: r.branchName } : {}), Supplier: r.supplierName, Item: r.item,
    Quantity: r.quantity, Unit: r.unit, Amount: r.amount, 'Price per unit': r.unitPrice, 'Paid by': r.mode,
    Status: r.creditStatus ? STATUS[r.creditStatus] : '',
  }));
  const summary = (payload.summary || []).map((s) => ({
    Item: s.item, Unit: s.unit, Quantity: s.quantity, Spend: s.spend, 'Average price': s.avgPrice,
    'Last price': s.lastPrice, 'Previous average': s.prevAvgPrice, 'Change %': s.changePct,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lines.length ? lines : [{ Date: '' }]), 'Lines');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary.length ? summary : [{ Item: '' }]), 'Item summary');
  return wb;
}

export function downloadPurchasesXlsx(payload, name) { XLSX.writeFile(buildPurchaseWorkbook(payload), `${name}.xlsx`); }

const rs = (n) => (n == null ? '' : `Rs. ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
/** A balance below zero is money paid ahead: "Rs. 30 advance", never "Rs. -30". */
const rsBal = (n) => (Number(n) < 0 ? `${rs(Math.abs(Number(n)))} advance` : rs(n));

export function downloadPurchasesPdf(payload, name) {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14); doc.text(name, 14, 14);
  autoTable(doc, {
    startY: 20, head: [['Item', 'Unit', 'Qty', 'Spend', 'Avg price', 'Last price', 'Change']],
    body: (payload.summary || []).map((s) => [s.item, s.unit, s.quantity, rs(s.spend), rs(s.avgPrice), rs(s.lastPrice), s.changePct == null ? '' : `${s.changePct}%`]),
  });
  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 8,
    head: [['Date', ...(payload.rows?.[0]?.branchName != null ? ['Outlet'] : []), 'Supplier', 'Item', 'Qty', 'Amount', 'Per unit', 'Paid by', 'Status']],
    body: (payload.rows || []).map((r) => [day(r.at), ...(r.branchName != null ? [r.branchName] : []), r.supplierName, r.item, `${r.quantity} ${r.unit}`, rs(r.amount), rs(r.unitPrice), r.mode, r.creditStatus ? STATUS[r.creditStatus] : '']),
  });
  doc.save(`${name}.pdf`);
}

export function downloadStatementXlsx(name, st) {
  const rows = (st.rows || []).map((r) => ({
    Date: day(r.at), ...(r.branchName != null ? { Outlet: r.branchName } : {}),
    Entry: r.kind === 'bill' ? `Credit bill (${STATUS[r.status] || r.status})` : `Payment (${r.mode})`,
    Bill: r.kind === 'bill' ? r.amount : '', Paid: r.kind === 'payment' ? r.amount : '', Balance: r.balance,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Date: '' }]), 'Statement');
  XLSX.writeFile(wb, `${name} statement.xlsx`);
}

export function downloadStatementPdf(name, st) {
  const doc = new jsPDF();
  doc.setFontSize(14); doc.text(`${name} — statement`, 14, 14);
  doc.setFontSize(10); doc.text(`${Number(st.closing) < 0 ? `Balance: ${rsBal(st.closing)}` : `Balance owed: ${rs(st.closing)}`}${Number(st.closing) >= 0 && st.advance > 0 ? `   Advance: ${rs(st.advance)}` : ''}`, 14, 21);
  autoTable(doc, {
    startY: 26, head: [['Date', 'Entry', 'Bill', 'Paid', 'Balance']],
    body: (st.rows || []).map((r) => [day(r.at), r.kind === 'bill' ? `Credit bill (${STATUS[r.status] || r.status})` : `Payment (${r.mode})`, r.kind === 'bill' ? rs(r.amount) : '', r.kind === 'payment' ? rs(r.amount) : '', rsBal(r.balance)]),
  });
  doc.save(`${name} statement.pdf`);
}
