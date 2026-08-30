import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  normaliseRunEntries, normaliseTasks, buildComplianceReport, rangeProblem, RANGE_MAX_DAYS, trendDirection,
} from './opsCompliance.service.js';

const oid = () => new mongoose.Types.ObjectId();
const TODAY = '2026-08-18';

// ── normalisation ─────────────────────────────────────────────────────────
test('a ticked checklist entry is done, and says who did it', () => {
  const ramesh = oid();
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Open the till', status: 'done', doneBy: ramesh, doneByName: 'Ramesh', proof: 'none' },
  ] }], TODAY);
  assert.equal(item.state, 'done');
  assert.equal(item.source, 'checklist');
  assert.equal(item.doerName, 'Ramesh');
  assert.equal(item.auto, false);
});

test('an auto-satisfied entry counts as done, and is labelled so', () => {
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Stock submitted', status: 'done', auto: true, autoSource: 'stock_submitted' },
  ] }], TODAY);
  assert.equal(item.state, 'done');
  assert.equal(item.auto, true, 'it was done; a person simply did not do it');
});

test('an auto entry whose signal never fired on a PAST day is never_fired', () => {
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Aggregator back on', status: 'pending', autoSource: 'aggregator_live' },
  ] }], TODAY);
  assert.equal(item.state, 'never_fired');
});

test("the SAME entry today is ordinary pending — it may still fire this evening", () => {
  const [item] = normaliseRunEntries([{ date: TODAY, entries: [
    { taskId: oid(), label: 'Aggregator back on', status: 'pending', autoSource: 'aggregator_live' },
  ] }], TODAY);
  assert.equal(item.state, 'pending', 'never_fired must need a day that has ENDED');
});

test('a hand-tickable entry left undone on a past day is pending, not never_fired', () => {
  // never_fired is only for signal-fed work. A person who did not do their job
  // must not be excused by it.
  const [item] = normaliseRunEntries([{ date: '2026-08-17', entries: [
    { taskId: oid(), label: 'Wipe the counter', status: 'pending' },
  ] }], TODAY);
  assert.equal(item.state, 'pending');
});

test('a submitted or accepted task is done; open and flagged are not', () => {
  const base = { _id: oid(), title: 'Deep clean', dueYmd: '2026-08-17', assignee: { kind: 'role', role: 'kitchen' }, history: [] };
  const states = ['submitted', 'accepted', 'open', 'flagged'].map(
    (status) => normaliseTasks([{ ...base, status }], TODAY)[0].state,
  );
  assert.deepEqual(states, ['done', 'done', 'pending', 'pending']);
});

test('a task never has never_fired — no autoSource, so nothing excuses it', () => {
  const [item] = normaliseTasks([{ _id: oid(), title: 'X', dueYmd: '2026-08-01', status: 'open', assignee: {}, history: [] }], TODAY);
  assert.equal(item.state, 'pending');
});

test('on-time is measured against the due time, and is null without one', () => {
  const mk = (dueTime, submittedAt) => normaliseTasks([{
    _id: oid(), title: 'X', dueYmd: '2026-08-17', dueTime, status: 'submitted',
    submittedAt: new Date(submittedAt), assignee: {}, history: [],
  }], TODAY)[0].onTime;
  assert.equal(mk('18:00', '2026-08-17T12:00:00Z'), true, '17:30 IST beats 18:00');
  assert.equal(mk('18:00', '2026-08-17T14:00:00Z'), false, '19:30 IST misses it');
  assert.equal(mk('', '2026-08-17T14:00:00Z'), null, 'no due time, no judgement');
});

test('a resubmission is counted, and a flag is remembered after it is fixed', () => {
  const [item] = normaliseTasks([{
    _id: oid(), title: 'Deep clean', dueYmd: '2026-08-17', status: 'submitted', assignee: {}, history: [
      { action: 'created' }, { action: 'assigned' },
      { action: 'submitted' }, { action: 'flagged' }, { action: 'submitted' },
    ],
  }], TODAY);
  assert.equal(item.flagged, true, 'a fixed flag still happened');
  assert.equal(item.resubmissions, 1, 'two submissions is one resubmission');
});

// ── aggregation ───────────────────────────────────────────────────────────
const item = (over = {}) => ({
  source: 'checklist', ymd: '2026-08-17', key: 'k1', label: 'A task',
  assignee: { kind: 'role', role: 'kitchen' }, proof: 'none',
  state: 'done', auto: false, doerId: null, doerName: '', photoUrls: [],
  onTime: null, flagged: false, resubmissions: 0, ...over,
});

