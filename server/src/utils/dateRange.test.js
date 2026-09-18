import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRangeInTZ } from './dateRange.js';

test('dateRangeInTZ daily — IST midnight boundaries', () => {
  const { start, end } = dateRangeInTZ('2026-04-15', 'Asia/Kolkata');
  assert.equal(start.toISOString(), '2026-04-14T18:30:00.000Z'); // 00:00 IST
  assert.equal(end.toISOString(), '2026-04-15T18:30:00.000Z');   // 24:00 IST
});

test('dateRangeInTZ monthly', () => {
  const { start, end } = dateRangeInTZ('2026-04', 'Asia/Kolkata', 'monthly');
  assert.equal(start.toISOString(), '2026-03-31T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-04-30T18:30:00.000Z');
});

test('dateRangeInTZ yearly', () => {
  const { start, end } = dateRangeInTZ('2026', 'Asia/Kolkata', 'yearly');
  assert.equal(start.toISOString(), '2025-12-31T18:30:00.000Z');
  assert.equal(end.toISOString(), '2026-12-31T18:30:00.000Z');
});

test('dateRangeInTZ DST-safe in America/New_York', () => {
  const { start, end } = dateRangeInTZ('2026-03-08', 'America/New_York'); // DST spring forward
  assert.equal((end - start) / 1000 / 60 / 60, 23); // 23-hour day
});

test('dateRangeInTZ DST fall-back in America/New_York — 25-hour day', () => {
  const { start, end } = dateRangeInTZ('2026-11-01', 'America/New_York');
  assert.equal((end - start) / 1000 / 60 / 60, 25);
});

// Query-string dates reach dateRangeInTZ unvalidated from ~12 call sites (orders,
// analytics, expenses, P&L...). A malformed one used to crash inside
// Intl.formatToParts and surface as a 500; it must be a 400 the client can act on.
for (const bad of ['Invalid Date', '19/09/2026', 'undefined', '', 'abc-de-fg']) {
  test(`dateRangeInTZ daily rejects ${JSON.stringify(bad)} with a 400-status RangeError`, () => {
    assert.throws(() => dateRangeInTZ(bad, 'Asia/Kolkata'), (err) => err instanceof RangeError && err.status === 400);
  });
}

test('dateRangeInTZ rejects a non-string with a 400-status RangeError', () => {
  assert.throws(() => dateRangeInTZ(undefined, 'Asia/Kolkata'), (err) => err instanceof RangeError && err.status === 400);
});

test('dateRangeInTZ monthly rejects a malformed month with a 400-status RangeError', () => {
  assert.throws(() => dateRangeInTZ('2026-xx', 'Asia/Kolkata', 'monthly'), (err) => err instanceof RangeError && err.status === 400);
});

test('dateRangeInTZ yearly rejects a malformed year with a 400-status RangeError', () => {
  assert.throws(() => dateRangeInTZ('year', 'Asia/Kolkata', 'yearly'), (err) => err instanceof RangeError && err.status === 400);
});

test('dateRangeInTZ still accepts a non-zero-padded day (callers rely on it)', () => {
  const { start } = dateRangeInTZ('2026-4-5', 'Asia/Kolkata');
  assert.equal(start.toISOString(), '2026-04-04T18:30:00.000Z');
});
