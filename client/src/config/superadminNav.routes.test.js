import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SUPERADMIN_NAV } from './superadminNav.js';

const appSrc = readFileSync(path.join(process.cwd(), 'src/App.jsx'), 'utf8');

/** Paths declared under the /superadmin layout route in App.jsx. */
function routedSuperadminPaths() {
  const paths = new Set(['/superadmin']);
  for (const m of appSrc.matchAll(/<Route\s+path="((?!\/)[^"]+)"/g)) {
    if (!m[1].includes(':')) paths.add('/superadmin/' + m[1]);
  }
  return paths;
}

describe('nav registry vs router', () => {
  it('every registry destination has a route', () => {
    const routed = routedSuperadminPaths();
    const missing = SUPERADMIN_NAV.map((e) => e.to).filter((p) => !routed.has(p));
    expect(missing).toEqual([]);
  });
});
