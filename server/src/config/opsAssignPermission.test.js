import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccessPath } from './modules.js';
import { GROUP_ROLE_PRESETS } from './groupRoles.js';

const RID = '64ab00000000000000000001';

test('the assign action gates creating a task, not doing one', () => {
  // NOT a bare 'ops' — that key means FULL access to the module and short-
  // circuits every action check, so a fixture containing it proves nothing
  // about `assign`. `ops:view` is "open the area", `ops:tick` is "complete
  // tasks".
  const doer = ['ops:view', 'ops:tick'];
  const boss = ['ops:view', 'ops:tick', 'ops:assign'];

  // Creating is the boss's; submitting is the doer's.
  assert.equal(canAccessPath(boss, `/${RID}/ops/tasks`, 'POST'), true);
  assert.equal(canAccessPath(doer, `/${RID}/ops/tasks`, 'POST'), false);

  // Reading the list is neither — it is plain module access.
  assert.equal(canAccessPath(doer, `/${RID}/ops/tasks`, 'GET'), true);
});

test('handing in your own work is the tick power, not the assign power', () => {
  const submit = `/${RID}/ops/tasks/64ab00000000000000000002/submit`;

  // `ops:tick` is what carries this — the action is labelled "Complete tasks"
  // and submitting an assigned job is the same power as ticking a checklist
  // entry. Both halves asserted, because the passing half alone would go green
  // even if the route were ungated.
  assert.equal(canAccessPath(['ops:view', 'ops:tick'], submit, 'POST'), true);
  assert.equal(canAccessPath(['ops:view'], submit, 'POST'), false, 'view alone is read-only');

  // The assign regex is anchored at /tasks as well, so the route is not
  // reachable through the reviewer's power either. Belt and braces: with tick
  // covering submit, the anchor is no longer the only thing standing between
  // a cashier and their own work — but an unanchored `assign` would still
  // wrongly hand submit to anyone who can review.
  assert.equal(canAccessPath(['ops:view', 'ops:assign'], submit, 'POST'), false);
});

test('reviewing and editing a standard both need the assign tick', () => {
  // NOT a bare 'ops' — that key means FULL access to the module and short-
  // circuits every action check, so a fixture containing it proves nothing
  // about `assign`. `ops:view` is "open the area", `ops:tick` is "complete
  // tasks".
  const doer = ['ops:view', 'ops:tick'];
  const boss = ['ops:view', 'ops:tick', 'ops:assign'];
  const tid = '64ab00000000000000000002';
  for (const [method, path] of [
    ['POST', `/${RID}/ops/tasks/${tid}/review`],
    ['POST', `/${RID}/ops/task-templates`],
    ['PATCH', `/${RID}/ops/task-templates/${tid}`],
    ['DELETE', `/${RID}/ops/task-templates/${tid}`],
  ]) {
    assert.equal(canAccessPath(boss, path, method), true, `boss blocked from ${method} ${path}`);
    assert.equal(canAccessPath(doer, path, method), false, `doer allowed ${method} ${path}`);
  }
});

test('a COO can reach ops inside a branch', () => {
  // Without this the COO preset is a strict allow-list that omits ops, so
  // every /ops/* route 403s and a COO cannot assign anything at all.
  assert.ok(
    GROUP_ROLE_PRESETS.coo.branchPermissions.includes('ops'),
    'ops missing from the COO preset — a COO cannot assign inside a branch',
  );
});

test('the roles that run operations hold the CHAIN module too', () => {
  // Two layers, both needed. `ops` in branchPermissions without `operations`
  // in permissions means the COO cannot reach the screen; `operations` without
  // `ops` means they reach it and 403 the moment they open a branch.
  assert.ok(GROUP_ROLE_PRESETS.coo.permissions.includes('operations'), 'COO cannot see the Operations screen');
  assert.ok(GROUP_ROLE_PRESETS.ceo.permissions.includes('operations'), 'CEO cannot see the Operations screen');
});

test('operations is not handed to the roles that do not run it', () => {
  // 5 presets, 2 expected — asserting the negative too, because a fail-closed
  // layer that has quietly gone open looks identical to one that works.
  const withOps = ['ceo', 'cfo', 'cmo', 'coo', 'rnd']
    .filter((k) => GROUP_ROLE_PRESETS[k].permissions.includes('operations'));
  assert.deepEqual(withOps.sort(), ['ceo', 'coo']);
});

test('the other presets did not silently gain ops', () => {
  // Five presets checked, one expected to have it — deliberately different
  // numbers so a miscount cannot pass.
  const withOps = ['ceo', 'cfo', 'cmo', 'coo', 'rnd']
    .filter((k) => (GROUP_ROLE_PRESETS[k].branchPermissions || []).includes('ops'));
  assert.deepEqual(withOps, ['coo']);
});
