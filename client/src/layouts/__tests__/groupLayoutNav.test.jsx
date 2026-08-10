// A member must not be shown doors that will 403. Hiding is the honest
// behaviour; showing-and-failing teaches people the app is broken.

import { describe, test, expect } from 'vitest';
import { visibleNavFor } from '../GroupLayout.jsx';

describe('chain console nav', () => {
  test('the owner sees everything', () => {
    expect(visibleNavFor(null).map((i) => i.label)).toEqual([
      'Overview', 'Reports', 'Finance', 'Offers', 'Branches',
    ]);
  });

  test('a CFO sees finance but not offers', () => {
    const labels = visibleNavFor({ permissions: ['overview', 'finance', 'reports:expenses', 'branches:enter'] })
      .map((i) => i.label);
    expect(labels).toContain('Finance');
    expect(labels).toContain('Reports');
    expect(labels).not.toContain('Offers');
  });

  test('a CMO sees offers but not finance', () => {
    const labels = visibleNavFor({ permissions: ['overview', 'offers', 'offers:publish', 'reports:sales'] })
      .map((i) => i.label);
    expect(labels).toContain('Offers');
    expect(labels).not.toContain('Finance');
  });

  test('no branch-entry right means no Branches tab', () => {
    const labels = visibleNavFor({ permissions: ['overview'] }).map((i) => i.label);
    expect(labels).not.toContain('Branches');
  });

  test('a member with no ticks sees no tabs, not all of them', () => {
    // The nav must fail closed the same way the API does. Treating an empty
    // list as "unrestricted" is how a UI ends up contradicting its server.
    expect(visibleNavFor({ permissions: [] })).toEqual([]);
    expect(visibleNavFor({})).toEqual([]);
  });

  test('the tabs match the real preset boundaries, not hand-written guesses', () => {
    // These five lists are copied from server/src/config/groupRoles.js. If a
    // preset changes and this drifts, that is the signal to look.
    const forPreset = (perms) => visibleNavFor({ permissions: perms }).map((i) => i.label);

    expect(forPreset(['overview', 'reports', 'finance', 'finance:approve', 'offers', 'offers:publish', 'branches:enter']))
      .toEqual(['Overview', 'Reports', 'Finance', 'Offers', 'Branches']);   // CEO

    expect(forPreset(['overview', 'reports:sales', 'branches:enter']))
      .toEqual(['Overview', 'Reports', 'Branches']);                        // R&D — no Finance, no Offers
  });
});
