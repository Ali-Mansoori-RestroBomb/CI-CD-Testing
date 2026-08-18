// The role matrix must match the routes it claims to describe.
//
// The Access panel shows a member's current access with levels pre-selected. If
// this table drifts from the real gates, that screen lies about who can do what
// — and an owner would trust it. So it is re-derived here and compared.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import fs from 'node:fs';
import { ROLE_MATRIX, FEATURE_MATRIX, permissionsForRole } from './roleMatrix.js';
import { MODULES } from './modules.js';

/** One representative path segment per module, for probing the live gate. */
const MODULE_SEGMENT = Object.fromEntries(MODULES.map((m) => [m.key, m.segments[0].key]));
import { deriveRoleMatrix, BUILT_IN_ROLES } from './deriveRoleMatrix.js';
import { MODULE_KEYS, canAccessPath } from './modules.js';

describe('roleMatrix', () => {
  test('matches what the route files actually enforce', () => {
    // If this fails, the routes changed: run `npm run gen:role-matrix`.
    assert.deepEqual({ modules: ROLE_MATRIX, features: FEATURE_MATRIX }, deriveRoleMatrix());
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
    assert.notEqual(ROLE_MATRIX.orders.manager, 'none');
    assert.equal(ROLE_MATRIX.inventory.manager, 'full');
  });

  test('Team is manager-only — the self-service staff routes do not count', () => {
    // /staff/push-subscribe registers the CALLER'S OWN device and /staff/names
    // is a lookup. Counting them made Team read as full-for-everyone.
    // A manager administers staff, but only READS custom roles — writing a
    // preset is owner-only — so the area rolls up to 'choose', not 'full'.
    assert.equal(FEATURE_MATRIX.team.staff.manager, 'full');
    assert.equal(FEATURE_MATRIX.team['custom-roles'].manager, 'choose');
    for (const r of BUILT_IN_ROLES.filter((r) => r !== 'manager')) {
      assert.equal(ROLE_MATRIX.team[r], 'none', `${r} should not administer the team`);
    }
  });

  test('a kitchen member cannot reach money or stock', () => {
    assert.equal(ROLE_MATRIX.cash.kitchen, 'none');
    assert.equal(ROLE_MATRIX.cash.kitchen, 'none');
    assert.equal(ROLE_MATRIX.inventory.kitchen, 'none');
    assert.equal(ROLE_MATRIX.reports.kitchen, 'none');
  });
});

