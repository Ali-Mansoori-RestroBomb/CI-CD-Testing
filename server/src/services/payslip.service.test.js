// server/src/services/payslip.service.test.js
//
// A PDF is hard to assert on, so this checks the two things that actually
// matter: it is a PDF, and it does not throw on any line shape the run can
// produce — including the awkward ones (no wage, a deduction bigger than the
// pay, an over-recovery). A payslip that crashes on the one person whose month
// was complicated is worse than no payslip.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { generatePayslipPdf } from './payslip.service.js';

/**
 * A5: PDFKit flate-compresses content streams and renders text as hex
 * strings inside `Tj`/`TJ` operators, so the label text is not findable by a
 * raw substring search on the buffer. Inflate every content stream and
 * concatenate the decoded hex runs (kerning numbers between them do not
 * remove characters, so words reassemble across a `TJ` array) to recover
 * something greppable.
 */
function extractPdfText(buf) {
  const s = buf.toString('latin1');
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  let all = '';
  while ((m = re.exec(s))) {
    let inflated;
    try { inflated = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { continue; }
    const hexRe = /<([0-9A-Fa-f]+)>/g;
    let hm;
    while ((hm = hexRe.exec(inflated))) all += Buffer.from(hm[1], 'hex').toString('latin1');
    all += '\n';
  }
  return all;
}

const restaurant = { name: 'Sip & Kush', address: '12 MG Road, Bengaluru', gstin: '29ABCDE1234F1Z5' };
const period = { year: 2026, month: 9 };
const line = (over = {}) => ({
  staffId: 'S1', name: 'Ramesh', designation: 'Cook', wageBasis: 'monthly', wageAmount: 30000,
  dayCounts: { present: 26, halfDay: 0, weekOff: 4, paidLeave: 0, unpaidLeave: 0, absent: 0, lateDays: 6 },
  hoursWorked: 0, shiftCount: 0,
  earnings: { base: 30000, overtime: 0, incentives: 500 },
  deductions: [{ ruleKey: 'late_to_absence', label: '6 lates → 2 days', basis: { lates: 6, per: 3 }, days: 2, amount: 2000 }],
  grossBeforeRecovery: 28500, advanceRecovered: 1000, overRecoveryReturned: 0, netPay: 27500,
  adjustmentIds: [], payable: true, blockers: [],
  ...over,
});

describe('generatePayslipPdf', () => {
  test('produces a PDF', async () => {
    const buf = await generatePayslipPdf({ restaurant, period, line: line() });
    assert.ok(Buffer.isBuffer(buf));
    assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    assert.ok(buf.length > 1000, 'a payslip with content is not 200 bytes');
  });

  test('survives every awkward line the run can hand it', async () => {
    const shapes = [
      line({ deductions: [] }),
      line({ earnings: { base: 0, overtime: 0, incentives: 0 }, grossBeforeRecovery: 0, netPay: 0 }),
      line({ overRecoveryReturned: 800, netPay: 29300 }),
      line({ wageBasis: 'hourly', wageAmount: 100, hoursWorked: 180, earnings: { base: 17000, overtime: 1500, incentives: 0 } }),
      line({ wageBasis: null, wageAmount: null, payable: false, blockers: [{ date: null, reason: 'no_wage' }] }),
      line({ name: '', designation: '' }),
      line({ deductions: Array.from({ length: 8 }, (_, i) => ({ ruleKey: `r${i}`, label: `Rule ${i}`, basis: {}, days: 1, amount: 100 })) }),
    ];
    for (const l of shapes) {
      // eslint-disable-next-line no-await-in-loop
      const buf = await generatePayslipPdf({ restaurant, period, line: l });
      assert.equal(buf.subarray(0, 4).toString(), '%PDF');
    }
  });

  test('a restaurant with no address or GSTIN still gets a payslip', async () => {
    const buf = await generatePayslipPdf({ restaurant: { name: 'Cafe' }, period, line: line() });
    assert.equal(buf.subarray(0, 4).toString(), '%PDF');
  });

  // A5: the row for `grossBeforeRecovery` sits AFTER the deductions block and
  // is earnings minus deductions, but was labelled "Gross for the month" —
  // which reads as the pre-deduction figure printed two rows above it.
  test('the earnings-less-deductions row is not mislabelled "Gross for the month"', async () => {
    const buf = await generatePayslipPdf({ restaurant, period, line: line() });
    const text = extractPdfText(buf);
    assert.ok(text.includes('Earnings less deductions'), 'the row must carry its corrected label');
    assert.ok(!text.includes('Gross for the month'), 'the old, misleading label must be gone');
  });
});
