import test from 'node:test';
import assert from 'node:assert/strict';
import { summariseBranchRows, branchProblem } from './groupOperations.controller.js';

test('a branch that threw is reported, not dropped, and does not poison the rest', () => {
  const rows = [
    { restaurantId: 'a', name: 'Bhayandar', value: { tasks: [{}, {}, {}] } },
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset' },
    { restaurantId: 'c', name: 'Kandivali', value: { tasks: [{}] } },
  ];
  const out = summariseBranchRows(rows);
  // 3 branches, 4 tasks, 1 failure — three different numbers on purpose.
  assert.equal(out.branches.length, 3);
  assert.equal(out.totalTasks, 4);
  assert.equal(out.branches.find((b) => b.name === 'Mira Road').error, 'connection reset');
  assert.equal(out.branches.find((b) => b.name === 'Mira Road').tasks.length, 0);
});

test('a branch without ops enabled reads as not_enabled, not as zero compliance', () => {
  const rows = [{ restaurantId: 'a', name: 'Bhayandar', value: { notEnabled: true } }];
  const out = summariseBranchRows(rows);
  assert.equal(out.branches[0].notEnabled, true);
  assert.equal(out.branches[0].error, null, 'not using the feature is not a failure');
  assert.equal(out.totalTasks, 0);
});

test('a healthy branch is neither failed nor not-enabled', () => {
  // The contrast case. Without it, a bug that marked everything notEnabled
  // would still satisfy the test above.
  const rows = [{ restaurantId: 'a', name: 'Bhayandar', value: { tasks: [{}, {}] } }];
  const out = summariseBranchRows(rows);
  assert.equal(out.branches[0].notEnabled, false);
  assert.equal(out.branches[0].error, null);
  assert.equal(out.totalTasks, 2);
});

test('creating a chain task needs a branch, a title and a due day', () => {
  assert.match(branchProblem({ title: 'Fix signage', dueYmd: '2026-08-21' }), /branch/i);
  assert.match(branchProblem({ restaurantId: 'a', title: '  ', dueYmd: '2026-08-21' }), /title/i);
  assert.match(branchProblem({ restaurantId: 'a', title: 'Fix signage', dueYmd: 'friday' }), /day|date/i);
  assert.match(branchProblem({ restaurantId: 'a', title: 'Fix signage' }), /day|date/i);
  assert.equal(branchProblem({ restaurantId: 'a', title: 'Fix signage', dueYmd: '2026-08-21' }), null);
});
