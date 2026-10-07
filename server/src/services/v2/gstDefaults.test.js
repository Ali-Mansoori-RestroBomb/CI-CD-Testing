import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestHsn, rateForHsn, isValidGstRate, isValidHsn, gstDefaultsEnabled } from './gstDefaults.js';
import { HSN_PURCHASE_RATES, GST_RATES, HSN_TABLE_META } from '../../data/hsnPurchaseRates.js';

test('every table row is well-formed', () => {
  for (const row of HSN_PURCHASE_RATES) {
    assert.match(row.hsn, /^\d{4,8}$/, row.description);
    assert.ok(GST_RATES.includes(row.ratePercent), `${row.description} rate ${row.ratePercent}`);
    assert.ok(Array.isArray(row.keywords) && row.keywords.length > 0, row.description);
    for (const k of row.keywords) assert.equal(k, k.toLowerCase(), `${k} must be lowercase`);
  }
  assert.equal(HSN_TABLE_META.ownerReviewed, false);
});

test('fresh vegetables, fresh milk and eggs default to 0%', () => {
  for (const name of ['Onion', 'Tomato (local)', 'Potato 25kg sack', 'Fresh Milk', 'Eggs tray']) {
    const s = suggestHsn(name);
    assert.ok(s, `${name} should match`);
    assert.equal(s.ratePercent, 0, `${name} → ${s.description}`);
  }
});

test('the longest keyword wins, so "butter milk" is not butter', () => {
  assert.equal(suggestHsn('Amul Butter').ratePercent, 5);
  assert.equal(suggestHsn('Butter Milk 500ml').hsnCode, '0403');
});

test('matches whole words only — "oil" does not match "boiled"', () => {
  assert.equal(suggestHsn('Boiled item'), null);
});

test('longer phrases beat single words: tomato sauce is a sauce, milk powder is not fresh milk', () => {
  assert.equal(suggestHsn('Tomato Sauce 1kg').hsnCode, '2103');
  assert.equal(suggestHsn('Milk Powder').ratePercent, 5);
});

test('category fallback for vegetables when the name says nothing', () => {
  const s = suggestHsn('Lauki', 'Vegetables');
  assert.equal(s.ratePercent, 0);
  assert.equal(suggestHsn('Lauki', 'Other'), null);
});

test('rateForHsn: unique rate → number; ambiguous (paneer 0 vs cheese 5) → null; unknown → null', () => {
  assert.equal(rateForHsn('0703'), 0);
  assert.equal(rateForHsn('0406'), null);
  assert.equal(rateForHsn('9999'), null);
});

test('validators', () => {
  for (const r of [0, 0.25, 3, 5, 12, 18, 28, 40, '5']) assert.equal(isValidGstRate(r), true, String(r));
  for (const r of [1, 7.5, -5, 'abc', null, undefined]) assert.equal(isValidGstRate(r), false, String(r));
  for (const h of ['0401', '04012000', '07031010']) assert.equal(isValidHsn(h), true, h);
  for (const h of ['401', '040120001', '04A1', '']) assert.equal(isValidHsn(h), false, h);
});

test('gstDefaultsEnabled: off while the table is unreviewed, unless HSN_DEFAULTS_ENABLED=true (staging)', () => {
  const prev = process.env.HSN_DEFAULTS_ENABLED;
  try {
    delete process.env.HSN_DEFAULTS_ENABLED;
    assert.equal(HSN_TABLE_META.ownerReviewed, false);
    assert.equal(gstDefaultsEnabled(), false);
    process.env.HSN_DEFAULTS_ENABLED = '1';
    assert.equal(gstDefaultsEnabled(), false, 'only the exact string "true" enables');
    process.env.HSN_DEFAULTS_ENABLED = 'true';
    assert.equal(gstDefaultsEnabled(), true);
  } finally {
    if (prev === undefined) delete process.env.HSN_DEFAULTS_ENABLED; else process.env.HSN_DEFAULTS_ENABLED = prev;
  }
});

test('processed goods never default to 0% (final-review probes)', () => {
  const probes = ['Ginger garlic paste', 'Tomato puree', 'Tomato purée', 'Chilli flakes', 'Dry red chilli',
    'Frozen green peas', 'Frozen chicken nuggets', 'Coconut milk', 'Paneer tikka masala', 'Mint mayo',
    'Mushroom soup powder', 'Baking soda', 'Tea cup'];
  for (const name of probes) {
    const s = suggestHsn(name);
    assert.ok(s === null || s.ratePercent !== 0, `${name} → ${s && `${s.hsnCode} ${s.ratePercent}%`}`);
  }
  // A processed word also blocks the 0% category fallback.
  assert.equal(suggestHsn('Frozen lauki', 'Vegetables'), null);
});

test('excludeIf words: baking soda is not a soft drink, a tea cup is not tea, coconut milk is not milk', () => {
  assert.notEqual(suggestHsn('Baking soda')?.hsnCode, '2202');
  assert.notEqual(suggestHsn('Bicarbonate of soda')?.hsnCode, '2202');
  assert.notEqual(suggestHsn('Tea cup')?.hsnCode, '0902');
  assert.notEqual(suggestHsn('Paper tea cups')?.hsnCode, '0902');
  assert.notEqual(suggestHsn('Coconut milk')?.hsnCode, '0401');
  assert.notEqual(suggestHsn('Soya milk')?.hsnCode, '0401');
  // Still matched when the exclusion word is absent.
  assert.equal(suggestHsn('Soda 750ml')?.hsnCode, '2202');
  assert.equal(suggestHsn('Assam tea')?.hsnCode, '0902');
});

test('ineligible rows are skipped and the next candidate is used', () => {
  assert.deepEqual([suggestHsn('Paneer tikka masala')?.hsnCode, suggestHsn('Paneer tikka masala')?.ratePercent], ['0910', 5]);
  assert.deepEqual([suggestHsn('Mint mayo')?.hsnCode, suggestHsn('Mint mayo')?.ratePercent], ['2103', 5]);
  assert.equal(suggestHsn('Milk Powder').hsnCode, '0402');
});
