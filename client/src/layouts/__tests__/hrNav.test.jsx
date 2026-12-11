import { describe, test, it, expect } from 'vitest';
import { MODULES } from '../../config/modules.js';
import { buildSidebarGroups, landingPathFor } from '../OwnerLayout.jsx';

describe('client hr module mirror', () => {
  test('declares hr with a single segment, matching the server', () => {
    const hr = MODULES.find((m) => m.key === 'hr');
    expect(hr).toBeTruthy();
    expect(hr.segments.map((s) => s.key)).toEqual(['hr']);
  });
});

// HRMS ships dark, same house rule as Ops: Growth+ alone is not enough, the
// outlet needs flags.hrms too. The server 404s every /hr/* route without it
// (hr.routes.js's requireHrFlag), so a visible link whose destination 404s
// would read as a broken product — the nav needs its own gate.
describe('HR nav links — flag gate', () => {
  const growth = (flags) => ({ segment: 'restro', plan: { tier: 'growth', isActive: true }, ...(flags ? { flags } : {}) });
  const hrLinks = (restaurant, role = 'owner') =>
    buildSidebarGroups(restaurant, role)
      .flatMap((g) => g.links)
      .filter((l) => String(l.to).startsWith('/hr/'))
      .map((l) => l.to);

  it('is absent when flags.hrms is unset, even on Growth+', () => {
    expect(hrLinks(growth())).toEqual([]);
  });

  it('is absent when flags.hrms is explicitly false', () => {
    expect(hrLinks(growth({ hrms: false }))).toEqual([]);
  });

  // CHANGED: payroll joins the module. Owner-only, so the list depends on role.
  // Requests needs flags.staffApp as well (see the Requests describe below).
  it('shows the owner every HR link once the flags are on', () => {
    expect(hrLinks(growth({ hrms: true, staffApp: true }))).toEqual([
      '/hr/attendance', '/hr/people', '/hr/adjustments', '/hr/requests', '/hr/payroll',
    ]);
  });

  it('shows a manager everything except payroll', () => {
    expect(hrLinks(growth({ hrms: true, staffApp: true }), 'manager')).toEqual([
      '/hr/attendance', '/hr/people', '/hr/adjustments', '/hr/requests',
    ]);
  });

  it('stays hidden on a tier without the hr plan feature, flag or not', () => {
    const starter = { segment: 'restro', plan: { tier: 'starter', isActive: true }, flags: { hrms: true } };
    expect(hrLinks(starter)).toEqual([]);
  });

  it('is not offered to a role the server would refuse', () => {
    for (const role of ['kitchen', 'cashier', 'captain', 'accountant', 'supervisor']) {
      expect(hrLinks(growth({ hrms: true }), role), `role "${role}" must not see HR links`).toEqual([]);
    }
  });

  // Mirrors the Ops landing-path lesson: a flag meant to be invisible until
  // switched on must not relocate anyone's home screen as a side effect.
  it('does not move the landing page when the flag flips on', () => {
    for (const role of ['owner', 'manager']) {
      const before = landingPathFor(growth(), role);
      const after = landingPathFor(growth({ hrms: true }), role);
      expect(after, `landing moved for "${role}"`).toBe(before);
    }
  });
});

describe('Adjustments nav link', () => {
  const growth = (flags) => ({ segment: 'restro', plan: { tier: 'growth', isActive: true }, ...(flags ? { flags } : {}) });
  const link = (restaurant, role = 'owner') =>
    buildSidebarGroups(restaurant, role)
      .flatMap((g) => g.links)
      .find((l) => l.to === '/hr/adjustments');

  it('is absent when flags.hrms is unset', () => {
    expect(link(growth())).toBeUndefined();
  });

  it('appears for an owner once the outlet is flagged on', () => {
    expect(link(growth({ hrms: true }))).toBeTruthy();
  });

  it('appears for a manager too — they record advances, the owner approves', () => {
    expect(link(growth({ hrms: true }), 'manager')).toBeTruthy();
  });

  it('is not offered to a role the server would refuse', () => {
    for (const role of ['kitchen', 'cashier', 'captain', 'accountant', 'supervisor']) {
      expect(link(growth({ hrms: true }), role), `role "${role}" must not see it`).toBeUndefined();
    }
  });

  it('does not move the landing page when the flag flips on', () => {
    for (const role of ['owner', 'manager']) {
      expect(landingPathFor(growth({ hrms: true }), role)).toBe(landingPathFor(growth(), role));
    }
  });
});

describe('Payroll nav link', () => {
  const growth = (flags) => ({ segment: 'restro', plan: { tier: 'growth', isActive: true }, ...(flags ? { flags } : {}) });
  const link = (restaurant, role = 'owner') =>
    buildSidebarGroups(restaurant, role)
      .flatMap((g) => g.links)
      .find((l) => l.to === '/hr/payroll');

  it('is absent when flags.hrms is unset', () => {
    expect(link(growth())).toBeUndefined();
  });

  it('appears for an owner once the outlet is flagged on', () => {
    expect(link(growth({ hrms: true }))).toBeTruthy();
  });

  // Every payroll line carries a wage and the server refuses a manager on all
  // ten endpoints, reads included. A visible link they cannot use is a support
  // call; worse, it implies the data is theirs to see.
  it('is NOT offered to a manager, matching the server', () => {
    expect(link(growth({ hrms: true }), 'manager')).toBeUndefined();
  });

  it('is not offered to any other role either', () => {
    for (const role of ['kitchen', 'cashier', 'captain', 'accountant', 'supervisor']) {
      expect(link(growth({ hrms: true }), role), `role "${role}" must not see it`).toBeUndefined();
    }
  });

  it('stays hidden on a tier without the hr plan feature', () => {
    const starter = { segment: 'restro', plan: { tier: 'starter', isActive: true }, flags: { hrms: true } };
    expect(link(starter)).toBeUndefined();
  });

  it('does not move the landing page when the flag flips on', () => {
    for (const role of ['owner', 'manager']) {
      expect(landingPathFor(growth({ hrms: true }), role)).toBe(landingPathFor(growth(), role));
    }
  });
});

// Requests are raised only from the staff app, so the page is empty — and
// misleading — on an outlet without it.
describe('Requests nav link', () => {
  const growth = (flags) => ({ segment: 'restro', plan: { tier: 'growth', isActive: true }, ...(flags ? { flags } : {}) });
  const link = (restaurant, role = 'owner') =>
    buildSidebarGroups(restaurant, role)
      .flatMap((g) => g.links)
      .find((l) => l.to === '/hr/requests');

  it('is absent with hrms on but staffApp off', () => {
    expect(link(growth({ hrms: true }))).toBeUndefined();
    expect(link(growth({ hrms: true, staffApp: false }), 'manager')).toBeUndefined();
  });

  it('is absent with staffApp on but hrms off', () => {
    expect(link(growth({ staffApp: true }))).toBeUndefined();
  });

  it('appears for owner and manager with both flags on', () => {
    expect(link(growth({ hrms: true, staffApp: true }))).toBeTruthy();
    expect(link(growth({ hrms: true, staffApp: true }), 'manager')).toBeTruthy();
  });

  it('keeps the other HR links when only hrms is on', () => {
    const tos = buildSidebarGroups(growth({ hrms: true }), 'owner').flatMap((g) => g.links).map((l) => l.to);
    expect(tos).toEqual(expect.arrayContaining(['/hr/attendance', '/hr/people', '/hr/adjustments', '/hr/payroll']));
  });
});
