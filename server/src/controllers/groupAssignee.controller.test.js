import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { assigneeProblem } from './groupOperations.controller.js';

const oid = () => String(new mongoose.Types.ObjectId());

test('a role assignee is accepted', () => {
  assert.equal(assigneeProblem({ kind: 'role', role: 'kitchen' }, []), null);
});

test('an unknown role is refused', () => {
  assert.match(assigneeProblem({ kind: 'role', role: 'wizard' }, []), /who|role/i);
  assert.match(assigneeProblem({ kind: 'role' }, []), /who|role/i);
});

test('a named person must be on THAT branch', () => {
  // The gap this closes: createGroupTask passed req.body.assignee straight
  // through. A chain member could name a staffId from ANY outlet on the
  // platform, and the task — plus its push notification — would land on a
  // stranger in a restaurant they have nothing to do with.
  const onBranch = oid();
  const elsewhere = oid();
  assert.equal(assigneeProblem({ kind: 'staff', staffId: onBranch }, [onBranch]), null);
  assert.match(assigneeProblem({ kind: 'staff', staffId: elsewhere }, [onBranch]), /not on that branch|team/i);
  assert.match(assigneeProblem({ kind: 'staff' }, [onBranch]), /who/i);
});

test('an invented assignee kind is refused rather than defaulted', () => {
  // Defaulting an unknown kind to "role" would silently reassign work the
  // caller meant for a person.
  assert.match(assigneeProblem({ kind: 'everyone' }, []), /who/i);
  assert.match(assigneeProblem({}, []), /who/i);
});

test('a missing assignee falls back to a role, not to a person', () => {
  assert.equal(assigneeProblem(undefined, []), null, 'the caller may omit it entirely');
});
