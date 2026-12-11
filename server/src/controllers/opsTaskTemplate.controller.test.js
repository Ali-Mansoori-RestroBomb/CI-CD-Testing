import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { validateTemplateBody } from './opsTaskTemplate.controller.js';

const oid = () => new mongoose.Types.ObjectId();

const good = {
  title: 'Deep clean the fryer',
  recurrence: { kind: 'weekly', daysOfWeek: [0] },
  proof: 'photo',
  assignee: { kind: 'staff', staffId: String(oid()) },
};

test('a valid template body has no problem', () => {
  assert.equal(validateTemplateBody(good), null);
});

test('a template needs a title', () => {
  assert.match(validateTemplateBody({ ...good, title: '   ' }), /title/i);
});

test('a template needs a recurrence — this is what makes it recurring at all', () => {
  assert.match(validateTemplateBody({ ...good, recurrence: undefined }), /repeat|recurrence/i);
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'fortnightly' } }), /repeat|recurrence/i);
});

test('a weekly recurrence with no days chosen is refused, not silently every day', () => {
  // appliesOn() returns false for every day in that case, so the template
  // would exist and never once produce a task. Refusing up front is the
  // difference between "you have not finished this" and a standard that
  // silently never runs.
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'weekly', daysOfWeek: [] } }), /day/i);
});

test('a monthly recurrence with no dates, and an interval with no gap, are refused too', () => {
  // Same silent-never-runs failure, different recurrence kinds. Asserted
  // separately so a fix to one cannot make the others pass by accident.
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'monthly', daysOfMonth: [] } }), /day/i);
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'interval' } }), /days apart|how many/i);
  assert.match(validateTemplateBody({ ...good, recurrence: { kind: 'interval', everyNDays: 0 } }), /days apart|how many/i);
  assert.equal(validateTemplateBody({ ...good, recurrence: { kind: 'interval', everyNDays: 3 } }), null);
});

test('assigning to a person requires a staff id, assigning to a role requires a role', () => {
  assert.match(validateTemplateBody({ ...good, assignee: { kind: 'staff' } }), /who/i);
  assert.match(validateTemplateBody({ ...good, assignee: { kind: 'role' } }), /who/i);
  assert.equal(validateTemplateBody({ ...good, assignee: { kind: 'role', role: 'kitchen' } }), null);
});

test('an unknown proof kind is refused', () => {
  assert.match(validateTemplateBody({ ...good, proof: 'fingerprint' }), /proof/i);
});

test('a due time must look like a time', () => {
  assert.equal(validateTemplateBody({ ...good, dueTime: '18:00' }), null);
  assert.equal(validateTemplateBody({ ...good, dueTime: '' }), null, 'blank means no time, which is allowed');
  assert.match(validateTemplateBody({ ...good, dueTime: 'evening' }), /time/i);
  assert.match(validateTemplateBody({ ...good, dueTime: '25:00' }), /time/i);
  assert.match(validateTemplateBody({ ...good, dueTime: '18:60' }), /time/i);
});
