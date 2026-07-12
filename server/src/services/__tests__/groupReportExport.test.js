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
