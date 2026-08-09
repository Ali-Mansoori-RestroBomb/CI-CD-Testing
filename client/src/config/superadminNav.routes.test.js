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
});
