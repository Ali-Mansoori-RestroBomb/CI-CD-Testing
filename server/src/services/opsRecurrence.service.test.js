import test from 'node:test';
import assert from 'node:assert/strict';
import { appliesOn, isValidYmd, RECURRENCE_KINDS } from './opsRecurrence.service.js';

// 2026-08-12 is a Wednesday (day 3). 2026-08-16 is a Sunday (day 0).

test('daily applies every day', () => {
  assert.equal(appliesOn({ kind: 'daily' }, '2026-08-12'), true);
  assert.equal(appliesOn({ kind: 'daily' }, '2026-08-16'), true);
});

test('weekly applies only on the chosen days', () => {
  const sundays = { kind: 'weekly', daysOfWeek: [0] };
  assert.equal(appliesOn(sundays, '2026-08-16'), true);   // Sunday
  assert.equal(appliesOn(sundays, '2026-08-12'), false);  // Wednesday
});

test('weekly with several days applies on each of them', () => {
  const r = { kind: 'weekly', daysOfWeek: [1, 3, 5] };
  assert.equal(appliesOn(r, '2026-08-12'), true);   // Wed
  assert.equal(appliesOn(r, '2026-08-13'), false);  // Thu
});

test('weekly with no days chosen applies on none — never on all', () => {
  // Failing open here would put a task on every day of the week, which is the
  // opposite of what an empty selection means.
  assert.equal(appliesOn({ kind: 'weekly', daysOfWeek: [] }, '2026-08-12'), false);
  assert.equal(appliesOn({ kind: 'weekly' }, '2026-08-12'), false);
});

test('monthly applies on the chosen dates', () => {
  const r = { kind: 'monthly', daysOfMonth: [1, 15] };
  assert.equal(appliesOn(r, '2026-08-01'), true);
  assert.equal(appliesOn(r, '2026-08-15'), true);
  assert.equal(appliesOn(r, '2026-08-12'), false);
});

test('a monthly task set for the 31st simply does not occur in a 30-day month', () => {
  // Deliberately NOT clamped to the last day. Clamping would silently move a
  // task the owner placed on a specific date; the builder warns instead.
  const r = { kind: 'monthly', daysOfMonth: [31] };
  assert.equal(appliesOn(r, '2026-08-31'), true);   // August has 31
  assert.equal(appliesOn(r, '2026-09-30'), false);  // September does not
});

test('interval counts from startDate', () => {
  const r = { kind: 'interval', everyNDays: 3, startDate: '2026-08-10' };
  assert.equal(appliesOn(r, '2026-08-10'), true);   // day 0
  assert.equal(appliesOn(r, '2026-08-13'), true);   // day 3
  assert.equal(appliesOn(r, '2026-08-12'), false);  // day 2
});

test('interval does not apply before its startDate', () => {
  const r = { kind: 'interval', everyNDays: 3, startDate: '2026-08-10' };
  assert.equal(appliesOn(r, '2026-08-07'), false);
});

test('a startDate on any kind holds the task back until then', () => {
  const r = { kind: 'daily', startDate: '2026-08-15' };
  assert.equal(appliesOn(r, '2026-08-12'), false);
  assert.equal(appliesOn(r, '2026-08-15'), true);
});

test('junk input applies on nothing rather than throwing', () => {
  assert.equal(appliesOn(null, '2026-08-12'), false);
  assert.equal(appliesOn({ kind: 'nonsense' }, '2026-08-12'), false);
  assert.equal(appliesOn({ kind: 'daily' }, 'not-a-date'), false);
  assert.equal(appliesOn({ kind: 'interval', everyNDays: 0, startDate: '2026-08-10' }, '2026-08-10'), false);
});

test('the exported kind list matches what the function actually handles', () => {
  assert.deepEqual(RECURRENCE_KINDS, ['daily', 'weekly', 'monthly', 'interval']);
  for (const kind of RECURRENCE_KINDS) {
    assert.doesNotThrow(() => appliesOn({ kind }, '2026-08-12'));
  }
});

test('impossible dates are rejected: Feb 29 in non-leap year', () => {
  // 2026 is not a leap year. A daily task applies every day, so if this
  // returns true, the date was accepted when it shouldn't have been.
  assert.equal(appliesOn({ kind: 'daily' }, '2026-02-29'), false);
});

test('impossible dates are rejected: Feb 30', () => {
  assert.equal(appliesOn({ kind: 'daily' }, '2026-02-30'), false);
});

test('impossible dates are rejected: Sep 31', () => {
  assert.equal(appliesOn({ kind: 'daily' }, '2026-09-31'), false);
});

test('impossible dates are rejected: month 13', () => {
  assert.equal(appliesOn({ kind: 'daily' }, '2026-13-01'), false);
});

test('valid leap day is accepted', () => {
  // 2028 is a leap year. Feb 29 should be valid and a daily task should apply.
  assert.equal(appliesOn({ kind: 'daily' }, '2028-02-29'), true);
});

// isValidYmd: the exported round-trip check the ops-today endpoint uses to
// refuse an impossible date rather than silently falling back to today or
// storing a run under a date that never happened.
test('isValidYmd accepts a real calendar date', () => {
  assert.equal(isValidYmd('2026-08-12'), true);
  assert.equal(isValidYmd('2028-02-29'), true);
});

test('isValidYmd rejects an impossible date', () => {
  assert.equal(isValidYmd('2026-02-30'), false);
  assert.equal(isValidYmd('2026-02-29'), false); // not a leap year
  assert.equal(isValidYmd('2026-13-01'), false);
});

test('isValidYmd rejects junk and malformed shapes', () => {
  assert.equal(isValidYmd('not-a-date'), false);
  assert.equal(isValidYmd(''), false);
  assert.equal(isValidYmd(undefined), false);
  assert.equal(isValidYmd(null), false);
});
