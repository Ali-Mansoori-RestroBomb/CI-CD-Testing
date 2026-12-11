import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SUPERADMIN_NAV } from './superadminNav.js';

const appSrc = readFileSync(path.join(process.cwd(), 'src/App.jsx'), 'utf8');

/**
 * The <Route> block for the /superadmin layout only — not the whole file.
 *
 * App.jsx also has an owner layout, a group layout, and nested reports routes
 * whose leaf path names can collide with superadmin ones (`complaints`,
 * `support`, `payments`, ...). Scanning the whole file would let a route
 * moved out of SuperadminLayout still register as "routed" via an unrelated
 * same-named leaf elsewhere, silently defeating the guard.
 */
function superadminLayoutBlock() {
  const startMarker = '<Route path="/superadmin" element={<SuperadminLayout />}>';
  const start = appSrc.indexOf(startMarker);
  if (start === -1) {
    throw new Error('Could not find the /superadmin layout route in App.jsx');
  }
  const closeIdx = appSrc.indexOf('</Route>', start);
  if (closeIdx === -1) {
    throw new Error('Could not find the closing </Route> for the /superadmin layout in App.jsx');
  }
  return appSrc.slice(start, closeIdx);
}

/** Paths declared under the /superadmin layout route in App.jsx. */
function routedSuperadminPaths() {
  const block = superadminLayoutBlock();
  const paths = new Set(['/superadmin']);
  for (const m of block.matchAll(/<Route\s+path="((?!\/)[^"]+)"/g)) {
    if (!m[1].includes(':')) paths.add('/superadmin/' + m[1]);
  }
  return paths;
}

/**
 * Every path declared under the /superadmin layout route, including
 * parameterised ones (e.g. `restaurants/:id`) — used by the reverse check
 * below. `routedSuperadminPaths()` above deliberately drops `:` segments
 * because the forward direction (registry → router) never expects the
 * registry to carry a parameterised entry; the reverse direction needs the
 * full set so it can name the one route it expects to be exempt.
 */
function allRoutedSuperadminPaths() {
  const block = superadminLayoutBlock();
  const paths = new Set(['/superadmin']);
  for (const m of block.matchAll(/<Route\s+path="((?!\/)[^"]+)"/g)) {
    paths.add('/superadmin/' + m[1]);
  }
  return paths;
}

describe('nav registry vs router', () => {
  it('every registry destination has a route', () => {
    const routed = routedSuperadminPaths();

    // Guard the guard: a parse that silently matches nothing would make the
    // assertion below vacuously pass by comparing against an empty set.
    expect(routed.size).toBeGreaterThan(1);
    expect(routed.has('/superadmin/restaurants')).toBe(true);

    const missing = SUPERADMIN_NAV.map((e) => e.to).filter((p) => !routed.has(p));
    expect(missing).toEqual([]);
  });

  /**
   * Reverse of the check above: every routed destination must be *findable*
   * in the registry, not just every registry entry routed. This is the
   * direction that would have caught both F1 (marketing-kits/new had a route
   * but no way to reach it except typing the URL) and F6 (canAccess denied
   * everyone, including root, for a route with no registry entry at all) —
   * a route this test doesn't know about is exactly a route `canAccess` and
   * the sidebar don't know about either.
   *
   * `restaurants/:id` is the one deliberate exception: it's a parameterised
   * detail route that inherits its permission from the `restaurants` list
   * entry via canAccess's longest-prefix matching (see superadminNav.js) and
   * was never meant to have its own registry row. Nothing else is allowlisted
   * — a route added here without a matching registry entry (hidden or not)
   * should fail this test, not be silently skipped.
   */
  it('every routed destination appears in the registry (except the parameterised detail route)', () => {
    // restaurants/quick/:id/menu likewise inherits its any-of permission from the
    // /superadmin/restaurants/quick entry by prefix.
    const ALLOWLIST = new Set(['/superadmin/restaurants/:id', '/superadmin/restaurants/quick/:id/menu']);
    const routed = allRoutedSuperadminPaths();
    const registryPaths = new Set(SUPERADMIN_NAV.map((e) => e.to));

    // Guard the guard, same as above.
    expect(routed.size).toBeGreaterThan(1);

    const orphaned = [...routed].filter((p) => !registryPaths.has(p) && !ALLOWLIST.has(p));
    expect(orphaned).toEqual([]);
  });
});
