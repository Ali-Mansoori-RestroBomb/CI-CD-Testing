import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const customers = JSON.parse(readFileSync(join(root, 'data', 'customers.json'), 'utf8'));
const stats = JSON.parse(readFileSync(join(root, 'data', 'stats.json'), 'utf8'));

// The marquee is a public claim that these businesses are customers, so the
// file behind it gets checked rather than trusted.
test('the customer list is populated and free of duplicates', () => {
  assert.ok(Array.isArray(customers.names), 'customers.json has no names array');
  assert.ok(customers.names.length > 0, 'the marquee would render nothing');
  assert.equal(new Set(customers.names).size, customers.names.length, 'a brand is listed twice');
  for (const n of customers.names) {
    assert.equal(typeof n, 'string');
    assert.ok(n.trim().length > 0, 'a blank brand name would render as a gap in the marquee');
  }
});

// `npm run stats` filters these out, but the file is editable by hand and a
// tenant we made for ourselves must never be presented as a customer.
test('no internal tenant is presented as a customer', () => {
  const internal = /\b(demo|test|sample|dummy|dev|staging|trial|corner cafe|restrobomb|widski)\b/i;
  for (const n of customers.names) {
    assert.doesNotMatch(n, internal, `"${n}" looks like an internal tenant, not a customer`);
  }
});

test('the headline numbers are whole positive counts', () => {
  for (const key of ['outletsLive', 'ordersProcessed', 'billsGenerated']) {
    assert.ok(Number.isInteger(stats[key]) && stats[key] > 0, `stats.${key} is not a positive whole number`);
  }
  // Every billed order is an order, so this ordering is a sanity check on the
  // two queries behind them rather than on the numbers themselves.
  assert.ok(
    stats.billsGenerated <= stats.ordersProcessed,
    'more bills than orders — the two counts disagree about what an order is',
  );
});

// Not fatal on its own, but a marquee of brands that no longer trade is the
// kind of claim that ages badly, and this is the only place it would show.
test('the published list records where it came from', () => {
  assert.ok('fetchedAt' in customers, 'customers.json does not say when it was generated');
  assert.ok(typeof customers.criteria === 'string' && customers.criteria.length > 0, 'customers.json does not say what qualified a brand');
});
