import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildMemberPayload, pickProvided } from './groupAdmin.controller.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';

describe('buildMemberPayload', () => {
  test('a preset fills the ticks', () => {
    const p = buildMemberPayload({ preset: 'cfo', email: 'cfo@x.com' }, 'g1');
    assert.deepEqual(p.permissions, GROUP_ROLE_PRESETS.cfo.permissions);
    assert.equal(p.title, 'CFO');
  });

  test('explicit ticks beat the preset', () => {
    const p = buildMemberPayload(
      { preset: 'cfo', email: 'cfo@x.com', permissions: ['overview'] },
      'g1'
    );
    assert.deepEqual(p.permissions, ['overview']);
  });

  test('unknown keys are dropped rather than stored', () => {
    const p = buildMemberPayload(
      { email: 'x@y.com', permissions: ['overview', 'finance:nonsense', 'made-up'] },
      'g1'
    );
    assert.deepEqual(p.permissions, ['overview']);
  });

  test('branch grants keep only real module keys', () => {
    const p = buildMemberPayload(
      {
        email: 'x@y.com', permissions: ['overview'],
        branches: [{ restaurantId: '64ab00000000000000000001', role: 'custom', permissions: ['menu', 'bogus'] }],
      },
      'g1'
    );
    assert.deepEqual(p.branches[0].permissions, ['menu']);
  });

  test('the phone is canonicalised before the collision check runs', () => {
    // assertIdentityFree queries Staff and GroupMember with this exact value.
    // Left raw, "+91 98765 43210" misses a stored "9876543210" — the member is
    // then saved in the very form it collides with.
    const p = buildMemberPayload({ email: 'x@y.com', phone: '+91 98765 43210' }, 'g1');
    assert.equal(p.phone, '9876543210');
  });

  test('a blank phone stays undefined, never an empty string', () => {
    // '' is a string, so the model's partial unique index would match it and
    // the second phone-less member would collide with the first.
    assert.equal(buildMemberPayload({ email: 'x@y.com', phone: '' }, 'g1').phone, undefined);
    assert.equal(buildMemberPayload({ email: 'x@y.com' }, 'g1').phone, undefined);
  });

  test('an EXPLICIT empty tick list grants nothing, and does not fall back to the preset', () => {
    // sanitizeGroupPermissions returns undefined for an empty result, so
    // "sent []" and "sent nothing" both collapsed to undefined and both fell
    // through to the preset. Setting every module to None therefore granted
    // the WHOLE preset — an admin building a locked-down executive got one
    // holding everything, with the screen showing None across the board.
    const p = buildMemberPayload({ preset: 'cfo', email: 'x@y.com', permissions: [] }, 'g1');
    assert.deepEqual(p.permissions, []);

    const b = buildMemberPayload(
      { preset: 'cfo', email: 'x@y.com', branches: [{ restaurantId: '64ab00000000000000000001', permissions: [] }] },
      'g1'
    );
    assert.deepEqual(b.branches[0].permissions, []);
  });

  test('omitting the field entirely still takes the preset', () => {
    // The other half of the same distinction — this is what makes the preset
    // dropdown useful, and it must survive the fix above.
    const p = buildMemberPayload({ preset: 'cfo', email: 'x@y.com' }, 'g1');
    assert.deepEqual(p.permissions, GROUP_ROLE_PRESETS.cfo.permissions);
  });

  test('a branch grant defaults to custom and full', () => {
    const p = buildMemberPayload(
      { email: 'x@y.com', permissions: ['overview'], branches: [{ restaurantId: '64ab00000000000000000001' }] },
      'g1'
    );
    assert.equal(p.branches[0].role, 'custom');
    assert.equal(p.branches[0].access, 'full');
  });
});

describe('pickProvided (PATCH semantics)', () => {
  // buildMemberPayload always returns a COMPLETE member, defaulting permissions
  // to []. $set-ing that whole object on a PATCH would silently strip an
  // executive's ticks whenever the body omitted them — renaming a CFO would
  // quietly revoke their access to the books.
  test('a rename does not touch permissions or branches', () => {
    const payload = buildMemberPayload({ name: 'New Name' }, 'g1');
    const update = pickProvided({ name: 'New Name' }, payload);
    assert.deepEqual(Object.keys(update), ['name']);
    assert.equal('permissions' in update, false);
    assert.equal('branches' in update, false);
  });

  test('what the body DOES send still gets written', () => {
    const body = { name: 'CFO', permissions: ['overview'] };
    const update = pickProvided(body, buildMemberPayload(body, 'g1'));
    assert.deepEqual(update.permissions, ['overview']);
    assert.equal(update.name, 'CFO');
  });

  test('a preset counts as providing permissions', () => {
    const body = { preset: 'cmo' };
    const update = pickProvided(body, buildMemberPayload(body, 'g1'));
    assert.deepEqual(update.permissions, GROUP_ROLE_PRESETS.cmo.permissions);
    assert.equal(update.title, 'CMO');
  });

  test('groupId is never writable through an update', () => {
    const body = { groupId: 'someone-elses-group', name: 'x' };
    const update = pickProvided(body, buildMemberPayload(body, 'g1'));
    assert.equal('groupId' in update, false);
  });
});
