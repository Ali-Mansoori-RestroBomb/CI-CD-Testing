import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fallsInPeriod, dueDateFor, periodsAround, addDaysYmd, displayState, reminderSlot, localNow,
  businessToday, paidOnInstant,
} from './billSchedule.js';

test('dueDateFor clamps to month length', () => {
  assert.equal(dueDateFor(31, '2026-02'), '2026-02-28');
  assert.equal(dueDateFor(31, '2028-02'), '2028-02-29');
  assert.equal(dueDateFor(31, '2026-04'), '2026-04-30');
  assert.equal(dueDateFor(5, '2026-10'), '2026-10-05');
});

test('fallsInPeriod by cycle', () => {
  assert.equal(fallsInPeriod({ cycle: 'monthly', startMonth: 1 }, '2026-07'), true);
  const q = { cycle: 'quarterly', startMonth: 1 };
  for (const k of ['2026-01', '2026-04', '2026-07', '2026-10']) assert.equal(fallsInPeriod(q, k), true);
  assert.equal(fallsInPeriod(q, '2026-02'), false);
  const y = { cycle: 'yearly', startMonth: 3 };
  assert.equal(fallsInPeriod(y, '2026-03'), true);
  assert.equal(fallsInPeriod(y, '2026-04'), false);
  // quarterly wrapping past year end
  assert.equal(fallsInPeriod({ cycle: 'quarterly', startMonth: 11 }, '2026-02'), true);
});

test('periodsAround', () => {
  assert.deepEqual(periodsAround('2026-12-15'), ['2026-12', '2027-01']);
  assert.deepEqual(periodsAround('2026-10-23'), ['2026-10', '2026-11']);
});

test('addDaysYmd', () => {
  assert.equal(addDaysYmd('2026-10-30', 3), '2026-11-02');
  assert.equal(addDaysYmd('2026-03-01', -1), '2026-02-28');
});

test('displayState', () => {
  const t = '2026-10-23';
  assert.equal(displayState({ status: 'open', dueDate: '2026-10-26' }, t), 'due_soon');
  assert.equal(displayState({ status: 'open', dueDate: '2026-10-27' }, t), 'upcoming');
  assert.equal(displayState({ status: 'open', dueDate: '2026-10-22' }, t), 'overdue');
  assert.equal(displayState({ status: 'open', dueDate: t }, t), 'due_soon');
  assert.equal(displayState({ status: 'paid', dueDate: '2026-10-01' }, t), 'paid');
  assert.equal(displayState({ status: 'skipped', dueDate: '2026-10-01' }, t), 'skipped');
});

test('reminderSlot', () => {
  assert.equal(reminderSlot('2026-11-01', '2026-10-29', '09:00'), 'before_3d');
  assert.equal(reminderSlot('2026-11-01', '2026-10-29', '08:59'), null);
  assert.equal(reminderSlot('2026-11-01', '2026-11-01', '10:00'), 'due_day');
  assert.equal(reminderSlot('2026-11-01', '2026-11-03', '09:15'), 'overdue:2026-11-03');
  assert.equal(reminderSlot('2026-11-01', '2026-10-30', '12:00'), null);
  assert.equal(reminderSlot('2026-11-01', '2026-11-03', '08:00'), null);
});

test('localNow', () => {
  assert.deepEqual(localNow('Asia/Kolkata', new Date('2026-10-23T03:31:00Z')), { ymd: '2026-10-23', hhmm: '09:01' });
  assert.deepEqual(localNow('Asia/Kolkata', new Date('2026-10-23T18:45:00Z')), { ymd: '2026-10-24', hhmm: '00:15' });
});

test('businessToday follows the outlet timezone and business-day start', () => {
  const r = (tz, start) => ({ settings: { timezone: tz, businessDayStart: start } });
  // 01:30 IST on the 24th, business day starts 06:00 → still the 23rd's business day.
  assert.equal(businessToday(r('Asia/Kolkata', '06:00'), new Date('2026-10-23T20:00:00Z')), '2026-10-23');
  assert.equal(businessToday(r('Asia/Kolkata', '00:00'), new Date('2026-10-23T20:00:00Z')), '2026-10-24');
  // Dubai is 1.5h behind IST: 20:00Z is 00:00 on the 24th there.
  assert.equal(businessToday(r('Asia/Dubai'), new Date('2026-10-23T19:59:00Z')), '2026-10-23');
  assert.equal(businessToday(null, new Date('2026-10-23T03:31:00Z')), '2026-10-23');
});

test('paidOnInstant: today is now; a back-dated day is noon in the outlet timezone', () => {
  const now = new Date('2026-10-23T14:30:00Z'); // 20:00 IST
  assert.equal(paidOnInstant('2026-10-23', '2026-10-23', 'Asia/Kolkata', now).toISOString(), now.toISOString());
  assert.equal(paidOnInstant('2026-10-20', '2026-10-23', 'Asia/Kolkata', now).toISOString(), '2026-10-20T06:30:00.000Z');
  assert.equal(paidOnInstant('2026-10-20', '2026-10-23', 'Asia/Dubai', now).toISOString(), '2026-10-20T08:00:00.000Z');
  assert.equal(paidOnInstant('2026-07-01', '2026-10-23', 'Europe/London', now).toISOString(), '2026-07-01T11:00:00.000Z');
});
