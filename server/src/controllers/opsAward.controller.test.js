import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { awardProblem } from './opsAward.controller.js';

const oid = () => String(new mongoose.Types.ObjectId());
const good = () => ({ staffId: oid(), periodFrom: '2026-07-01', periodTo: '2026-07-31', reason: 'Best on-time record' });

test('a valid award body has no problem', () => {
  assert.equal(awardProblem(good()), null);
});

test('an award needs somebody to give it to', () => {
  assert.match(awardProblem({ ...good(), staffId: '' }), /who|person|staff/i);
});

test('an award needs a period, in order', () => {
  assert.match(awardProblem({ ...good(), periodFrom: '' }), /period|date/i);
  assert.match(awardProblem({ ...good(), periodTo: 'july' }), /period|date/i);
  assert.match(awardProblem({ ...good(), periodFrom: '2026-07-31', periodTo: '2026-07-01' }), /before|backwards|order/i);
  assert.equal(awardProblem({ ...good(), periodFrom: '2026-07-01', periodTo: '2026-07-01' }), null, 'one day is a period');
});

test('a reason is optional but bounded', () => {
  assert.equal(awardProblem({ ...good(), reason: '' }), null);
  assert.match(awardProblem({ ...good(), reason: 'x'.repeat(501) }), /shorter|500|long/i);
});

test('the award path never notifies anybody — the silence IS the feature', () => {
  // A guard, not a behaviour test. If someone later "improves" this by telling
  // the employee, that is a product decision to take deliberately, not one to
  // arrive by way of a helpful import. This fails the moment it is imported.
  const src = readFileSync(new URL('./opsAward.controller.js', import.meta.url), 'utf8');
  assert.ok(!/createNotification|sendPushTo/.test(src), 'the award controller must not notify');
});
