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
  /^\/me\/(push-subscription|dismissed-flags|frequent-items|ordering-flow|guided-flow|fast-pos-flow)/, // per-user state
  /^\/sessions(\/|$)/,            // owner-gated already; logout must always work
  /^\/[^/]+\/staff\/(names|push-subscribe|push-unsubscribe)$/, // lookups + own-device alerts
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
    // A decoder regression would silently return [] and make the test above
    // pass while checking nothing.
    assert.ok(collectMountedPaths(app, MOUNT).length > 250);
  });
});
