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
  rule: r, outcomes, usedOutcomeIds: new Set(), pendingStaffIds: new Set(), asOfYmd: d(30), fromYmd: '2026-01-01', ...extra,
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

// Epoch-aligned 7-day blocks: find a block start inside Oct 2026.
const blockStart = (() => { let t = Date.parse('2026-10-05T00:00:00Z') / 864e5; while (t % 7) t += 1; return new Date(t * 864e5).toISOString().slice(0, 10); })();
const at = (off) => new Date(Date.parse(`${blockStart}T00:00:00Z`) + off * 864e5).toISOString().slice(0, 10);

test('missed_count n=2 days=7 fires once per fixed block', () => {
  const r = rule({ kind: 'missed_count', n: 2, days: 7 });
  const rows = [o(at(1), 'missed'), o(at(3), 'missed'), o(at(4), 'missed'), o(at(8), 'missed'), o(at(14), 'missed'), o(at(15), 'missed')];
  const f = run(r, rows, { asOfYmd: at(30), fromYmd: at(0) });
  assert.deepEqual(f.map((x) => x.windowEnd).sort(), [at(6), at(20)]);
  assert.equal(f.find((x) => x.windowEnd === at(6)).evidence.length, 3);
  assert.equal(f[0].firingKey.includes('..'), true);
});