test('never_fired is excluded from the denominator, and reported on its own', () => {
  // 5 items: 3 done, 1 pending, 1 never_fired -> 3/4, not 3/5.
  const r = buildComplianceReport({ items: [
    item(), item({ key: 'k2' }), item({ key: 'k3' }),
    item({ key: 'k4', state: 'pending' }),
    item({ key: 'k5', state: 'never_fired' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.totals.owed, 4, 'never_fired is not owed');
  assert.equal(r.totals.done, 3);
  assert.equal(r.totals.neverFired, 1);
  assert.equal(r.totals.rate, 75);
});

test('a range where nothing was owed reports null, not 0%', () => {
  // 0% reads as total failure; null reads as "nothing was due", which is true.
  const r = buildComplianceReport({ items: [item({ state: 'never_fired' })], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.totals.rate, null);
});

test('a named assignee is counted whether they did it or not', () => {
  const ramesh = oid(), priya = oid();
  const r = buildComplianceReport({ items: [
    item({ key: 'a', assignee: { kind: 'staff', staffId: ramesh }, state: 'done', doerId: ramesh, doerName: 'Ramesh' }),
    item({ key: 'b', assignee: { kind: 'staff', staffId: ramesh }, state: 'pending' }),
    item({ key: 'c', assignee: { kind: 'staff', staffId: priya }, state: 'done', doerId: priya, doerName: 'Priya' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  const r1 = r.people.find((p) => String(p.staffId) === String(ramesh));
  // 2 owed, 1 done, 50% — three different numbers.
  assert.equal(r1.owed, 2);
  assert.equal(r1.done, 1);
  assert.equal(r1.rate, 50);
  assert.equal(r.people.find((p) => String(p.staffId) === String(priya)).rate, 100);
});

test('a role task nobody did lands in unclaimed, never on a person', () => {
  const r = buildComplianceReport({ items: [
    item({ key: 'a', assignee: { kind: 'role', role: 'kitchen' }, state: 'pending' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.people.length, 0, 'nobody is blamed for work never assigned to them');
  assert.equal(r.unclaimed.length, 1);
  assert.equal(r.unclaimed[0].role, 'kitchen');
  assert.equal(r.unclaimed[0].count, 1);
});

test('a role task someone DID is credited to them', () => {
  const ramesh = oid();
  const r = buildComplianceReport({ items: [
    item({ key: 'a', assignee: { kind: 'role', role: 'kitchen' }, state: 'done', doerId: ramesh, doerName: 'Ramesh' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.people[0].name, 'Ramesh');
  assert.equal(r.people[0].rate, 100);
  assert.equal(r.unclaimed.length, 0);
});

test('per-task rates surface the line that is unrealistic, not the person', () => {
  const r = buildComplianceReport({ items: [
    item({ key: 'fryer', label: 'Deep clean the fryer', state: 'pending' }),
    item({ key: 'fryer', label: 'Deep clean the fryer', ymd: '2026-08-16', state: 'pending' }),
    item({ key: 'till', label: 'Open the till', state: 'done' }),
  ], from: '2026-08-16', to: '2026-08-17' });
  const fryer = r.tasks.find((t) => t.key === 'fryer');
  assert.equal(fryer.owed, 2);
  assert.equal(fryer.done, 0);
  assert.equal(fryer.rate, 0);
  assert.equal(r.tasks.find((t) => t.key === 'till').rate, 100);
});

test('the trend has one row per day that had work, in date order', () => {
  const r = buildComplianceReport({ items: [
    item({ ymd: '2026-08-16', state: 'done' }),
    item({ ymd: '2026-08-16', key: 'k2', state: 'pending' }),
    item({ ymd: '2026-08-17', key: 'k3', state: 'done' }),
  ], from: '2026-08-16', to: '2026-08-17' });
  assert.deepEqual(r.trend.map((d) => d.ymd), ['2026-08-16', '2026-08-17']);
  assert.equal(r.trend[0].rate, 50);
  assert.equal(r.trend[1].rate, 100);
});

test('photo proof is collected with enough context to be reviewed', () => {
  const r = buildComplianceReport({ items: [
    item({ key: 'a', label: 'Opening photo', photoUrls: ['u1', 'u2'], doerName: 'Ramesh' }),
    item({ key: 'b', photoUrls: [] }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.photos.length, 2, 'one row per photo, not per task');
  assert.equal(r.photos[0].label, 'Opening photo');
  assert.equal(r.photos[0].doerName, 'Ramesh');
  assert.equal(r.photos[0].ymd, '2026-08-17');
});

test('the task-only columns are reported separately from the rate', () => {
  const r = buildComplianceReport({ items: [
    item({ source: 'task', key: 'a', onTime: true }),
    item({ source: 'task', key: 'b', onTime: false, flagged: true, resubmissions: 1 }),
    item({ source: 'task', key: 'c', onTime: null }),
  ], from: '2026-08-17', to: '2026-08-17' });
  // 3 items, 2 judgeable for lateness, 1 on time, 1 flag — four numbers.
  assert.equal(r.totals.onTime, 1);
  assert.equal(r.totals.onTimeOf, 2, 'the one with no due time is not judged');
  assert.equal(r.totals.flagged, 1);
  assert.equal(r.totals.resubmissions, 1);
});

test('both sources land in one report', () => {
  const r = buildComplianceReport({ items: [
    item({ source: 'checklist', key: 'a', state: 'done' }),
    item({ source: 'task', key: 'b', state: 'pending' }),
  ], from: '2026-08-17', to: '2026-08-17' });
  assert.equal(r.totals.owed, 2);
  assert.equal(r.totals.bySource.checklist, 1);
  assert.equal(r.totals.bySource.task, 1);
});

// ── range ─────────────────────────────────────────────────────────────────
test('90 days is accepted and 91 is refused', () => {
  assert.equal(RANGE_MAX_DAYS, 90);
  assert.equal(rangeProblem('2026-05-21', '2026-08-18'), null, '90 days inclusive');
  assert.match(rangeProblem('2026-05-20', '2026-08-18'), /90 days/);
});

test('a backwards or malformed range is refused', () => {
  assert.match(rangeProblem('2026-08-18', '2026-08-17'), /before|after|order/i);
  assert.match(rangeProblem('friday', '2026-08-18'), /date/i);
});

// ── trend direction ───────────────────────────────────────────────────────
// A COO seeing 72% cannot tell 72%-and-climbing from 72%-and-sliding. The
// per-day rates are already computed; this reduces them to a direction.

const day = (ymd, rate) => ({ ymd, owed: 10, done: rate / 10, rate });

test('a rising run reads as up, a falling one as down', () => {
  assert.equal(trendDirection([day('1', 40), day('2', 50), day('3', 80), day('4', 90)]), 'up');
  assert.equal(trendDirection([day('1', 90), day('2', 80), day('3', 50), day('4', 40)]), 'down');
});

test('a steady run reads as flat, not as noise', () => {
  // Compares the mean of the first half against the second, so one bad
  // Tuesday does not read as a collapse.
  assert.equal(trendDirection([day('1', 80), day('2', 82), day('3', 79), day('4', 81)]), 'flat');
});

test('a single dip inside a steady run does not flip the direction', () => {
  assert.equal(trendDirection([day('1', 90), day('2', 88), day('3', 40), day('4', 92), day('5', 90), day('6', 91)]), 'flat');
});

test('too few days to say returns null, not flat', () => {
  // 'flat' is a claim; null is an admission. Three days is not a trend, and
  // drawing an arrow off it would be inventing information.
  assert.equal(trendDirection([]), null);
  assert.equal(trendDirection([day('1', 50)]), null);
  assert.equal(trendDirection([day('1', 50), day('2', 90)]), null);
  assert.equal(trendDirection([day('1', 50), day('2', 90), day('3', 70)]), null);
  assert.notEqual(trendDirection([day('1', 40), day('2', 40), day('3', 90), day('4', 90)]), null);
});

test('days with no rate are ignored rather than counted as zero', () => {
  const noRate = { ymd: 'x', owed: 0, done: 0, rate: null };
  assert.equal(trendDirection([day('1', 40), noRate, day('2', 40), day('3', 90), day('4', 90)]), 'up');
});

test('the report carries the direction alongside the rate', () => {
  const mk = (ymd, state) => item({ ymd, key: `${ymd}-${state}`, state });
  const r = buildComplianceReport({
    items: [
      mk('2026-08-01', 'pending'), mk('2026-08-02', 'pending'),
      mk('2026-08-03', 'done'), mk('2026-08-04', 'done'),
    ],
    from: '2026-08-01', to: '2026-08-04',
  });
  assert.equal(r.totals.trendDirection, 'up');
});
