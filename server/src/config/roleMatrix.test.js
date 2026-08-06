// The role matrix must match the routes it claims to describe.
//
// The Access panel shows a member's current access with levels pre-selected. If
// this table drifts from the real gates, that screen lies about who can do what
// — and an owner would trust it. So it is re-derived here and compared.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import fs from 'node:fs';
import { ROLE_MATRIX, permissionsForRole } from './roleMatrix.js';
import { MODULES } from './modules.js';

/** One representative path segment per module, for probing the live gate. */
const MODULE_SEGMENT = Object.fromEntries(MODULES.map((m) => [m.key, m.segments[0]]));
import { deriveRoleMatrix, BUILT_IN_ROLES } from './deriveRoleMatrix.js';
import { MODULE_KEYS, canAccessPath } from './modules.js';

describe('roleMatrix', () => {
  test('matches what the route files actually enforce', () => {
    // If this fails, the routes changed: run `npm run gen:role-matrix`.
    assert.deepEqual(ROLE_MATRIX, deriveRoleMatrix());
  });

  test('covers every module', () => {
    assert.deepEqual(Object.keys(ROLE_MATRIX).sort(), [...MODULE_KEYS].sort());
  });

  test('covers every built-in role', () => {
    for (const [mod, byRole] of Object.entries(ROLE_MATRIX)) {
      for (const r of BUILT_IN_ROLES) {
        assert.ok(byRole[r], `${mod} has no entry for ${r}`);
        assert.ok(['none', 'choose', 'full'].includes(byRole[r]), `${mod}.${r} is "${byRole[r]}"`);
      }
    }
  });

  test('a manager is not accidentally locked out of the things they run', () => {
    // A sanity floor: if this ever reads "none", the derivation broke.
    assert.equal(ROLE_MATRIX.orders.manager, 'full');
    assert.equal(ROLE_MATRIX.inventory.manager, 'full');
  });

  test('Team is manager-only — the self-service staff routes do not count', () => {
    // /staff/push-subscribe registers the CALLER'S OWN device and /staff/names
    // is a lookup. Counting them made Team read as full-for-everyone.
    assert.equal(ROLE_MATRIX.team.manager, 'full');
    for (const r of BUILT_IN_ROLES.filter((r) => r !== 'manager')) {
      assert.equal(ROLE_MATRIX.team[r], 'none', `${r} should not administer the team`);
    }
  });

  test('a kitchen member cannot reach money or stock', () => {
    assert.equal(ROLE_MATRIX.cash.kitchen, 'none');
    assert.equal(ROLE_MATRIX.inventory.kitchen, 'none');
    assert.equal(ROLE_MATRIX.reports.kitchen, 'none');
  });
});

describe('permissionsForRole', () => {
  test('turns the matrix into the keys the panel pre-selects', () => {
    const perms = permissionsForRole('cashier');
    assert.ok(perms.includes('orders'), 'cashier runs orders');
    assert.ok(perms.includes('cash'), 'cashier runs the drawer');
    assert.ok(!perms.includes('inventory'), 'cashier has no stock access');
  });

  test('uses the :view key for read-only areas', () => {
    assert.ok(permissionsForRole('supervisor').includes('menu:view'));
  });

  test('the derived set never claims access the gate would refuse', () => {
    // The panel must not pre-select something that 403s the moment it is saved.
    for (const role of BUILT_IN_ROLES) {
      for (const key of permissionsForRole(role)) {
        const mod = key.split(':')[0];
        assert.notEqual(ROLE_MATRIX[mod][role], 'none', `${role} pre-selected ${key} but has none`);
      }
    }
  });

  test('saving a role default is a no-op, not a narrowing', () => {
    // Whatever the panel shows must, if saved unchanged, still permit the same
    // requests — otherwise merely opening and saving would lock someone out.
    const perms = permissionsForRole('cashier');
    assert.equal(canAccessPath(perms, '/rid/orders', 'GET'), true);
    assert.equal(canAccessPath(perms, '/rid/expenses', 'POST'), true);
  });
});

describe('the under-reporting bug this file exists to prevent', () => {
  test('an accountant has FULL reports — they can add P&L adjustments', () => {
    // POST/DELETE /reports/pnl/adjustments are open to accountants via an
    // ALIASED guard array (...adjGate). Reading only literal guard names missed
    // it and scored reports as read-only, so opening the Access panel for an
    // accountant and pressing Save would have stripped that ability silently.
    assert.equal(ROLE_MATRIX.reports.accountant, 'full');
  });

  test('the deriver REFUSES to guess at a route it cannot classify', () => {
    // Scoring an unrecognised route as ungoverned is what caused the bug above.
    // It must throw instead — a loud failure beats a quiet under-report.
    const src = fs.readFileSync(new URL('./deriveRoleMatrix.js', import.meta.url), 'utf8');
    assert.match(src, /unclassified\.push/);
    assert.match(src, /throw new Error/);
  });

  test('offline sync counts as Orders, not Settings', () => {
    // /offline/leases and /offline/replay are order-number work. Under Settings
    // they made supervisors read as "Settings: Full", which is misleading about
    // who can change the restaurant's configuration.
    assert.equal(ROLE_MATRIX.settings.supervisor, 'none');
    assert.equal(ROLE_MATRIX.orders.supervisor, 'full');
  });

  test('EVERY role default is a no-op when saved — not a narrowing', () => {
    // The general form of the accountant bug: whatever the panel pre-selects
    // must still permit every request that role could already make.
    for (const role of BUILT_IN_ROLES) {
      const perms = permissionsForRole(role);
      for (const [mod, byRole] of Object.entries(ROLE_MATRIX)) {
        if (byRole[role] === 'none') continue;
        const probe = `/rid/${MODULE_SEGMENT[mod]}`;
        assert.equal(canAccessPath(perms, probe, 'GET'), true, `${role} lost read on ${mod}`);
        if (byRole[role] === 'full') {
          assert.equal(canAccessPath(perms, probe, 'POST'), true, `${role} lost write on ${mod}`);
        }
      }
    }
  });
});
