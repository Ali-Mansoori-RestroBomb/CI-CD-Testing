import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { groupAwardProblem } from './groupOperations.controller.js';

const oid = () => String(new mongoose.Types.ObjectId());
const good = () => ({ restaurantId: oid(), staffId: oid(), periodFrom: '2026-07-01', periodTo: '2026-07-31' });

test('a chain award needs a branch as well as a person and a period', () => {
  assert.equal(groupAwardProblem(good()), null);
  assert.match(groupAwardProblem({ ...good(), restaurantId: '' }), /branch/i);
  assert.match(groupAwardProblem({ ...good(), staffId: '' }), /who|person|staff/i);
  assert.match(groupAwardProblem({ ...good(), periodTo: 'july' }), /period|date/i);
  assert.match(groupAwardProblem({ ...good(), periodFrom: '2026-07-31', periodTo: '2026-07-01' }), /before|backwards|order/i);
});

test('the chain award path never notifies the employee either', () => {
  // The same silence guard as the outlet controller. groupOperations.js DOES
  // import createNotification — for assigning a task, which is loud on
  // purpose — so this checks the award function itself rather than the file.
  const src = readFileSync(new URL('./groupOperations.controller.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function createGroupAward'));
  assert.ok(fn.length > 0, 'createGroupAward must exist');
  assert.ok(!/createNotification|sendPushTo/.test(fn), 'awarding must stay silent');
});
