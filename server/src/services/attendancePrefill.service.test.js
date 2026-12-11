import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrefillEntries, isEmployedOn } from './attendancePrefill.service.js';

const TUE = new Date('2026-08-18T00:00:00.000Z'); // a Tuesday, day 2
const emp = (over = {}) => ({
  staffId: 'S1', wageBasis: 'monthly', wageAmount: 1, dutyStart: '09:00', dutyEnd: '17:00',
  weeklyOff: [], joinedOn: null, exitedOn: null, ...over,
});

describe('buildPrefillEntries', () => {
  test('marks present and prefills in-time from duty start', () => {
    const [e] = buildPrefillEntries([emp()], TUE);
    assert.equal(e.status, 'present');
    assert.equal(e.inTime, '09:00');
    assert.equal(e.outTime, null);
  });

  test('marks week_off when the date falls on a weekly off, with no in-time', () => {
    const [e] = buildPrefillEntries([emp({ weeklyOff: [2] })], TUE);
    assert.equal(e.status, 'week_off');
    assert.equal(e.inTime, null);
  });

  test('honours a second weekly off day', () => {
    const [e] = buildPrefillEntries([emp({ weeklyOff: [0, 2] })], TUE);
    assert.equal(e.status, 'week_off');
  });
});

describe('isEmployedOn', () => {
  test('excludes someone who has not joined yet', () => {
    assert.equal(isEmployedOn(emp({ joinedOn: new Date('2026-08-19T00:00:00Z') }), TUE), false);
  });

  test('includes someone who joined on the day itself', () => {
    assert.equal(isEmployedOn(emp({ joinedOn: TUE }), TUE), true);
  });

  test('excludes someone who left before the day', () => {
    assert.equal(isEmployedOn(emp({ exitedOn: new Date('2026-08-17T00:00:00Z') }), TUE), false);
  });

  test('includes someone who left on the day itself — they worked it', () => {
    assert.equal(isEmployedOn(emp({ exitedOn: TUE }), TUE), true);
  });

  test('includes someone with no dates recorded', () => {
    assert.equal(isEmployedOn(emp(), TUE), true);
  });
});
