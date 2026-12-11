import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupReportToCsv } from '../groupReportExport.js';

test('leaderboard CSV has header + one row per branch', () => {
  const data = { branches: [ { name: 'Bandra', sales: 730, orders: 4, aov: 182.5 }, { name: 'Andheri', sales: 1100, orders: 4, aov: 275 } ] };
  const csv = groupReportToCsv('leaderboard', data);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /Branch/);
  assert.equal(lines.length, 3); // header + 2 branches
  assert.match(csv, /Bandra/);
});

test('offers CSV has header + one row per combined offer', () => {
  const data = {
    combined: [
      { key: 'FLAT10', label: 'Flat 10%', redemptions: 12, discountGiven: 450.5, revenueOnOffer: 4500 },
      { key: 'BOGO', label: 'Buy One Get One', redemptions: 5, discountGiven: 200, revenueOnOffer: 1000 },
    ],
  };
  const csv = groupReportToCsv('offers', data);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /Offer/);
  assert.match(lines[0], /Redemptions/);
  assert.equal(lines.length, 3);
  assert.match(csv, /Flat 10%/);
  assert.match(csv, /450\.5/);
});

test('pnl CSV has header + one row per branch', () => {
  const data = { branches: [ { name: 'A', revenue: 1000, cogs: 300, grossProfit: 700, netProfit: 200, netMarginPct: 20 } ] };
  const csv = groupReportToCsv('pnl', data);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /Revenue/);
  assert.match(csv, /A/);
  assert.match(csv, /1000/);
});

test('gst CSV has header + one row per branch', () => {
  const data = { branches: [ { name: 'A', gstin: '27ABCDE1234F1Z5', taxable: 1000, cgst: 90, sgst: 90, totalTax: 180 } ] };
  const csv = groupReportToCsv('gst', data);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /GSTIN/);
  assert.match(csv, /27ABCDE1234F1Z5/);
  assert.match(csv, /1000/);
});

test('cash CSV has header + one row per branch', () => {
  const data = { branches: [ { name: 'A', cashSales: 500, cashOutExpense: 100, cashOutWithdrawal: 50, cashInDeposit: 0, netCash: 350 } ] };
  const csv = groupReportToCsv('cash', data);
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /Cash sales/);
  assert.match(csv, /A/);
  assert.match(csv, /350/);
});

test('cash CSV carries supplier payments so each row adds up to Net, plus a head-office line', () => {
  const data = {
    branches: [{ name: 'A', cashSales: 500, cashOutExpense: 100, cashOutWithdrawal: 50, cashInDeposit: 20, cashOutSupplier: 70, netCash: 300 }],
    headOffice: { cash: 40, bank: 900 },
  };
  const lines = groupReportToCsv('cash', data).trim().split('\n').map((l) => l.split(','));
  assert.deepEqual(lines[0], ['Branch', 'Cash sales', 'Expenses', 'Withdrawals', 'Deposits', 'Paid to suppliers', 'Net']);
  for (const row of lines.slice(1)) {
    const [, sales, exp, wd, dep, sup, net] = row.map(Number);
    assert.equal(sales - exp - wd + dep - sup, net, `row ${row[0]} does not add up`);
  }
  assert.deepEqual(lines[2], ['Head office', '0', '0', '0', '0', '40', '-40']);
});

test('cash CSV has no head-office line when head office paid no cash', () => {
  const lines = groupReportToCsv('cash', { branches: [], headOffice: { cash: 0, bank: 500 } }).trim().split('\n');
  assert.equal(lines.length, 1);
});

test('cash CSV has no Envelope column when no branch reports one', () => {
  const data = { branches: [{ name: 'A', cashSales: 500, cashOutExpense: 0, cashOutWithdrawal: 0, cashInDeposit: 0, cashOutSupplier: 0, netCash: 500 }] };
  const lines = groupReportToCsv('cash', data).trim().split('\n').map((l) => l.split(','));
  assert.deepEqual(lines[0], ['Branch', 'Cash sales', 'Expenses', 'Withdrawals', 'Deposits', 'Paid to suppliers', 'Net']);
});

test('cash CSV adds an Envelope column when at least one branch reports a balance, blank for the rest and for head office', () => {
  const data = {
    branches: [
      { name: 'A', cashSales: 500, cashOutExpense: 0, cashOutWithdrawal: 0, cashInDeposit: 0, cashOutSupplier: 0, netCash: 500, envelopeBalance: 1200 },
      { name: 'B', cashSales: 300, cashOutExpense: 0, cashOutWithdrawal: 0, cashInDeposit: 0, cashOutSupplier: 0, netCash: 300, envelopeBalance: null },
    ],
    headOffice: { cash: 40, bank: 0 },
  };
  const lines = groupReportToCsv('cash', data).trim().split('\n').map((l) => l.split(','));
  assert.deepEqual(lines[0], ['Branch', 'Cash sales', 'Expenses', 'Withdrawals', 'Deposits', 'Paid to suppliers', 'Net', 'Envelope (now)']);
  assert.equal(lines[1][7], '1200');
  assert.equal(lines[2][7], '');
  assert.deepEqual(lines[3], ['Head office', '0', '0', '0', '0', '40', '-40', '']);
});
