import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  MODULES, MODULE_KEYS, moduleForPath, canAccessPath, sanitizePermissions,
} from './modules.js';

const RID = '64ab1234abcd5678ef901234';

describe('moduleForPath', () => {
  test('maps a restaurant-scoped path to its module', () => {
    assert.equal(moduleForPath(`/${RID}/inventory/ingredients`), 'inventory');
    assert.equal(moduleForPath(`/${RID}/orders/manual`), 'orders');
    assert.equal(moduleForPath(`/${RID}/reports/pnl`), 'reports');
  });

  test('groups related areas under one tick-box', () => {
    // An owner ticking "Orders & tables" must get the spot map too, or the
    // screen loads and every tile 403s.
    assert.equal(moduleForPath(`/${RID}/tables`), 'orders');
    assert.equal(moduleForPath(`/${RID}/sessions/abc`), 'orders');
    assert.equal(moduleForPath(`/${RID}/analytics/summary`), 'reports');
  });

  test('leaves the restaurant bootstrap ungoverned', () => {
    // Gating /restaurants/me would blank the whole app — the shell loads it on
    // every page. That is the exact failure #25 was about.
    assert.equal(moduleForPath('/me'), null);
    assert.equal(moduleForPath('/me/settings'), null);
  });

  test('returns null for an unmapped area', () => {
    assert.equal(moduleForPath(`/${RID}/some-new-feature`), null);
  });

  test('tolerates junk', () => {
    assert.equal(moduleForPath(''), null);
    assert.equal(moduleForPath('/'), null);
    assert.equal(moduleForPath(undefined), null);
    assert.equal(moduleForPath(`/${RID}`), null);
  });

  test('ignores a query string', () => {
    assert.equal(moduleForPath(`/${RID}/inventory?date=2026-08-06`), 'inventory');
  });
});

describe('canAccessPath', () => {
  test('the sheet scenario: Orders ticked, Inventory and Reports not', () => {
    const perms = ['orders'];
    assert.equal(canAccessPath(perms, `/${RID}/orders/manual`), true);
    assert.equal(canAccessPath(perms, `/${RID}/inventory/ingredients`), false);
    assert.equal(canAccessPath(perms, `/${RID}/reports/pnl`), false);
  });

  test('NO permissions list means unrestricted — every existing staff member is untouched', () => {
    // This is what makes the feature safe to ship: nothing changes for anyone
    // until an owner actually ticks boxes.
    assert.equal(canAccessPath(undefined, `/${RID}/inventory/ingredients`), true);
    assert.equal(canAccessPath([], `/${RID}/inventory/ingredients`), true);
  });

  test('an ungoverned path is allowed even under a narrow tick list', () => {
    // Failing open here is deliberate: the path still has its own role gate, so
    // an unmapped endpoint is protected — just not further narrowed.
    assert.equal(canAccessPath(['orders'], `/${RID}/some-new-feature`), true);
    assert.equal(canAccessPath(['orders'], '/me'), true);
  });

  test('permissions never GRANT — they only narrow what the role already allows', () => {
    // A cashier ticking "inventory" still hits requireInventory on the route.
    // This function's only job is to subtract, so a tick alone proves nothing.
    assert.equal(canAccessPath(['inventory'], `/${RID}/inventory/x`), true);
  });

  test('multiple ticks compose', () => {
    const perms = ['orders', 'menu'];
    assert.equal(canAccessPath(perms, `/${RID}/menu/items`), true);
    assert.equal(canAccessPath(perms, `/${RID}/orders`), true);
    assert.equal(canAccessPath(perms, `/${RID}/expenses`), false);
  });
});

describe('sanitizePermissions', () => {
  test('drops unknown keys rather than storing them', () => {
    assert.deepEqual(sanitizePermissions(['orders', 'nonsense', 'menu']), ['orders', 'menu']);
  });

  test('de-duplicates', () => {
    assert.deepEqual(sanitizePermissions(['orders', 'orders']), ['orders']);
  });

  test('an empty result becomes undefined, i.e. unrestricted', () => {
    // Storing [] would read as "no access to anything" on a later change of
    // heart about the empty-list rule. undefined is unambiguous.
    assert.equal(sanitizePermissions([]), undefined);
    assert.equal(sanitizePermissions(['nonsense']), undefined);
  });

  test('rejects a non-array', () => {
    assert.equal(sanitizePermissions('orders'), undefined);
    assert.equal(sanitizePermissions(undefined), undefined);
  });
});

describe('module registry', () => {
  test('every module key is unique', () => {
    assert.equal(new Set(MODULE_KEYS).size, MODULE_KEYS.length);
  });

  test('no segment is claimed by two modules', () => {
    // A duplicate would make access depend on declaration order.
    const seen = new Set();
    for (const m of MODULES) {
      for (const s of m.segments) {
        assert.ok(!seen.has(s), `segment "${s}" claimed twice`);
        seen.add(s);
      }
    }
  });

  test('every module has a label and a hint for the owner to read', () => {
    for (const m of MODULES) {
      assert.ok(m.label, `${m.key} has no label`);
      assert.ok(m.hint, `${m.key} has no hint`);
      assert.ok(m.segments.length, `${m.key} governs nothing`);
    }
  });
});
