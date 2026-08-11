// Reading the review feed and messaging 2,500 customers are not the same
// power. `marketing:broadcast` is defined now, before anything can send, so
// the key is stable and nobody is tempted to fold sending into the area tick.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  canAccessGroupPath,
  ALL_GROUP_PERMISSION_KEYS,
  groupModuleForPath,
} from './groupModules.js';
import { GROUP_ROLE_PRESETS } from './groupRoles.js';

describe('the marketing area', () => {
  test('marketing paths resolve to the marketing module', () => {
    assert.equal(groupModuleForPath('/group/marketing/reviews'), 'marketing');
    assert.equal(groupModuleForPath('/group/marketing/status'), 'marketing');
  });

  test('the area tick opens the reads', () => {
    assert.equal(canAccessGroupPath(['marketing'], '/group/marketing/reviews', 'GET'), true);
    assert.equal(canAccessGroupPath(['marketing:reviews'], '/group/marketing/reviews', 'GET'), true);
    assert.equal(canAccessGroupPath(['marketing:leads'], '/group/marketing/leads', 'GET'), true);
  });

  test('one segment does not open another', () => {
    assert.equal(canAccessGroupPath(['marketing:leads'], '/group/marketing/reviews', 'GET'), false);
  });

  test('someone with no marketing tick sees none of it', () => {
    assert.equal(canAccessGroupPath(['finance', 'reports'], '/group/marketing/reviews', 'GET'), false);
    assert.equal(canAccessGroupPath([], '/group/marketing/reviews', 'GET'), false);
  });

  test('broadcast is a SEPARATE key, and is a real one', () => {
    // Real, so it can be granted and audited; separate, so the review feed
    // never implies the ability to send.
    assert.ok(ALL_GROUP_PERMISSION_KEYS.includes('marketing:broadcast'));
    assert.ok(ALL_GROUP_PERMISSION_KEYS.includes('marketing'));
  });

  test('the CMO preset gains marketing, including broadcast', () => {
    const cmo = GROUP_ROLE_PRESETS.cmo.permissions;
    assert.ok(cmo.includes('marketing'), 'a CMO who cannot open Marketing is the bug this fixes');
    assert.ok(cmo.includes('marketing:broadcast'));
  });

  test('no OTHER preset gains ANY marketing key by accident', () => {
    // Originally this checked only `marketing:broadcast`, which left the other
    // eight keys unguarded: a future edit adding bare `marketing` to the CFO
    // would hand them every customer name and phone number in the chain, and
    // this suite would still pass. The net has to cover the whole area, not
    // just its loudest key.
    for (const name of ['cfo', 'coo', 'rnd']) {
      const leaked = GROUP_ROLE_PRESETS[name].permissions.filter((p) => p === 'marketing' || p.startsWith('marketing:'));
      assert.deepEqual(
        leaked, [],
        `${name} gained marketing access: ${leaked.join(', ')} — chain-wide customer data is the CMO's, by design`
      );
    }
  });

  test('the CEO preset is checked too, deliberately', () => {
    // The CEO is the group owner in practice (they hold no groupPerms at all,
    // because the owner bypasses the chain gate). If a `ceo` preset is ever
    // provisioned as a real member, marketing should be a decision, not
    // something inherited from a preset nobody re-read.
    const ceo = GROUP_ROLE_PRESETS.ceo.permissions.filter((p) => p === 'marketing' || p.startsWith('marketing:'));
    assert.deepEqual(ceo, [], 'the ceo preset should not silently carry marketing');
  });

  test('reading marketing does not mean sending to customers', () => {
    // The reason `broadcast` is a separate key at all, and the same shape as
    // finance:approvals vs finance:approve and offers:view vs offers:publish.
    // Pinned NOW, before slice 2 adds the route — so the write cannot land
    // already reachable by a read-only tick.
    const readOnly = ['marketing:view', 'marketing:reviews', 'marketing:leads', 'marketing:status'];
    for (const key of readOnly) {
      assert.equal(
        canAccessGroupPath([key], '/group/marketing/broadcasts', 'POST'),
        false,
        `${key} must not be able to message the chain's customers`
      );
    }
    // …and the key that IS for sending does open it.
    assert.equal(canAccessGroupPath(['marketing:broadcast'], '/group/marketing/broadcasts', 'POST'), true);
  });
});
