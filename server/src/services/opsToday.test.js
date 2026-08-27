import test from 'node:test';
import assert from 'node:assert/strict';
import { todayYmd } from './opsRecurrence.service.js';

test('todayYmd returns a YYYY-MM-DD string', () => {
  assert.match(todayYmd(), /^\d{4}-\d{2}-\d{2}$/);
});

test('todayYmd gives the IST business day, not the UTC one, in the 00:00-05:30 window', () => {
  // The exact bug this exists to prevent. 2026-08-18T20:00:00Z is 01:30 IST on
  // the 19th. `new Date().toISOString().slice(0, 10)` would say the 18th, so
  // staff opening the app after midnight saw YESTERDAY's tasks, and recurring
  // instances materialised against the wrong day.
  const afterMidnightIST = new Date('2026-08-18T20:00:00Z');
  assert.equal(afterMidnightIST.toISOString().slice(0, 10), '2026-08-18', 'UTC says the 18th');
  assert.equal(todayYmd('Asia/Kolkata', afterMidnightIST), '2026-08-19', 'IST says the 19th');
});

test('todayYmd and the UTC date agree during the rest of the day', () => {
  // The contrast case. Without it, a function that simply always added a day
  // would satisfy the test above.
  const midMorningIST = new Date('2026-08-18T06:00:00Z'); // 11:30 IST
  assert.equal(todayYmd('Asia/Kolkata', midMorningIST), '2026-08-18');
  assert.equal(midMorningIST.toISOString().slice(0, 10), '2026-08-18');
});

test('todayYmd honours a timezone that is BEHIND UTC too', () => {
  // 2026-08-18T02:00:00Z is still the 17th in Honolulu (UTC-10) — proving the
  // zone is genuinely applied rather than an IST offset being hardcoded.
  const t = new Date('2026-08-18T02:00:00Z');
  assert.equal(todayYmd('Pacific/Honolulu', t), '2026-08-17');
  assert.equal(todayYmd('Asia/Kolkata', t), '2026-08-18');
});

test('todayYmd defaults to the IST business day the rest of ops uses', () => {
  const t = new Date('2026-08-18T20:00:00Z');
  assert.equal(todayYmd(undefined, t), todayYmd('Asia/Kolkata', t));
});
