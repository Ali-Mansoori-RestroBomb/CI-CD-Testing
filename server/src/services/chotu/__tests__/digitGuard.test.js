import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkDigits, allowedNumbers } from '../composer/digitGuard.js';

const tz = 'Asia/Kolkata';
const ok = (text, facts) => assert.deepEqual(checkDigits(text, facts, { tz }), { ok: true, offending: [] });
const bad = (text, facts, offending) => assert.deepEqual(checkDigits(text, facts, { tz }), { ok: false, offending });

test('money forms of one number', () => {
  const f = { sales: 38420 };
  ok('Kal ₹38,420', f);
  ok('Kal ₹38.4k', f);
  ok('Kal ₹38k', f);
  bad('Kal ₹39,000', f, ['39,000']);
});

test('lakh forms', () => {
  ok('₹2.41L', { week: 241000 });
  ok('₹2.4L', { week: 241000 });
});

test('times: whole token must be a fact', () => {
  ok('Manager ko 17:10 pe bataya tha', { toldAt: '17:10' });
  bad('Manager ko 17:15 pe bataya tha', { toldAt: '17:10' }, ['17:15']);
  bad('7:40 pe', { a: '7', b: '40' }, ['7:40']);
});

test('Date facts read in store-local time', () => {
  const f = { at: new Date('2026-10-27T14:10:00Z') };
  ok('7:40 ya 19:40', f);
  ok('7 baje', f);
  bad('8 baje', f, ['8']);
});

test('list markers stripped, other digits not', () => {
  assert.deepEqual(checkDigits('Aaj dhyaan do:\n1. Paneer\n2. Regulars', {}, { tz, maxListMarker: 2 }), { ok: true, offending: [] });
  bad('Paneer 2 baar', {}, ['2']);
});

test('Devanagari digits', () => {
  ok('३८,४२०', { s: 38420 });
  bad('३९', { s: 38420 }, ['39']);
});

test('string facts, nulls, nesting, urls, percentages', () => {
  ok('600 bacha', { body: 'Paneer 600 g bacha' });
  ok('12', { a: null, b: undefined, c: [{ d: [12] }] });
  ok('link restrobomb.app/c/x7k', { l: 'restrobomb.app/c/x7k' });
  ok('6% kam', { pct: 6 });
  ok('6.5%', { pct: 6.5 });
  assert.ok(allowedNumbers({ n: 38420 }, { tz }).has('38,420'));
});

test('a line-start number is not a list marker by default', () => {
  bad('38. Aaj sale ₹41,200 thi', { sales: 41200 }, ['38']);
  bad('Good morning.\n45) log aaye aaj', {}, ['45']);
});

test('list markers: only 1..maxListMarker, only in order', () => {
  const opt = (maxListMarker) => ({ tz, maxListMarker });
  assert.deepEqual(checkDigits('1. Paneer\n2. Regulars', {}, opt(2)), { ok: true, offending: [] });
  assert.deepEqual(checkDigits('1. Paneer\n2. Regulars\n3. Staff', {}, opt(2)), { ok: false, offending: ['3'] });
  assert.deepEqual(checkDigits('2. Paneer', {}, opt(2)), { ok: false, offending: ['2'] });
  assert.deepEqual(checkDigits('१. ₹38,420', { s: 38420 }, opt(1)), { ok: true, offending: [] });
});

test('non-ASCII, non-Devanagari decimal digits are offending', () => {
  const r = checkDigits('৪৫ orders', { n: 45 }, { tz });
  assert.equal(r.ok, false);
  assert.deepEqual(r.offending, ['৪৫']);
});

test('a divisor form needs the number to reach its divisor', () => {
  bad('1 Paneer', { qty: 600 }, ['1']);
  ok('600 Paneer', { qty: 600 });
  ok('₹38.4k', { s: 38420 });
  ok('₹38k', { s: 38420 });
  ok('₹2.41L', { w: 241000 });
  ok('₹2.4L', { w: 241000 });
  ok('₹241k', { w: 241000 });
  bad('1 order', { n: 99999 }, ['1']);
  ok('₹2.5Cr', { n: 25000000 });
  bad('1 order', { n: 9999999 }, ['1']);
});
