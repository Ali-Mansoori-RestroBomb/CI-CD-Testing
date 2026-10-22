import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRule } from './opsRules.service.js';

let seq = 0;
const o = (ymd, outcome, extra = {}) => ({
  _id: `o${++seq}`, restaurantId: 'r1', ymd, itemKey: 'line1', staffId: 's1', staffName: 'Ramesh',
  role: 'kitchen', outcome, unowned: false, category: 'cleaning', templateId: null, processId: null, ...extra,
});
const d = (n) => `2026-10-${String(n).padStart(2, '0')}`;
const rule = (condition, extra = {}) => ({ effect: 'penalty', condition, items: { kind: 'any' }, roles: [], ...extra });
const run = (r, outcomes, extra = {}) => evaluateRule({
  rule: r, outcomes, usedOutcomeIds: new Set(), pendingStaffIds: new Set(), asOfYmd: d(30), ...extra,
});

test('missed_streak n=3 fires on 3rd, not 4-5, again on 6th', () => {
  const r = rule({ kind: 'missed_streak', n: 3 });
  const rows = [1, 2, 3, 4, 5, 6].map((i) => o(d(i), 'missed'));
  assert.equal(run(r, rows.slice(0, 2)).length, 0);
  const f3 = run(r, rows.slice(0, 3));
  assert.equal(f3.length, 1);
  assert.equal(f3[0].windowEnd, d(3));
  assert.equal(run(r, rows.slice(0, 5)).length, 1);
  const f6 = run(r, rows);
  assert.equal(f6.length, 2);
  assert.equal(f6[1].windowEnd, d(6));
  assert.deepEqual(f6[1].evidence.map((e) => e.ymd), [d(4), d(5), d(6)]);
});

test('days with no occurrence do not break the streak', () => {
  const r = rule({ kind: 'missed_streak', n: 3 });
  const f = run(r, [o(d(1), 'missed'), o(d(5), 'missed'), o(d(12), 'missed')]);
  assert.equal(f.length, 1);
});

test('done then 3 missed fires once with the 3 missed as evidence', () => {
  const r = rule({ kind: 'missed_streak', n: 3 });
  const f = run(r, [o(d(1), 'done'), o(d(2), 'missed'), o(d(3), 'missed'), o(d(4), 'missed')]);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].evidence.map((e) => e.outcome), ['missed', 'missed', 'missed']);
  assert.equal(f[0].staffId, 's1');
  assert.equal(f[0].staffRole, 'kitchen');
  assert.equal(f[0].restaurantId, 'r1');
});

test('used outcomes never re-fire', () => {
  const r = rule({ kind: 'missed_streak', n: 3 });
  const rows = [1, 2, 3].map((i) => o(d(i), 'missed'));
  assert.equal(run(r, rows, { usedOutcomeIds: new Set([rows[1]._id]) }).length, 0);
  assert.equal(run(r, rows, { usedOutcomeIds: new Set(rows.map((x) => x._id)) }).length, 0);
});

test('pending staff get no firing', () => {
  const r = rule({ kind: 'missed_streak', n: 2 });
  const rows = [o(d(1), 'missed'), o(d(2), 'missed')];
  assert.equal(run(r, rows, { pendingStaffIds: new Set(['s1']) }).length, 0);
});

test('missed_count n=2 days=7 fires once per window', () => {
  const r = rule({ kind: 'missed_count', n: 2, days: 7 });
  // asOf 30: windows [24..30], [17..23], [10..16]
  const rows = [
    o(d(25), 'missed'), o(d(28), 'missed'), o(d(29), 'missed'), // window 0: 3 -> fire
    o(d(18), 'missed'), // window 1: 1 -> no
    o(d(10), 'missed'), o(d(16), 'missed'), // window 2: 2 -> fire
  ];
  const f = run(r, rows);
  assert.equal(f.length, 2);
  assert.deepEqual(f.map((x) => x.windowEnd).sort(), [d(16), d(30)]);
  assert.equal(f.find((x) => x.windowEnd === d(30)).evidence.length, 3);
});

test('rate_below 50 days=7: 2 done (one late) of 5 owed = 40% fires', () => {
  const r = rule({ kind: 'rate_below', rate: 50, days: 7 });
  const rows = [
    o(d(24), 'done', { itemKey: 'a' }), o(d(25), 'late', { itemKey: 'b' }),
    o(d(26), 'missed', { itemKey: 'c' }), o(d(27), 'missed', { itemKey: 'd' }),
    o(d(28), 'sent_back', { itemKey: 'e' }),
  ];
  const f = run(r, rows);
  assert.equal(f.length, 1);
  assert.equal(f[0].evidence.length, 5);
  assert.equal(f[0].windowEnd, d(30));
  // 3 of 5 = 60% does not fire
  assert.equal(run(r, [...rows.slice(0, 4), o(d(29), 'done', { itemKey: 'f' })]).length, 0);
});

test('done_streak n=5 gives an incentive firing on the 5th on-time done', () => {
  const r = rule({ kind: 'done_streak', n: 5 }, { effect: 'incentive' });
  const rows = [1, 2, 3, 4, 5].map((i) => o(d(i), 'done'));
  assert.equal(run(r, rows.slice(0, 4)).length, 0);
  assert.equal(run(r, rows).length, 1);
  // a late one resets
  assert.equal(run(r, [...rows.slice(0, 4), o(d(5), 'late')]).length, 0);
});

test('roles filter ignores other roles', () => {
  const r = rule({ kind: 'missed_streak', n: 2 }, { roles: ['kitchen'] });
  const mgr = [o(d(1), 'missed', { role: 'manager' }), o(d(2), 'missed', { role: 'manager' })];
  assert.equal(run(r, mgr).length, 0);
  assert.equal(run(r, [o(d(1), 'missed'), o(d(2), 'missed')]).length, 1);
});

test('items filters, unowned and null staff ignored, future days excluded', () => {
  const r = rule({ kind: 'missed_streak', n: 2 }, { items: { kind: 'category', category: 'cleaning' } });
  assert.equal(run(r, [o(d(1), 'missed', { category: 'x' }), o(d(2), 'missed', { category: 'x' })]).length, 0);
  assert.equal(run(r, [o(d(1), 'missed', { unowned: true }), o(d(2), 'missed', { staffId: null })]).length, 0);
  assert.equal(run(r, [o(d(1), 'missed'), o(d(2), 'missed')], { asOfYmd: d(1) }).length, 0);
  const cl = rule({ kind: 'missed_streak', n: 2 }, { items: { kind: 'checklist_line', processId: 'p1', lineKey: 'L' } });
  const rows = [o(d(1), 'missed', { processId: 'p1', itemKey: 'L' }), o(d(2), 'missed', { processId: 'p1', itemKey: 'L' })];
  assert.equal(run(cl, rows).length, 1);
  assert.equal(run(cl, rows.map((x) => ({ ...x, processId: 'p2' }))).length, 0);
  const ts = rule({ kind: 'missed_streak', n: 2 }, { items: { kind: 'task_standard', templateId: 't1' } });
  assert.equal(run(ts, [o(d(1), 'missed', { templateId: 't1' }), o(d(2), 'missed', { templateId: 't1' })]).length, 1);
});
