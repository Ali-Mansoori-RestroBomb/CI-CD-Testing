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
