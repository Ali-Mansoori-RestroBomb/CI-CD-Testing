// Every restaurant-scoped route must resolve to a module, or be listed below
// as deliberately ungoverned. Without this, a route mounted in app.js is
// invisible to config/modules.js and no permission tick ever restricts it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import app from '../app.js';
import { collectMountedPaths } from './routeCoverage.js';
import { moduleForPath } from './modules.js';

const MOUNT = '/api/v1/restaurants';

/**
 * Paths that correctly resolve to no module, with the reason.
 *
 * These are not oversights: gating them would break the app rather than
 * secure it.
 */
const UNGOVERNED_BY_DESIGN = [
  /^\/me$/,                       // shell bootstrap — gating it blanks the dashboard
  /^\/me\/(push-subscription|dismissed-flags|frequent-items|ordering-flow|guided-flow|fast-pos-flow|logo-print)(?:$|\/)/, // per-user state
  /^\/sessions(\/|$)/,            // owner-gated already; logout must always work
  /^\/[^/]+\/staff\/(names|push-subscribe|push-unsubscribe)$/, // lookups + own-device alerts
  /^\/[^/]+\/staff-app(\/|$)/,  // staff phone app — self-service, scoped to the caller's own Staff row by staffAppGate; module ticks would blank it for the people it exists for
  /^\/[^/]+\/notifications(\/|$)/, // dashboard bell — every staff member needs this regardless of ticks
  /^\/[^/]+\/chotu(\/|$)/,         // Chotu notes — the caller's own notes; topic scope is applied when a note is written (B3.3)
];

describe('route coverage', () => {
  test('every restaurant-scoped route resolves to a module', () => {
    const orphans = [
      ...new Set(
        collectMountedPaths(app, MOUNT)
          .map((p) => p.slice(MOUNT.length).replace(/:[a-zA-Z]+/g, 'RID'))
          .filter((p) => !UNGOVERNED_BY_DESIGN.some((rx) => rx.test(p)))
          .filter((p) => !moduleForPath(p, 'GET'))
      ),
    ].sort();

    assert.deepEqual(orphans, [], `Ungoverned paths:\n  ${orphans.join('\n  ')}`);
  });

  test('the walker actually found the route table', () => {
    const paths = collectMountedPaths(app, MOUNT);

    // A decoder regression would silently return [] and make the test above
    // pass while checking nothing. This count check alone would not catch
    // *partial* corruption though — a mismatched param name or a dropped
    // segment leaves the count untouched, so it is backed up by two content
    // checks below.
    assert.ok(paths.length > 250);

    // A known, currently-live concrete path must survive decoding intact.
    // This would fail if, say, the `:restaurantId` param name were dropped
    // or a segment were truncated, none of which move the count.
    assert.ok(
      paths.includes('/api/v1/restaurants/:restaurantId/orders'),
      'expected the decoded set to include /api/v1/restaurants/:restaurantId/orders'
    );

    // No decoded path should still carry raw regex syntax. If mountPath's
    // param-decoding regex ever stops matching an Express-internal encoding,
    // it leaves the undecoded fragment (e.g. `(?:\/([^\/]+?))`) sitting in
    // the "path" instead of throwing — this is the only thing that would
    // catch that silently.
    for (const p of paths) {
      assert.ok(!/[[(?^]/.test(p), `decoded path still contains regex syntax: ${p}`);
    }
  });
});
