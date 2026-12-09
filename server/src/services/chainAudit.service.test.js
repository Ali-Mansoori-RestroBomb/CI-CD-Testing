// The log is customer-readable and it is the record of who holds power, so the
// two properties that matter are: it never breaks the action it describes, and
// it says something true about who acted.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { diffPermissions, record } from './chainAudit.service.js';

describe('diffPermissions', () => {
  test('reports only what moved', () => {
    const d = diffPermissions(
      ['overview', 'finance', 'finance:approve'],
      ['overview', 'finance', 'reports:sales']
    );
    assert.deepEqual(d.added, ['reports:sales']);
    assert.deepEqual(d.removed, ['finance:approve']);
  });

  test('an unchanged list produces NO entry at all', () => {
    // A rename must not appear as an access change. If it did, the timeline
    // would fill with rows that say nothing happened, and the rows that matter
    // would be lost among them.
    assert.equal(diffPermissions(['overview'], ['overview']), undefined);
    assert.equal(diffPermissions([], []), undefined);
    assert.equal(diffPermissions(undefined, undefined), undefined);
  });

  test('order does not count as a change', () => {
    assert.equal(diffPermissions(['a', 'b'], ['b', 'a']), undefined);
  });

  test('a first grant reads as added, not as a diff against nothing', () => {
    const d = diffPermissions(undefined, ['overview', 'finance']);
    assert.deepEqual(d.added, ['finance', 'overview']);
    assert.deepEqual(d.removed, []);
  });

  test('losing everything reads as removed', () => {
    const d = diffPermissions(['overview'], []);
    assert.deepEqual(d.added, []);
    assert.deepEqual(d.removed, ['overview']);
  });
});

describe('record never throws', () => {
  test('a missing groupId is ignored, not thrown', async () => {
    await record({ user: { role: 'group_owner' } }, { action: 'member.created' });
  });

  test('a write failure is swallowed, not thrown at the caller', async () => {
    // An INVALID document, deliberately: with no mongoose connection a VALID
    // one does not reject — Mongoose buffers it and the test would sit for the
    // full 10s buffer timeout. Verified: invalid fails validation client-side
    // in ~8ms, valid was still hanging at 6000ms. Same catch either way, so
    // take the deterministic route.
    //
    // `action` is required and absent here.
    await record(
      { user: { role: 'root', displayName: 'Root' }, ip: '1.2.3.4' },
      { groupId: '64ab00000000000000000001', target: { type: 'member' } }
    );
  });
});
