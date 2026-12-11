import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { editProblem, editableFields } from './opsTask.controller.js';

const oid = () => String(new mongoose.Types.ObjectId());

test('an open task can be edited', () => {
  assert.equal(editProblem({ status: 'open' }, { title: 'New title' }), null);
});

test('a task that has been handed in cannot be edited', () => {
  // Editing after submission would rewrite what the record says was ASKED
  // for, after somebody did it. Send it back instead — that is what the
  // flag is for, and it leaves a trail.
  for (const status of ['submitted', 'accepted']) {
    assert.match(editProblem({ status }, { title: 'x' }), /already|sent back|cannot/i);
  }
});

test('a sent-back task can be edited — the ask may have been the problem', () => {
  assert.equal(editProblem({ status: 'flagged' }, { title: 'Clearer title' }), null);
});

test('an edit cannot blank the title or the due day', () => {
  assert.match(editProblem({ status: 'open' }, { title: '   ' }), /title/i);
  assert.match(editProblem({ status: 'open' }, { dueYmd: 'friday' }), /day|date/i);
});

test('only the fields a caller may change are picked up', () => {
  // Never spread req.body into the document: status, history and submittedBy
  // are the record, and a caller must not be able to post their way past the
  // state machine.
  const out = editableFields({
    title: ' Fix the signage ', details: ' out front ', dueYmd: '2026-09-01', dueTime: '18:00',
    proof: 'photo', assignee: { kind: 'role', role: 'kitchen' },
    status: 'accepted', history: [], submittedBy: { name: 'nobody' }, restaurantId: oid(),
  });
  assert.deepEqual(Object.keys(out).sort(), ['assignee', 'details', 'dueTime', 'dueYmd', 'proof', 'title']);
  assert.equal(out.title, 'Fix the signage', 'trimmed');
  assert.equal(out.details, 'out front');
});

test('an omitted field is left alone rather than blanked', () => {
  const out = editableFields({ title: 'Only the title' });
  assert.deepEqual(Object.keys(out), ['title']);
});