describe('permissionsForRole', () => {
  test('turns the matrix into the keys the panel pre-selects', () => {
    const perms = permissionsForRole('cashier');
    assert.ok(perms.some((p) => p.startsWith('orders')), 'cashier runs orders');
    assert.ok(perms.some((p) => p.startsWith('cash')), 'cashier runs the drawer');
    // Cashiers WERE given inventory (requireInventoryAccess, and /inventory is
    // in their nav). This assertion said the opposite and still passed, because
    // GUARD_ROLES did not know that guard: the generator refused to run, so the
    // committed matrix stayed frozen at the pre-change shape and the Access
    // panel under-reported what a cashier actually has.
    assert.ok(perms.some((p) => p.startsWith('inventory')), 'cashier counts stock');
  });

  test('the derived set never claims access the gate would refuse', () => {
    for (const role of BUILT_IN_ROLES) {
      for (const key of permissionsForRole(role)) {
        const mod = key.split(':')[0];
        assert.notEqual(ROLE_MATRIX[mod][role], 'none', `${role} pre-selected ${key} but has none`);
      }
    }
  });

  test('grants individual FEATURES when a role reaches only part of an area', () => {
    // A kitchen member works the board and does their checklist. Handing them
    // the whole Orders area would over-grant; showing None would under-report.
    //
    // `ops` joined this list when deriveRoleMatrix learned to read the
    // FUNCTION form of a guard alias (`function buildGate() { return [...] }`,
    // which ops.routes.js uses). Until then every /ops/* route was
    // unclassified, so Operations was absent from the matrix entirely and the
    // Access panel would have narrowed anyone saved through it. It is a whole
    // module rather than a named feature because the ops module has exactly
    // one segment, named after itself — see modules.js.
    const perms = permissionsForRole('kitchen');
    assert.ok(perms.length > 0, 'kitchen reaches something');
    assert.deepEqual(perms.filter((k) => !k.startsWith('orders')), ['ops'], 'orders and ops, nothing else');
    assert.ok(!perms.includes('orders'), 'orders as named features, not the whole area');
  });

  test('captain covers order taking and orders, but not money', () => {
    // Widened on 2026-08-08: a captain runs the floor, so they punch orders and
    // work the queue. Settling stays out — that is the cashier's job.
    const perms = permissionsForRole('captain');
    assert.ok(perms.includes('orders:room-service'), 'still owns the queue');
    assert.ok(perms.includes('orders:orders'), 'can see orders');
    assert.ok(perms.includes('orders:tables'), 'can work spots');
    assert.ok(perms.includes('menu:menu'), 'can read the menu to punch');
    assert.ok(!perms.some((k) => k.startsWith('cash')), 'no drawer, no expenses');
    assert.ok(!perms.some((k) => k.startsWith('reports')), 'no reports');
    assert.ok(!perms.some((k) => k.startsWith('team')), 'no team admin');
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
    assert.equal(FEATURE_MATRIX.reports.reports.accountant, 'full');
    // POST/DELETE /reports/pnl/adjustments are open to accountants via an
    // ALIASED guard array (...adjGate). Reading only literal guard names missed
    // it and scored reports as read-only, so opening the Access panel for an
    // accountant and pressing Save would have stripped that ability silently.
  });

  test('the deriver REFUSES to guess at a route it cannot classify', () => {
    // Scoring an unrecognised route as ungoverned is what caused the bug above.
    // It must throw instead — a loud failure beats a quiet under-report.
    const src = fs.readFileSync(new URL('./deriveRoleMatrix.js', import.meta.url), 'utf8');
    assert.match(src, /unclassified\.push/);
    assert.match(src, /throw new Error/);
  });

  test('offline sync counts as Orders, not Settings', () => {
    assert.equal(FEATURE_MATRIX.orders.offline.supervisor, 'full');
    // /offline/leases and /offline/replay are order-number work. Under Settings
    // they made supervisors read as "Settings: Full", which is misleading about
    // who can change the restaurant's configuration.
    assert.equal(ROLE_MATRIX.settings.supervisor, 'none');
  });

  test('EVERY role default is a no-op when saved — down to each FEATURE', () => {
    // The general form of the accountant bug: whatever the panel pre-selects
    // must still permit every request that role could already make. Now checked
    // feature by feature, not just one probe per area.
    for (const role of BUILT_IN_ROLES) {
      const perms = permissionsForRole(role);
      for (const [mod, byFeature] of Object.entries(FEATURE_MATRIX)) {
        for (const [feat, byRole] of Object.entries(byFeature)) {
          if (byRole[role] === 'none') continue;
          const probe = `/rid/${feat}`;
          assert.equal(canAccessPath(perms, probe, 'GET'), true, `${role} lost read on ${mod}/${feat}`);
          if (byRole[role] === 'full') {
            assert.equal(canAccessPath(perms, probe, 'POST'), true, `${role} lost write on ${mod}/${feat}`);
          }
        }
      }
    }
  });

  test('a role is never pre-selected for a feature it cannot reach', () => {
    // The mirror risk: pre-selecting something that 403s the moment it is used.
    for (const role of BUILT_IN_ROLES) {
      for (const key of permissionsForRole(role)) {
        const [mod, feat] = key.split(':');
        if (!feat) continue;
        assert.notEqual(FEATURE_MATRIX[mod][feat][role], 'none', `${role} pre-selected ${key}`);
      }
    }
  });
});
