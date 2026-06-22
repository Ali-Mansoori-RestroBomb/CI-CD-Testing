import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateRangeInTZ } from './dateRange.js';

const tz = 'Asia/Kolkata';

test('offset 0 (or omitted) is identical', () => {
  const a = dateRangeInTZ('2026-06-22', tz);
  const b = dateRangeInTZ('2026-06-22', tz, undefined, 0);
  assert.equal(b.start.getTime(), a.start.getTime());
  assert.equal(b.end.getTime(), a.end.getTime());
});

test('daily offset shifts both bounds forward', () => {
  const base = dateRangeInTZ('2026-06-22', tz);
  const off = dateRangeInTZ('2026-06-22', tz, undefined, 300); // +5h
  assert.equal(off.start.getTime() - base.start.getTime(), 300 * 60000);
  assert.equal(off.end.getTime() - base.end.getTime(), 300 * 60000);
});

test('monthly + yearly offsets shift too', () => {
  const mb = dateRangeInTZ('2026-06', tz, 'monthly');
  const mo = dateRangeInTZ('2026-06', tz, 'monthly', 300);
  assert.equal(mo.start.getTime() - mb.start.getTime(), 300 * 60000);
  const yb = dateRangeInTZ('2026', tz, 'yearly');
  const yo = dateRangeInTZ('2026', tz, 'yearly', 330);
  assert.equal(yo.start.getTime() - yb.start.getTime(), 330 * 60000);
});
