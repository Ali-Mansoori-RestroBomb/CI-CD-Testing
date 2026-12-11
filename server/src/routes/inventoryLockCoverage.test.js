// Coverage guard for the inventory password gate (#5).
//
// The first implementation gated a hand-written list of path substrings and
// missed 29 mutating routes — including the daily-stock endpoints the stock-take
// and add-stock screens actually call, so the feature did nothing on the two
// screens it was asked for.
//
// The fix was deny-by-default at the router level. This test asserts that shape
// rather than a list of paths, so a route added later cannot quietly reopen the
// hole the same way.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'inventory.routes.js'), 'utf8');

describe('inventory routes are gated by default, not by an allow-list', () => {
  test('a blanket router.use guard runs before the routes', () => {
    assert.match(SRC, /router\.use\(\(req, res, next\)/,
      'expected a router-level guard; per-route opt-in is how 29 routes were missed');
    assert.match(SRC, /requireInventoryUnlock/);
  });

  test('the guard covers every mutating verb', () => {
    const m = SRC.match(/const MUTATING = new Set\(\[([^\]]*)\]\)/);
    assert.ok(m, 'MUTATING set not found');
    for (const verb of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      assert.ok(m[1].includes(verb), `${verb} must be gated`);
    }
  });

  test('no route opts in individually — that pattern is what failed', () => {
    // requireInventoryUnlock should appear only in the import and the guard.
    const uses = SRC.match(/requireInventoryUnlock/g) || [];
    assert.equal(uses.length, 2, `expected import + guard only, found ${uses.length} references`);
  });

  test('exemptions are explicit and narrow', () => {
    const m = SRC.match(/const UNLOCK_EXEMPT = \[([\s\S]*?)\];/);
    assert.ok(m, 'UNLOCK_EXEMPT not found');
    assert.match(m[1], /alerts/, 'only the alert workflow should be exempt');
  });

  test('the daily-stock routes — the ones originally missed — are NOT exempt', () => {
    const m = SRC.match(/const UNLOCK_EXEMPT = \[([\s\S]*?)\];/);
    assert.doesNotMatch(m[1], /daily-stock/, 'daily-stock must be gated: it is the add-stock screen');
    assert.doesNotMatch(m[1], /stock-take/, 'stock-take must be gated');
    assert.doesNotMatch(m[1], /ingredients/, 'ingredient edits must be gated');
  });

  test('GET routes are not gated — viewing stock was never the concern', () => {
    assert.match(SRC, /if \(!MUTATING\.has\(req\.method\)\) return next\(\)/);
  });
});
