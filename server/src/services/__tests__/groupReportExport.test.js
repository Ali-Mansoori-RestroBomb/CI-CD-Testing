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
