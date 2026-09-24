import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { transitionProblem, historyEvent, visibleTo } from './opsTask.controller.js';

const oid = () => new mongoose.Types.ObjectId();
const staffActor = (id) => ({ kind: 'staff', userId: id, name: 'Ramesh' });

const task = (over = {}) => ({
  _id: oid(), status: 'open', proof: 'none',
  assignee: { kind: 'role', role: 'kitchen' },
  ...over,
});

test('an open task can be submitted', () => {
  assert.equal(transitionProblem(task(), 'submit', { photoUrls: [], note: '' }), null);
});

test('a flagged task can be submitted again — flag is a transition, not an end', () => {
  assert.equal(transitionProblem(task({ status: 'flagged' }), 'submit', {}), null);
});

test('an accepted task cannot be submitted again', () => {
  assert.match(transitionProblem(task({ status: 'accepted' }), 'submit', {}), /accepted|already/i);
});

test('a submitted task cannot be submitted twice', () => {
  assert.match(transitionProblem(task({ status: 'submitted' }), 'submit', {}), /already/i);
});

test('an open task cannot be accepted or flagged — there is nothing to review', () => {
  assert.match(transitionProblem(task(), 'accept', {}), /not been done|nothing/i);
  assert.match(transitionProblem(task(), 'flag', { reason: 'Missed a spot' }), /not been done|nothing/i);
});

test('a submitted task can be accepted, and can be flagged with a reason', () => {
  assert.equal(transitionProblem(task({ status: 'submitted' }), 'accept', {}), null);
  assert.equal(transitionProblem(task({ status: 'submitted' }), 'flag', { reason: 'Missed a spot' }), null);
});

test('flagging without a reason is refused — an unexplained flag is not actionable', () => {
  assert.match(transitionProblem(task({ status: 'submitted' }), 'flag', { reason: '  ' }), /reason|what is wrong/i);
});

test('a photo-proof task cannot be submitted without a photo', () => {
  const t = task({ proof: 'photo' });
  assert.match(transitionProblem(t, 'submit', { photoUrls: [] }), /photo/i);
  assert.equal(transitionProblem(t, 'submit', { photoUrls: ['https://x/y.jpg'] }), null);
});

test('a note-proof task cannot be submitted without a note', () => {
  const t = task({ proof: 'note' });
  assert.match(transitionProblem(t, 'submit', { note: '   ' }), /note/i);
  assert.equal(transitionProblem(t, 'submit', { note: 'Done, gas line checked' }), null);
});

test('an unknown action is refused rather than treated as a review', () => {
  assert.match(transitionProblem(task({ status: 'submitted' }), 'delete', {}), /unknown/i);
});

test('a history event carries the actor, the action and a time', () => {
  const id = oid();
  const e = historyEvent(staffActor(id), 'submitted', 'with 2 photos');
  assert.equal(e.action, 'submitted');
  assert.equal(e.actor.name, 'Ramesh');
  assert.equal(String(e.actor.userId), String(id));
  assert.ok(e.at instanceof Date);
});

test('owners and managers see every task; everyone else sees only their own', () => {
  const ramesh = oid();
  const priya = oid();
  const rows = [
    task({ assignee: { kind: 'staff', staffId: ramesh } }),
    task({ assignee: { kind: 'staff', staffId: priya } }),
    task({ assignee: { kind: 'role', role: 'kitchen' } }),
  ];
  // Three tasks, two people, one role — deliberately three different numbers,
  // so a length assertion cannot pass by coincidence.
  assert.equal(visibleTo(rows, { id: oid(), role: 'manager' }).length, 3);
  assert.equal(visibleTo(rows, { id: oid(), role: 'owner' }).length, 3);
  assert.equal(visibleTo(rows, { id: ramesh, role: 'kitchen' }).length, 2, 'own task + their role');
  assert.equal(visibleTo(rows, { id: priya, role: 'cashier' }).length, 1, 'own task only');
});

test('a role task reaches every holder of that role, not just one of them', () => {
  const rows = [task({ assignee: { kind: 'role', role: 'kitchen' } })];
  assert.equal(visibleTo(rows, { id: oid(), role: 'kitchen' }).length, 1);
  assert.equal(visibleTo(rows, { id: oid(), role: 'kitchen' }).length, 1, 'a second kitchen hand sees it too');
  assert.equal(visibleTo(rows, { id: oid(), role: 'cashier' }).length, 0);
});
