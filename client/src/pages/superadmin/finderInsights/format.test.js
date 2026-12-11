// client/src/pages/superadmin/finderInsights/format.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pctStr, secsToMin, funnelStages, num } from './format.js';

test('pctStr formats a 0..1 ratio as a percentage', () => {
  assert.equal(pctStr(0.0638864), '6.4%');
  assert.equal(pctStr(0), '0.0%');
  assert.equal(pctStr(null), '—');
  assert.equal(pctStr(undefined), '—');
});

test('secsToMin formats seconds as Xm Ys', () => {
  assert.equal(secsToMin(90), '1m 30s');
  assert.equal(secsToMin(0), '0m 0s');
  assert.equal(secsToMin(null), '0m 0s');
});

test('num renders numbers and a dash for nullish', () => {
  assert.equal(num(5), '5');
  assert.equal(num(0), '0');
  assert.equal(num(null), '—');
});

test('funnelStages computes counts + rate-of-search', () => {
  const s = funnelStages({ search: 100, viewed: 50, im_going: 20, went: 10 });
  assert.deepEqual(s.map((x) => x.key), ['search', 'viewed', 'im_going', 'went']);
  assert.equal(s[1].count, 50);
  assert.equal(s[1].rate, 0.5);
  assert.equal(s[0].rate, 1);
});

test('funnelStages tolerates an empty/missing funnel', () => {
  const s = funnelStages(undefined);
  assert.equal(s.length, 4);
  assert.equal(s[0].count, 0);
  assert.equal(s[1].rate, 0);
});
