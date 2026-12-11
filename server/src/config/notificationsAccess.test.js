// The bell must stay readable for everyone, but muting the restaurant is not
// a personal preference. Notification has no per-user field: `read-all`
// clears the shared feed for the whole team.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { canAccessPath, moduleForPath } from './modules.js';

const RID = '64ab00000000000000000001';

describe('notifications access', () => {
  test('the bell is readable with no ticks at all', () => {
    assert.equal(moduleForPath(`/${RID}/notifications`, 'GET'), null);
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications`, 'GET'), true);
    assert.equal(canAccessPath([], `/${RID}/notifications`, 'GET'), true);
  });

  test('acknowledging one notification stays personal', () => {
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications/abc123/read`, 'PATCH'), true);
  });

  test('rewriting restaurant notification settings needs Settings', () => {
    assert.equal(moduleForPath(`/${RID}/notifications/settings`, 'PATCH'), 'settings');
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications/settings`, 'PATCH'), false);
    assert.equal(canAccessPath(['settings'], `/${RID}/notifications/settings`, 'PATCH'), true);
  });

  test('clearing the whole team feed needs Settings', () => {
    assert.equal(moduleForPath(`/${RID}/notifications/read-all`, 'POST'), 'settings');
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications/read-all`, 'POST'), false);
    assert.equal(canAccessPath(['settings'], `/${RID}/notifications/read-all`, 'POST'), true);
  });

  test('reading the settings is not writing them', () => {
    assert.equal(moduleForPath(`/${RID}/notifications/settings`, 'GET'), null);
  });
});
