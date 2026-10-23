import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { timingFor } from './attendanceTiming.service.js';
import { finaliseEntries } from './attendanceLock.service.js';

const duty = { dutyStart: '09:00', dutyEnd: '18:00', graceMinutes: 10 };

describe('timingFor', () => {
  test('in 09:14 is late 14 and not on time', () => {
    const t = timingFor({ ...duty, inTime: '09:14' });
    assert.equal(t.lateMinutes, 14);
    assert.equal(t.onTimeIn, false);
  });
  test('in 09:08 is late 8 (raw) but on time inside grace', () => {
    const t = timingFor({ ...duty, inTime: '09:08' });
    assert.equal(t.lateMinutes, 8);
    assert.equal(t.onTimeIn, true);
  });
  test('in 08:40 is 20 early', () => assert.equal(timingFor({ ...duty, inTime: '08:40' }).earlyArrivalMinutes, 20));
  test('in 08:55 is inside grace: 0 early', () => assert.equal(timingFor({ ...duty, inTime: '08:55' }).earlyArrivalMinutes, 0));
  test('out 17:30 is 30 early exit', () => assert.equal(timingFor({ ...duty, inTime: '09:00', outTime: '17:30' }).earlyExitMinutes, 30));
  test('out 18:25 is 25 late exit', () => assert.equal(timingFor({ ...duty, inTime: '09:00', outTime: '18:25' }).lateExitMinutes, 25));
  test('no outTime leaves exit fields null', () => {
    const t = timingFor({ ...duty, inTime: '09:00' });
    assert.equal(t.earlyExitMinutes, null);
    assert.equal(t.lateExitMinutes, null);
  });
  test('no inTime leaves arrival fields null', () => {
    const t = timingFor({ ...duty, outTime: '18:00' });
    assert.equal(t.lateMinutes, null);
    assert.equal(t.earlyArrivalMinutes, null);
  });
});

describe('finaliseEntries freezes timing', () => {
  test('all four fields are frozen on the row', () => {
    const [e] = finaliseEntries(
      [{ staffId: 'S1', status: 'present', inTime: '08:40', outTime: '18:25' }],
      { S1: 'monthly' }, { S1: '09:00' }, { S1: '18:00' }, 10,
    );
    assert.equal(e.lateMinutes, 0);
    assert.equal(e.earlyArrivalMinutes, 20);
    assert.equal(e.earlyExitMinutes, 0);
    assert.equal(e.lateExitMinutes, 25);
  });
  test('late arrival freezes raw lateMinutes', () => {
    const [e] = finaliseEntries(
      [{ staffId: 'S1', status: 'present', inTime: '09:14', outTime: '17:30' }],
      { S1: 'monthly' }, { S1: '09:00' }, { S1: '18:00' },
    );
    assert.equal(e.lateMinutes, 14);
    assert.equal(e.earlyExitMinutes, 30);
  });
  test('without a dutyEnd map the exit fields are null', () => {
    const [e] = finaliseEntries(
      [{ staffId: 'S1', status: 'present', inTime: '09:00', outTime: '17:00' }],
      { S1: 'monthly' }, { S1: '09:00' },
    );
    assert.equal(e.earlyExitMinutes, null);
  });
});