test('rate_below 50 days=7: 2 done (one late) of 5 owed = 40% fires; late counts as done', () => {
  const r = rule({ kind: 'rate_below', rate: 50, days: 7 });
  const rows = [
    o(at(0), 'done', { itemKey: 'a' }), o(at(1), 'late', { itemKey: 'b' }),
    o(at(2), 'missed', { itemKey: 'c' }), o(at(3), 'missed', { itemKey: 'd' }),
    o(at(4), 'sent_back', { itemKey: 'e' }),
  ];
  const opts = { asOfYmd: at(20), fromYmd: at(0) };
  const f = run(r, rows, opts);
  assert.equal(f.length, 1);
  assert.equal(f[0].evidence.length, 5);
  assert.equal(f[0].windowEnd, at(6));
  assert.equal(run(r, [...rows.slice(0, 4), o(at(5), 'done', { itemKey: 'f' })], opts).length, 0);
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

// Nightly simulation: asOf advances, evidence of earlier firings becomes "used".
function nightly(r, rows, fromDay, toDay) {
  const used = new Set();
  const fired = [];
  for (let day = fromDay; day <= toDay; day += 1) {
    const f = evaluateRule({
      rule: r, outcomes: rows.filter((x) => x.ymd <= d(day)), usedOutcomeIds: used,
      pendingStaffIds: new Set(), asOfYmd: d(day), fromYmd: d(1),
    });
    for (const x of f) { fired.push({ day, ...x }); x.evidence.forEach((e) => used.add(e._id)); }
  }
  return fired;
}
const daily = (outcome, a, b) => { const out = []; for (let i = a; i <= b; i += 1) out.push(o(d(i), outcome)); return out; };

test('nightly: missed_streak n=3 over 14 missed days fires 4 times', () => {
  const f = nightly(rule({ kind: 'missed_streak', n: 3 }), daily('missed', 1, 14), 1, 14);
  assert.deepEqual(f.map((x) => x.windowEnd), [d(3), d(6), d(9), d(12)]);
});

test('nightly: missed_count 3/7d with daily misses fires once per completed block', () => {
  const f = nightly(rule({ kind: 'missed_count', n: 3, days: 7 }), daily('missed', 1, 14), 1, 14);
  assert.deepEqual(f.map((x) => x.firingKey), ['2026-10-01..2026-10-07', '2026-10-08..2026-10-14']);
  assert.deepEqual(f.map((x) => x.windowEnd), ['2026-10-07', '2026-10-14']);
});

test('nightly: rate_at_least 90/7d all done fires at most once per block', () => {
  const g = nightly(rule({ kind: 'rate_at_least', rate: 90, days: 7 }, { effect: 'incentive' }), daily('done', 1, 14), 1, 14);
  assert.deepEqual(g.map((x) => x.firingKey), ['2026-10-01..2026-10-07', '2026-10-08..2026-10-14']);
});

test('nightly: rate_below 60/7d alternating fires once per block', () => {
  const rows = [];
  for (let i = 1; i <= 14; i += 1) rows.push(o(d(i), i % 2 ? 'missed' : 'done'));
  const g = nightly(rule({ kind: 'rate_below', rate: 60, days: 7 }), rows, 1, 14);
  assert.deepEqual(g.map((x) => x.firingKey), ['2026-10-01..2026-10-07', '2026-10-08..2026-10-14']);
});

test('blocks are epoch aligned and skipped whole when any row is used', () => {
  const r = rule({ kind: 'missed_count', n: 2, days: 7 });
  // find a block fully inside d(1)..d(30)
  const rows = daily('missed', 1, 30);
  const f = run(r, rows, { fromYmd: d(1) });
  for (const x of f) {
    const [s, e] = x.firingKey.split('..');
    assert.equal(Math.round((Date.parse(e) - Date.parse(s)) / 864e5), 6);
    assert.equal((Date.parse(s) / 864e5) % 7, 0);
    assert.ok(s >= d(1) && e <= d(30));
  }
  assert.ok(f.length >= 3);
  const used = new Set([f[0].evidence[0]._id]);
  const f2 = run(r, rows, { usedOutcomeIds: used, fromYmd: d(1) });
  assert.equal(f2.length, f.length - 1);
});

test('fromYmd ignores earlier outcomes for all kinds', () => {
  assert.equal(run(rule({ kind: 'missed_streak', n: 2 }), [o(d(1), 'missed'), o(d(2), 'missed')], { fromYmd: d(2) }).length, 0);
});

test('streak firingKey distinguishes items completing the same day', () => {
  const r = rule({ kind: 'missed_streak', n: 2 });
  const rows = [o(d(1), 'missed', { itemKey: 'a' }), o(d(2), 'missed', { itemKey: 'a' }),
    o(d(1), 'missed', { itemKey: 'b' }), o(d(2), 'missed', { itemKey: 'b' })];
  const f = run(r, rows);
  assert.equal(f.length, 2);
  assert.notEqual(f[0].firingKey, f[1].firingKey);
  assert.equal(f[0].firingKey, `${d(2)}|${f[0].evidence[0].itemKey}`);
});

test('rates compare exactly, no rounding', () => {
  // 1 of 3 done = 33.3%: below 34 yes; at_least 33 yes; at_least 34 no; 2 of 3 = 66.7 not below 67? (66.7<67 yes)
  const rows = [o(d(24), 'done', { itemKey: 'a' }), o(d(25), 'missed', { itemKey: 'b' }), o(d(26), 'missed', { itemKey: 'c' })];
  assert.equal(run(rule({ kind: 'rate_at_least', rate: 33.4, days: 7 }), rows).length, 0);
  assert.equal(run(rule({ kind: 'rate_at_least', rate: 33, days: 7 }), rows).length, 1);
  assert.equal(run(rule({ kind: 'rate_below', rate: 33.3, days: 7 }), rows).length, 0);
});

test('invalid conditions return []', () => {
  const rows = daily('missed', 1, 30);
  for (const c of [
    { kind: 'missed_streak', n: 0 }, { kind: 'missed_streak', n: 1.5 },
    { kind: 'missed_count', n: 0, days: 7 }, { kind: 'missed_count', n: 2, days: 0.001 },
    { kind: 'missed_count', n: 2, days: 400 }, { kind: 'rate_below', rate: 150, days: 7 },
    { kind: 'rate_at_least', rate: -1, days: 7 }, { kind: 'rate_below', rate: NaN, days: 7 },
    { kind: 'bogus', n: 1 },
  ]) assert.deepEqual(run(rule(c), rows), [], JSON.stringify(c));
});

// A repeating task is a NEW OpsTask doc every day, so its itemKey (the task _id)
// changes daily; the series is the template.
const taskDay = (n, outcome, tpl = 'tplA') => o(d(n), outcome, { source: 'task', itemKey: `task-${n}-${tpl}`, templateId: tpl });

test('late_streak n=3 fires once across three days of the same repeating task', () => {
  const f = run(rule({ kind: 'late_streak', n: 3 }), [taskDay(1, 'late'), taskDay(2, 'late'), taskDay(3, 'late')]);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].evidence.map((e) => e.ymd), [d(1), d(2), d(3)]);
  assert.equal(f[0].firingKey, `${d(3)}|tpl:tplA`);
});

test('missed_streak n=3 fires once across three days of the same repeating task', () => {
  const f = run(rule({ kind: 'missed_streak', n: 3 }), [taskDay(1, 'missed'), taskDay(2, 'missed'), taskDay(3, 'missed')]);
  assert.equal(f.length, 1);
});

test('different templates do not join one task streak', () => {
  const f = run(rule({ kind: 'missed_streak', n: 2 }), [taskDay(1, 'missed', 'tplA'), taskDay(2, 'missed', 'tplB')]);
  assert.equal(f.length, 0);
});

test('category items match case-insensitively and ignore surrounding spaces', () => {
  const r = rule({ kind: 'missed_streak', n: 1 }, { items: { kind: 'category', category: '  Opening ' } });
  assert.equal(run(r, [o(d(1), 'missed', { category: 'opening' })]).length, 1);
  assert.equal(run(r, [o(d(1), 'missed', { category: 'closing' })]).length, 0);
});
