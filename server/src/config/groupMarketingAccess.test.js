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

  test('no OTHER preset gains it by accident', () => {
    for (const name of ['cfo', 'coo', 'rnd']) {
      assert.equal(
        GROUP_ROLE_PRESETS[name].permissions.includes('marketing:broadcast'),
        false,
        `${name} must not be able to message every customer in the chain`
      );
    }
  });
});
