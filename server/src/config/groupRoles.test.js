// The presets ARE the org chart. Each assertion below is a boundary someone
// asked for, checked against real paths rather than role names.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { GROUP_ROLE_PRESETS } from './groupRoles.js';
import { ALL_GROUP_PERMISSION_KEYS, canAccessGroupPath } from './groupModules.js';
import { ALL_PERMISSION_KEYS, canAccessPath } from './modules.js';

const RID = '64ab00000000000000000001';
const preset = (k) => GROUP_ROLE_PRESETS[k];
const canGroup = (k, path, m = 'GET') => canAccessGroupPath(preset(k).permissions, path, m);
const canBranch = (k, path, m = 'GET') =>
  canAccessPath(preset(k).branchPermissions, path, m, { strict: preset(k).branchRole === 'custom' });

describe('presets are well formed', () => {
  test('every group key is real', () => {
    for (const [name, p] of Object.entries(GROUP_ROLE_PRESETS)) {
      for (const key of p.permissions) {
        assert.ok(ALL_GROUP_PERMISSION_KEYS.includes(key), `${name}: unknown group key "${key}"`);
      }
    }
  });

  test('every branch key is real', () => {
    for (const [name, p] of Object.entries(GROUP_ROLE_PRESETS)) {
      for (const key of p.branchPermissions) {
        assert.ok(ALL_PERMISSION_KEYS.includes(key), `${name}: unknown module key "${key}"`);
      }
    }
  });

  test('all five can open a branch', () => {
    // Marketing Kit, Google reviews and customers are per-branch surfaces with
    // no chain-level equivalent, so a CMO without this has no Kit at all.
    for (const name of ['ceo', 'cfo', 'cmo', 'coo', 'rnd']) {
      assert.ok(preset(name).permissions.includes('branches:enter'), `${name} cannot enter a branch`);
    }
  });

  test('executives enter as custom so unmapped routes are refused', () => {
    for (const name of ['cfo', 'cmo', 'coo', 'rnd']) {
      assert.equal(preset(name).branchRole, 'custom', `${name} should enter as custom`);
    }
  });
});

describe('CFO', () => {
  test('sees the money', () => {
    assert.equal(canGroup('cfo', '/group/finance/pnl'), true);
    assert.equal(canGroup('cfo', '/group/finance/gst'), true);
    assert.equal(canGroup('cfo', '/group/finance/approvals/64ab/64cd', 'POST'), true);
  });

  test('does not run marketing', () => {
    assert.equal(canGroup('cfo', '/group/offers', 'POST'), false);
    assert.equal(canBranch('cfo', `/${RID}/marketing/broadcasts`, 'POST'), false);
  });
});

describe('CMO', () => {
  test('runs the whole Kit inside a branch', () => {
    assert.equal(canBranch('cmo', `/${RID}/marketing/broadcasts`, 'POST'), true);
    assert.equal(canBranch('cmo', `/${RID}/marketing/social/generate`, 'POST'), true);
    assert.equal(canBranch('cmo', `/${RID}/marketing/events`, 'POST'), true);
    assert.equal(canBranch('cmo', `/${RID}/reviews`), true);
    assert.equal(canBranch('cmo', `/${RID}/customers`), true);
  });

  test('cannot unlink the Google account or rewrite Kit settings', () => {
    assert.equal(canBranch('cmo', `/${RID}/marketing/google/disconnect`, 'POST'), false);
    assert.equal(canBranch('cmo', `/${RID}/marketing/settings`, 'PATCH'), false);
  });

  test('never sees the books', () => {
    assert.equal(canGroup('cmo', '/group/finance/pnl'), false);
    assert.equal(canGroup('cmo', '/group/finance/gst'), false);
    assert.equal(canBranch('cmo', `/${RID}/expenses`), false);
  });

  test('publishes chain offers', () => {
    assert.equal(canGroup('cmo', '/group/offers', 'POST'), true);
  });
});

describe('COO', () => {
  test('runs operations inside a branch', () => {
    assert.equal(canBranch('coo', `/${RID}/orders`), true);
    assert.equal(canBranch('coo', `/${RID}/inventory`), true);
    assert.equal(canBranch('coo', `/${RID}/aggregator/status`), true);
  });

  test('does not see chain P&L or GST', () => {
    assert.equal(canGroup('coo', '/group/finance/pnl'), false);
    assert.equal(canGroup('coo', '/group/finance/gst'), false);
  });
});

describe('R&D', () => {
  test('works on the menu and its recipes', () => {
    assert.equal(canBranch('rnd', `/${RID}/menu`), true);
    assert.equal(canBranch('rnd', `/${RID}/inventory`), true);
  });

  test('cannot touch cash, orders or the aggregator', () => {
    assert.equal(canBranch('rnd', `/${RID}/expenses`), false);
    assert.equal(canBranch('rnd', `/${RID}/orders`, 'POST'), false);
    // strict mode refuses what it does not recognise
    assert.equal(canBranch('rnd', `/${RID}/aggregator/status`), false);
  });

  test('sees which drinks sell across the chain', () => {
    assert.equal(canGroup('rnd', '/group/reports/sales/items'), true);
    assert.equal(canGroup('rnd', '/group/reports/sales/category'), true);
  });

  test('does not see chain finance', () => {
    assert.equal(canGroup('rnd', '/group/finance/pnl'), false);
  });
});
