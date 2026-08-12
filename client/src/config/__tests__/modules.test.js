// Client half of per-member module access (#28).
//
// The server enforces; this copy draws the tick-boxes and hides nav links that
// would 403. If the two lists drift, an owner ticks a box that grants nothing —
// or worse, a link stays visible and every click errors. The last test here
// reads the SERVER file to make drift impossible.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MODULES, MODULE_KEYS, MODULE_NAV_PATHS, canAccessNavPath } from '../modules.js';
import { buildSidebarGroups } from '../../layouts/OwnerLayout.jsx';

const RESTAURANT = {
  _id: 'r1',
  segment: 'restro',
  plan: { tier: 'growth', isActive: true, features: [] },
  settings: {},
};

describe('canAccessNavPath', () => {
  it('the sheet scenario: Orders ticked, Inventory and Reports not', () => {
    const perms = ['orders'];
    expect(canAccessNavPath(perms, '/orders')).toBe(true);
    expect(canAccessNavPath(perms, '/kitchen')).toBe(true);      // KOT view rides with orders
    expect(canAccessNavPath(perms, '/inventory')).toBe(false);
    expect(canAccessNavPath(perms, '/reports')).toBe(false);
  });

  it('no ticks means unrestricted', () => {
    expect(canAccessNavPath(undefined, '/inventory')).toBe(true);
    expect(canAccessNavPath([], '/inventory')).toBe(true);
  });

  it('never hides an unmapped path', () => {
    // Same fail-open rule the server uses: a page nobody remembered to map
    // stays reachable rather than vanishing mid-service.
    expect(canAccessNavPath(['orders'], '/some-new-page')).toBe(true);
  });

  // task-7 review, Minor 14: /ops was mapped to no module (`ops: []`), so a
  // from-scratch custom role (`strict: true`, where an unmapped path is
  // HIDDEN rather than waved through) could never reach /ops even with the
  // `ops` box ticked — the owner had no way to grant the page at all.
  it('a strict (from-scratch custom) role reaches /ops only once the ops module is ticked', () => {
    expect(canAccessNavPath(['ops'], '/ops', { strict: true })).toBe(true);
    expect(canAccessNavPath(['orders'], '/ops', { strict: true })).toBe(false);
    expect(canAccessNavPath([], '/ops', { strict: true })).toBe(false);
  });

  it('a non-strict (built-in) role reaches /ops unless ops is explicitly withheld', () => {
    expect(canAccessNavPath(['orders'], '/ops')).toBe(false);
    expect(canAccessNavPath(['orders', 'ops'], '/ops')).toBe(true);
    expect(canAccessNavPath([], '/ops')).toBe(true);
  });
});

describe('nav filtering', () => {
  it('hides links the member cannot open', () => {
    // A visible link that 403s on click reads as a broken product.
    const groups = buildSidebarGroups(RESTAURANT, 'manager', ['orders']);
    const paths = groups.flatMap((g) => g.links.map((l) => l.to));
    expect(paths).toContain('/orders');
    expect(paths).not.toContain('/inventory');
    expect(paths).not.toContain('/reports');
  });

  it('leaves an unrestricted member exactly as before', () => {
    const before = buildSidebarGroups(RESTAURANT, 'manager');
    const after = buildSidebarGroups(RESTAURANT, 'manager', []);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
  });

  // task-7 review, Minor 14, end to end through buildSidebarGroups (not just
  // the canAccessNavPath unit above): a from-scratch custom role granted the
  // `ops` tick, at an outlet with the ops flag on, must actually see /ops —
  // and one that was never granted it must not, even with the flag on.
  it('a custom role sees /ops only when both the flag is on and the module is ticked', () => {
    const opsOn = { ...RESTAURANT, flags: { ops: true } };
    const granted = buildSidebarGroups(opsOn, 'custom', ['ops'])
      .flatMap((g) => g.links).map((l) => l.to);
    expect(granted).toContain('/ops');

    const notGranted = buildSidebarGroups(opsOn, 'custom', ['orders'])
      .flatMap((g) => g.links).map((l) => l.to);
    expect(notGranted).not.toContain('/ops');
  });

  it('a restricted member still gets a landing page they can open', () => {
    const groups = buildSidebarGroups(RESTAURANT, 'manager', ['orders']);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups[0].links.length).toBeGreaterThan(0);
  });
});

describe('registry', () => {
  it('every module has a nav path list', () => {
    for (const k of MODULE_KEYS) {
      expect(MODULE_NAV_PATHS[k], `${k} maps to no nav paths`).toBeTruthy();
    }
  });

  it('no nav path is claimed by two modules', () => {
    const seen = new Set();
    for (const paths of Object.values(MODULE_NAV_PATHS)) {
      for (const p of paths) {
        expect(seen.has(p), `path "${p}" claimed twice`).toBe(false);
        seen.add(p);
      }
    }
  });

  it('has the SAME keys as the server registry', () => {
    // Read the server file directly — a mismatch means an owner ticks a box
    // that grants nothing, or a link stays visible and every click 403s.
    // cwd is the client package root when vitest runs.
    const src = readFileSync(resolve(process.cwd(), '../server/src/config/modules.js'), 'utf8');
    const serverKeys = [...src.matchAll(/^\s{4}key: '([a-z]+)',$/gm)].map((m) => m[1]);
    expect(serverKeys.length).toBeGreaterThan(0);
    expect(MODULE_KEYS).toEqual(serverKeys);
  });

  it('every module has a label and hint an owner can read', () => {
    for (const m of MODULES) {
      expect(m.label).toBeTruthy();
      expect(m.hint).toBeTruthy();
    }
  });
});
