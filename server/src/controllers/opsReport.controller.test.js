import test from 'node:test';
import assert from 'node:assert/strict';
import { reportRange } from './opsReport.controller.js';

// The default window the Report tab opens on, and the guard on what a caller
// may ask for instead.

test('the default range is the last 30 days, ending today', () => {
  const r = reportRange({}, '2026-08-18');
  assert.equal(r.to, '2026-08-18');
  assert.equal(r.from, '2026-07-20', '30 days INCLUSIVE of today, not 31');
  assert.equal(r.problem, null);
});

test('an explicit range is honoured', () => {
  const r = reportRange({ from: '2026-08-01', to: '2026-08-15' }, '2026-08-18');
  assert.equal(r.from, '2026-08-01');
  assert.equal(r.to, '2026-08-15');
  assert.equal(r.problem, null);
});

test('90 days is accepted, 91 is refused', () => {
  assert.equal(reportRange({ from: '2026-05-21', to: '2026-08-18' }, '2026-08-18').problem, null);
  assert.match(reportRange({ from: '2026-05-20', to: '2026-08-18' }, '2026-08-18').problem, /90 days/);
});

test('a malformed or backwards range is refused rather than silently widened', () => {
  assert.match(reportRange({ from: 'friday', to: '2026-08-18' }, '2026-08-18').problem, /date/i);
  assert.match(reportRange({ from: '2026-08-18', to: '2026-08-01' }, '2026-08-18').problem, /before/i);
});

test('half a range falls back to the default for the missing half', () => {
  // A caller that sends only `from` must not get a 400 — the screen's date
  // inputs are independent.
  const a = reportRange({ from: '2026-08-10' }, '2026-08-18');
  assert.equal(a.from, '2026-08-10');
  assert.equal(a.to, '2026-08-18');
  const b = reportRange({ to: '2026-08-10' }, '2026-08-18');
  assert.equal(b.to, '2026-08-10');
  assert.equal(b.from, '2026-07-20', 'the default start, not the default end');
});
