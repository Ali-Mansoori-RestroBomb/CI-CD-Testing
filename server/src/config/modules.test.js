import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  MODULES, MODULE_KEYS, ALL_PERMISSION_KEYS, moduleForPath, canAccessPath, sanitizePermissions,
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

  test('leaves the GET bootstrap ungoverned, but not writes under /me', () => {
    // Gating GET /restaurants/me would blank the whole app — the shell loads it
    // on every page (the exact failure #25 was about). PATCH /me rewrites the
    // restaurant's settings and must not ride on that exemption.
    assert.equal(moduleForPath('/me', 'GET'), null);
    assert.equal(moduleForPath('/me', 'PATCH'), 'settings');
    assert.equal(moduleForPath('/me/settings', 'PATCH'), 'settings');
  });

  test('per-user odds and ends stay open, POS layout is read-only', () => {
    // Writes to these only affect the caller…
    assert.equal(moduleForPath('/me/push-subscription', 'POST'), null);
    assert.equal(moduleForPath('/me/dismissed-flags', 'PATCH'), null);
    // …whereas the POS layout is readable by anyone but configuration to write.
    assert.equal(moduleForPath('/me/fast-pos-flow', 'GET'), null);
    assert.equal(moduleForPath('/me/fast-pos-flow', 'PUT'), 'settings');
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

  // task-4 review, finding B: the `ops` module originally listed 'processes'
  // and 'today' as segments, but moduleForPath keys off the FIRST path
  // segment only ('ops', for every /ops/* route) — so the lookup missed and
  // this returned null. The tick-box for Operations enforced nothing. Pinned
  // here for both a builder path and the action path Task 5/6 will add.
  test('resolves every /ops/* path to the ops module', () => {
    assert.equal(moduleForPath(`/${RID}/ops/processes`), 'ops');
    assert.equal(moduleForPath(`/${RID}/ops/today`), 'ops');
    // The 'tick' action's own match path — /ops/runs/:runId/entries/:entryId —
    // has to resolve to the module too, or the action grain is unreachable
    // regardless of what the action's `match` regex says.
    assert.equal(moduleForPath(`/${RID}/ops/runs/r1/entries/e1`, 'POST'), 'ops');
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


describe('view-only and specific write powers', () => {
  test('view-only allows every read in the module and no writes', () => {
    const perms = ['orders:view'];
    assert.equal(canAccessPath(perms, `/${RID}/orders`, 'GET'), true);
    assert.equal(canAccessPath(perms, `/${RID}/orders/summary`, 'GET'), true);
    assert.equal(canAccessPath(perms, `/${RID}/orders/manual`, 'POST'), false);
  });

  test('a specific write power is handed back on top of view-only', () => {
    // "Can see the floor and settle bills, but cannot punch new orders."
    const perms = ['orders:view', 'orders:settle'];
    assert.equal(canAccessPath(perms, `/${RID}/orders/abc123/settle`, 'POST'), true);
    assert.equal(canAccessPath(perms, `/${RID}/orders/manual`, 'POST'), false);
  });

  test('a write power does NOT leak to other verbs or paths', () => {
    const perms = ['orders:view', 'orders:settle'];
    assert.equal(canAccessPath(perms, `/${RID}/orders/abc123/settle`, 'DELETE'), false);
    assert.equal(canAccessPath(perms, `/${RID}/orders/abc123/status`, 'PATCH'), false);
  });

  test('full module access still covers everything', () => {
    assert.equal(canAccessPath(['orders'], `/${RID}/orders/manual`, 'POST'), true);
    assert.equal(canAccessPath(['orders'], `/${RID}/orders`, 'GET'), true);
  });

  test('view-only on one module does not open another', () => {
    assert.equal(canAccessPath(['orders:view'], `/${RID}/inventory`, 'GET'), false);
  });

  test('an unknown method defaults to the read-only answer', () => {
    // A caller that forgets to pass the verb must get the SAFER result.
    assert.equal(canAccessPath(['orders:view'], `/${RID}/orders`), true);
    assert.equal(canAccessPath(['orders:settle'], `/${RID}/orders/x/settle`), false);
  });

  test('every declared action matches at least one route shape', () => {
    // A tick-box that enforces nothing is worse than no tick-box: the owner
    // would believe they had restricted something they had not.
    for (const m of MODULES) {
      for (const a of m.actions || []) {
        assert.ok(a.match?.length, `${m.key}:${a.key} matches nothing`);
        assert.ok(a.label, `${m.key}:${a.key} has no label`);
        for (const [verb, rx] of a.match) {
          assert.ok(typeof verb === 'string' && rx instanceof RegExp, `${m.key}:${a.key} malformed`);
        }
      }
    }
  });

  // task-4 review, finding B, end-to-end: a well-formed `match` regex is not
  // enough on its own if moduleForPath never resolves the path to the module
  // in the first place — canAccessPath calls moduleForPath first, and the
  // whole permission decision short-circuits to "ungoverned" if that returns
  // null. This is the check the previous 'ops' segment mismatch would have
  // failed, had it existed at the time.
  test("the 'ops:tick' action genuinely governs completing a task", () => {
    const perms = ['ops:view', 'ops:tick'];
    assert.equal(canAccessPath(perms, `/${RID}/ops/runs/r1/entries/e1`, 'POST'), true);
    // View-only, without the action tick, does not reach into it.
    assert.equal(canAccessPath(['ops:view'], `/${RID}/ops/runs/r1/entries/e1`, 'POST'), false);
    // The tick does not leak into unrelated writes in the same module.
    assert.equal(canAccessPath(perms, `/${RID}/ops/processes`, 'POST'), false);
  });

  test('sanitize accepts view and action keys', () => {
    assert.deepEqual(
      sanitizePermissions(['orders:view', 'orders:settle', 'orders:nonsense']),
      ['orders:view', 'orders:settle']
    );
  });

  test('ALL_PERMISSION_KEYS covers module, view and every action', () => {
    assert.ok(ALL_PERMISSION_KEYS.includes('orders'));
    assert.ok(ALL_PERMISSION_KEYS.includes('orders:view'));
    assert.ok(ALL_PERMISSION_KEYS.includes('orders:settle'));
    assert.equal(new Set(ALL_PERMISSION_KEYS).size, ALL_PERMISSION_KEYS.length);
  });
});

// Failed-print alerts. /print-jobs/* is governed by Orders without growing a
// new tick-box: reading the list is an Orders read, reprinting/dismissing is
// the existing "Print bills and KOTs" power.
describe('print-jobs', () => {
  const LIST = `/${RID}/print-jobs/unresolved`;
  const RETRY = `/${RID}/print-jobs/retry`;
  const DISMISS = `/${RID}/print-jobs/dismiss`;

  test('resolves to the orders module', () => {
    assert.equal(moduleForPath(LIST, 'GET'), 'orders');
    assert.equal(moduleForPath(RETRY, 'POST'), 'orders');
    assert.equal(moduleForPath(DISMISS, 'POST'), 'orders');
  });

  test('orders:view reads the list but cannot reprint or dismiss', () => {
    assert.equal(canAccessPath(['orders:view'], LIST, 'GET'), true);
    assert.equal(canAccessPath(['orders:view'], RETRY, 'POST'), false);
    assert.equal(canAccessPath(['orders:view'], DISMISS, 'POST'), false);
  });

  test('the print power reprints and dismisses', () => {
    assert.equal(canAccessPath(['orders:view', 'orders:print'], RETRY, 'POST'), true);
    assert.equal(canAccessPath(['orders:view', 'orders:print'], DISMISS, 'POST'), true);
  });

  test('the Orders feature tick covers it, like the order screens it sits on', () => {
    assert.equal(canAccessPath(['orders:orders'], LIST, 'GET'), true);
    assert.equal(canAccessPath(['orders:orders'], RETRY, 'POST'), true);
  });

  test('another area\'s ticks do not reach it; a strict role needs Orders', () => {
    assert.equal(canAccessPath(['menu'], LIST, 'GET'), false);
    assert.equal(canAccessPath(['menu'], RETRY, 'POST'), false);
    assert.equal(canAccessPath(['menu'], LIST, 'GET', { strict: true }), false);
    assert.equal(canAccessPath(['orders:view'], LIST, 'GET', { strict: true }), true);
  });

  test('adds no new permission key', () => {
    assert.ok(!ALL_PERMISSION_KEYS.some((k) => k.includes('print-jobs')));
  });
});

// Reroute (send a dead printer's tickets to a working one): governed by
// Orders like the rest of print-jobs, the acting routes by the print power.
describe('print reroute', () => {
  const TARGETS = `/${RID}/print-jobs/targets`;
  const REROUTE = `/${RID}/print-jobs/reroute`;
  const SET = `/${RID}/print-redirects`;
  const CLEAR = `/${RID}/print-redirects/kot-kitchen`;

  test('resolves to the orders module', () => {
    assert.equal(moduleForPath(TARGETS, 'GET'), 'orders');
    assert.equal(moduleForPath(REROUTE, 'POST'), 'orders');
    assert.equal(moduleForPath(SET, 'POST'), 'orders');
    assert.equal(moduleForPath(CLEAR, 'DELETE'), 'orders');
  });

  test('orders:view reads targets only; orders:print acts', () => {
    assert.equal(canAccessPath(['orders:view'], TARGETS, 'GET'), true);
    for (const [path, verb] of [[REROUTE, 'POST'], [SET, 'POST'], [CLEAR, 'DELETE']]) {
      assert.equal(canAccessPath(['orders:view'], path, verb), false, `${verb} ${path}`);
      assert.equal(canAccessPath(['orders:view', 'orders:print'], path, verb), true, `${verb} ${path}`);
    }
  });

  test('another area\'s ticks do not reach it; no new permission key', () => {
    assert.equal(canAccessPath(['menu'], SET, 'POST'), false);
    assert.ok(!ALL_PERMISSION_KEYS.some((k) => k.includes('print-redirects')));
  });
});
