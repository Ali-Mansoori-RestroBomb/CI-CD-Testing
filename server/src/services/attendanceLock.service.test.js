import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { minutesBetween, finaliseEntries } from './attendanceLock.service.js';

const basis = { S1: 'monthly', S2: 'hourly', S3: 'per_shift' };
const duty = { S1: '09:00', S2: '09:00', S3: '09:00' };
const run = (entries) => finaliseEntries(entries, basis, duty);

describe('minutesBetween', () => {
  test('counts forward minutes', () => assert.equal(minutesBetween('09:00', '10:45'), 105));
  test('is zero for equal times', () => assert.equal(minutesBetween('09:00', '09:00'), 0));
  test('is negative when earlier', () => assert.equal(minutesBetween('09:00', '08:30'), -30));
});

describe('finaliseEntries', () => {
  test('computes lateMinutes against duty start', () => {
    const [e] = run([{ staffId: 'S1', status: 'present', inTime: '09:45' }]);
    assert.equal(e.lateMinutes, 45);
    assert.equal(e.incomplete, false);
  });

  test('early arrival is not negative lateness', () => {
    const [e] = run([{ staffId: 'S1', status: 'present', inTime: '08:30' }]);
    assert.equal(e.lateMinutes, 0);
  });

  test('a present row with no in-time is incomplete', () => {
    const [e] = run([{ staffId: 'S1', status: 'present', inTime: null }]);
    assert.equal(e.incomplete, true);
    assert.equal(e.lateMinutes, null);
  });

  test('an hourly row with no out-time is incomplete', () => {
    const [e] = run([{ staffId: 'S2', status: 'present', inTime: '09:00', outTime: null }]);
    assert.equal(e.incomplete, true);
  });

  test('an hourly row with an out-time is complete', () => {
    const [e] = run([{ staffId: 'S2', status: 'present', inTime: '09:00', outTime: '17:00' }]);
    assert.equal(e.incomplete, false);
  });

  test('a per-shift row needs a shift count', () => {
    const [a] = run([{ staffId: 'S3', status: 'present', inTime: '09:00', shiftCount: null }]);
    assert.equal(a.incomplete, true);
    const [b] = run([{ staffId: 'S3', status: 'present', inTime: '09:00', shiftCount: 2 }]);
    assert.equal(b.incomplete, false);
  });

  test('absent and week_off rows need nothing and stay complete', () => {
    const rows = run([
      { staffId: 'S2', status: 'absent' },
      { staffId: 'S2', status: 'week_off' },
    ]);
    assert.deepEqual(rows.map((r) => r.incomplete), [false, false]);
    assert.deepEqual(rows.map((r) => r.lateMinutes), [null, null]);
  });

  test('half_day is treated like present for in-time', () => {
    const [e] = run([{ staffId: 'S1', status: 'half_day', inTime: null }]);
    assert.equal(e.incomplete, true);
  });
});
