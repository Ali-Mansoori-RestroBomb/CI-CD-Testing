import PDFDocument from 'pdfkit';
import { periodLabel } from './payrollPeriod.service.js';
import { FORMER_STAFF_LABEL } from '../utils/formerStaff.js';

/**
 * One person, one month, on one page.
 *
 * Follows `invoice.service.js`: PDFKit, chunks collected off the stream, a
 * Buffer resolved on 'end' — the controller sends bytes and nothing touches
 * the disk.
 *
 * Every deduction is its own labelled line, which is the entire reason the
 * rules engine produces rows instead of a total. A payslip reading "deductions
 * ₹1,200" starts arguments; one reading "6 lates → 2 days · ₹1,200" ends them.
 */
const INK = '#0f172a';
const BODY = '#334155';
const MUTED = '#64748b';
const RULE = '#e2e8f0';
const M = 44;

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const BASIS_LABEL = {
  monthly: 'Monthly salary', daily: 'Daily wage', per_shift: 'Per shift', hourly: 'Hourly',
};

export function generatePayslipPdf({ restaurant, period, line }) {
  const doc = new PDFDocument({ size: 'A4', margin: M });
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  const buffer = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const RIGHT = doc.page.width - M;
  const label = periodLabel(period);

  // Header
  doc.font('Helvetica-Bold').fontSize(15).fillColor(INK).text(restaurant?.name || 'Payslip', M, M);
  doc.font('Helvetica').fontSize(9).fillColor(MUTED);
  if (restaurant?.address) doc.text(String(restaurant.address), M, doc.y + 2, { width: 300 });
  if (restaurant?.gstin) doc.text(`GSTIN: ${restaurant.gstin}`, M, doc.y + 1, { width: 300 });
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK)
    .text('PAYSLIP', RIGHT - 200, M, { width: 200, align: 'right', characterSpacing: 1.2 });
  doc.font('Helvetica').fontSize(10).fillColor(BODY)
    .text(label, RIGHT - 200, M + 16, { width: 200, align: 'right' });

  let y = Math.max(doc.y, M + 56) + 14;
  doc.moveTo(M, y).lineTo(RIGHT, y).strokeColor(RULE).lineWidth(1).stroke();
  y += 14;

  // Who
  doc.font('Helvetica-Bold').fontSize(12).fillColor(INK).text(line.name || FORMER_STAFF_LABEL, M, y);
  doc.font('Helvetica').fontSize(9.5).fillColor(MUTED)
    .text([line.designation, line.wageBasis ? BASIS_LABEL[line.wageBasis] || line.wageBasis : 'No wage set']
      .filter(Boolean).join(' · '), M, y + 15);
  if (Number.isFinite(line.wageAmount)) {
    doc.font('Helvetica').fontSize(9.5).fillColor(MUTED)
      .text(`Rate: ${money(line.wageAmount)}`, RIGHT - 220, y, { width: 220, align: 'right' });
  }
  y += 40;

  // Attendance summary — the figures every deduction below is derived from.
  const dc = line.dayCounts || {};
  const summary = [
    ['Present', dc.present], ['Half days', dc.halfDay], ['Weekly off', dc.weekOff],
    ['Paid leave', dc.paidLeave], ['Unpaid leave', dc.unpaidLeave], ['Absent', dc.absent],
    ['Late days', dc.lateDays],
  ].filter(([, v]) => Number.isFinite(v));
  if (line.hoursWorked) summary.push(['Hours', line.hoursWorked]);
  if (line.shiftCount) summary.push(['Shifts', line.shiftCount]);

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text('ATTENDANCE', M, y, { characterSpacing: 0.6 });
  y += 14;
  const colW = (RIGHT - M) / 4;
  summary.forEach(([k, v], i) => {
    const cx = M + (i % 4) * colW;
    const cy = y + Math.floor(i / 4) * 26;
    doc.font('Helvetica').fontSize(8.5).fillColor(MUTED).text(k, cx, cy, { width: colW - 8 });
    doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(String(v), cx, cy + 11, { width: colW - 8 });
  });
  y += Math.ceil(summary.length / 4) * 26 + 12;

  // The money, one row at a time.
  const row = (labelText, value, opts = {}) => {
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.big ? 11.5 : 9.5)
      .fillColor(opts.color || (opts.bold ? INK : BODY));
    doc.text(labelText, M, y, { width: RIGHT - M - 130 });
    doc.text(value, RIGHT - 130, y, { width: 130, align: 'right' });
    y += opts.big ? 20 : 16;
  };
  const divider = () => {
    doc.moveTo(M, y + 2).lineTo(RIGHT, y + 2).strokeColor(RULE).lineWidth(1).stroke();
    y += 10;
  };

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text('EARNINGS', M, y, { characterSpacing: 0.6 });
  y += 15;
  row('Basic', money(line.earnings?.base));
  if (line.earnings?.overtime) row('Overtime', money(line.earnings.overtime));
  if (line.earnings?.incentives) row('Incentives', money(line.earnings.incentives));
  divider();

  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(MUTED).text('DEDUCTIONS', M, y, { characterSpacing: 0.6 });
  y += 15;
  if (!(line.deductions || []).length) {
    row('None', money(0));
  } else {
    for (const d of line.deductions) row(d.label || d.ruleKey, `- ${money(d.amount)}`);
  }
  divider();

  // A5 (finding M5): this row sits AFTER the deductions block and is
  // earnings minus deductions (`grossBeforeRecovery` — everything owed
  // before advance recovery). "Gross for the month" reads as the
  // pre-deduction figure printed two rows above it — relabelled to say what
  // it actually is.
  row('Earnings less deductions', money(line.grossBeforeRecovery), { bold: true });
  if (line.advanceRecovered) row('Advance recovered', `- ${money(line.advanceRecovered)}`);
  if (line.overRecoveryReturned) row('Excess recovery returned', money(line.overRecoveryReturned));
  if (line.penaltyDeducted) row('Ops penalties', `- ${money(line.penaltyDeducted)}`);
  divider();
  row('Net pay', money(line.netPay), { bold: true, big: true });

  if (!line.payable) {
    y += 6;
    doc.font('Helvetica-Oblique').fontSize(9).fillColor('#b45309')
      .text('This month could not be fully calculated — see the payroll screen.', M, y, { width: RIGHT - M });
    y += 16;
  }

  doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(
    'Computed from the locked attendance register for this period. Not a statutory document — no PF, ESI, PT or TDS is computed.',
    M, doc.page.height - M - 24, { width: RIGHT - M, align: 'center' },
  );

  doc.end();
  return buffer;
}
